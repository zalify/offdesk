/**
 * Where the agent's cursor sits during its turn (the top left of the arrow
 * and its label, in board units):
 *
 * - at an item: inside its lower right corner when the item has room for the
 *   label, else hanging from that corner; kept in view, and moved to the
 *   nearest open spot when it would cover another item;
 * - on empty ground it claimed (`ground`): in the middle of it;
 * - waiting on the person with nothing in view (`free`): the open spot
 *   nearest the middle of the view.
 */

import { placementRectsOverlap, type Box, type Point } from '@openartifactsai/whiteboard-core';

/** Screen px the cursor and its label take. */
export interface CursorSize {
  w: number;
  h: number;
}

/** The view in board terms: camera, size and the screen px kept clear at its top and bottom. */
export interface CursorView {
  x: number;
  y: number;
  zoom: number;
  width: number;
  height: number;
  top: number;
  bottom: number;
}

export type CursorAt = 'item' | 'ground' | 'free';

/** Space between the cursor and the edges it keeps clear of, screen px. */
const EDGE = 8;
/** How far a hanging cursor reaches into its item, screen px at most. */
const HANG = 16;
/** Rings of spots tried around the first choice. */
const RINGS = 10;

const overlaps = (a: Box, b: Box): boolean => placementRectsOverlap(a, b, 0);

/** The size of a label of `chars` characters, screen px. */
export function cursorSize(chars: number): CursorSize {
  return { w: Math.min(260, 36 + 7 * chars), h: 36 };
}

/** Where in the view the cursor may sit (its top left), board units. */
function roomIn(view: CursorView, w: number, h: number): { x: number; y: number; r: number; b: number } {
  const edge = EDGE / view.zoom;
  return {
    x: view.x + edge,
    y: view.y + view.top / view.zoom + edge,
    r: view.x + view.width / view.zoom - w - edge,
    b: view.y + (view.height - view.bottom) / view.zoom - h - edge,
  };
}

/** Spots `step` apart around `start`, nearest first. */
function spotsAround(start: Point, step: number): Point[] {
  const spots: Point[] = [];
  for (let dx = -RINGS; dx <= RINGS; dx += 1) for (let dy = -RINGS; dy <= RINGS; dy += 1) spots.push({ x: start.x + dx * step, y: start.y + dy * step });
  const far = (spot: Point): number => Math.hypot(spot.x - start.x, spot.y - start.y);
  return spots.sort((a, b) => far(a) - far(b) || b.y - a.y || b.x - a.x);
}

export function turnCursorSpot(target: Box | undefined, at: CursorAt, size: CursorSize, others: readonly Box[], view: CursorView): Point | undefined {
  const { zoom } = view;
  const [w, h, edge] = [size.w / zoom, size.h / zoom, EDGE / zoom];
  const room = roomIn(view, w, h);
  const keep = (spot: Point): Point => ({ x: Math.max(room.x, Math.min(room.r, spot.x)), y: Math.max(room.y, Math.min(room.b, spot.y)) });
  const fits = (spot: Point): boolean => spot.x >= room.x && spot.x <= room.r && spot.y >= room.y && spot.y <= room.b;
  const open = (spot: Point): boolean => !others.some((box) => overlaps(box, { x: spot.x, y: spot.y, w, h }));
  const nearestOpen = (start: Point, step: number): Point | undefined => spotsAround(start, step).find((spot) => fits(spot) && open(spot));

  if (at === 'free') {
    const middle = { x: (room.x + room.r) / 2, y: (room.y + room.b) / 2 };
    return nearestOpen(middle, h) ?? middle;
  }
  if (target === undefined) return undefined;
  if (at === 'ground') return keep({ x: target.x + target.w / 2 - w / 2, y: target.y + target.h / 2 - h / 2 });

  const roomy = target.w * zoom >= size.w + 2 * EDGE && target.h * zoom >= 2 * (size.h + EDGE);
  const first = roomy
    ? { x: Math.max(target.x + edge, target.x + target.w - w - edge), y: target.y + target.h - h - edge }
    : { x: target.x + target.w - Math.min(target.w / 2, HANG / zoom), y: target.y + target.h - Math.min(target.h / 2, HANG / zoom) };
  const seen = { x: view.x, y: view.y + view.top / zoom, w: view.width / zoom, h: (view.height - view.top - view.bottom) / zoom };
  if (!overlaps(target, seen)) return first;
  const kept = keep(first);
  if (open(kept)) return kept;
  return nearestOpen(kept, h) ?? kept;
}
