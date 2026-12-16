/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Open state of the geoBIM.app publish dialog (ifc.geobim.app). The ribbon
 * buttons only call `showGeoBimPublish`; the dialog itself lives in a host
 * that stays mounted (ViewerLayout), so a tab switch (Edit mode, a point
 * pick) never drops an upload or a half-filled location.
 */

import { create } from 'zustand';

export type GeoBimPublishPage = 'upload' | 'location';

interface PublishState {
  /** Set once the dialog was asked for, so its chunk loads only then. */
  requested: boolean;
  open: boolean;
  page: GeoBimPublishPage;
  /** The page the dialog was opened on: Back from the location page closes it when that was the location page. */
  entry: GeoBimPublishPage;
}

export const useGeoBimPublishStore = create<PublishState>(() => ({
  requested: false,
  open: false,
  page: 'upload',
  entry: 'upload',
}));

export function showGeoBimPublish(page: GeoBimPublishPage): void {
  useGeoBimPublishStore.setState({ requested: true, open: true, page, entry: page });
}

export function setGeoBimPublishPage(page: GeoBimPublishPage): void {
  useGeoBimPublishStore.setState({ page });
}

export function hideGeoBimPublish(): void {
  useGeoBimPublishStore.setState({ open: false });
}
