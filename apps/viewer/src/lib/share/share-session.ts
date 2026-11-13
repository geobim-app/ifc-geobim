/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Review link session (`/s/<token>` → `/?share=<token>`), modelled on
 * geoBIM.app's share-view.js + share-comments-host.js:
 *
 *   share-get.php ─▶ models (same-origin, cookie-gated) ─▶ addModel() in order
 *   Firestore ifc_share_comments/<token>/comments ─onSnapshot─▶ pins (remote)
 *   local pin create/edit/delete ─▶ share-mirror ─▶ setDoc / deleteDoc
 *
 * Guests (no sign-in) may only create; the owner (signed in with the
 * geoBIM.app account) may also edit, set status and delete — enforced by the
 * Firestore rules, mirrored in the UI. Both sides see changes live.
 */

import { useViewerStore } from '@/store';
import { setAnnotationPersistenceSuspended, type Annotation } from '@/store/slices/annotationsSlice';
import { getGlobalRenderer } from '@/hooks/useBCF';
import { getFirebase, SHARE_COMMENTS_COLLECTION } from './firebase';
import { openShare, ShareApiError, type ShareCamera } from './share-api';
import { setShareAnnotationMirror } from './share-mirror';
import { useShareStore, type CommentMeta } from './share-store';
import {
  annotationToCommentDoc,
  commentDocToAnnotation,
  shareModelId,
  type CommentStatus,
} from './comment-fields';

type AddModel = (file: File, options?: { name?: string; modelId?: string }) => Promise<string | null>;

let unsubscribe: (() => void) | null = null;
/** Last state Firestore confirmed, per pin — used to undo a refused edit. */
const confirmed = new Map<string, Annotation>();

function setShare(patch: Partial<ReturnType<typeof useShareStore.getState>>) {
  useShareStore.setState(patch);
}

export function currentCamera(): ShareCamera | null {
  const camera = getGlobalRenderer()?.getCamera();
  if (!camera) return null;
  const p = camera.getPosition();
  const t = camera.getTarget();
  return { position: { x: p.x, y: p.y, z: p.z }, target: { x: t.x, y: t.y, z: t.z } };
}

export function flyTo(camera: ShareCamera): void {
  getGlobalRenderer()?.getCamera().animateTo(camera.position, camera.target, 400);
}

/** Fly to a comment: its saved view, else keep the current offset and aim at the pin. */
export function zoomToComment(id: string): void {
  const state = useViewerStore.getState();
  const pin = state.annotations.get(id);
  if (!pin) return;
  const saved = useShareStore.getState().meta.get(id)?.camera;
  if (saved) {
    flyTo(saved);
  } else {
    const cam = currentCamera();
    if (cam) {
      const dx = cam.position.x - cam.target.x, dy = cam.position.y - cam.target.y, dz = cam.position.z - cam.target.z;
      flyTo({ target: pin.position, position: { x: pin.position.x + dx, y: pin.position.y + dy, z: pin.position.z + dz } });
    }
  }
  state.selectAnnotation(id);
}

function setMeta(id: string, meta: CommentMeta | null) {
  const next = new Map(useShareStore.getState().meta);
  if (meta) next.set(id, meta); else next.delete(id);
  setShare({ meta: next });
}

function restoreConfirmed(id: string) {
  const store = useViewerStore.getState();
  const prev = confirmed.get(id);
  if (prev) store.upsertRemoteAnnotation(prev);
  else store.removeRemoteAnnotation(id);
}

function refused(err: unknown, what: string) {
  // eslint-disable-next-line no-console
  console.warn(`[review] ${what} refused:`, err);
  const code = (err as { code?: string } | null)?.code;
  setShare({
    writeError: code === 'permission-denied'
      ? (useShareStore.getState().role === 'owner'
        ? 'Firestore refused the change — is this account the owner, and is the link still open?'
        : 'This review link no longer accepts comments.')
      : `Could not save the comment (${code ?? 'network'}).`,
  });
}

