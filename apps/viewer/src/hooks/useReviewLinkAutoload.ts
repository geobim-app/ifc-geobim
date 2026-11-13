/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * ifc.geobim.app review link: `/s/<token>` (Apache rewrites it to
 * `?share=<token>`). Loads the link's models from the same-origin PHP backend
 * and syncs comment pins through Firestore — see `lib/share/`. The session
 * module (and with it the Firebase SDK) loads only when a token is present.
 */

import { useEffect, useRef } from 'react';
import { useIfcLoader } from './useIfcLoader.js';
import { useIfcFederation } from './useIfcFederation.js';

const TOKEN = /^[A-Za-z0-9_-]{22}$/;

export function reviewTokenFromLocation(location: Pick<Location, 'search' | 'pathname'>): string | null {
  const token = new URLSearchParams(location.search).get('share')
    ?? location.pathname.match(/^\/s\/([A-Za-z0-9_-]{22})\/?$/)?.[1]
    ?? null;
  return token && TOKEN.test(token) ? token : null;
}

export function useReviewLinkAutoload(): void {
  const { addModel } = useIfcFederation(useIfcLoader().loadFile);
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    const token = reviewTokenFromLocation(window.location);
    if (!token) return;
    done.current = true;
    void import('@/lib/share/share-session').then(({ openReviewLink }) => openReviewLink(token, addModel));
  }, [addModel]);
}
