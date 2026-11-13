/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * ifc.geobim.app: mounts the review-link comment panel only while a review
 * link is open, so its chunk (and the Firebase SDK behind it) never loads
 * on an ordinary visit.
 */

import { Suspense } from 'react';
import { lazyChunk } from '@/lib/lazy-chunk';
import { useShareStore } from '@/lib/share/share-store';

const ShareReviewPanel = lazyChunk(() => import('./ShareReviewPanel').then((m) => ({ default: m.ShareReviewPanel })));

export function ShareReviewHost() {
  const token = useShareStore((s) => s.token);
  if (!token) return null;
  return <Suspense fallback={null}><ShareReviewPanel /></Suspense>;
}
