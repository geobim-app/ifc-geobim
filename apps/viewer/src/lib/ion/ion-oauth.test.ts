/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Cesium ion sign-in for the upload: the token answer must yield a usable
 * token or ion's own reason, and the tab-only token must vanish before it
 * expires rather than fail an upload halfway.
 */

import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert';
import {
  ION_UPLOAD_SCOPES, clearSessionIonToken, ionOAuthClientId, ionRedirectUri, loadSessionIonToken,
  parseIonTokenResponse, saveSessionIonToken,
} from './ion-oauth';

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
  (globalThis as { sessionStorage?: Storage }).sessionStorage = new MemoryStorage() as unknown as Storage;
});

describe('ion OAuth app', () => {
  it('uses the ifc.geobim.app client and its registered redirect', () => {
    assert.equal(ionOAuthClientId(), '2563');
    assert.equal(ionRedirectUri('https://ifc.geobim.app'), 'https://ifc.geobim.app/oauth/ion/callback.html');
  });

  it('asks for what the upload needs, as the plugin does', () => {
    assert.deepEqual([...ION_UPLOAD_SCOPES], ['assets:list', 'assets:read', 'assets:write']);
  });
});

describe('token answer', () => {
  it('reads the access token and its lifetime', () => {
    const t = parseIonTokenResponse(200, JSON.stringify({ access_token: 'eyJ.a.b', expires_in: 3600, token_type: 'bearer' }), 1_000);
    assert.deepEqual(t, { accessToken: 'eyJ.a.b', expiresAt: 1_000 + 3_600_000 });
  });

  it('assumes ion\'s 30 days when the lifetime is missing', () => {
    const t = parseIonTokenResponse(200, JSON.stringify({ access_token: 'x' }), 0);
    assert.equal(t.expiresAt, 30 * 86400 * 1000);
  });

  it('reports ion\'s reason on refusal', () => {
    assert.throws(() => parseIonTokenResponse(400, JSON.stringify({ error: 'invalid_grant', error_description: 'Invalid redirect_uri' }), 0),
      /Cesium ion refused the sign-in: Invalid redirect_uri/);
    assert.throws(() => parseIonTokenResponse(500, '<html>oops</html>', 0), /HTTP 500/);
    assert.throws(() => parseIonTokenResponse(200, '{}', 0), /HTTP 200/);
  });
});

describe('token for this tab', () => {
  it('is kept until shortly before it expires', () => {
    saveSessionIonToken({ accessToken: 'a', expiresAt: 10 * 60_000 });
    assert.equal(loadSessionIonToken(0)?.accessToken, 'a');
    assert.equal(loadSessionIonToken(9 * 60_000 + 1), null, 'within the last minute it counts as gone');
    assert.equal(loadSessionIonToken(0), null, 'and is removed');
  });

  it('can be cleared and ignores garbage', () => {
    saveSessionIonToken({ accessToken: 'a', expiresAt: Number.MAX_SAFE_INTEGER });
    clearSessionIonToken();
    assert.equal(loadSessionIonToken(), null);
    sessionStorage.setItem('ifc-geobim:ion-oauth-token', '{bad');
    assert.equal(loadSessionIonToken(), null);
    sessionStorage.setItem('ifc-geobim:ion-oauth-token', JSON.stringify({ accessToken: 1 }));
    assert.equal(loadSessionIonToken(), null);
  });
});
