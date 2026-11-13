/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * State of the open review link (`?share=<token>`), kept in its own small
 * store so the main viewer store stays untouched. The pins themselves live in
 * the annotations slice; this holds what the slice has no field for (status,
 * saved camera) plus the link's lifecycle.
 */

import { create } from 'zustand';
import type { CommentStatus } from './comment-fields';
import type { ShareCamera } from './share-api';

export type ShareRole = 'guest' | 'owner';

export type SharePhase =
  | 'idle'
  | 'opening'
  | 'loading-models'
  | 'ready'
  | 'gone'      // revoked or expired
  | 'error';

export interface CommentMeta {
  status: CommentStatus;
  camera: ShareCamera | null;
}

const AUTHOR_KEY = 'ifc-geobim.share.author';

function loadAuthor(): string {
  try {
    return localStorage.getItem(AUTHOR_KEY) ?? '';
  } catch {
    return '';
  }
}

export interface ShareStoreState {
  token: string | null;
  role: ShareRole;
  phase: SharePhase;
  label: string;
  expiresAt: string | null;
  error: string | null;
  /** Comment metadata by pin id. */
  meta: Map<string, CommentMeta>;
  /** Name the customer signs comments with (remembered per browser). */
  authorName: string;
  /** Set by the guest banner while it asks for a name before the first pin. */
  namePromptOpen: boolean;
  /** Last write that Firestore refused (rules) — shown, then cleared. */
  writeError: string | null;

  setAuthorName: (name: string) => void;
  setNamePromptOpen: (open: boolean) => void;
}

export const useShareStore = create<ShareStoreState>((set) => ({
  token: null,
  role: 'guest',
  phase: 'idle',
  label: '',
  expiresAt: null,
  error: null,
  meta: new Map(),
  authorName: loadAuthor(),
  namePromptOpen: false,
  writeError: null,

  setAuthorName: (name) => {
    const clean = name.trim().slice(0, 80);
    try { localStorage.setItem(AUTHOR_KEY, clean); } catch { /* private mode */ }
    set({ authorName: clean });
  },
  setNamePromptOpen: (open) => set({ namePromptOpen: open }),
}));

/** Whether a review link is open in this tab. */
export function isShareSessionActive(): boolean {
  return useShareStore.getState().token !== null;
}
