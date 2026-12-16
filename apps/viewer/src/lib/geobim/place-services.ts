/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The network side of "where the model lies" (ifc.geobim.app), as in the
 * geoBIM plugins: place and address search (swisstopo in Switzerland,
 * OpenStreetMap's Nominatim everywhere) and the terrain height of a point
 * (swisstopo in Switzerland, else Open-Meteo, the viewer's existing source).
 * Projection goes through @ifc-lite/geo. Every function resolves, never throws.
 */

import { isFeatureEnabled } from '@/lib/features';
import { reprojectFromLatLon, reprojectPointToLatLon, type LatLon } from '@/lib/geo/reproject';
import { queryTerrainElevation } from '@/lib/geo/reproject';
import { inSwitzerland } from './place-model';

export interface PlaceHit {
  lat: number;
  lon: number;
  label: string;
  /** ISO country code when the service says (swisstopo: always "ch"). */
  countryCode?: string;
  source: 'swisstopo' | 'osm';
}

export interface TerrainHeight {
  height: number;
  source: 'swisstopo' | 'Open-Meteo';
}

function thirdPartyAllowed(): boolean {
  return isFeatureEnabled('privacy.third-party');
}

async function getJson(url: string, signal?: AbortSignal, timeoutMs = 8000): Promise<unknown> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const res = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const stripTags = (s: string) => s.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

async function swisstopoSearch(query: string, signal?: AbortSignal): Promise<PlaceHit[]> {
  const url = `https://api3.geo.admin.ch/rest/services/api/SearchServer?type=locations&sr=4326&limit=6&searchText=${encodeURIComponent(query)}`;
  const data = await getJson(url, signal) as { results?: Array<{ attrs?: { lat?: number; lon?: number; label?: string } }> };
  return (data.results ?? []).flatMap(r => {
    const a = r.attrs;
    if (!a || typeof a.lat !== 'number' || typeof a.lon !== 'number' || !a.label) return [];
    return [{ lat: a.lat, lon: a.lon, label: stripTags(a.label), countryCode: 'ch', source: 'swisstopo' as const }];
  });
}

async function nominatimSearch(query: string, signal?: AbortSignal): Promise<PlaceHit[]> {
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&addressdetails=1&q=${encodeURIComponent(query)}`;
  const data = await getJson(url, signal) as Array<{ lat: string; lon: string; display_name: string; address?: { country_code?: string } }>;
  return data.flatMap(r => {
    const lat = Number(r.lat);
    const lon = Number(r.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return [];
    return [{ lat, lon, label: r.display_name, countryCode: r.address?.country_code, source: 'osm' as const }];
  });
}

/** Places for a search text: swisstopo's hits first (Swiss addresses and names), then OpenStreetMap's. */
export async function searchPlaces(query: string, signal?: AbortSignal): Promise<PlaceHit[]> {
  const q = query.trim();
  if (!q || !thirdPartyAllowed()) return [];
  const [swiss, osm] = await Promise.all([
    swisstopoSearch(q, signal).catch(() => [] as PlaceHit[]),
    nominatimSearch(q, signal).catch(() => [] as PlaceHit[]),
  ]);
  // Drop OSM hits that repeat a swisstopo one (within ~50 m).
  const near = (a: PlaceHit, b: PlaceHit) => Math.abs(a.lat - b.lat) < 5e-4 && Math.abs(a.lon - b.lon) < 7e-4;
  const merged = [...swiss.slice(0, 4), ...osm.filter(o => !swiss.some(s => near(s, o)))];
  return rankPlaces(q, merged).slice(0, 8);
}

/**
 * Hits naming more of the searched words first (swisstopo's search is fuzzy:
 * "Marienplatz München" also finds "Münchenbuchsee"); otherwise swisstopo
 * before OpenStreetMap, each in its own order.
 */
export function rankPlaces(query: string, hits: PlaceHit[]): PlaceHit[] {
  const norm = (s: string) => s.toLocaleLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  const words = norm(query).split(/[\s,]+/).filter(w => w.length > 1);
  const score = (h: PlaceHit) => {
    const label = norm(h.label);
    const tokens = label.split(/[^\p{L}\p{N}]+/u);
    return words.reduce((n, w) => n + (tokens.includes(w) ? 2 : label.includes(w) ? 1 : 0), 0);
  };
  return hits.map((h, i) => ({ h, i, s: score(h) })).sort((a, b) => b.s - a.s || a.i - b.i).map(x => x.h);
}

/** Terrain height above sea level at a point: swisstopo (0.5 m model) in Switzerland, else Open-Meteo (≈90 m grid). */
export async function terrainHeight(at: LatLon, signal?: AbortSignal): Promise<TerrainHeight | null> {
  if (!thirdPartyAllowed()) return null;
  if (inSwitzerland(at.lat, at.lon)) {
    try {
      const lv95 = await reprojectFromLatLon(at, { name: 'EPSG:2056' }, 1);
      if (lv95) {
        const url = `https://api3.geo.admin.ch/rest/services/height?sr=2056&easting=${lv95.easting.toFixed(2)}&northing=${lv95.northing.toFixed(2)}`;
        const data = await getJson(url, signal) as { height?: string | number };
        const h = Number(data.height);
        // swisstopo answers 0 outside its model: fall through to Open-Meteo there.
        if (Number.isFinite(h) && h !== 0) return { height: h, source: 'swisstopo' };
      }
    } catch {
      /* fall back below */
    }
  }
  const h = await queryTerrainElevation(at);
  return h === null ? null : { height: h, source: 'Open-Meteo' };
}

/** Map metres in an EPSG system to latitude/longitude. */
export function mapToLatLon(epsg: number, e: number, n: number): Promise<LatLon | null> {
  return reprojectPointToLatLon(e, n, { name: `EPSG:${epsg}` }, 1).catch(() => null);
}

/** Latitude/longitude to map metres in an EPSG system. */
export async function latLonToMap(epsg: number, at: LatLon): Promise<{ e: number; n: number } | null> {
  const r = await reprojectFromLatLon(at, { name: `EPSG:${epsg}` }, 1).catch(() => null);
  return r ? { e: r.easting, n: r.northing } : null;
}
