/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Upload to geoBIM.app the way the Rhino/Revit plugins do (geobim-rhino
 * `GeoBim.Core/GeoBimClient.cs`), from the browser:
 *
 *   api/plugin-whoami.php       test connection (what the server accepts)
 *   api/pointcloud-upload.php   multipart upload, optional `replace=<slug>`
 *   api/pointcloud-status.php   conversion status of the returned job
 *
 * Auth is `Authorization: Bearer <credential>`: a plugin token (`gbp_…`,
 * created on geoBIM.app) or a Firebase ID token of the geoBIM.app account
 * (owner or member). The server allows any origin (Apache), and answers the
 * preflight before its sign-in check (geobim `api/_owner_auth.php`).
 */

export const GEOBIM_SERVERS = [
  { id: 'live', label: 'viewer.geobim.app', url: 'https://viewer.geobim.app' },
  { id: 'beta', label: 'beta.geobim.app (test)', url: 'https://beta.geobim.app' },
] as const;

export type GeoBimServerId = (typeof GEOBIM_SERVERS)[number]['id'];

export function serverUrl(id: GeoBimServerId): string {
  return (GEOBIM_SERVERS.find((s) => s.id === id) ?? GEOBIM_SERVERS[0]).url;
}

/** Where geoBIM.app opens an uploaded model (same as the plugin's ModelUrl). */
export function modelUrl(server: string, slug: string): string {
  return `${server.replace(/\/+$/, '')}/?model=${encodeURIComponent(slug)}`;
}

/** Slugs are `[a-z0-9_]+` on the server; anything else cannot be replaced. */
export function isValidSlug(slug: string): boolean {
  return /^[a-z0-9_]+$/.test(slug);
}

export class GeoBimApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function errorFrom(status: number, text: string): GeoBimApiError {
  let msg: string | undefined;
  try { msg = (JSON.parse(text) as { error?: string }).error; } catch { /* Apache error page */ }
  if (!msg) {
    msg = status === 0 ? 'No answer from the server (offline, blocked, or the server refused the browser request)'
      : `HTTP ${status}`;
  }
  return new GeoBimApiError(msg, status);
}

async function getJson<T>(server: string, path: string, credential: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${server}/${path}`, { headers: { Authorization: `Bearer ${credential}` }, credentials: 'omit' });
  } catch {
    throw errorFrom(0, '');
  }
  const text = await res.text();
  if (!res.ok) throw errorFrom(res.status, text);
  try { return JSON.parse(text) as T; } catch { throw new GeoBimApiError('Unexpected answer from the server', res.status); }
}

export interface WhoAmI {
  ok: boolean;
  via?: string;
  label?: string | null;
  formats?: string[];
  maxUploadBytes?: number;
  replace?: boolean;
}

export function whoAmI(server: string, credential: string): Promise<WhoAmI> {
  return getJson<WhoAmI>(server, 'api/plugin-whoami.php', credential);
}

export interface UploadResult {
  jobId: string;
  slug: string;
  replaced: boolean;
  /** Set when the server finished at once (GLB); IFC is converted afterwards. */
  status?: string;
}

/**
 * POST the file. XHR rather than fetch: fetch has no upload progress.
 * Resolves with the job to poll; rejects with GeoBimApiError.
 */
export function uploadModel(opts: {
  server: string;
  credential: string;
  bytes: Uint8Array;
  fileName: string;
  name: string;
  replaceSlug?: string;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}): Promise<UploadResult> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append('file', new Blob([opts.bytes as BlobPart], { type: 'application/octet-stream' }), opts.fileName);
    form.append('name', opts.name);
    if (opts.replaceSlug) form.append('replace', opts.replaceSlug);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${opts.server}/api/pointcloud-upload.php`);
    xhr.setRequestHeader('Authorization', `Bearer ${opts.credential}`);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) opts.onProgress?.(e.loaded / e.total); };
    xhr.onerror = () => reject(errorFrom(0, ''));
    xhr.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'));
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) { reject(errorFrom(xhr.status, xhr.responseText)); return; }
      try {
        const json = JSON.parse(xhr.responseText) as { jobId?: string; slug?: string; replace?: boolean; status?: string };
        if (!json.jobId || !json.slug) throw new Error('missing jobId/slug');
        resolve({ jobId: json.jobId, slug: json.slug, replaced: json.replace === true, status: json.status });
      } catch {
        reject(new GeoBimApiError('Unexpected answer from the server', xhr.status));
      }
    };
    if (opts.signal) {
      if (opts.signal.aborted) { reject(new DOMException('Upload cancelled', 'AbortError')); return; }
      opts.signal.addEventListener('abort', () => xhr.abort(), { once: true });
    }
    xhr.send(form);
  });
}

export interface JobStatus {
  status: 'queued' | 'converting' | 'done' | 'error' | string;
  message?: string;
  warning?: string;
}

export function jobStatus(server: string, credential: string, jobId: string): Promise<JobStatus> {
  return getJson<JobStatus>(server, `api/pointcloud-status.php?job=${encodeURIComponent(jobId)}`, credential);
}

export function isFinished(s: JobStatus): boolean {
  return s.status === 'done' || s.status === 'error';
}

// ── Settings kept in this browser ─────────────────────────────────────

const TOKEN_KEY = 'ifc-geobim:geobim-plugin-token';
const SERVER_KEY = 'ifc-geobim:geobim-server';
const SLUGS_KEY = 'ifc-geobim:geobim-upload-slugs';

function storage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}

export function loadPluginToken(): string {
  return storage()?.getItem(TOKEN_KEY) ?? '';
}

/** Empty string forgets the token. */
export function savePluginToken(token: string): void {
  const s = storage();
  if (!s) return;
  if (token) s.setItem(TOKEN_KEY, token); else s.removeItem(TOKEN_KEY);
}

export function loadServerId(): GeoBimServerId {
  const v = storage()?.getItem(SERVER_KEY);
  return GEOBIM_SERVERS.some((s) => s.id === v) ? (v as GeoBimServerId) : 'live';
}

export function saveServerId(id: GeoBimServerId): void {
  storage()?.setItem(SERVER_KEY, id);
}

/** Key for "this model was uploaded as <slug>", like the plugin's per-document memory. */
export function slugKey(server: string, modelName: string): string {
  return `${server}|${modelName.trim().toLowerCase()}`;
}

function readSlugs(): Record<string, string> {
  try {
    const v = JSON.parse(storage()?.getItem(SLUGS_KEY) ?? '{}') as unknown;
    return v && typeof v === 'object' ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function rememberedSlug(server: string, modelName: string): string {
  const v = readSlugs()[slugKey(server, modelName)];
  return typeof v === 'string' && isValidSlug(v) ? v : '';
}

export function rememberSlug(server: string, modelName: string, slug: string): void {
  const s = storage();
  if (!s || !isValidSlug(slug)) return;
  s.setItem(SLUGS_KEY, JSON.stringify({ ...readSlugs(), [slugKey(server, modelName)]: slug }));
}
