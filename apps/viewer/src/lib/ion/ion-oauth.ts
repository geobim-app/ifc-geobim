/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * "Sign in with Cesium ion" for the ion upload (ifc.geobim.app), the browser
 * counterpart of the geoBIM Rhino/Revit plugins' sign-in (geobim-rhino
 * `GeoBim.Core/IonOAuth.cs`): OAuth 2 authorization code with PKCE, see
 * https://cesium.com/learn/ion/ion-oauth2/.
 *
 * The popup goes to ion, ion sends it back to `/oauth/ion/callback.html`,
 * which hands the URL over a BroadcastChannel (`@ifc-lite/oauth-pkce`, as the
 * other sign-ins do: a popup's opener is not usable across the redirect).
 * The code is exchanged at api.cesium.com (CORS allows it) with a JSON body,
 * as the plugin does.
 *
 * The access token is kept for this browser tab only (sessionStorage), not
 * across sessions: upstream deliberately never stores an ion token.
 *
 * The client id belongs to the ion OAuth app registered for ifc.geobim.app
 * (redirect URI https://ifc.geobim.app/oauth/ion/callback.html); the plugin
 * has its own (loopback redirect). Override with VITE_CESIUM_ION_OAUTH_CLIENT_ID.
 */

export const ION_AUTHORIZE_URL = 'https://ion.cesium.com/oauth';
export const ION_TOKEN_URL = 'https://api.cesium.com/oauth/token';
export const ION_UPLOAD_SCOPES = ['assets:list', 'assets:read', 'assets:write'] as const;
export const ION_CALLBACK_PATH = '/oauth/ion/callback.html';

const DEFAULT_CLIENT_ID = '2563';
const SESSION_KEY = 'ifc-geobim:ion-oauth-token';
const SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000;
/** Treat a token as gone this long before ion says it expires. */
const EXPIRY_MARGIN_MS = 60 * 1000;

export function ionOAuthClientId(): string {
  const v = (import.meta.env as Record<string, string | undefined>)?.VITE_CESIUM_ION_OAUTH_CLIENT_ID;
  return typeof v === 'string' && v.trim() ? v.trim() : DEFAULT_CLIENT_ID;
}

export function ionRedirectUri(origin: string): string {
  return `${origin}${ION_CALLBACK_PATH}`;
}

export interface IonSessionToken {
  accessToken: string;
  /** Epoch ms */
  expiresAt: number;
}

/** The token endpoint's answer → token, or an Error with ion's reason. */
export function parseIonTokenResponse(status: number, text: string, now: number): IonSessionToken {
  let body: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(text || '{}') as unknown;
    if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
  } catch { /* not JSON */ }
  const str = (k: string) => (typeof body[k] === 'string' ? (body[k] as string) : undefined);
  const access = str('access_token');
  if (status < 200 || status >= 300 || !access) {
    const why = str('error_description') ?? str('message') ?? str('error') ?? `HTTP ${status}`;
    throw new Error(`Cesium ion refused the sign-in: ${why.slice(0, 200)}`);
  }
  const expiresIn = Number(body.expires_in);
  // ion issues about 30 days; without a number, assume that.
  const seconds = Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 30 * 86400;
  return { accessToken: access, expiresAt: now + seconds * 1000 };
}

function session(): Storage | null {
  try { return typeof sessionStorage === 'undefined' ? null : sessionStorage; } catch { return null; }
}

export function loadSessionIonToken(now = Date.now()): IonSessionToken | null {
  try {
    const v = JSON.parse(session()?.getItem(SESSION_KEY) ?? 'null') as IonSessionToken | null;
    if (!v || typeof v.accessToken !== 'string' || typeof v.expiresAt !== 'number') return null;
    if (v.expiresAt - EXPIRY_MARGIN_MS <= now) { session()?.removeItem(SESSION_KEY); return null; }
    return v;
  } catch {
    return null;
  }
}

export function saveSessionIonToken(t: IonSessionToken): void {
  session()?.setItem(SESSION_KEY, JSON.stringify(t));
}

export function clearSessionIonToken(): void {
  session()?.removeItem(SESSION_KEY);
}

/**
 * Run the sign-in in `popup` (opened by the caller inside the click handler,
 * or popup blockers eat it). Resolves with the token, also saved for the tab.
 */
export async function signInWithIon(popup: Window, signal?: AbortSignal): Promise<IonSessionToken> {
  const { createAuthorizationRequest, parseAuthorizationCallback, waitForOAuthCallback } = await import('@ifc-lite/oauth-pkce');
  const origin = window.location.origin;
  const redirectUri = ionRedirectUri(origin);
  const clientId = ionOAuthClientId();
  const request = await createAuthorizationRequest({
    authorizationEndpoint: ION_AUTHORIZE_URL,
    clientId,
    redirectUri,
    scope: ION_UPLOAD_SCOPES.join(' '),
  });
  const callback = waitForOAuthCallback({
    signal,
    expectedState: request.state,
    timeoutMs: SIGN_IN_TIMEOUT_MS,
    timeoutMessage: 'Cesium ion sign-in timed out. Try again.',
  });
  popup.location.href = request.url;
  const callbackUrl = await callback;
  const { code } = parseAuthorizationCallback(callbackUrl, { expectedRedirectOrigin: origin, expectedState: request.state });
  const res = await fetch(ION_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      grant_type: 'authorization_code', client_id: clientId, code, redirect_uri: redirectUri, code_verifier: request.codeVerifier,
    }),
    signal,
  });
  const token = parseIonTokenResponse(res.status, await res.text(), Date.now());
  saveSessionIonToken(token);
  return token;
}
