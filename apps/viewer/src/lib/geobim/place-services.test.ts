/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Place search order: the hit that names what was searched comes first, swisstopo's fuzzy ones after it. */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import { rankPlaces, type PlaceHit } from './place-services';

const hit = (label: string, source: PlaceHit['source']): PlaceHit => ({ lat: 0, lon: 0, label, source });

describe('place search order', () => {
  it('puts the hit naming every searched word first', () => {
    const ranked = rankPlaces('Marienplatz München', [
      hit('Deisswil bei Münchenbuchsee (BE)', 'swisstopo'),
      hit('Münchenbuchsee (BE)', 'swisstopo'),
      hit('Marienplatz, Kreuzviertel, Altstadt-Lehel, München, Bayern, 80331, Deutschland', 'osm'),
    ]);
    assert.equal(ranked[0].source, 'osm');
  });

  it('keeps swisstopo first when both name the place', () => {
    const ranked = rankPlaces('Valens', [hit('Valens (SG) - Pfäfers', 'swisstopo'), hit('Valens, Pfäfers, Sankt Gallen, Schweiz', 'osm')]);
    assert.equal(ranked[0].source, 'swisstopo');
  });
});
