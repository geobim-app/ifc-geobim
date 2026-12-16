/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * "Where the model lies" (ifc.geobim.app), the browser counterpart of the
 * geoBIM plugins' GeoBIMLocation: a point of the model, its position in
 * whatever form the user has it, its height above sea level and map north
 * give an IfcMapConversion + IfcProjectedCRS.
 *
 * Pure: parsing the typed position, choosing the coordinate system and the
 * conversion arithmetic. Network (place search, terrain) is place-services.ts,
 * projection is @ifc-lite/geo.
 *
 * Frames: model points are IFC world coordinates in metres (the viewer's
 * geometry frame, Z up); map values are metres in the projected CRS.
 */

export interface Vec3 { x: number; y: number; z: number }

/** A position the user typed (or picked), before it has a coordinate system. */
export type ParsedPosition =
  | { kind: 'empty' }
  | { kind: 'latlon'; lat: number; lon: number; height?: number }
  /** Map coordinates whose system the numbers tell (LV95, UTM with zone prefix, Gauss-Krüger, LV03). */
  | { kind: 'map'; epsg: number; e: number; n: number; height?: number }
  /** Map coordinates whose system the numbers do not tell (UTM without zone): the chosen system applies. */
  | { kind: 'map-unknown'; e: number; n: number; height?: number }
  /** Not numbers: a place or address to search. */
  | { kind: 'text'; query: string };

