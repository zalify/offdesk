/** Writing where the picked layer stands: what is dragged or set by hand now, and the changes a drag or a key makes. */

import type { RetouchProperty } from '@openartifactsai/motion-core';
import type { LayerRow } from '@openartifactsai/motion-stage/protocol';
import { entryCounts } from './entry.ts';
import { changesOf, gripWrites, type Grip, type Placed, type ReadValue, type Stand } from './place.ts';
import { rowEntry, setLayerProperties, type LayerChange } from './retouch.ts';
import { liveKey, useLayers } from './store.ts';
import * as words from './words.ts';

const counts = (look: NonNullable<LayerRow['look']>, property: RetouchProperty, entry: NonNullable<ReturnType<typeof rowEntry>>): boolean =>
  entryCounts(entry, look, property, useLayers.getState().touched);

export const PLACE_LABELS: Record<'move' | 'size' | 'tall' | 'turn', string> = { move: words.POSITION, size: words.SCALE, tall: words.PROPORTIONS, turn: words.ROTATION };

/** Whether the row's entry locks it. */
export function isLocked(row: LayerRow): boolean {
  const look = row.look;
  if (look === null) return false;
  const entry = rowEntry(row, look);
  return entry?.lock !== undefined && counts(look, 'lock', entry);
}

/** What a place property of the row is now: being dragged, else set by hand where it counts. */
export function placeReader(row: LayerRow): ReadValue {
  const look = row.look;
  const live = useLayers.getState().live;
  const entry = look === null ? null : rowEntry(row, look);
  return (property) => {
    const dragged = live.get(liveKey(row.id, property));
    if (dragged !== undefined) return dragged === '' ? null : dragged;
    const pair = entry?.[property];
    return entry !== null && look !== null && pair !== undefined && counts(look, property, entry) ? (pair.v as string | number) : null;
  };
}

export function placeChanges(row: LayerRow, placed: Placed, grip: Grip, stand: Stand): LayerChange[] {
  const look = row.look;
  if (look === null) return [];
  return changesOf(placed, gripWrites(grip), stand).map(([property, v]) => ({ row, look, property: property as RetouchProperty, v }));
}

export const writePlace = (row: LayerRow, placed: Placed, grip: Grip, stand: Stand): boolean =>
  setLayerProperties(placeChanges(row, placed, grip, stand), words.undoLabel(PLACE_LABELS[gripWrites(grip)]));
