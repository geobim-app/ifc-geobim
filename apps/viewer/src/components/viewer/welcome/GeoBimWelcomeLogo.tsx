/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * ifc.geoBIM.app: the wide start screen's mark. Takes the place of the
 * upstream 3D IFClite mark (`WelcomeLayerScene`) in the same lazy slot, so
 * its deferral and narrow-layout rules stay as they are.
 */
export default function GeoBimWelcomeLogo(): React.JSX.Element | null {
  return (
    <div className="flex h-full w-full items-center justify-center" data-welcome-geobim-logo="">
      <img src="/geobim-logo.png" alt="" aria-hidden="true" className="h-auto w-[min(60%,320px)] drop-shadow-lg" />
    </div>
  );
}
