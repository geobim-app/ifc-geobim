/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Pick points in the model for the location dialog (ifc.geobim.app), the
 * "Pick a point in the model…" of the geoBIM plugins: borrows the Measure
 * tool's Point mode (with its snapping) for one or two clicks, then puts the
 * previous tool back. Points come back in IFC world metres.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useViewerStore } from '@/store';
import type { MeasureMode } from '@/store/types';
import { viewportPointToIfcWorld } from '@/lib/geobim/model-location';
import type { Vec3 } from '@/lib/geobim/place-model';

export interface PickResult {
  points: Vec3[];
  /** Name of the model whose coordinates these are, when other models were aligned onto it. */
  frameOf: string | null;
}

interface Active {
  count: 1 | 2;
  got: Vec3[];
  onDone: (r: PickResult) => void;
  onCancel: () => void;
}

export function useModelPointPick() {
  const [active, setActive] = useState<{ count: 1 | 2; got: number } | null>(null);
  const req = useRef<Active | null>(null);
  const prev = useRef<{ tool: string; mode: MeasureMode } | null>(null);
  const frameOf = useRef<string | null>(null);

  const restore = useCallback(() => {
    const s = useViewerStore.getState();
    const p = prev.current;
    prev.current = null;
    s.clearMeasurePoint();
    if (p) {
      if (s.measureMode !== p.mode) s.setMeasureMode(p.mode);
      if (s.activeTool !== p.tool) s.setActiveTool(p.tool);
    }
  }, []);

  const cancel = useCallback(() => {
    const r = req.current;
    req.current = null;
    setActive(null);
    restore();
    r?.onCancel();
  }, [restore]);

  const start = useCallback((count: 1 | 2, onDone: (r: PickResult) => void, onCancel: () => void) => {
    const s = useViewerStore.getState();
    prev.current = { tool: s.activeTool, mode: s.measureMode };
    frameOf.current = null;
    req.current = { count, got: [], onDone, onCancel };
    s.setActiveTool('measure');
    s.setMeasureMode('point');
    setActive({ count, got: 0 });
  }, []);

  useEffect(() => {
    if (!active) return;
    let lastId = useViewerStore.getState().measurePointLast?.id ?? null;
    const unsubscribe = useViewerStore.subscribe((s) => {
      const r = req.current;
      if (!r) return;
      // The user switched to another tool: the pick is over.
      if (s.activeTool !== 'measure') { cancel(); return; }
      const placed = s.measurePointLast;
      if (!placed || placed.id === lastId) return;
      lastId = placed.id;
      const { point, anchorName, rebased } = viewportPointToIfcWorld(placed);
      if (rebased) frameOf.current = anchorName;
      r.got.push(point);
      if (r.got.length < r.count) { setActive({ count: r.count, got: r.got.length }); return; }
      req.current = null;
      setActive(null);
      // Let the Measure tool finish its click before the tool changes.
      queueMicrotask(() => {
        restore();
        r.onDone({ points: r.got, frameOf: frameOf.current });
      });
    });
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); cancel(); } };
    window.addEventListener('keydown', onKey, true);
    return () => { unsubscribe(); window.removeEventListener('keydown', onKey, true); };
  }, [active, cancel, restore]);

  // Leaving with a pick open puts the tool back.
  useEffect(() => () => { if (req.current) { req.current = null; restore(); } }, [restore]);

  return { picking: active, start, cancel };
}
