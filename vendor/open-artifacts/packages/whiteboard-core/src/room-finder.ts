/**
 * A free spot for a new item near where the person is looking: next to
 * the selection, the last item placed, or the middle of the view, kept off
 * items, arrows and the sections it is not going into.
 */

import { indexElementsById } from './arrows/layout.ts';
import { placementRectInside, placementRectsOverlap } from './layout.ts';
import {
  boxCenter,
  containerTitleBounds,
  elementBounds,
  elementBoundsWithTitle,
  measuredArrowGeometry,
  unionBounds,
  type Box,
  type ElementMeasures,
  type Point,
} from './geometry.ts';
import type { BoardElement } from './schema.ts';

/** How far items, sections and boxes already taken are kept from a new item. */
const ROOM_CLEARANCE = 40;
/** How far arrows and section titles are kept from a new item, and how far inside a section it stays. */
const ROOM_NEAR = 16;
/** The steps a search region is split into along each side. */
const ROOM_STEPS = 120;
/** How many nearby boxes lend their edges to the search. */
const ROOM_NEIGHBOURS = 40;
/** The longest run of an arrow is cut into at most this many pieces. */
const MAX_ARROW_PIECES = 50;

/** What a spot costs beyond its distance from the anchor. */
const ROOM_COSTS = {
  /** Per unit of gap to the anchor, and of overhang out of the area. */
  apart: 4,
  overhang: 300,
  above: 400,
  below: 120,
  left: 200,
  /** Not lined up with a nearby item (or the anchor's top). */
  unaligned: 340,
} as const;

/** What {@link findRoom} needs. */
export interface RoomRequest {
  /** The new item's size. */
  size: { w: number; h: number };
  /** What to stay close to: a box, or a point as a box with no size. */
  anchor: Box;
  /** Where the spot should be (usually the visible part of the board). */
  area: Box;
  elements: readonly BoardElement[];
  measures?: ElementMeasures;
  /** Boxes already spoken for (items placed with this one, uploads in flight). */
  taken?: readonly Box[];
  zoom?: number;
}

/** The boxes a new item stays off, near a point. */
interface KeepOff {
  /** Plain items (not sections), for lining up with. */
  items: Box[];
  /** Everything to stay off, padded. */
  blocked: Box[];
  /** Sections the item may go into (their bodies; their titles are in `blocked`). */
  open: Box[];
}

/**
 * The center of a free spot of `size`: the cheapest spot first in the area
 * grown threefold, then anywhere around the board; the anchor's center when
 * nothing is free.
 */
export function findRoom(request: RoomRequest): Point {
  const { size, anchor, area } = request;
  const center = boxCenter(anchor);
  const taken = request.taken ?? [];
  const keepOff = keepOffBoxes(request.elements, center, area, request.measures, request.zoom ?? 1);
  const everything = unionBounds([area, ...keepOff.blocked, ...keepOff.open, ...taken]) ?? area;
  const regions = [grow(area), pad(everything, 2 * ROOM_CLEARANCE + Math.max(size.w, size.h))];
  for (const region of regions) {
    const spot = cheapestSpot(request, region, keepOff, taken, center);
    if (spot !== undefined) return { x: spot.x + size.w / 2, y: spot.y + size.h / 2 };
  }
  return center;
}

