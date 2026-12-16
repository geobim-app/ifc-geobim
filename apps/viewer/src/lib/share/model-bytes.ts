/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * IFC bytes of an open model for upload (review links, geoBIM.app upload):
 * the file as opened when that is exact, else a re-serialization through
 * the same STEP export as the Cesium ion upload.
 */

import { useViewerStore } from '@/store';
import { exportModelStep } from '@/lib/export/model-step-export';
import { mapStepSchema } from '@/lib/export/artifact-naming';

/** Uploads load STEP IFC; IFC5 (IFCX) models are not offered. */
export const isStepSchema = (schemaVersion: string | undefined) => schemaVersion !== 'IFC5';

/** Whether the session changed the model (entity edits or georeferencing). */
export function modelHasSessionEdits(modelId: string): boolean {
  const s = useViewerStore.getState();
  return s.georefMutations.has(modelId) || (s.mutationViews.get(modelId)?.hasChanges() ?? false);
}

export async function modelIfcBytes(modelId: string, opts: {
  application: string;
  description: string;
  /** true: edits made in this session go into the upload (re-serialized). false: always the file as opened when there is one. */
  includeEdits: boolean;
}): Promise<{ bytes: Uint8Array; name: string; reserialized: boolean }> {
  const state = useViewerStore.getState();
  const model = state.models.get(modelId);
  if (!model?.ifcDataStore) throw new Error('Model not loaded');
  if (model.sourceFile && !(opts.includeEdits && modelHasSessionEdits(modelId))) {
    return { bytes: new Uint8Array(await model.sourceFile.arrayBuffer()), name: model.sourceFile.name || model.name, reserialized: false };
  }
  const result = await exportModelStep({
    modelId,
    dataStore: model.ifcDataStore,
    mutationView: state.getMutationView(modelId) ?? undefined,
    options: {
      schema: mapStepSchema(model.ifcDataStore.schemaVersion ?? ''),
      includeGeometry: true, applyMutations: true, visibleOnly: false,
      georefMutations: state.georefMutations.get(modelId) ?? undefined,
      application: opts.application, description: opts.description,
    },
    scheduleState: {
      scheduleData: state.scheduleData, scheduleIsEdited: state.scheduleIsEdited,
      scheduleSourceModelId: state.scheduleSourceModelId, loadedModelCount: state.models.size,
    },
  });
  const bytes = typeof result.content === 'string' ? new TextEncoder().encode(result.content) : result.content;
  const name = /\.ifc$/i.test(model.name) ? model.name : `${model.name}.ifc`;
  return { bytes, name, reserialized: true };
}
