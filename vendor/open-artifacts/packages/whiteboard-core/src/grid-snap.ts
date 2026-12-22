/**
 * Snap to grid for everyone: with the board's `snap` on, a moved box or a
 * new note lines up with the grid and with what is next to it.
 */

import type { Box } from './geometry.ts';
import type { SnapResult } from './snapping.ts';
import { GRID_SPACING } from './theme.ts';

/** The pitch (board units) boxes snap to: every other grid line. */
export const SNAP_GRID_PITCH = 2 * GRID_SPACING;
/** How far apart (board units) boxes snapped side by side sit. */
export const SNAP_GRID_GAP = 12;

const AXES = [
  { at: 'x', size: 'w', across: 'y', acrossSize: 'h' },
  { at: 'y', size: 'h', across: 'x', acrossSize: 'w' },
] as const;

/**
 * How `box` snaps, axis by axis (`held` axes are left alone): to where a
 * neighbour starts, to {@link SNAP_GRID_GAP} either side of a neighbour level
 * with it, or to the grid lines either side of it. A spot that would push it
 * into a neighbour it is clear of along that axis is never taken; spots
 * closer than half a pitch to one already offered are dropped (`neighbours`
 * nearest first); the closest spot within one pitch wins. Snapping to a
 * neighbour's start shows as a guide.
 */
export function snapBoxToGrid(box: Box, neighbours: readonly Box[], held: readonly ('x' | 'y')[] = []): SnapResult {
  const result: SnapResult = { dx: 0, dy: 0, guides: [] };
  const placed = { ...box };
  for (const { at, size, across, acrossSize } of AXES) {
    if (held.includes(at)) continue;
    const starts = neighbours.map((other) => other[at]);
    const level = neighbours.filter((other) => other[across] < placed[across] + box[acrossSize] && other[across] + other[acrossSize] > placed[across]);
    const beside = level.flatMap((other) => [other[at] + other[size] + SNAP_GRID_GAP, other[at] - SNAP_GRID_GAP - box[size]]);
    const runsInto = (spot: number, other: Box): boolean => spot < other[at] + other[size] && spot + box[size] > other[at];
    const clearOf = level.filter((other) => !runsInto(box[at], other));
    const below = Math.floor(box[at] / SNAP_GRID_PITCH) * SNAP_GRID_PITCH;
    const spots: number[] = [];
    for (const spot of [...starts, ...beside, below, below + SNAP_GRID_PITCH]) {
      if (spots.some((taken) => Math.abs(taken - spot) < SNAP_GRID_PITCH / 2)) continue;
      if (clearOf.some((other) => runsInto(spot, other))) continue;
      spots.push(spot);
    }
    const best = spots.reduce((closest, spot) => (Math.abs(spot - box[at]) < Math.abs(closest - box[at]) ? spot : closest), Infinity);
    if (Math.abs(best - box[at]) > SNAP_GRID_PITCH) continue;
    placed[at] = best;
    if (at === 'x') result.dx = best - box.x;
    else result.dy = best - box.y;
    if (starts.includes(best)) result.guides.push({ axis: at, pos: best, kind: 'edge' });
  }
  return result;
}