/** The cheapest free top-left corner in `region`, if any. */
function cheapestSpot(request: RoomRequest, region: Box, keepOff: KeepOff, taken: readonly Box[], center: Point): Point | undefined {
  const { size, anchor, area } = request;
  const blocked = [...keepOff.blocked, ...taken.map((box) => pad(box, ROOM_CLEARANCE))].filter((box) => overlaps(box, region));
  const edges = nearest([...blocked, ...keepOff.open.map((box) => pad(box, ROOM_CLEARANCE))], center);
  const lined = new Set(nearest([...keepOff.items, ...taken], center).map((box) => alignedLeft(box, size.w)));
  /** Where the item may start along one axis: even steps, then centered on the anchor, (its top,) the area's two ends, (the lined-up edges,) and against each nearby box. */
  const starts = (axis: Axis): number[] => {
    const side = SPAN[axis];
    const own = size[side];
    const fixed = [center[axis] - own / 2, ...(axis === 'y' ? [anchor.y] : []), area[axis], area[axis] + area[side] - own];
    const against = edges.flatMap((box) => [box[axis] + box[side], box[axis] - own]);
    return stepsAcross(region[axis], region[side] - own, [...fixed, ...(axis === 'x' ? lined : []), ...against]);
  };
  const lefts = starts('x');
  const tops = starts('y');
  let best: { at: Point; cost: number } | undefined;
  for (const x of lefts)
    for (const y of tops) {
      const cost = spotCost({ x, y, ...size }, anchor, area, center, lined.has(x));
      if (best !== undefined && cost >= best.cost) continue;
      if (isFree({ x, y, ...size }, blocked, keepOff.open)) best = { at: { x, y }, cost };
    }
  return best?.at;
}

/** What a spot costs: its distance from the anchor, how far it strays out of the area, which side it is on, and whether it lines up. */
function spotCost(spot: Box, anchor: Box, area: Box, center: Point, linedUp: boolean): number {
  const gap = boxGap(spot, anchor);
  const overhang = sticksOut(spot, area, 'x') + sticksOut(spot, area, 'y');
  const middle = Math.hypot(spot.x + spot.w / 2 - center.x, spot.y + spot.h / 2 - center.y);
  const level = linedUp || (anchor.h > 0 && spot.y === anchor.y);
  return ROOM_COSTS.apart * (gap + overhang) + (overhang > 0 ? ROOM_COSTS.overhang : 0) + middle + sideCost(spot, anchor) + (level ? 0 : ROOM_COSTS.unaligned);
}

/** Above the anchor costs most, then left of it, then below; right of a box, or anywhere around a point, is free. */
function sideCost(spot: Box, anchor: Box): number {
  if (spot.y + spot.h <= anchor.y) return ROOM_COSTS.above;
  if (anchor.h === 0) return 0;
  if (spot.y >= anchor.y + anchor.h) return ROOM_COSTS.below;
  return spot.x < anchor.x ? ROOM_COSTS.left : 0;
}

/** Whether a spot is clear of `blocked`, and either inside or clear of each open section. */
function isFree(spot: Box, blocked: readonly Box[], open: readonly Box[]): boolean {
  if (blocked.some((box) => overlaps(spot, box))) return false;
  return open.every((section) => contains(pad(section, -ROOM_NEAR), spot) || !overlaps(spot, pad(section, ROOM_CLEARANCE)));
}

/** The boxes to stay off around `center`, the anchor's middle. */
function keepOffBoxes(elements: readonly BoardElement[], center: Point, area: Box, measures: ElementMeasures | undefined, zoom: number): KeepOff {
  const byId = indexElementsById(elements);
  const keepOff: KeepOff = { items: [], blocked: [], open: [] };
  const point = { ...center, w: 0, h: 0 };
  for (const element of elements) {
    if (element.type === 'arrow') {
      const line = measuredArrowGeometry(element, byId, measures);
      const route = line === undefined ? [] : line.elbow ?? line.curve?.points ?? [[line.x1, line.y1], [line.x2, line.y2]];
      for (let at = 1; at < route.length; at += 1) keepOff.blocked.push(...runPieces(route[at - 1]!, route[at]!));
      continue;
    }
    const box = elementBounds(element, measures);
    if (box === undefined) continue;
    if (element.type !== 'container') {
      if (!contains(box, area)) keepOff.items.push(box);
    } else if (contains(box, point)) {
      keepOff.open.push(box);
      const title = containerTitleBounds(element, measures, zoom);
      if (title !== undefined) keepOff.blocked.push(pad(title, ROOM_NEAR));
    } else keepOff.blocked.push(pad(elementBoundsWithTitle(element, measures, false, zoom) ?? box, ROOM_CLEARANCE));
  }
  keepOff.blocked.push(...keepOff.items.map((box) => pad(box, ROOM_CLEARANCE)));
  return keepOff;
}

