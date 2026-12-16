/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * geoBIM.app upload client: links and slugs must match what geoBIM.app and
 * the plugins use, and the remembered slug (replace = same link) must be
 * per server and model, and never hand back something the server rejects.
 */

import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert';
import {
  isFinished, isValidSlug, loadPluginToken, loadServerId, modelUrl, rememberSlug, rememberedSlug,
  savePluginToken, saveServerId, serverUrl, slugKey,
} from './geobim-api';

class MemoryStorage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  clear() { this.m.clear(); }
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  removeItem(k: string) { this.m.delete(k); }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
}

beforeEach(() => {
  (globalThis as { localStorage?: Storage }).localStorage = new MemoryStorage() as unknown as Storage;
});

describe('geoBIM.app links', () => {
  it('opens a model the way the plugin does', () => {
    assert.equal(modelUrl('https://viewer.geobim.app', 'bruecke_nord_tiled'), 'https://viewer.geobim.app/?model=bruecke_nord_tiled');
    assert.equal(modelUrl('https://beta.geobim.app/', 'a_b'), 'https://beta.geobim.app/?model=a_b');
  });

  it('knows the live and the test server, live by default', () => {
    assert.equal(serverUrl('live'), 'https://viewer.geobim.app');
    assert.equal(serverUrl('beta'), 'https://beta.geobim.app');
    assert.equal(loadServerId(), 'live');
    saveServerId('beta');
    assert.equal(loadServerId(), 'beta');
    localStorage.setItem('ifc-geobim:geobim-server', 'evil.example');
    assert.equal(loadServerId(), 'live');
  });

  it('accepts only slugs the server accepts', () => {
    assert.ok(isValidSlug('bruecke_nord_tiled_2'));
    assert.ok(!isValidSlug(''));
    assert.ok(!isValidSlug('Bruecke'));
    assert.ok(!isValidSlug('../model'));
    assert.ok(!isValidSlug('a b'));
  });

  it('treats done and error as finished, queued and converting not', () => {
    assert.ok(isFinished({ status: 'done' }));
    assert.ok(isFinished({ status: 'error', message: 'x' }));
    assert.ok(!isFinished({ status: 'queued' }));
    assert.ok(!isFinished({ status: 'converting' }));
  });
});

describe('remembered upload per model', () => {
  it('is kept per server and model name, case-insensitive on the name', () => {
    rememberSlug('https://viewer.geobim.app', 'Bruecke.ifc', 'bruecke_tiled');
    assert.equal(rememberedSlug('https://viewer.geobim.app', 'bruecke.IFC'), 'bruecke_tiled');
    assert.equal(rememberedSlug('https://beta.geobim.app', 'Bruecke.ifc'), '');
    assert.equal(rememberedSlug('https://viewer.geobim.app', 'Other.ifc'), '');
    assert.equal(slugKey('https://viewer.geobim.app', ' Bruecke.ifc '), 'https://viewer.geobim.app|bruecke.ifc');
  });

  it('never stores or returns an invalid slug', () => {
    rememberSlug('https://viewer.geobim.app', 'A.ifc', '../x');
    assert.equal(rememberedSlug('https://viewer.geobim.app', 'A.ifc'), '');
    localStorage.setItem('ifc-geobim:geobim-upload-slugs', JSON.stringify({ [slugKey('https://viewer.geobim.app', 'B.ifc')]: 'Bad Slug' }));
    assert.equal(rememberedSlug('https://viewer.geobim.app', 'B.ifc'), '');
    localStorage.setItem('ifc-geobim:geobim-upload-slugs', '{broken');
    assert.equal(rememberedSlug('https://viewer.geobim.app', 'B.ifc'), '');
  });
});

describe('plugin token', () => {
  it('is remembered and forgotten', () => {
    assert.equal(loadPluginToken(), '');
    savePluginToken('gbp_abc');
    assert.equal(loadPluginToken(), 'gbp_abc');
    savePluginToken('');
    assert.equal(loadPluginToken(), '');
  });
});
