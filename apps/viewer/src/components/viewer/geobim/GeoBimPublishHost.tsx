/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * ifc.geobim.app: keeps the geoBIM.app publish dialog mounted for the whole
 * session once it was first opened (lib/geobim/publish-store.ts), so neither
 * a ribbon tab switch nor a point pick in the model drops what it holds. Its
 * chunk loads only on that first open.
 */

import { Suspense } from 'react';
import { lazyChunk } from '@/lib/lazy-chunk';
import { useGeoBimPublishStore } from '@/lib/geobim/publish-store';

const GeoBimPublishDialog = lazyChunk(() => import('./GeoBimPublishDialog').then((m) => ({ default: m.GeoBimPublishDialog })));

export function GeoBimPublishHost() {
  const requested = useGeoBimPublishStore((s) => s.requested);
  if (!requested) return null;
  return <Suspense fallback={null}><GeoBimPublishDialog /></Suspense>;
}