/** A straight run of an arrow as small padded boxes, so a slanted run does not block its whole bounding box. */
function runPieces(from: readonly [number, number], to: readonly [number, number]): Box[] {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const count = Math.min(MAX_ARROW_PIECES, Math.max(1, Math.ceil(Math.min(Math.abs(dx), Math.abs(dy)) / ROOM_CLEARANCE)));
  const pieces: Box[] = [];
  for (let piece = 0; piece < count; piece += 1) {
    const x = from[0] + (dx * piece) / count;
    const y = from[1] + (dy * piece) / count;
    pieces.push(pad({ x: Math.min(x, x + dx / count), y: Math.min(y, y + dy / count), w: Math.abs(dx / count), h: Math.abs(dy / count) }, ROOM_NEAR));
  }
  return pieces;
}

/** The left edge that lines an item of `width` up with `box`: centered on a box a little wider, else flush left. */
function alignedLeft(box: Box, width: number): number {
  return box.w > width && box.w < 2 * width ? box.x + (box.w - width) / 2 : box.x;
}

/** The {@link ROOM_NEIGHBOURS} boxes nearest a point. */
function nearest(boxes: readonly Box[], point: Point): Box[] {
  const dot = { ...point, w: 0, h: 0 };
  return boxes
    .map((box) => ({ box, away: boxGap(box, dot) }))
    .sort((a, b) => a.away - b.away)
    .slice(0, ROOM_NEIGHBOURS)
    .map((entry) => entry.box);
}

/** Even steps from `start` over `span`, then the extra values, each once, keeping only those in range. */
function stepsAcross(start: number, span: number, extra: readonly number[]): number[] {
  const values = new Set<number>();
  for (let step = 0; step <= ROOM_STEPS; step += 1) values.add(start + (span * step) / ROOM_STEPS);
  for (const value of extra) values.add(value);
  return [...values].filter((value) => value >= start && value <= start + span);
}

/** A box grown on every side. */
function pad(box: Box, by: number): Box {
  return { x: box.x - by, y: box.y - by, w: box.w + 2 * by, h: box.h + 2 * by };
}

/** A box three times as wide and tall, around itself. */
function grow(box: Box): Box {
  return { x: box.x - box.w, y: box.y - box.h, w: 3 * box.w, h: 3 * box.h };
}

/** Whether two boxes share some area. */
function overlaps(a: Box, b: Box): boolean {
  return placementRectsOverlap(a, b, 0);
}

/** Whether `inner` lies wholly inside `outer`. */
function contains(outer: Box, inner: Box): boolean {
  return placementRectInside(inner, outer);
}

/** An axis, and the size that goes along it. */
type Axis = 'x' | 'y';
const SPAN = { x: 'w', y: 'h' } as const;

/** The empty space between two spans on one axis (0 when they meet or overlap). */
function spanGap(a: Box, b: Box, axis: Axis): number {
  const side = SPAN[axis];
  const [first, second] = a[axis] <= b[axis] ? [a, b] : [b, a];
  return Math.max(0, second[axis] - (first[axis] + first[side]));
}

/** The straight-line distance between two boxes (0 when they touch). */
function boxGap(a: Box, b: Box): number {
  return Math.hypot(spanGap(a, b, 'x'), spanGap(a, b, 'y'));
}

/** How far `inner` reaches past `outer` on one axis, on either end. */
function sticksOut(inner: Box, outer: Box, axis: Axis): number {
  const side = SPAN[axis];
  return Math.max(0, outer[axis] - inner[axis], inner[axis] + inner[side] - (outer[axis] + outer[side]));
}
