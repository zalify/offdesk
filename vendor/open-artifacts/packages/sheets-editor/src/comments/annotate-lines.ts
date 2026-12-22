/**
 * The lines of one axis of the grid in the sheet's space (comments/annotate.ts): where each starts, which one a place
 * is on, and which a span mostly covers. Frozen lines stay put while the rest scrolls, so a frozen line is measured
 * where it is seen: its place moved on by the scroll.
 */

import type { LineSizes } from '../model/line-sizes.ts';

/** One axis of the grid: its lines, how many are frozen, and its scroll. */
export interface Axis {
  edges: LineSizes;
  count: number;
  frozen: number;
  scroll: number;
}

/** Where a line starts in the space: a frozen line where it is seen, moved on by the scroll; the rest where it is. */
export const lineStart = (axis: Axis, index: number): number => axis.edges.startOf(index) + (index < axis.frozen ? axis.scroll : 0);
export const lineEnd = (axis: Axis, index: number): number => lineStart(axis, index) + axis.edges.sizeOf(index);
const clampLine = (axis: Axis, index: number): number => Math.max(0, Math.min(axis.count - 1, index));

/** The line at a place in the space: a frozen one while the place is over the frozen lines as they are seen. */
export function lineAt(axis: Axis, at: number): number {
  const seen = at - axis.scroll;
  const frozenSize = axis.frozen > 0 ? axis.edges.startOf(axis.frozen) : 0;
  if (axis.frozen > 0 && axis.scroll > 0 && seen >= 0 && seen < frozenSize) return clampLine(axis, Math.min(axis.frozen - 1, axis.edges.indexAt(seen)));
  return clampLine(axis, axis.edges.indexAt(Math.max(0, at)));
}

/** The lines a span mostly covers (at least half of each shown one); `null` when it covers none. */
export function linesCovered(axis: Axis, from: number, to: number): { first: number; count: number } | null {
  const [a, b] = [lineAt(axis, from), lineAt(axis, to)];
  let first = -1;
  let last = -1;
  for (let index = Math.min(a, b); index <= Math.max(a, b); index += 1) {
    const size = axis.edges.sizeOf(index);
    if (size <= 0) continue;
    const overlap = Math.min(to, lineEnd(axis, index)) - Math.max(from, lineStart(axis, index));
    if (overlap < size / 2) continue;
    if (first < 0) first = index;
    last = index;
  }
  return first < 0 ? null : { first, count: last - first + 1 };
}
