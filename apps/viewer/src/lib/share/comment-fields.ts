/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Pin ⇄ Firestore comment document (`ifc_share_comments/<token>/comments/<pinId>`).
 *
 * The document id is the pin id, so a create is a `setDoc` on a new id (the
 * rules allow anyone with an open link to create) and an edit is a write to
 * an existing id (owner only). `title`/`text` are the two fields the rules
 * check (same rule shape as geoBIM.app's `share_comments`); the rest stays
 * well under the rules' 30-field cap. Documents come from customers, so the
 * reader validates every field instead of trusting the shape.
 */

import type { Annotation } from '@/store/slices/annotationsSlice';
import type { ShareCamera } from './share-api';

export type CommentStatus = 'open' | 'done';

export interface CommentDoc {
  title: string;
  text: string;
  author: string;
  authorId: string;
  authorColor: string;
  /** ISO time of creation (geoBIM.app's comment field). */
  timestamp: string;
  createdAt: number;
  updatedAt: number;
  /** Renderer-frame position; every viewer of a link loads the same files in the same order. */
  position: { x: number; y: number; z: number };
  modelId: string | null;
  entityExpressId: number | null;
  camera: ShareCamera | null;
  status: CommentStatus;
  app: 'ifc-geobim';
}

export interface ParsedComment {
  annotation: Annotation;
  status: CommentStatus;
  camera: ShareCamera | null;
}

const MAX_TITLE = 120;
const MAX_TEXT = 2000;

export function titleFromNote(note: string): string {
  const first = note.split(/\r?\n/, 1)[0].trim();
  return first.length > MAX_TITLE ? `${first.slice(0, MAX_TITLE - 1)}…` : first;
}

export function annotationToCommentDoc(
  a: Annotation,
  opts: { camera: ShareCamera | null; status: CommentStatus; authorFallback: string },
): CommentDoc {
  const text = a.note.slice(0, MAX_TEXT);
  return {
    title: titleFromNote(text),
    text,
    author: (a.authorName || opts.authorFallback).slice(0, 80),
    authorId: (a.authorId ?? '').slice(0, 80),
    authorColor: (a.authorColor ?? '').slice(0, 32),
    timestamp: new Date(a.createdAt).toISOString(),
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
    position: { x: a.position.x, y: a.position.y, z: a.position.z },
    modelId: a.modelId,
    entityExpressId: a.entityExpressId,
    camera: opts.camera,
    status: opts.status,
    app: 'ifc-geobim',
  };
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function vec(v: unknown): { x: number; y: number; z: number } | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const x = num(o.x), y = num(o.y), z = num(o.z);
  return x === null || y === null || z === null ? null : { x, y, z };
}

function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.slice(0, max) : '';
}

/** Firestore document → pin, or null when it is not a usable pin. */
export function commentDocToAnnotation(id: string, data: Record<string, unknown>): ParsedComment | null {
  const position = vec(data.position);
  if (!id || !position) return null;
  const createdAt = num(data.createdAt) ?? (Date.parse(str(data.timestamp, 40)) || Date.now());
  const updatedAt = num(data.updatedAt) ?? createdAt;
  const camPos = vec((data.camera as Record<string, unknown> | null)?.position);
  const camTarget = vec((data.camera as Record<string, unknown> | null)?.target);
  const entity = num(data.entityExpressId);
  const author = str(data.author, 80);
  const annotation: Annotation = {
    id,
    position,
    note: str(data.text, MAX_TEXT) || str(data.title, MAX_TITLE),
    entityExpressId: entity,
    modelId: typeof data.modelId === 'string' ? data.modelId.slice(0, 120) : null,
    createdAt,
    updatedAt,
    authorId: str(data.authorId, 80) || undefined,
    authorName: author || undefined,
    authorColor: str(data.authorColor, 32) || undefined,
    remote: true,
  };
  return {
    annotation,
    status: data.status === 'done' ? 'done' : 'open',
    camera: camPos && camTarget ? { position: camPos, target: camTarget } : null,
  };
}

/** Stable per-link model id, so pins keep pointing at the right model across sessions. */
export function shareModelId(modelSha: string): string {
  return `review-${modelSha.slice(0, 16)}`;
}
