/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * "Where the model lies" page of the geoBIM.app dialog (ifc.geobim.app), as
 * GeoBIMLocation in the geoBIM plugins: which point of the model, where it
 * lies (map coordinates, latitude/longitude, a place, or a click on the map),
 * its height above sea level and map north, the coordinate system, and a
 * preview before anything is written.
 *
 * The form lives in the dialog's root (`LocationDraft`), so picking a point
 * in the model, which hides the dialog, keeps it.
 */

import { useEffect, useMemo, useState } from 'react';
import { Crosshair, Loader2, MapPin, Search } from 'lucide-react';
import { useGbText } from '@/lib/geobim/geobim-text';
import {
  OFFERED_CRS, autoCrs, crsInfo, formatMapValue, mapPointOf, parsePosition, planCorners, solveMapConversion,
  writableCrs, type MapConversionValues, type ParsedPosition, type Vec3,
} from '@/lib/geobim/place-model';
import { latLonToMap, mapToLatLon, searchPlaces, terrainHeight, type PlaceHit, type TerrainHeight } from '@/lib/geobim/place-services';
import {
  applyModelLocation, locationEditability, modelLengthUnitScale, modelWorldBounds, readModelLocation, type ModelLocation,
} from '@/lib/geobim/model-location';
import { GbBody, GbButton, GbCallout, GbCard, GbField, GbFooter, GbHeader, GbHint, GbInput, GbRadio, GbSelect } from './gb-ui';
import { GeoBimLocationMap, type MapPoint } from './GeoBimLocationMap';

export interface LocationDraft {
  modelId: string;
  existing: ModelLocation | null;
  refMode: 'origin' | 'picked';
  picked: Vec3 | null;
  pickedFrame: string | null;
  text: string;
  /** Where the position came from: typed, a search hit, a map click, or the model's current georeferencing. */
  source: 'text' | 'place' | 'map' | 'existing';
  place: PlaceHit | null;
  crs: 'auto' | number;
  otherEpsg: string;
  heightText: string;
  heightSource: 'terrain' | 'typed' | 'manual' | 'keep' | null;
  northText: string;
  aerial: boolean;
}

const fmt = (v: number, d = 2) => v.toFixed(d);

export function newLocationDraft(modelId: string): LocationDraft {
  const existing = readModelLocation(modelId);
  const known = existing && existing.epsg ? existing : null;
  return {
    modelId,
    existing,
    refMode: 'origin',
    picked: null,
    pickedFrame: null,
    text: known ? `${fmt(known.e)}, ${fmt(known.n)}` : '',
    source: known ? 'existing' : 'text',
    place: null,
    crs: 'auto',
    otherEpsg: '',
    heightText: existing ? fmt(existing.h) : '',
    heightSource: existing ? 'keep' : null,
    northText: existing ? String(Number(existing.northDeg.toFixed(6))) : '0',
    aerial: false,
  };
}

/** Where the typed / searched / clicked position is, before the coordinate system is applied. */
type Anchor =
  | { kind: 'map'; epsg: number; e: number; n: number; height?: number }
  | { kind: 'latlon'; lat: number; lon: number; countryCode?: string; height?: number }
  | { kind: 'unknown'; e: number; n: number; height?: number };

function anchorOf(d: LocationDraft, parsed: ParsedPosition): Anchor | null {
  if (d.source === 'place' && d.place) return { kind: 'latlon', lat: d.place.lat, lon: d.place.lon, countryCode: d.place.countryCode };
  if (parsed.kind === 'map') return { kind: 'map', epsg: parsed.epsg, e: parsed.e, n: parsed.n, height: parsed.height };
  if (parsed.kind === 'latlon') return { kind: 'latlon', lat: parsed.lat, lon: parsed.lon, height: parsed.height };
  if (parsed.kind === 'map-unknown') return { kind: 'unknown', e: parsed.e, n: parsed.n, height: parsed.height };
  return null;
}

