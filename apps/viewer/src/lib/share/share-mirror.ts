/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Hook point between the annotations slice and an open review link.
 *
 * While a review link (`?share=<token>`) is open, every local pin create /
 * edit / delete is handed to the registered mirror, which writes it to
 * Firestore (see `share-session.ts`). The slice calls this imperatively — the
 * same way it calls the collab mirror — so only genuine local edits go out;
 * pins arriving from Firestore go through `upsertRemoteAnnotation`, which
 * never mirrors.
 *
 * Kept as a tiny module registry (not slice state) so the slice stays free of
 * any Firebase import and the share code stays lazily loaded.
 */

import type { Annotation } from '@/store/slices/annotationsSlice';

export interface ShareAnnotationMirror {
  upsert(annotation: Annotation): void;
  remove(id: string): void;
}

let mirror: ShareAnnotationMirror | null = null;

export function setShareAnnotationMirror(next: ShareAnnotationMirror | null): void {
  mirror = next;
}

export function getShareAnnotationMirror(): ShareAnnotationMirror | null {
  return mirror;
}