async function attachComments(token: string) {
  const { db, fs, auth } = await getFirebase();
  await auth.authStateReady();
  setShare({ role: auth.currentUser ? 'owner' : 'guest' });

  const col = fs.collection(db, SHARE_COMMENTS_COLLECTION, token, 'comments');
  unsubscribe = fs.onSnapshot(col, (snap) => {
    const store = useViewerStore.getState();
    for (const change of snap.docChanges()) {
      const id = change.doc.id;
      if (change.type === 'removed') {
        confirmed.delete(id);
        setMeta(id, null);
        store.removeRemoteAnnotation(id);
        continue;
      }
      const parsed = commentDocToAnnotation(id, change.doc.data() as Record<string, unknown>);
      if (!parsed) continue;
      confirmed.set(id, parsed.annotation);
      setMeta(id, { status: parsed.status, camera: parsed.camera });
      store.upsertRemoteAnnotation(parsed.annotation);
    }
  }, (err) => {
    // eslint-disable-next-line no-console
    console.error('[review] comment subscription failed:', err);
    setShare({ error: 'Comments could not be loaded.' });
  });

  setShareAnnotationMirror({
    upsert(a) {
      const share = useShareStore.getState();
      const isNew = !confirmed.has(a.id);
      if (!isNew && share.role !== 'owner') {
        restoreConfirmed(a.id);
        setShare({ writeError: 'Only the model owner can edit comments.' });
        return;
      }
      const author = share.authorName || a.authorName || 'Guest';
      const pin: Annotation = isNew ? { ...a, authorName: author, remote: true } : a;
      if (isNew) useViewerStore.getState().upsertRemoteAnnotation(pin);
      const meta = share.meta.get(a.id);
      const camera = isNew ? currentCamera() : meta?.camera ?? null;
      const doc = annotationToCommentDoc(pin, { camera, status: meta?.status ?? 'open', authorFallback: author });
      if (isNew) setMeta(a.id, { status: 'open', camera });
      fs.setDoc(fs.doc(col, a.id), doc).catch((err) => {
        refused(err, isNew ? 'create' : 'edit');
        restoreConfirmed(a.id);
        if (isNew) setMeta(a.id, null);
      });
    },
    remove(id) {
      if (useShareStore.getState().role !== 'owner') {
        restoreConfirmed(id);
        setShare({ writeError: 'Only the model owner can delete comments.' });
        return;
      }
      fs.deleteDoc(fs.doc(col, id)).catch((err) => {
        refused(err, 'delete');
        restoreConfirmed(id);
      });
    },
  });
}

/** Owner only: mark a comment done / open again. */
export async function setCommentStatus(id: string, status: CommentStatus): Promise<void> {
  const token = useShareStore.getState().token;
  if (!token) return;
  const { db, fs } = await getFirebase();
  const meta = useShareStore.getState().meta.get(id);
  setMeta(id, { camera: meta?.camera ?? null, status });
  try {
    await fs.updateDoc(fs.doc(db, SHARE_COMMENTS_COLLECTION, token, 'comments', id), { status });
  } catch (err) {
    refused(err, 'status');
    setMeta(id, { camera: meta?.camera ?? null, status: meta?.status ?? 'open' });
  }
}

/**
 * Open a review link: fetch the record, load its models in order, then show
 * and sync the comments. Never throws — failures end in phase 'gone'/'error'.
 */
export async function openReviewLink(token: string, addModel: AddModel): Promise<void> {
  if (useShareStore.getState().token) return;
  setShare({ token, phase: 'opening', error: null });
  // The link's pins replace this browser's solo pins for the session, and
  // solo pins on disk must not be overwritten while it is open.
  setAnnotationPersistenceSuspended(true);
  useViewerStore.setState({ annotations: new Map(), selectedAnnotationId: null, draft: null });

  let share;
  try {
    share = await openShare(token);
  } catch (err) {
    if (err instanceof ShareApiError && (err.status === 404 || err.status === 410)) {
      setShare({
        phase: 'gone',
        error: err.status === 404 ? 'This review link does not exist.'
          : err.message === 'expired' ? 'This review link has expired.' : 'This review link has been withdrawn.',
      });
    } else {
      setShare({ phase: 'error', error: `The review link could not be opened (${(err as Error).message}).` });
    }
    return;
  }
  setShare({ label: share.label, expiresAt: share.expiresAt, phase: 'loading-models' });

  // Comments can start syncing while the models load; pins render once their model is there.
  attachComments(token).catch((err) => {
    // eslint-disable-next-line no-console
    console.error('[review] Firebase unavailable:', err);
    setShare({ error: 'Comments are unavailable right now (Firebase could not be loaded).' });
  });

  try {
    // Sequential on purpose: request order decides the federation's RTC anchor,
    // and every viewer of the link must end up in the same frame as the pins.
    for (const m of share.models) {
      const res = await fetch(m.url, { credentials: 'same-origin' });
      if (!res.ok) throw new Error(`${m.name}: ${res.status} ${res.statusText}`);
      const blob = await res.blob();
      const file = new File([blob], m.name, { type: 'application/x-step' });
      await addModel(file, { name: m.name, modelId: shareModelId(m.id) });
    }
  } catch (err) {
    setShare({ phase: 'error', error: `The model could not be loaded (${(err as Error).message}).` });
    return;
  }
  setShare({ phase: 'ready' });
  if (share.camera) {
    const cam = share.camera;
    // Let the load's own fit-to-view finish first.
    window.setTimeout(() => flyTo(cam), 600);
  }
}

/** Test/teardown helper. */
export function closeReviewLink(): void {
  unsubscribe?.();
  unsubscribe = null;
  confirmed.clear();
  setShareAnnotationMirror(null);
  setAnnotationPersistenceSuspended(false);
  useShareStore.setState({ token: null, phase: 'idle', meta: new Map(), error: null, writeError: null });
}