/** The anchor with its system applied: map metres in `epsg` and its latitude/longitude. */
interface Resolved { epsg: number; e: number; n: number; lat: number; lon: number }

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => { const id = window.setTimeout(() => setV(value), ms); return () => window.clearTimeout(id); }, [value, ms]);
  return v;
}

export function GeoBimLocationPage({ draft: d, setDraft, modelName, onPick, onBack, backLabel, onApplied }: {
  draft: LocationDraft;
  setDraft: (update: (d: LocationDraft) => LocationDraft) => void;
  modelName: string;
  onPick: (count: 1 | 2) => void;
  onBack: () => void;
  backLabel: string;
  onApplied: () => void;
}) {
  const { t } = useGbText();
  const set = (patch: Partial<LocationDraft>) => setDraft(prev => ({ ...prev, ...patch }));
  const editability = useMemo(() => locationEditability(d.modelId), [d.modelId]);
  const lus = useMemo(() => modelLengthUnitScale(d.modelId), [d.modelId]);
  const bounds = useMemo(() => modelWorldBounds(d.modelId), [d.modelId]);

  const parsed = useMemo(() => parsePosition(d.text), [d.text]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const anchor = useMemo(() => anchorOf(d, parsed), [d.source, d.place, parsed]);
  const debouncedAnchor = useDebounced(anchor, d.source === 'text' ? 350 : 0);
  const otherEpsg = /^\d{4,5}$/.test(d.otherEpsg.trim()) ? Number(d.otherEpsg.trim()) : null;

  // The system to write: chosen, else the typed map coordinates' own, else automatic for the place.
  const autoEpsg = useMemo(() => {
    const a = debouncedAnchor;
    if (!a) return d.existing?.epsg ?? null;
    if (a.kind === 'map') return writableCrs(a.epsg);
    if (a.kind === 'latlon') return autoCrs(a.lat, a.lon, a.countryCode);
    return d.existing?.epsg ?? 25832;
  }, [debouncedAnchor, d.existing]);
  const epsg = d.crs === 'auto' ? autoEpsg : d.crs === -1 ? otherEpsg : d.crs;

  // Resolve the anchor in that system (async: proj4 definitions load on demand).
  const [resolved, setResolved] = useState<Resolved | null>(null);
  const [outside, setOutside] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const a = debouncedAnchor;
    setOutside(false);
    if (!a || !epsg) { setResolved(null); return; }
    void (async () => {
      let latLon: MapPoint | null;
      if (a.kind === 'latlon') latLon = { lat: a.lat, lon: a.lon };
      else latLon = await mapToLatLon(a.kind === 'map' ? a.epsg : epsg, a.e, a.n);
      if (cancelled) return;
      if (!latLon) { setResolved(null); setOutside(true); return; }
      let en: { e: number; n: number } | null;
      if (a.kind !== 'latlon' && (a.kind === 'unknown' || a.epsg === epsg)) en = { e: a.e, n: a.n };
      else en = await latLonToMap(epsg, latLon);
      if (cancelled) return;
      if (!en) { setResolved(null); setOutside(true); return; }
      setResolved({ epsg, e: en.e, n: en.n, lat: latLon.lat, lon: latLon.lon });
    })();
    return () => { cancelled = true; };
  }, [debouncedAnchor, epsg]);

  // Terrain height where the point lies (not for the model's existing position, whose height is known).
  const [terrain, setTerrain] = useState<TerrainHeight | null>(null);
  const [terrainLoading, setTerrainLoading] = useState(false);
  const terrainKey = resolved && d.source !== 'existing' ? `${resolved.lat.toFixed(7)},${resolved.lon.toFixed(7)}` : '';
  useEffect(() => {
    if (!terrainKey || !resolved) { setTerrain(null); return; }
    const abort = new AbortController();
    setTerrainLoading(true);
    void terrainHeight({ lat: resolved.lat, lon: resolved.lon }, abort.signal).then((h) => {
      if (abort.signal.aborted) return;
      setTerrain(h);
      setTerrainLoading(false);
      const typed = debouncedAnchor && 'height' in debouncedAnchor ? debouncedAnchor.height : undefined;
      setDraft(prev => {
        if (prev.heightSource === 'manual') return prev;
        if (typed !== undefined) return { ...prev, heightText: fmt(typed), heightSource: 'typed' };
        if (h) return { ...prev, heightText: fmt(h.height), heightSource: 'terrain' };
        return prev.heightSource === 'keep' ? prev : { ...prev, heightText: '', heightSource: null };
      });
    });
    return () => abort.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terrainKey]);

  // A picked point on an already georeferenced model starts where that point lies now.
  useEffect(() => {
    const ex = d.existing;
    if (!ex?.epsg || d.source !== 'existing') return;
    const ref = d.refMode === 'picked' && d.picked ? d.picked : { x: 0, y: 0, z: 0 };
    const conv: MapConversionValues = { eastings: ex.e, northings: ex.n, orthogonalHeight: ex.h, ...axisOf(ex.northDeg), scale: 1 };
    const at = mapPointOf(conv, ref);
    setDraft(prev => (prev.source !== 'existing' ? prev : {
      ...prev, text: `${fmt(at.e)}, ${fmt(at.n)}`, heightText: fmt(at.h), heightSource: 'keep',
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.refMode, d.picked]);

  // Place search
  const [hits, setHits] = useState<PlaceHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const runSearch = async () => {
    if (parsed.kind !== 'text') return;
    setSearching(true);
    setHits(null);
    const found = await searchPlaces(parsed.query);
    setSearching(false);
    setHits(found);
    if (found.length === 1) choosePlace(found[0]);
  };
  const choosePlace = (hit: PlaceHit) => {
    setHits(null);
    set({ place: hit, source: 'place', heightSource: d.heightSource === 'manual' ? 'manual' : null });
  };

  const onMapPick = (p: MapPoint) => {
    setHits(null);
    setDraft(prev => ({
      ...prev, text: `${p.lat.toFixed(7)}, ${p.lon.toFixed(7)}`, source: 'map', place: null,
      heightSource: prev.heightSource === 'manual' ? 'manual' : null,
    }));
  };

  // Validation and the conversion it gives.
  const height = d.heightText.trim() === '' ? null : Number(d.heightText.replace(',', '.'));
  const north = Number(d.northText.replace(',', '.'));
  const ref: Vec3 = d.refMode === 'picked' && d.picked ? d.picked : { x: 0, y: 0, z: 0 };
  let problem: string | null = null;
  if (!editability.ok) problem = t(`loc.refused.${editability.reason}`);
  else if (!resolved) problem = outside && epsg ? t('loc.read.outside', { crs: crsInfo(epsg)?.short ?? `EPSG:${epsg}` }) : t('loc.missingPosition');
  else if (height === null) problem = t('loc.missingHeight');
  else if (!Number.isFinite(height)) problem = t('loc.badHeight');
  else if (!Number.isFinite(north)) problem = t('loc.badNorth');
  const conversion = !problem && resolved && height !== null
    ? solveMapConversion({ ref, target: { e: resolved.e, n: resolved.n, h: height }, northDeg: north, lengthUnitScale: lus })
    : null;

  // The model's outline on the map, under the conversion being prepared.
  const [footprint, setFootprint] = useState<Array<[number, number]> | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (!bounds || !resolved || !Number.isFinite(north)) { setFootprint(null); return; }
    const c = solveMapConversion({ ref, target: { e: resolved.e, n: resolved.n, h: 0 }, northDeg: north, lengthUnitScale: 1 });
    void Promise.all(planCorners(bounds.min, bounds.max).map(p => {
      const at = mapPointOf(c, p);
      return mapToLatLon(resolved.epsg, at.e, at.n);
    })).then(points => {
      if (cancelled) return;
      setFootprint(points.every(Boolean) ? points.map(p => [p!.lon, p!.lat] as [number, number]) : null);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bounds, resolved, north, ref.x, ref.y, ref.z]);

  const [applyError, setApplyError] = useState<string | null>(null);
  const apply = () => {
    if (!conversion || !resolved) return;
    if (!applyModelLocation(d.modelId, resolved.epsg, conversion)) { setApplyError(t('loc.applyFailed')); return; }
    onApplied();
  };

  // What the field was read as.
  let readAs: string | null = null;
  if (d.source === 'place' && d.place) readAs = t('loc.read.place', { place: d.place.label });
  else if (d.source === 'map') readAs = t('loc.read.mapClick');
  else if (parsed.kind === 'map') readAs = t('loc.read.map', { crs: crsInfo(parsed.epsg)?.name ?? `EPSG:${parsed.epsg}`, epsg: parsed.epsg });
  else if (parsed.kind === 'latlon') readAs = t('loc.read.latlon', { lat: parsed.lat.toFixed(6), lon: parsed.lon.toFixed(6) });
  else if (parsed.kind === 'map-unknown' && epsg) readAs = t('loc.read.unknown', { crs: crsInfo(epsg)?.name ?? `EPSG:${epsg}` });

  const ex = d.existing;
  const nowSummary = ex
    ? t('publish.location.summary', {
      crs: ex.epsg ? crsInfo(ex.epsg)?.short ?? `EPSG:${ex.epsg}` : ex.crsName || '—',
      e: formatMapValue(ex.e, ex.epsg), n: formatMapValue(ex.n, ex.epsg), h: fmt(ex.h), north: Number(ex.northDeg.toFixed(3)),
    })
    : null;

  const crsOptions = Array.from(new Set([...(autoEpsg ? [autoEpsg] : []), ...OFFERED_CRS]));
  const crsLabel = (code: number) => { const i = crsInfo(code); return i ? `${i.name} (EPSG:${code})` : `EPSG:${code}`; };
  const pointLabel = d.picked ? `x ${fmt(d.picked.x, 3)}, y ${fmt(d.picked.y, 3)}, z ${fmt(d.picked.z, 3)} m` : '';
  const mapPoint: MapPoint | null = resolved ? { lat: resolved.lat, lon: resolved.lon } : null;
  const initialView = useMemo(() => ({ center: { lat: 47.2, lon: 9.0 }, zoom: 5 }), []);
  const swissView = resolved ? resolved.lat > 45.8 && resolved.lat < 47.9 && resolved.lon > 5.9 && resolved.lon < 10.6 : true;

  return (
    <>
      <GbHeader icon="origin" title={t('loc.title')} subtitle={nowSummary ? t('loc.subtitleNow', { summary: nowSummary }) : `${modelName} · ${t('loc.subtitleNone')}`} />
      <GbBody>
        {!editability.ok && <GbCallout kind="warn">{t(`loc.refused.${editability.reason}`)}</GbCallout>}

        <GbCard title={t('loc.which')}>
          <div className="space-y-2">
            <GbRadio name="gb-ref" checked={d.refMode === 'origin'} onChange={() => set({ refMode: 'origin' })}>{t('loc.origin')}</GbRadio>
            {d.picked && (
              <GbRadio name="gb-ref" checked={d.refMode === 'picked'} onChange={() => set({ refMode: 'picked' })}>{t('loc.picked', { point: pointLabel })}</GbRadio>
            )}
          </div>
          <div className="mt-2.5 flex items-center gap-3">
            <GbButton variant="link" onClick={() => onPick(1)} disabled={!editability.ok}>
              <Crosshair className="h-3.5 w-3.5" />{d.picked ? t('loc.pickAgain') : t('loc.pick')}
            </GbButton>
          </div>
          <GbHint className="mt-1.5">{t('loc.pickHint')}</GbHint>
          {d.refMode === 'picked' && d.pickedFrame && <GbHint className="mt-1">{t('loc.pickFrame', { anchor: d.pickedFrame })}</GbHint>}
        </GbCard>

        <GbCard title={t('loc.where')} aside={(
          <div className="flex overflow-hidden rounded-md border border-[#C3CBD3] text-[11.5px] dark:border-[#4A525C]">
            {(['map', 'aerial'] as const).map(k => (
              <button key={k} type="button" disabled={k === 'aerial' && !swissView}
                className={`px-2 py-0.5 disabled:opacity-40 ${(k === 'aerial') === d.aerial ? 'bg-[#1B7E6D] text-white dark:bg-[#2ECFB0] dark:text-[#0C2621]' : 'bg-white text-[#1D2329] dark:bg-[#22262B] dark:text-[#E7EAED]'}`}
                onClick={() => set({ aerial: k === 'aerial' })}>{t(k === 'map' ? 'loc.mapStyle.map' : 'loc.mapStyle.aerial')}</button>
            ))}
          </div>
        )}>
          <GbField label={t('loc.position')} htmlFor="gb-position">
            <div className="flex gap-2">
              <GbInput id="gb-position" value={d.text} placeholder={t('loc.positionPlaceholder')} spellCheck={false} autoComplete="off"
                onChange={e => { setHits(null); set({ text: e.target.value, source: 'text', place: null, heightSource: d.heightSource === 'manual' ? 'manual' : null }); }}
                onKeyDown={e => { if (e.key === 'Enter' && parsed.kind === 'text') { e.preventDefault(); void runSearch(); } }} />
              {parsed.kind === 'text' && (
                <GbButton onClick={() => void runSearch()} disabled={searching}>
                  {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}{t('loc.search')}
                </GbButton>
              )}
            </div>
            {hits && hits.length > 0 && (
              <ul className="mt-1.5 max-h-40 overflow-y-auto rounded-md border border-[#C3CBD3] bg-white text-[12.5px] dark:border-[#4A525C] dark:bg-[#22262B]">
                {hits.map((h, i) => (
                  <li key={`${h.lat},${h.lon},${i}`}>
                    <button type="button" className="flex w-full items-start gap-2 px-2.5 py-1.5 text-left hover:bg-[#E3F3EF] dark:hover:bg-[#1C3B36]" onClick={() => choosePlace(h)}>
                      <MapPin className="mt-[2px] h-3.5 w-3.5 shrink-0 text-[#E5322D]" />
                      <span className="min-w-0 flex-1 truncate">{h.label}</span>
                      <span className="shrink-0 text-[10.5px] uppercase text-[#5D6873]">{h.source === 'swisstopo' ? 'swisstopo' : 'OSM'}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-1.5 text-[12px] leading-snug text-[#5D6873] dark:text-[#9BA6B1]">
              {hits && hits.length === 0 ? t('loc.noHits') : searching ? t('loc.searching') : readAs ?? t('loc.positionHint')}
            </div>
          </GbField>

          <GeoBimLocationMap point={mapPoint} footprint={footprint} initial={initialView} aerial={d.aerial && swissView} onPick={onMapPick} unavailableText={t('loc.mapUnavailable')} />

          <div className="mt-3 grid grid-cols-2 gap-3">
            <GbField label={t('loc.height')} htmlFor="gb-height" className="mb-0" hint={
              terrainLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                : d.heightSource === 'terrain' && terrain ? t('loc.heightTerrain', { source: terrain.source, height: fmt(terrain.height) })
                  : d.heightSource === 'typed' ? t('loc.heightTyped')
                    : d.heightSource === 'keep' ? t('loc.heightKeep')
                      : d.heightSource === 'manual' && terrain ? (
                        <GbButton variant="link" className="text-[12px]" onClick={() => set({ heightText: fmt(terrain.height), heightSource: 'terrain' })}>
                          {t('loc.useTerrain', { height: fmt(terrain.height) })}
                        </GbButton>
                      )
                        : resolved && !terrain ? t('loc.heightNoTerrain') : null
            }>
              <GbInput id="gb-height" inputMode="decimal" value={d.heightText} onChange={e => set({ heightText: e.target.value, heightSource: 'manual' })} />
            </GbField>
            <GbField label={t('loc.north')} htmlFor="gb-north" className="mb-0" hint={(
              <>
                {t('loc.northHint')}{' '}
                <GbButton variant="link" className="text-[12px]" onClick={() => onPick(2)} disabled={!editability.ok}>{t('loc.drawNorth')}</GbButton>
              </>
            )}>
              <GbInput id="gb-north" inputMode="decimal" value={d.northText} onChange={e => set({ northText: e.target.value })} />
            </GbField>
          </div>

          <details className="mt-3 group">
            <summary className="cursor-pointer select-none text-[12.5px] font-medium text-[#1D2329] dark:text-[#E7EAED]">
              {t('loc.crs')}: <span className="font-normal text-[#5D6873] dark:text-[#9BA6B1]">{epsg ? crsLabel(epsg) : '—'}</span>
            </summary>
            <div className="mt-2 grid grid-cols-[1fr_auto] gap-2">
              <GbSelect aria-label={t('loc.crs')} value={d.crs === 'auto' ? 'auto' : String(d.crs)}
                onChange={e => set({ crs: e.target.value === 'auto' ? 'auto' : Number(e.target.value) })}>
                <option value="auto">{t('loc.crsAuto', { crs: autoEpsg ? crsLabel(autoEpsg) : '—' })}</option>
                {crsOptions.map(code => <option key={code} value={code}>{crsLabel(code)}</option>)}
                <option value="-1">{t('loc.crsOther')}</option>
              </GbSelect>
              {d.crs === -1 && (
                <GbInput aria-label={t('loc.crsOtherLabel')} className="w-28" placeholder="EPSG" value={d.otherEpsg} inputMode="numeric"
                  onChange={e => set({ otherEpsg: e.target.value })} />
              )}
            </div>
            <GbHint className="mt-1.5">{t('loc.crsHint')}</GbHint>
          </details>
        </GbCard>

        {conversion && resolved && (
          <GbCard title={t('loc.preview')}>
            <GbHint className="mb-2 text-[#1D2329] dark:text-[#E7EAED]">{t('loc.previewCrs', { crs: crsInfo(resolved.epsg)?.name ?? `EPSG:${resolved.epsg}`, epsg: resolved.epsg })}</GbHint>
            <PreviewRows rows={[
              [t('loc.previewPoint'), t('loc.previewRow', { e: formatMapValue(resolved.e, resolved.epsg), n: formatMapValue(resolved.n, resolved.epsg), h: fmt(height ?? 0) })],
              ['', t('loc.previewLatLon', { lat: resolved.lat.toFixed(6), lon: resolved.lon.toFixed(6) })],
              [t('loc.previewOrigin'), t('loc.previewRow', { e: formatMapValue(conversion.eastings, resolved.epsg), n: formatMapValue(conversion.northings, resolved.epsg), h: fmt(conversion.orthogonalHeight) })],
              ['', t('loc.previewNorth', { north: Number(north.toFixed(3)) })],
            ]} />
          </GbCard>
        )}
        {applyError && <GbCallout kind="error">{applyError}</GbCallout>}
      </GbBody>
      <GbFooter left={problem && (resolved || d.text.trim()) ? problem : null}>
        <GbButton onClick={onBack}>{backLabel}</GbButton>
        <GbButton variant="primary" onClick={apply} disabled={!conversion}>{t('loc.apply')}</GbButton>
      </GbFooter>
    </>
  );
}

function axisOf(northDeg: number) {
  const r = (northDeg * Math.PI) / 180;
  return { xAxisAbscissa: Math.cos(r), xAxisOrdinate: Math.sin(r) };
}

function PreviewRows({ rows }: { rows: Array<[string, string]> }) {
  return (
    <div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-[12.5px]">
      {rows.map(([label, value], i) => (
        <div key={i} className="contents">
          <span className="text-[#5D6873] dark:text-[#9BA6B1]">{label}</span>
          <span className="font-mono tabular-nums text-[#1D2329] dark:text-[#E7EAED]">{value}</span>
        </div>
      ))}
    </div>
  );
}
