/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Pin ⇄ Firestore comment mapping for review links. The documents are
 * written by customers without an account, so the reader must reject or
 * clamp anything malformed instead of trusting the shape, and the writer must
 * always produce the `title`/`text` strings the Firestore rules check.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import type { Annotation } from '@/store/slices/annotationsSlice';
import { annotationToCommentDoc, commentDocToAnnotation, shareModelId, titleFromNote } from './comment-fields';

const pin: Annotation = {
  id: 'ann_1',
  position: { x: 1.5, y: -2, z: 3 },
  note: 'Railing height?\nPlease check against the plan.',
  entityExpressId: 42,
  modelId: 'review-abc',
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_100_000,
  authorName: 'Anna',
  authorId: 'u1',
  authorColor: '#f00',
};

describe('review comment fields', () => {
  it('round-trips a pin, marked remote, with status and camera', () => {
    const camera = { position: { x: 10, y: 10, z: 10 }, target: { x: 0, y: 0, z: 0 } };
    const doc = annotationToCommentDoc(pin, { camera, status: 'open', authorFallback: 'Guest' });
    assert.strictEqual(doc.title, 'Railing height?');
    assert.strictEqual(doc.text, pin.note);
    assert.strictEqual(doc.author, 'Anna');
    assert.strictEqual(doc.timestamp, new Date(pin.createdAt).toISOString());
    // Firestore rules cap documents at 30 fields.
    assert.ok(Object.keys(doc).length <= 30);

    const parsed = commentDocToAnnotation('ann_1', JSON.parse(JSON.stringify(doc)));
    assert.ok(parsed);
    assert.deepStrictEqual(parsed.annotation, { ...pin, remote: true });
    assert.strictEqual(parsed.status, 'open');
    assert.deepStrictEqual(parsed.camera, camera);
  });

  it('uses the fallback author when the pin has none', () => {
    const doc = annotationToCommentDoc({ ...pin, authorName: undefined }, { camera: null, status: 'done', authorFallback: 'Guest' });
    assert.strictEqual(doc.author, 'Guest');
    assert.strictEqual(doc.status, 'done');
  });

  it('rejects documents without a finite position', () => {
    assert.strictEqual(commentDocToAnnotation('x', { text: 'hi' }), null);
    assert.strictEqual(commentDocToAnnotation('x', { text: 'hi', position: { x: 1, y: 'a', z: 2 } }), null);
    assert.strictEqual(commentDocToAnnotation('x', { text: 'hi', position: { x: 1, y: Infinity, z: 2 } }), null);
    assert.strictEqual(commentDocToAnnotation('', { text: 'hi', position: { x: 1, y: 2, z: 3 } }), null);
  });

  it('clamps and defaults untrusted fields', () => {
    const parsed = commentDocToAnnotation('c', {
      position: { x: 0, y: 0, z: 0 },
      text: 'x'.repeat(10_000),
      author: 7,
      status: 'hacked',
      camera: { position: { x: 1, y: 2, z: 3 } },
      entityExpressId: '12',
      timestamp: '2026-01-02T03:04:05Z',
    });
    assert.ok(parsed);
    assert.strictEqual(parsed.annotation.note.length, 2000);
    assert.strictEqual(parsed.annotation.authorName, undefined);
    assert.strictEqual(parsed.annotation.entityExpressId, null);
    assert.strictEqual(parsed.annotation.createdAt, Date.parse('2026-01-02T03:04:05Z'));
    assert.strictEqual(parsed.status, 'open');
    assert.strictEqual(parsed.camera, null);
  });

  it('falls back to the title when the text is missing (geoBIM.app-style docs)', () => {
    const parsed = commentDocToAnnotation('c', { position: { x: 0, y: 0, z: 0 }, title: 'Only a title' });
    assert.strictEqual(parsed?.annotation.note, 'Only a title');
  });

  it('shortens long first lines for the title', () => {
    const t = titleFromNote('a'.repeat(300));
    assert.strictEqual(t.length, 120);
    assert.ok(t.endsWith('…'));
  });

  it('derives a stable model id from the file hash', () => {
    assert.strictEqual(shareModelId('0123456789abcdef0123'), 'review-0123456789abcdef');
  });
});
