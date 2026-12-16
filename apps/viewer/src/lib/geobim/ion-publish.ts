/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The Cesium ion side of the geoBIM.app publish dialog (ifc.geobim.app):
 * serialize the model exactly as the upstream "Upload to Cesium ion" dialog
 * does (CesiumIonExportDialog.tsx, keep the export options in step with it),
 * then hand it to the upstream uploader. Heights: the export normalizes the
 * vertical datum to EGM2008, which ion reads; no geoid sum here.
 */

import { useViewerStore } from '@/store';
import { hasRetainedGeometryModel } from '@/store/retainedGeometry';
import { hasUnboundedStreamingModel } from '@/store/unboundedStreaming';
import { exportModelStep } from '@/lib/export/model-step-export';
import { mapStepSchema } from '@/lib/export/artifact-naming';
import { modelExportFilename } from '@/lib/export/download';
import { uploadToCesiumIon, type IonUploadPhase, type IonUploadResult } from '@/lib/geo/cesium-ion-upload';

export class IonPublishRefused extends Error {
  constructor(readonly reason: 'streaming' | 'retained' | 'no-model' | 'warnings' | 'textures', readonly count = 0) {
    super(reason);
    this.name = 'IonPublishRefused';
  }
}

export async function publishToIon(opts: {
  modelId: string;
  token: string;
  name: string;
  signal: AbortSignal;
  onPhase: (phase: 'serialize' | IonUploadPhase) => void;
}): Promise<IonUploadResult> {
  const state = useViewerStore.getState();
  if (hasUnboundedStreamingModel(state.models)) throw new IonPublishRefused('streaming');
  if (hasRetainedGeometryModel(state.models)) throw new IonPublishRefused('retained');
  const model = state.models.get(opts.modelId);
  if (!model?.ifcDataStore || model.schemaVersion === 'IFC5' || model.ifcDataStore.sourceKind === 'tabular' || model.sourceSchema) {
    throw new IonPublishRefused('no-model');
  }
  opts.onPhase('serialize');
  const schema = mapStepSchema(model.ifcDataStore.schemaVersion ?? '');
  const normalize = schema === 'IFC4' || schema === 'IFC4X3';
  const result = await exportModelStep({
    modelId: opts.modelId, dataStore: model.ifcDataStore,
    mutationView: state.getMutationView(opts.modelId) ?? undefined,
    options: {
      schema,
      includeGeometry: true, applyMutations: true, visibleOnly: false,
      normalizeMapUnitsToMetres: normalize, normalizeMapGeometry: normalize,
      normalizeVerticalDatumToEgm2008: normalize,
      georefMutations: state.georefMutations.get(opts.modelId) ?? undefined,
      application: 'ifc.geoBIM.app', description: 'Uploaded from ifc.geoBIM.app to Cesium ion',
      onProgress: () => opts.signal.throwIfAborted(),
    },
    scheduleState: {
      scheduleData: state.scheduleData, scheduleIsEdited: state.scheduleIsEdited,
      scheduleSourceModelId: state.scheduleSourceModelId, loadedModelCount: state.models.size,
    },
  });
  opts.signal.throwIfAborted();
  if (result.stats.warnings.length) throw new IonPublishRefused('warnings', result.stats.warnings.length);
  if (result.resources.exportResources().resources.size) throw new IonPublishRefused('textures');
  return uploadToCesiumIon({
    token: opts.token, name: opts.name,
    fileName: modelExportFilename(model.name, 'ifc'),
    bytes: typeof result.content === 'string' ? new TextEncoder().encode(result.content) : result.content,
    signal: opts.signal, onPhase: opts.onPhase,
  });
}
