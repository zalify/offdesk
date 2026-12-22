/** Reading and writing the points a person pulls on a shape: what the record holds, or what is being dragged. */

import type { LayerRow } from '@openartifactsai/motion-stage/protocol';
import { takesEntries } from './entry.ts';
import { pullsOf, type PointsAt, type Pull, type Pulls, withPulls } from './points.ts';
import { cancelLive, rowEntry, setLayerProperty, showLayerDrag } from './retouch.ts';
import { liveKey, useLayers } from './store.ts';
import * as words from './words.ts';

/** The thing's pulls as they stand: being dragged, else what its entry holds. */
export function pointsValue(row: LayerRow): string {
  const live = useLayers.getState().live.get(liveKey(row.id, 'points'));
  if (typeof live === 'string') return live;
  const entry = rowEntry(row, row.look);
  return entry?.points?.v ?? '';
}

/** One outline's pulls as they stand. */
export const pullsNow = (row: LayerRow, key: string): Map<number, Pull> => pullsOf(pointsValue(row), key);

/** The record can take a change of the thing's points. */
export const takesPoints = (row: LayerRow): boolean => row.look !== null && takesEntries(row, row.look);

/** Writes the outline's pulls as one undo step. */
export function writePulls(row: LayerRow, key: string, pulls: Pulls): boolean {
  if (row.look === null) return false;
  return setLayerProperty({ row, look: row.look, property: 'points', v: withPulls(pointsValue(row), key, pulls) }, words.undoLabel(words.POINTS));
}

/** Shows the outline pulled as being dragged, writing nothing. */
export function showPulls(row: LayerRow, key: string, pulls: Pulls, from: string): void {
  if (row.look === null) return;
  showLayerDrag([{ row, look: row.look, property: 'points', v: withPulls(from, key, pulls) ?? '0 0 0' }]);
}

/** The thing's entry holds pulled points. */
export const rowEntryHasPoints = (row: LayerRow): boolean => rowEntry(row, row.look)?.points !== undefined;

/** Takes every pull off the thing. */
export function resetPoints(row: LayerRow): boolean {
  if (row.look === null) return false;
  return setLayerProperty({ row, look: row.look, property: 'points', v: null }, words.UNDO_RESET);
}

export const dropPullsDrag = cancelLive;

/** Edit points as it stands for the picked layer: null when off or when its point is gone from the reading. */
export function pointsOn(row: LayerRow | null, pickedId: string | null, at: PointsAt | null): PointsAt | null {
  if (at === null || row === null || at.id !== pickedId) return null;
  return row.look?.outlines?.[at.shape]?.pts[at.at] === undefined ? null : at;
}

export const setPointsAt = (at: PointsAt | null): void => useLayers.setState({ points: at });
