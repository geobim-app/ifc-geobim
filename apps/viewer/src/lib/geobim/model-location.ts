/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * "Where the model lies" against the viewer store (ifc.geobim.app): read a
 * model's current georeferencing, write a new one through the same georef
 * edits the Georeferencing panel makes (one undo step, exported with the IFC),
 * and turn viewport points into IFC world coordinates.
 */

import { extractGeoreferencingOnDemand } from '@ifc-lite/parser';
import { useViewerStore } from '@/store';
import { mutationPermission } from '@/store/mutation-permission';
import { newMutationBatchId } from '@/store/slices/mutation-batch-tags';
import { getEffectiveGeoreference, getIfcLengthUnitScale, supportsStandardGeoreferencing } from '@/lib/geo/effective-georef';
import { declaredEpsg } from '@/lib/geo/ifc-spatial-reference';
import { resolveMapUnitToMetreScale } from '@/lib/geo/geo-scale';
import { viewerToIfcAxes, ifcToViewerAxes } from '@/lib/geo/coordinate-frame';
import { resolveRenderFrame } from '@/hooks/useRenderFrameOffsets';
import { renderToWorldViewer } from '@/components/viewer/tools/measure-modes/coordinates';
import { isFeatureEnabled } from '@/lib/features';
import { crsInfo, northOfAxis, type MapConversionValues, type Vec3 } from './place-model';

export interface ModelLocation {
  /** EPSG of the projected CRS when it names one. */
  epsg: number | null;
  crsName: string;
  /** Model origin in the map, metres, and map north (degrees clockwise from +Y). */
  e: number;
  n: number;
  h: number;
  northDeg: number;
}

export type LocationEditability =
  | { ok: true }
  | { ok: false; reason: 'no-model' | 'switched-off' | 'schema' | 'read-only' | 'locked' };

function modelOf(modelId: string) {
  return useViewerStore.getState().models.get(modelId) ?? null;
}

export function modelLengthUnitScale(modelId: string): number {
  return getIfcLengthUnitScale(modelOf(modelId)?.ifcDataStore);
}

/** The model's georeferencing as it stands (file plus this session's edits), or null. */
export function readModelLocation(modelId: string): ModelLocation | null {
  const state = useViewerStore.getState();
  const model = state.models.get(modelId);
  if (!model?.ifcDataStore) return null;
  const g = getEffectiveGeoreference(model.ifcDataStore, model.geometryResult?.coordinateInfo, state.georefMutations.get(modelId));
  const c = g?.mapConversion;
  if (!g || !c) return null;
  const lus = g.lengthUnitScale ?? 1;
  const mapScale = resolveMapUnitToMetreScale(g.projectedCRS?.mapUnitScale, lus);
  // declaredEpsg answers "EPSG:2056" (also for an alias such as "LV95").
  const code = /^EPSG:(\d+)$/.exec(declaredEpsg(g.projectedCRS?.name)?.id ?? '')?.[1];
  const epsg = code ? Number(code) : null;
  return {
    epsg,
    crsName: (epsg && crsInfo(epsg)?.name) || g.projectedCRS?.description || g.projectedCRS?.name || '',
    e: c.eastings * mapScale,
    n: c.northings * mapScale,
    h: (c.orthogonalHeight ?? 0) * mapScale,
    northDeg: northOfAxis(c.xAxisAbscissa, c.xAxisOrdinate),
  };
}

/** Whether this dialog may write the model's georeferencing, and if not why. */
export function locationEditability(modelId: string): LocationEditability {
  const model = modelOf(modelId);
  if (!model?.ifcDataStore) return { ok: false, reason: 'no-model' };
  if (!isFeatureEnabled('edit.placement') || !isFeatureEnabled('edit.model')) return { ok: false, reason: 'switched-off' };
  const georef = extractGeoreferencingOnDemand(model.ifcDataStore);
  if (!supportsStandardGeoreferencing(model.schemaVersion, georef)) return { ok: false, reason: 'schema' };
  // Same refusal as the Georeferencing panel: a rigid operation or a CRS given as WKT is the authoring tool's.
  if (georef?.source === 'rigidOperation' || georef?.mapConversion?.operation === 'rigidOperation' || georef?.projectedCRS?.wellKnownText) {
    return { ok: false, reason: 'read-only' };
  }
  return { ok: true };
}

/**
 * Write the CRS and the conversion as one undo step. Georeferencing is a
 * model edit and the viewer takes it only in Edit mode, so Edit mode is
 * switched on for the write and off again. Returns false when the viewer refuses.
 */
