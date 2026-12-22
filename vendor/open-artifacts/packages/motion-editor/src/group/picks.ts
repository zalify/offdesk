/**
 * Several things picked on the picture at once: which they are, and the move and scale that carries them all (a view:
 * scale `k` about the film's top left, then a shift of `x`, `y` film pixels).
 */

/** `copy`: a duplicate made by hand, by its entry (its row id changes as the layers are read again). */
export type PickKind = 'layer' | 'copy' | 'title' | 'laid';

export interface Pick {
  kind: PickKind;
  id: string;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface View {
  k: number;
  x: number;
  y: number;
}

export type GroupCorner = 'nw' | 'ne' | 'sw' | 'se';

export const GROUP_CORNERS: readonly GroupCorner[] = ['nw', 'ne', 'sw', 'se'];
export const SAME_VIEW: View = { k: 1, x: 0, y: 0 };
/** Screen pixels a press goes before it sweeps. */
export const SWEEP_SLOP_PX = 5;
/** An arrow key moves the group this share of the picture (ten times with Shift). */
export const KEY_STEP = 0.01;
/** Arrow keys write once they rest this long. */
export const KEYS_SETTLE_MS = 600;
/** How long a change waits for the layers to be read again before it gives up. */
export const GROUP_WAIT_MS = 20_000;
/** A thing this much of the picture (or more) is the backdrop: a press on it sweeps. */
const COVER_SHARE = 0.9;
const SCALE_FLOOR = 0.05;
const SCALE_CEILING = 20;

export const pickKey = (pick: Pick): string => `${pick.kind} ${pick.id}`;
export const samePick = (a: Pick, b: Pick): boolean => a.kind === b.kind && a.id === b.id;

/** `first`, then `then`. */
export const composeView = (first: View, then: View): View => ({
  k: first.k * then.k,
  x: first.x * then.k + then.x,
  y: first.y * then.k + then.y,
});

/** Scale `k` holding `origin` where it is. */
export const zoomAbout = (origin: { x: number; y: number }, k: number): View => ({ k, x: origin.x * (1 - k), y: origin.y * (1 - k) });

/** Where a box lands: its middle carried by the view, its size scaled (or `size` when given). */
export function viewRect(view: View, rect: Rect, size: { w: number; h: number } = { w: rect.w * view.k, h: rect.h * view.k }): Rect {
  const mx = (rect.x + rect.w / 2) * view.k + view.x;
  const my = (rect.y + rect.h / 2) * view.k + view.y;
  return { x: mx - size.w / 2, y: my - size.h / 2, w: size.w, h: size.h };
}

export function boundsOf(rects: readonly Rect[]): Rect | null {
  if (rects.length === 0) return null;
  const left = Math.min(...rects.map((r) => r.x));
  const top = Math.min(...rects.map((r) => r.y));
  const right = Math.max(...rects.map((r) => r.x + r.w));
  const bottom = Math.max(...rects.map((r) => r.y + r.h));
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** Whether two stretches along one axis, each a start and a length, share any point. */
const stretchesMeet = (start: number, length: number, otherStart: number, otherLength: number): boolean =>
  Math.max(start, otherStart) <= Math.min(start + length, otherStart + otherLength);

export const boxesTouch = (a: Rect, b: Rect): boolean => stretchesMeet(a.x, a.w, b.x, b.w) && stretchesMeet(a.y, a.h, b.y, b.h);

export const pointIn = (rect: Rect | null, point: { x: number; y: number }): boolean =>
  rect !== null && point.x >= rect.x && point.x <= rect.x + rect.w && point.y >= rect.y && point.y <= rect.y + rect.h;

export const coversFilm = (rect: Rect, film: { width: number; height: number }): boolean =>
  rect.w * rect.h >= COVER_SHARE * film.width * film.height;

/** The corner across from `corner`. */
export const oppositeCorner = (rect: Rect, corner: GroupCorner): { x: number; y: number } => ({
  x: corner.includes('w') ? rect.x + rect.w : rect.x,
  y: corner.includes('n') ? rect.y + rect.h : rect.y,
});

/**
 * Adds `pick`, or takes it out when it is in. Adding a layer drops what holds it or what it holds (`inside(outer,
 * inner)` says when a layer is inside another).
 */
export function togglePick(picks: readonly Pick[], pick: Pick, inside: (outer: Pick, inner: Pick) => boolean = () => false): Pick[] {
  if (picks.some((each) => samePick(each, pick))) return picks.filter((each) => !samePick(each, pick));
  return [...picks.filter((each) => !inside(each, pick) && !inside(pick, each)), pick];
}

/** A row id's place in the tree, without its tag. */
const pathOf = (id: string): string => id.slice(0, id.lastIndexOf('/'));

/** Whether layer row `inner` is somewhere inside `outer`, by their ids. */
export const layerIdInside = (outer: string, inner: string): boolean => pathOf(inner).startsWith(`${pathOf(outer)}.`);

/** How far an arrow key moves, as shares of the picture; undefined for other keys. */
export function nudgeOf(key: string, shift: boolean, step = KEY_STEP): [number, number] | undefined {
  const size = shift ? step * 10 : step;
  const ways: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const way = ways[key];
  return way === undefined ? undefined : [way[0] * size, way[1] * size];
}

/** The scale an arrow key on a corner asks for: out from the corner grows. */
export const keyedScale = (k: number, corner: GroupCorner, [dx, dy]: [number, number]): number =>
  k + dx * (corner.includes('w') ? -1 : 1) + dy * (corner.includes('n') ? -1 : 1);

/** A thing's size now against the least it may be, and against the most, for the scale the group can take. */
export type SizeRoom = readonly [nowLeast: number, least: number, nowMost: number, most: number];

/** `k` kept to what every thing can be scaled by. */
export function limitScale(k: number, rooms: readonly SizeRoom[]): number {
  let low = SCALE_FLOOR;
  let high = SCALE_CEILING;
  for (const [nowLeast, least, nowMost, most] of rooms) {
    if (nowLeast > 0) low = Math.max(low, Math.min(1, least / nowLeast));
    if (nowMost > 0) high = Math.min(high, Math.max(1, most / nowMost));
  }
  return Math.min(high, Math.max(low, k));
}

/**
 * The shift the whole group can take: each thing kept on the picture may go less far than asked (`went`: how far
 * each went when asked for `wanted`), and none goes further than the one that went least.
 */
export function fitShift(
  wanted: { x: number; y: number },
  went: readonly { x: number; y: number }[],
  film: { width: number; height: number },
): { x: number; y: number } {
  const out = { ...wanted };
  for (const each of went)
    for (const [axis, length] of [
      ['x', film.width],
      ['y', film.height],
    ] as const) {
      const moved = each[axis];
      if (Math.abs(moved - wanted[axis]) <= Math.max(1, 0.001 * length)) continue;
      out[axis] = wanted[axis] > 0 ? Math.min(out[axis], Math.max(0, moved)) : Math.max(out[axis], Math.min(0, moved));
    }
  return out;
}

/** Space objects by equal edge gaps. Preserve the two outermost members, even when widths or heights differ. */
export function distributeOffsets(boxes: readonly Rect[], axis: 'x' | 'y'): { dx: number; dy: number }[] {
  const result = boxes.map(() => ({ dx: 0, dy: 0 }));
  if (boxes.length < 3) return result;
  const length = axis === 'x' ? 'w' : 'h';
  const order = boxes
    .map((box, index) => ({ index, start: box[axis], end: box[axis] + box[length], size: box[length] }))
    .sort((a, b) => a.start + a.end - b.start - b.end || a.start - b.start);
  const first = order[0]!,
    last = order.at(-1)!;
  const gap = (last.end - first.start - order.reduce((s, v) => s + v.size, 0)) / (boxes.length - 1);
  let cursor = first.end + gap;
  for (const current of order.slice(1, -1)) {
    const shift = Math.round((cursor - current.start) * 10) / 10;
    result[current.index] = axis === 'x' ? { dx: shift, dy: 0 } : { dx: 0, dy: shift };
    cursor += current.size + gap;
  }
  return result;
}