/** Numbers only (digits, signs, separators): never a place name. */
const NUMERIC = /^[\s\d.,'’_+\-;]+$/;

function toNumber(part: string): number | null {
  const s = part.replace(/\s+/g, '').replace(',', '.');
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

/**
 * Split "2'755'000.00, 1'206'000.00", "46.98695, 9.47632", "46,98695 9,47632",
 * "2755000;1206000;520" or "32 373 064, 5 612 345" into numbers.
 */
export function splitNumbers(text: string): number[] | null {
  const s = text.trim().replace(/['’_]/g, '');
  if (!s || !NUMERIC.test(s)) return null;
  let parts: string[];
  if (s.includes(';')) parts = s.split(';');
  else if (/,\s/.test(s)) parts = s.split(/,\s+/);
  else {
    const commas = (s.match(/,/g) ?? []).length;
    if (commas === 1 && !/\s/.test(s.trim())) parts = s.split(',');
    else parts = s.split(/\s+/);
  }
  parts = parts.map(p => p.trim()).filter(Boolean);
  const values = parts.map(toNumber);
  if (values.some(v => v === null)) return null;
  return values as number[];
}

/** 46°59'13"N 9°28'35"E (also with decimals, spaces, S/W, ′ ″). */
export function parseDms(text: string): { lat: number; lon: number } | null {
  const re = /(\d+(?:[.,]\d+)?)\s*°\s*(?:(\d+(?:[.,]\d+)?)\s*['′’]\s*)?(?:(\d+(?:[.,]\d+)?)\s*(?:["″”]|''))?\s*([NSEWO])?/gi;
  const found: Array<{ value: number; hemi?: string }> = [];
  for (const m of text.matchAll(re)) {
    const num = (s?: string) => (s ? Number(s.replace(',', '.')) : 0);
    const value = num(m[1]) + num(m[2]) / 60 + num(m[3]) / 3600;
    found.push({ value, hemi: m[4]?.toUpperCase() });
  }
  if (found.length !== 2) return null;
  let lat: number | undefined;
  let lon: number | undefined;
  for (const [i, f] of found.entries()) {
    const sign = f.hemi === 'S' || f.hemi === 'W' ? -1 : 1;
    if (f.hemi === 'N' || f.hemi === 'S') lat = sign * f.value;
    else if (f.hemi === 'E' || f.hemi === 'O' || f.hemi === 'W') lon = sign * f.value;
    else if (i === 0 && lat === undefined) lat = f.value;
    else lon = f.value;
  }
  if (lat === undefined || lon === undefined || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
}

/** EPSG for ETRS89 / UTM in Europe's zones, WGS 84 / UTM elsewhere. */
export function utmEpsg(zone: number, south = false): number {
  if (!south && zone >= 28 && zone <= 38) return 25800 + zone;
  return (south ? 32700 : 32600) + zone;
}

/** What the numbers alone say about their coordinate system. */
export function classifyNumbers(x: number, y: number, height?: number): ParsedPosition {
  const h = height === undefined ? {} : { height };
  if (Math.abs(x) <= 90 && Math.abs(y) <= 180) return { kind: 'latlon', lat: x, lon: y, ...h };
  // Swiss LV95 (E 2.4–2.9 Mio, N 1.0–1.4 Mio)
  if (x >= 2_400_000 && x <= 2_900_000 && y >= 1_000_000 && y <= 1_400_000) return { kind: 'map', epsg: 2056, e: x, n: y, ...h };
  // Swiss LV03 (E 480–850 k, N 70–300 k)
  if (x >= 450_000 && x <= 900_000 && y > 0 && y <= 350_000) return { kind: 'map', epsg: 21781, e: x, n: y, ...h };
  // UTM with zone prefix: 8-digit easting, e.g. 32 373 064
  if (x >= 1_000_000 * 10 && x < 61_000_000 && y >= 0 && y < 10_000_000) {
    const zone = Math.floor(x / 1_000_000);
    const e = x - zone * 1_000_000;
    if (zone >= 1 && zone <= 60 && e >= 100_000 && e <= 900_000) return { kind: 'map', epsg: utmEpsg(zone), e, n: y, ...h };
  }
  // German Gauss-Krüger with zone prefix (E 2–5 Mio, N 5.0–6.2 Mio)
  if (x >= 2_000_000 && x < 6_000_000 && y >= 5_000_000 && y <= 6_200_000) {
    const zone = Math.floor(x / 1_000_000);
    return { kind: 'map', epsg: 31464 + zone, e: x, n: y, ...h };
  }
  return { kind: 'map-unknown', e: x, n: y, ...h };
}

/** Read the position field: coordinates of any kind, or else a place to search. */
export function parsePosition(text: string): ParsedPosition {
  const s = text.trim();
  if (!s) return { kind: 'empty' };
  if (s.includes('°')) {
    const dms = parseDms(s);
    return dms ? { kind: 'latlon', ...dms } : { kind: 'text', query: s };
  }
  const nums = splitNumbers(s);
  if (nums && (nums.length === 2 || nums.length === 3)) return classifyNumbers(nums[0], nums[1], nums[2]);
  if (nums) return { kind: 'text', query: s };
  return { kind: 'text', query: s };
}

// ---------------------------------------------------------------- coordinate systems

export interface CrsInfo {
  epsg: number;
  /** e.g. "CH1903+ / LV95" */
  name: string;
  datum: string;
  projection: string;
  zone?: string;
  /** Short form for the summary line ("LV95", "UTM 32N"). */
  short: string;
}

export function crsInfo(epsg: number): CrsInfo | null {
  if (epsg === 2056) return { epsg, name: 'CH1903+ / LV95', datum: 'CH1903+', projection: 'Swiss Oblique Mercator', short: 'LV95' };
  if (epsg === 21781) return { epsg, name: 'CH1903 / LV03', datum: 'CH1903', projection: 'Swiss Oblique Mercator', short: 'LV03' };
  if (epsg >= 25828 && epsg <= 25838) {
    const z = epsg - 25800;
    return { epsg, name: `ETRS89 / UTM zone ${z}N`, datum: 'ETRS89', projection: 'Transverse Mercator', zone: `${z}N`, short: `UTM ${z}N` };
  }
  if ((epsg >= 32601 && epsg <= 32660) || (epsg >= 32701 && epsg <= 32760)) {
    const south = epsg > 32700;
    const z = epsg - (south ? 32700 : 32600);
    const hemi = south ? 'S' : 'N';
    return { epsg, name: `WGS 84 / UTM zone ${z}${hemi}`, datum: 'WGS84', projection: 'Transverse Mercator', zone: `${z}${hemi}`, short: `UTM ${z}${hemi}` };
  }
  if (epsg >= 31466 && epsg <= 31469) {
    const z = epsg - 31464;
    return { epsg, name: `DHDN / 3-degree Gauss-Kruger zone ${z}`, datum: 'DHDN', projection: 'Transverse Mercator', zone: String(z), short: `GK ${z}` };
  }
  return null;
}

/** The systems the location dialog offers in its list (any other EPSG can be typed). */
export const OFFERED_CRS = [2056, 25832, 25833, 31467, 31468] as const;

/** Rough box around Switzerland and Liechtenstein. */
export function inSwitzerland(lat: number, lon: number): boolean {
  return lat >= 45.81 && lat <= 47.81 && lon >= 5.95 && lon <= 10.5;
}

/**
 * The system a new georeferencing gets at a place: LV95 in Switzerland
 * (country code from the place search when known, else the box), ETRS89 /
 * UTM in Europe, WGS 84 / UTM elsewhere.
 */
export function autoCrs(lat: number, lon: number, countryCode?: string): number {
  const cc = countryCode?.toLowerCase();
  if (cc === 'ch' || cc === 'li' || (!cc && inSwitzerland(lat, lon))) return 2056;
  const zone = Math.min(60, Math.max(1, Math.floor((lon + 180) / 6) + 1));
  return utmEpsg(zone, lat < 0);
}

/** Systems a typed position may come in but a new georeferencing should not be written in. */
export function writableCrs(epsg: number): number {
  return epsg === 21781 ? 2056 : epsg;
}

// ---------------------------------------------------------------- the conversion

export interface MapConversionValues {
  eastings: number;
  northings: number;
  orthogonalHeight: number;
  xAxisAbscissa: number;
  xAxisOrdinate: number;
  /** Project length unit to map unit (metres): 0.001 for a millimetre project. */
  scale: number;
}

export interface Placement {
  /** The model point whose position is known, IFC world metres. */
  ref: Vec3;
  /** Where it lies: map metres and height above sea level. */
  target: { e: number; n: number; h: number };
  /** Map north, degrees clockwise from the model's +Y (0: +Y points to map north, 90: +X does). */
  northDeg: number;
  /** Project length unit in metres (IfcSIUnit), 0.001 for millimetres. */
  lengthUnitScale: number;
}

const round = (v: number, digits: number) => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};

/** Unit direction of the model's +X in the map for a map north angle. */
export function axisForNorth(northDeg: number): { a: number; b: number } {
  const r = (northDeg * Math.PI) / 180;
  const a = Math.cos(r);
  const b = Math.sin(r);
  // Exact values for the common right angles (no 6e-17 in the file).
  return { a: round(a, 12) + 0, b: round(b, 12) + 0 };
}

/** Map north (degrees clockwise from +Y, in [0, 360)) of an IfcMapConversion axis. */
export function northOfAxis(a: number | undefined, b: number | undefined): number {
  const deg = (Math.atan2(b ?? 0, a ?? 1) * 180) / Math.PI;
  return round(((deg % 360) + 360) % 360, 9);
}

/** Map north from a line in the model pointing to it (two IFC world points). */
export function northFromLine(from: Vec3, to: Vec3): number | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.hypot(dx, dy) < 1e-6) return null;
  const deg = (Math.atan2(dx, dy) * 180) / Math.PI;
  return round(((deg % 360) + 360) % 360, 6);
}

/**
 * The IfcMapConversion that puts `ref` at `target` with map north as given:
 * E = E0 + Scale·(a·x − b·y), N = N0 + Scale·(b·x + a·y), H = H0 + Scale·z,
 * with x, y, z in project units (Scale·x is metres).
 */
export function solveMapConversion(p: Placement): MapConversionValues {
  const { a, b } = axisForNorth(p.northDeg);
  const { x, y, z } = p.ref;
  const lus = p.lengthUnitScale > 0 ? p.lengthUnitScale : 1;
  return {
    eastings: round(p.target.e - (a * x - b * y), 4),
    northings: round(p.target.n - (b * x + a * y), 4),
    orthogonalHeight: round(p.target.h - z, 4),
    xAxisAbscissa: a,
    xAxisOrdinate: b,
    scale: Math.abs(lus - 1) < 1e-12 ? 1 : lus,
  };
}

/** Where a model point (IFC world metres) lies under a conversion: map metres. */
export function mapPointOf(c: MapConversionValues, p: Vec3): { e: number; n: number; h: number } {
  const len = Math.hypot(c.xAxisAbscissa, c.xAxisOrdinate) || 1;
  const a = c.xAxisAbscissa / len;
  const b = c.xAxisOrdinate / len;
  return { e: c.eastings + a * p.x - b * p.y, n: c.northings + b * p.x + a * p.y, h: c.orthogonalHeight + p.z };
}

/** The corners of a model's plan (IFC world metres) for the footprint on the map. */
export function planCorners(min: Vec3, max: Vec3): Vec3[] {
  return [
    { x: min.x, y: min.y, z: min.z },
    { x: max.x, y: min.y, z: min.z },
    { x: max.x, y: max.y, z: min.z },
    { x: min.x, y: max.y, z: min.z },
  ];
}

/** "2'755'000.00" style for LV95/LV03, plain grouping otherwise. */
export function formatMapValue(v: number, epsg: number | null, digits = 2): string {
  const fixed = Math.abs(v).toFixed(digits);
  const [int, frac] = fixed.split('.');
  const sep = epsg === 2056 || epsg === 21781 ? '’' : ' ';
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
  return `${v < 0 ? '−' : ''}${grouped}${frac ? `.${frac}` : ''}`;
}