export function applyModelLocation(modelId: string, epsg: number, conversion: MapConversionValues): boolean {
  let state = useViewerStore.getState();
  let permission = mutationPermission(state, modelId);
  // The georef edit needs Edit mode, which enters the Model workspace: enter it only for the write and
  // leave it again (the edit stays; leaving clears only authoring tools), back on the ribbon tab the user was on.
  const borrowed = !permission.allowed && permission.reason === 'edit-mode' ? { tab: state.ribbonTab } : null;
  if (borrowed) {
    state.setEditEnabled(true);
    state = useViewerStore.getState();
    permission = mutationPermission(state, modelId);
  }
  try {
    if (!permission.allowed) return false;
    return writeLocation(state, modelId, epsg, conversion);
  } finally {
    if (borrowed) {
      const after = useViewerStore.getState();
      if (after.editEnabled) after.setEditEnabled(false);
      useViewerStore.getState().setRibbonTab(borrowed.tab);
    }
  }
}

function writeLocation(state: ReturnType<typeof useViewerStore.getState>, modelId: string, epsg: number, conversion: MapConversionValues): boolean {
  const model = state.models.get(modelId);
  if (!model?.ifcDataStore) return false;

  const g = getEffectiveGeoreference(model.ifcDataStore, model.geometryResult?.coordinateInfo, state.georefMutations.get(modelId));
  const crs = g?.projectedCRS;
  const conv = g?.mapConversion;
  const info = crsInfo(epsg);
  type Field = { field: string; value: string | number; oldValue?: string | number };
  const crsFields: Field[] = [
    { field: 'name', value: `EPSG:${epsg}`, oldValue: crs?.name },
    { field: 'mapUnit', value: 'METRE', oldValue: crs?.mapUnit },
  ];
  if (info) {
    crsFields.push(
      { field: 'description', value: info.name, oldValue: crs?.description },
      { field: 'geodeticDatum', value: info.datum, oldValue: crs?.geodeticDatum },
      { field: 'mapProjection', value: info.projection, oldValue: crs?.mapProjection },
    );
    if (info.zone || crs?.mapZone) crsFields.push({ field: 'mapZone', value: info.zone ?? '', oldValue: crs?.mapZone });
  }
  // A vertical datum written for another system would no longer be true.
  if (crs?.verticalDatum && crs.name !== `EPSG:${epsg}`) crsFields.push({ field: 'verticalDatum', value: '', oldValue: crs.verticalDatum });

  const convFields: Field[] = [
    { field: 'eastings', value: conversion.eastings, oldValue: conv?.eastings },
    { field: 'northings', value: conversion.northings, oldValue: conv?.northings },
    { field: 'orthogonalHeight', value: conversion.orthogonalHeight, oldValue: conv?.orthogonalHeight },
    { field: 'xAxisAbscissa', value: conversion.xAxisAbscissa, oldValue: conv?.xAxisAbscissa },
    { field: 'xAxisOrdinate', value: conversion.xAxisOrdinate, oldValue: conv?.xAxisOrdinate },
    { field: 'scale', value: conversion.scale, oldValue: conv?.scale },
  ];
  // Grid factors from an earlier conversion would scale the new one.
  for (const f of ['factorX', 'factorY', 'factorZ'] as const) {
    if (conv?.[f] !== undefined && conv[f] !== 1) convFields.push({ field: f, value: 1, oldValue: conv[f] });
  }

  const batch = newMutationBatchId();
  state.setGeorefFields(modelId, 'projectedCRS', crsFields, batch);
  state.setGeorefFields(modelId, 'mapConversion', convFields, batch);
  return true;
}

/** A viewport point (renderer frame) in IFC world metres, with whether the frame is another model's. */
export function viewportPointToIfcWorld(point: Vec3): { point: Vec3; anchorName: string | null; rebased: boolean } {
  const state = useViewerStore.getState();
  const frame = resolveRenderFrame(state.models, state.geometryResult);
  return { point: viewerToIfcAxes(renderToWorldViewer(point, frame)), anchorName: frame.anchorName, rebased: frame.rebased };
}

/** The model's bounding box in IFC world metres (Z up), or null before geometry. */
export function modelWorldBounds(modelId: string): { min: Vec3; max: Vec3 } | null {
  const state = useViewerStore.getState();
  const info = state.models.get(modelId)?.geometryResult?.coordinateInfo;
  const b = info?.shiftedBounds;
  if (!info || !b) return null;
  const shift = info.originShift ?? { x: 0, y: 0, z: 0 };
  const rtc = ifcToViewerAxes(info.wasmRtcOffset ?? { x: 0, y: 0, z: 0 });
  const toIfc = (p: Vec3) => viewerToIfcAxes({ x: p.x + shift.x + rtc.x, y: p.y + shift.y + rtc.y, z: p.z + shift.z + rtc.z });
  const a = toIfc(b.min);
  const c = toIfc(b.max);
  if (![a.x, a.y, a.z, c.x, c.y, c.z].every(Number.isFinite)) return null;
  return {
    min: { x: Math.min(a.x, c.x), y: Math.min(a.y, c.y), z: Math.min(a.z, c.z) },
    max: { x: Math.max(a.x, c.x), y: Math.max(a.y, c.y), z: Math.max(a.z, c.z) },
  };
}
