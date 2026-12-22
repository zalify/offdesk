/**
 * Where files dropped together land: the first at the drop point, moved
 * up or down into the band between the top and bottom bars when it fits
 * there; each next one right of the one before, in a row, and a new row
 * under all of them when it would go past the right edge of the view.
 *
 * Pure: unit-tested. `services/drop.ts` gives the view.
 */

import type { Box } from '@openartifactsai/whiteboard-core';
import type { Point } from './camera.ts';

/** Space between files dropped together, in board units. */
export const DROP_ROW_GAP = 24;

/** A size in board units. */
interface Size {
  w: number;
  h: number;
}

/** The middle of the first dropped item of `size`: at `at`, moved into the band `top`–`bottom` when it fits between them. */
export function firstDropSpot(at: Point, size: Size, band: { top: number; bottom: number }): Point {
  const highest = band.top + size.h / 2;
  const lowest = band.bottom - size.h / 2;
  return { x: at.x, y: highest > lowest ? at.y : Math.min(lowest, Math.max(highest, at.y)) };
}

/** The middle of the next dropped item of `size` after those `placed` (in order), or `undefined` for the first. */
export function nextInRow(placed: readonly Box[], size: Size, rightEdge: number, gap = DROP_ROW_GAP): Point | undefined {
  const first = placed[0];
  const last = placed.at(-1);
  if (first === undefined || last === undefined) return undefined;
  const right = last.x + last.w + gap;
  const fits = right + size.w <= rightEdge;
  const left = fits ? right : first.x;
  const top = fits ? last.y : Math.max(...placed.map((box) => box.y + box.h)) + gap;
  return { x: left + size.w / 2, y: top + size.h / 2 };
}
