/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Lazy Firebase (Auth + Firestore) for review links.
 *
 * Same Firebase project as geoBIM.app (`publictwin-ad6c7`): the owner signs in
 * with the same email/password account, customer comments live in Firestore
 * under `ifc_share_comments/<token>/comments` (geoBIM.app uses
 * `share_comments`). The SDK is only imported when a review link is opened or
 * the owner opens the review dialog, so it never weighs on a plain viewer load.
 *
 * Config comes from the build env (`apps/viewer/.env.local`); only the API key
 * and app id are required, the rest default to the shared project:
 *
 *   VITE_FIREBASE_API_KEY=…
 *   VITE_FIREBASE_APP_ID=…
 *   VITE_FIREBASE_PROJECT_ID=publictwin-ad6c7        (optional)
 *   VITE_FIREBASE_AUTH_DOMAIN=publictwin-ad6c7.firebaseapp.com   (optional)
 */

import type { FirebaseApp } from 'firebase/app';
import type { Auth } from 'firebase/auth';
import type { Firestore } from 'firebase/firestore';

export const SHARE_COMMENTS_COLLECTION = 'ifc_share_comments';

const DEFAULT_PROJECT = 'publictwin-ad6c7';

function env(name: string): string | undefined {
  const v = (import.meta.env as Record<string, string | undefined>)[name];
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
}

export function firebaseConfig() {
  const projectId = env('VITE_FIREBASE_PROJECT_ID') ?? DEFAULT_PROJECT;
  return {
    apiKey: env('VITE_FIREBASE_API_KEY'),
    appId: env('VITE_FIREBASE_APP_ID'),
    projectId,
    authDomain: env('VITE_FIREBASE_AUTH_DOMAIN') ?? `${projectId}.firebaseapp.com`,
  };
}

/** Whether this build can talk to Firebase at all (review links need it). */
export function isReviewSharingConfigured(): boolean {
  const c = firebaseConfig();
  return Boolean(c.apiKey && c.appId);
}

export interface FirebaseHandles {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  authMod: typeof import('firebase/auth');
  fs: typeof import('firebase/firestore');
}

let handles: Promise<FirebaseHandles> | null = null;

export function getFirebase(): Promise<FirebaseHandles> {
  if (!handles) {
    handles = (async () => {
      const cfg = firebaseConfig();
      if (!cfg.apiKey || !cfg.appId) {
        throw new Error('Review links are not configured (VITE_FIREBASE_API_KEY / VITE_FIREBASE_APP_ID missing).');
      }
      const [appMod, authMod, fs] = await Promise.all([
        import('firebase/app'),
        import('firebase/auth'),
        import('firebase/firestore'),
      ]);
      const app = appMod.initializeApp({
        apiKey: cfg.apiKey,
        appId: cfg.appId,
        projectId: cfg.projectId,
        authDomain: cfg.authDomain,
      }, 'ifc-geobim-review');
      const auth = authMod.getAuth(app);
      const db = fs.getFirestore(app);
      return { app, auth, db, authMod, fs };
    })();
    // A failed init (missing config, offline chunk load) may be retried later.
    handles.catch(() => { handles = null; });
  }
  return handles;
}

/** Resolves once Firebase has restored any persisted sign-in. */
export async function currentUser() {
  const { auth } = await getFirebase();
  await auth.authStateReady();
  return auth.currentUser;
}
