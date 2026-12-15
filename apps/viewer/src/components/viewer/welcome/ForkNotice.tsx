/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * ifc.geoBIM.app: MPL-2.0 §3.2 notice. Users are told this build is based on
 * ifc-lite and where its source is. Not behind `help.product-links`: the
 * licence notice is not a product link a host may switch off.
 */
const SOURCE_REPO = 'https://github.com/geobim-app/ifc-geobim';
const UPSTREAM_REPO = 'https://github.com/LTplus-AG/ifc-lite';

/** The source of exactly this build when the deploy recorded its commit (`BUILD_SHA`). */
export function sourceUrl(buildSha: string = typeof __BUILD_SHA__ === 'string' ? __BUILD_SHA__ : 'dev'): string {
  return /^[0-9a-f]{7,40}$/i.test(buildSha) ? `${SOURCE_REPO}/tree/${buildSha}` : SOURCE_REPO;
}

const LINK = 'underline underline-offset-2 hover:text-primary';

export function ForkNotice() {
  return (
    <p className="mt-4 w-full text-2xs text-muted-foreground" data-fork-notice="">
      <a href="https://geobim.app" target="_blank" rel="noopener noreferrer" className={LINK}>ifc.geoBIM.app</a>
      {' · based on '}
      <a href={UPSTREAM_REPO} target="_blank" rel="noopener noreferrer" className={LINK}>ifc-lite</a>
      {' (MPL-2.0) · '}
      <a href={sourceUrl()} target="_blank" rel="noopener noreferrer" className={LINK}>source code</a>
    </p>
  );
}
