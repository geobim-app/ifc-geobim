/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * "Where the model lies": the position field must read what the geoBIM
 * plugins read (map.geo.admin.ch copies, UTM with zone prefix, Google Maps
 * latitude/longitude, degrees-minutes-seconds), and the conversion must put
 * the chosen model point exactly at the typed position.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  autoCrs, axisForNorth, classifyNumbers, crsInfo, formatMapValue, mapPointOf, northFromLine, northOfAxis,
  parsePosition, solveMapConversion, splitNumbers, writableCrs,
} from './place-model';

describe('position field', () => {
  it('reads LV95 as map.geo.admin.ch copies it', () => {
    assert.deepEqual(parsePosition("2'755'000.00, 1'206'000.00"), { kind: 'map', epsg: 2056, e: 2755000, n: 1206000 });
    assert.deepEqual(parsePosition('2755000 1206000 520.5'), { kind: 'map', epsg: 2056, e: 2755000, n: 1206000, height: 520.5 });
    assert.deepEqual(parsePosition('2755000,1206000'), { kind: 'map', epsg: 2056, e: 2755000, n: 1206000 });
  });

  it('reads UTM with zone prefix (Germany) as ETRS89 / UTM', () => {
    assert.deepEqual(parsePosition('32 373 064, 5 612 345'), { kind: 'map', epsg: 25832, e: 373064, n: 5612345 });
    assert.deepEqual(parsePosition('33412345.5;5800000'), { kind: 'map', epsg: 25833, e: 412345.5, n: 5800000 });
  });

  it('reads Gauss-Krüger and LV03', () => {
    assert.deepEqual(parsePosition('3512345, 5412345'), { kind: 'map', epsg: 31467, e: 3512345, n: 5412345 });
    assert.deepEqual(parsePosition('755000, 206000'), { kind: 'map', epsg: 21781, e: 755000, n: 206000 });
    assert.equal(writableCrs(21781), 2056);
  });

  it('leaves UTM without zone prefix to the chosen system', () => {
    assert.deepEqual(parsePosition('373064, 5612345'), { kind: 'map-unknown', e: 373064, n: 5612345 });
  });

  it('reads latitude, longitude in the Google Maps order, with decimal points or commas', () => {
    assert.deepEqual(parsePosition('46.98695, 9.47632'), { kind: 'latlon', lat: 46.98695, lon: 9.47632 });
    assert.deepEqual(parsePosition('46,98695 9,47632'), { kind: 'latlon', lat: 46.98695, lon: 9.47632 });
  });

  it('reads degrees, minutes, seconds', () => {
    const p = parsePosition('46°59\'13"N 9°28\'35"E');
    assert.equal(p.kind, 'latlon');
    if (p.kind !== 'latlon') return;
    assert.ok(Math.abs(p.lat - (46 + 59 / 60 + 13 / 3600)) < 1e-12);
    assert.ok(Math.abs(p.lon - (9 + 28 / 60 + 35 / 3600)) < 1e-12);
    const w = parsePosition('40°26′46″N 79°58′56″W');
    assert.ok(w.kind === 'latlon' && w.lon < 0);
  });

  it('takes anything else as a place to search', () => {
    assert.deepEqual(parsePosition('Marienplatz München'), { kind: 'text', query: 'Marienplatz München' });
    assert.deepEqual(parsePosition('  '), { kind: 'empty' });
    assert.equal(splitNumbers('Valens 3'), null);
  });

  it('never reads tiny numbers as map coordinates', () => {
    assert.equal(classifyNumbers(12, 34).kind, 'latlon');
  });
});

describe('coordinate system', () => {
  it('chooses LV95 in Switzerland, ETRS89 / UTM in Europe, WGS 84 / UTM elsewhere', () => {
    assert.equal(autoCrs(46.98695, 9.47632), 2056);
    assert.equal(autoCrs(47.55, 7.6, 'de'), 25832); // Lörrach is in the Swiss box, but German
    assert.equal(autoCrs(48.137, 11.575), 25832); // München
    assert.equal(autoCrs(52.52, 13.405), 25833); // Berlin
    assert.equal(autoCrs(40.7128, -74.006), 32618); // New York
    assert.equal(autoCrs(-33.86, 151.2), 32756); // Sydney
  });

  it('names the systems it writes', () => {
    assert.equal(crsInfo(2056)?.name, 'CH1903+ / LV95');
    assert.equal(crsInfo(25832)?.short, 'UTM 32N');
    assert.equal(crsInfo(32756)?.zone, '56S');
    assert.equal(crsInfo(4326), null);
  });
});

describe('conversion', () => {
  it('puts the model origin at the typed position when the origin is the point', () => {
    const c = solveMapConversion({ ref: { x: 0, y: 0, z: 0 }, target: { e: 2755000, n: 1206000, h: 520 }, northDeg: 0, lengthUnitScale: 1 });
    assert.deepEqual(c, { eastings: 2755000, northings: 1206000, orthogonalHeight: 520, xAxisAbscissa: 1, xAxisOrdinate: 0, scale: 1 });
  });

  it('puts a picked model point at the typed position, also when turned', () => {
    const ref = { x: 12.5, y: -4, z: 3.2 };
    for (const northDeg of [0, 30, 90, 200.5]) {
      const c = solveMapConversion({ ref, target: { e: 373064.12, n: 5612345.67, h: 101.25 }, northDeg, lengthUnitScale: 0.001 });
      const at = mapPointOf(c, ref);
      assert.ok(Math.abs(at.e - 373064.12) < 1e-3 && Math.abs(at.n - 5612345.67) < 1e-3 && Math.abs(at.h - 101.25) < 1e-3, `north ${northDeg}`);
      assert.equal(c.scale, 0.001); // millimetre project: Scale bridges project to map units (IFC4)
      assert.ok(Math.abs(northOfAxis(c.xAxisAbscissa, c.xAxisOrdinate) - northDeg) < 1e-6);
    }
  });

  it('turns the model so map north is where the user says', () => {
    // 90: the model's +X points to map north, so +X maps to the map's +N.
    const { a, b } = axisForNorth(90);
    assert.deepEqual({ a, b }, { a: 0, b: 1 });
    const c = solveMapConversion({ ref: { x: 0, y: 0, z: 0 }, target: { e: 0, n: 0, h: 0 }, northDeg: 90, lengthUnitScale: 1 });
    const p = mapPointOf(c, { x: 10, y: 0, z: 0 });
    assert.ok(Math.abs(p.e) < 1e-9 && Math.abs(p.n - 10) < 1e-9);
  });

  it('reads map north off a line drawn in the model', () => {
    assert.equal(northFromLine({ x: 0, y: 0, z: 0 }, { x: 0, y: 5, z: 0 }), 0);
    assert.equal(northFromLine({ x: 1, y: 1, z: 0 }, { x: 6, y: 1, z: 2 }), 90);
    assert.equal(northFromLine({ x: 0, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }), 270);
    assert.equal(northFromLine({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 9 }), null);
  });
});

describe('display', () => {
  it('groups like swisstopo in Switzerland', () => {
    assert.equal(formatMapValue(2755000.123, 2056), '2’755’000.12');
    assert.equal(formatMapValue(373064, 25832, 0), '373 064');
  });
});
