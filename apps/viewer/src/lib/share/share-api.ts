/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Client for the review-link PHP endpoints (`deploy/hetzner/api/*.php`),
 * served same-origin under `/api/` on ifc.geobim.app.
 */

export interface ShareCamera {
  position: { x: number; y: number; z: number };
  target: { x: number; y: number; z: number };
}

export interface ShareModelRef {
  id: string;
  name: string;
  url: string;
}

export interface OpenedShare {
  label: string;
  expiresAt: string | null;
  models: ShareModelRef[];
  camera: ShareCamera | null;
}

export type ShareState = 'active' | 'expired' | 'revoked';

export interface ShareInfo {
  token: string;
  path: string;
  label: string;
  createdAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  state: ShareState;
  models: { id: string; name: string }[];
}

export class ShareApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

const API = '/api';

async function call<T>(path: string, init: RequestInit = {}, idToken?: string): Promise<T> {
  const headers = new Headers(init.headers);
  if (idToken) headers.set('Authorization', `Bearer ${idToken}`);
  const res = await fetch(`${API}/${path}`, { ...init, headers, credentials: 'same-origin' });
  const text = await res.text();
  let body: unknown = null;
  try { body = text ? JSON.parse(text) : null; } catch { /* non-JSON (e.g. Apache error page) */ }
  if (!res.ok) {
    const msg = (body as { error?: string } | null)?.error ?? `${res.status} ${res.statusText}`;
    throw new ShareApiError(msg, res.status);
  }
  return body as T;
}

/** Open a link (public). 404 unknown, 410 revoked/expired. Sets the model cookie. */
export function openShare(token: string): Promise<OpenedShare> {
  return call<OpenedShare>(`share-get.php?token=${encodeURIComponent(token)}`);
}

export function listShares(idToken: string): Promise<ShareInfo[]> {
  return call<ShareInfo[]>('share-list.php', {}, idToken);
}

export function createShare(
  idToken: string,
  body: { models: { id: string; name: string }[]; label?: string; expiresAt?: string | null; camera?: ShareCamera | null },
): Promise<{ token: string; path: string; share: ShareInfo }> {
  return call('share-create.php', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, idToken);
}

export function revokeShare(idToken: string, token: string): Promise<{ token: string; revokedAt: string }> {
  return call('share-revoke.php', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  }, idToken);
}

// ── Model upload (content-addressed, chunked, resumable) ──────────────

const CHUNK = 8 * 1024 * 1024;

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Upload IFC bytes; returns the model id (SHA-256). Skips the transfer when
 * the server already has the file, resumes a partial upload.
 */
export async function uploadModel(
  idToken: string,
  bytes: Uint8Array,
  name: string,
  onProgress?: (fraction: number) => void,
): Promise<string> {
  const id = await sha256Hex(bytes);
  const q = `model-upload.php?id=${id}`;
  const status = await call<{ exists: boolean; received: number }>(q, {}, idToken);
  if (!status.exists) {
    let offset = status.received;
    while (offset < bytes.byteLength) {
      const end = Math.min(offset + CHUNK, bytes.byteLength);
      try {
        const r = await call<{ received: number }>(`${q}&offset=${offset}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: bytes.subarray(offset, end) as BodyInit,
        }, idToken);
        offset = r.received;
      } catch (err) {
        // 409: the server has a different length (parallel/previous attempt) — resync.
        if (err instanceof ShareApiError && err.status === 409) {
          offset = (await call<{ received: number }>(q, {}, idToken)).received;
          continue;
        }
        throw err;
      }
      onProgress?.(offset / bytes.byteLength);
    }
  }
  await call(`${q}&action=finish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  }, idToken);
  onProgress?.(1);
  return id;
}
