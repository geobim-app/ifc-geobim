/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The map of the location dialog (ifc.geobim.app): click to place the point,
 * drag the pin, and see the model's outline follow it, as in the geoBIM
 * plugins' map. OpenStreetMap (CARTO vector tiles) everywhere, swisstopo's SWISSIMAGE
 * aerial photo over it in Switzerland. MapLibre is loaded on demand through
 * the location panel's loader.
 */

import { useEffect, useRef, useState } from 'react';
import { constructMap, disposeMap, loadMaplibre } from '../properties/location-map-lifecycle';

type MapLibre = typeof import('maplibre-gl');
type MapInstance = InstanceType<MapLibre['Map']>;
type MarkerInstance = InstanceType<MapLibre['Marker']>;

export interface MapPoint { lat: number; lon: number }

// The same keyless CARTO vector style as the Georeferencing panel's map (its raster tiles need a key).
const BASE_STYLE = 'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json';
const SWISSIMAGE = 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg';

/** Aerial photo and the model's outline on top of the base style. */
function addOverlays(map: MapInstance): void {
  if (!map.getSource('aerial')) {
    map.addSource('aerial', { type: 'raster', tiles: [SWISSIMAGE], tileSize: 256, minzoom: 7, maxzoom: 20, bounds: [5.9, 45.8, 10.5, 47.85], attribution: '© swisstopo' });
    map.addLayer({ id: 'aerial', type: 'raster', source: 'aerial', layout: { visibility: 'none' } });
  }
  if (!map.getSource('footprint')) {
    map.addSource('footprint', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: 'footprint-fill', type: 'fill', source: 'footprint', paint: { 'fill-color': '#E5322D', 'fill-opacity': 0.18 } });
    map.addLayer({ id: 'footprint-line', type: 'line', source: 'footprint', paint: { 'line-color': '#E5322D', 'line-width': 2 } });
  }
}

function pinElement(): HTMLDivElement {
  const el = document.createElement('div');
  el.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="26" height="34" viewBox="0 0 26 34"><path d="M13 33 C8 25 2 20 2 12 A11 11 0 0 1 24 12 C24 20 18 25 13 33 Z" fill="#E5322D" stroke="#1E1E1E" stroke-width="1.6" stroke-linejoin="round"/><circle cx="13" cy="12" r="4" fill="#fff"/></svg>';
  el.style.cursor = 'grab';
  el.style.lineHeight = '0';
  return el;
}

export function GeoBimLocationMap({ point, footprint, initial, aerial, onPick, unavailableText }: {
  /** The pin, or none yet. */
  point: MapPoint | null;
  /** The model's outline ([lon, lat] ring), or none. */
  footprint: Array<[number, number]> | null;
  /** Where the map opens without a pin. */
  initial: { center: MapPoint; zoom: number };
  aerial: boolean;
  onPick: (p: MapPoint) => void;
  unavailableText: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapInstance | null>(null);
  const markerRef = useRef<MarkerInstance | null>(null);
  const libRef = useRef<MapLibre | null>(null);
  const onPickRef = useRef(onPick);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => { onPickRef.current = onPick; }, [onPick]);

  // Build the map once.
  useEffect(() => {
    let cancelled = false;
    let built: MapInstance | null = null;
    loadMaplibre().then((ml) => {
      if (cancelled || !containerRef.current) return;
      libRef.current = ml;
      const start = point ?? initial.center;
      const result = constructMap(ml, {
        container: containerRef.current,
        style: BASE_STYLE,
        center: [start.lon, start.lat],
        zoom: point ? Math.max(initial.zoom, 16) : initial.zoom,
        attributionControl: { compact: true },
        dragRotate: false,
        pitchWithRotate: false,
      });
      if ('error' in result) {
        console.warn('[geobim-location-map] map could not start:', result.error);
        setFailed(true);
        return;
      }
      built = result.map;
      mapRef.current = built;
      built.on('error', (e) => console.warn('[geobim-location-map]', e?.error?.message ?? e));
      built.on('click', (e) => onPickRef.current({ lat: e.lngLat.lat, lon: e.lngLat.lng }));
      built.on('load', () => {
        if (cancelled || !built) return;
        addOverlays(built);
        setReady(true);
      });
      built.getCanvas().style.cursor = 'crosshair';
    }).catch((err) => {
      console.warn('[geobim-location-map] MapLibre did not load:', err);
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
      markerRef.current?.remove();
      markerRef.current = null;
      if (built) disposeMap(built);
      mapRef.current = null;
    };
    // The map is built once; later changes go through the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The pin follows the point; a new point far outside the view recentres the map.
  useEffect(() => {
    const map = mapRef.current;
    const ml = libRef.current;
    if (!map || !ml || !ready) return;
    if (!point) { markerRef.current?.remove(); markerRef.current = null; return; }
    if (!markerRef.current) {
      const marker = new ml.Marker({ element: pinElement(), draggable: true, anchor: 'bottom' }).setLngLat([point.lon, point.lat]).addTo(map);
      marker.on('dragend', () => {
        const ll = marker.getLngLat();
        onPickRef.current({ lat: ll.lat, lon: ll.lng });
      });
      markerRef.current = marker;
    } else {
      markerRef.current.setLngLat([point.lon, point.lat]);
    }
    // A new point far away, or seen from too far to place precisely: go there.
    if (!map.getBounds().contains([point.lon, point.lat]) || map.getZoom() < 14) {
      map.flyTo({ center: [point.lon, point.lat], zoom: Math.max(map.getZoom(), 17), duration: 900 });
    }
  }, [point, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const src = map.getSource('footprint') as import('maplibre-gl').GeoJSONSource | undefined;
    src?.setData(footprint && footprint.length >= 3
      ? { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...footprint, footprint[0]]] } }
      : { type: 'FeatureCollection', features: [] });
  }, [footprint, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    map.setLayoutProperty('aerial', 'visibility', aerial ? 'visible' : 'none');
  }, [aerial, ready]);

  if (failed) {
    return <div className="flex h-[230px] items-center justify-center rounded-md border border-dashed border-[#C3CBD3] px-6 text-center text-xs text-[#5D6873] dark:border-[#4A525C] dark:text-[#9BA6B1]">{unavailableText}</div>;
  }
  return <div ref={containerRef} className="h-[230px] w-full overflow-hidden rounded-md border border-[#C3CBD3] dark:border-[#4A525C]" />;
}
