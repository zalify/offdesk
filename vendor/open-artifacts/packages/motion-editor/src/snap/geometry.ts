/**
 * Snapping something moved on the picture: its edges and middle are caught by the edges and middles of the picture
 * and of what else shows, within a few pixels. All sizes here are pixels of the picture as drawn.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Axis = 'x' | 'y';

/** A line something can be caught by: an edge or a middle, across one axis at `at`. */
export interface Guide {
  axis: Axis;
  at: number;
  kind: 'edge' | 'center';
}

/** How near (pixels) a line has to be to catch. */
export const SNAP_PX = 8;

const AXES: readonly Axis[] = ['x', 'y'];
const start = (rect: Rect, axis: Axis): number => (axis === 'x' ? rect.x : rect.y);
const size = (rect: Rect, axis: Axis): number => (axis === 'x' ? rect.w : rect.h);

/** The lines of some rects: each one's two edges and its middle, on both axes. */
export function guidesOf(rects: Iterable<Rect>): Guide[] {
  const out: Guide[] = [];
  for (const rect of rects) {
    for (const axis of AXES) {
      const from = start(rect, axis);
      const across = size(rect, axis);
      out.push({ axis, at: from, kind: 'edge' }, { axis, at: from + across / 2, kind: 'center' }, { axis, at: from + across, kind: 'edge' });
    }
  }
  return out;
}

interface Catch {
  shift: number;
  guide: Guide;
}

/** The nearest catch on one axis: a shift that puts a mark of the rect on a line of its kind (a middle wins a tie). */
function nearestCatch(rect: Rect, axis: Axis, guides: readonly Guide[], reach: number): Catch | null {
  const marks = guidesOf([rect]).filter((mark) => mark.axis === axis);
  let best: Catch | null = null;
  for (const guide of guides) {
    if (guide.axis !== axis || !Number.isFinite(guide.at)) continue;
    for (const mark of marks) {
      if (mark.kind !== guide.kind) continue;
      const shift = guide.at - mark.at;
      const far = Math.abs(shift);
      if (far > reach) continue;
      const nearer = best === null || far < Math.abs(best.shift) || (far === Math.abs(best.shift) && guide.kind === 'center' && best.guide.kind !== 'center');
      if (nearer) best = { shift, guide };
    }
  }
  return best;
}

export interface Snapped {
  dx: number;
  dy: number;
  /** The lines that caught it. */
  hits: Guide[];
}

/** How far to shift a moved rect so it is caught, on the axes asked (both by default). */
export function snapRect(rect: Rect, guides: readonly Guide[], reach = SNAP_PX, axes: Partial<Record<Axis, boolean>> = { x: true, y: true }): Snapped {
  const out: Snapped = { dx: 0, dy: 0, hits: [] };
  for (const axis of AXES) {
    if (axes[axis] !== true) continue;
    const found = nearestCatch(rect, axis, guides, reach);
    if (found === null) continue;
    if (axis === 'x') out.dx = found.shift;
    else out.dy = found.shift;
    out.hits.push(found.guide);
  }
  return out;
}

export interface Point {
  x: number;
  y: number;
}

/**
 * A point caught by the nearest line on each axis asked. With `along`, the point may only slide along that direction:
 * it goes to the nearer catch, and keeps the other line too when it lands on it.
 */
export function snapPoint(point: Point, guides: readonly Guide[], reach = SNAP_PX, axes: Partial<Record<Axis, boolean>> = { x: true, y: true }, along: Point | null = null): Point & { hits: Guide[] } {
  const nearest: Partial<Record<Axis, { far: number; guide: Guide }>> = {};
  for (const guide of guides) {
    if (axes[guide.axis] !== true || !Number.isFinite(guide.at)) continue;
    const slope = along === null ? 1 : Math.max(1, Math.abs(guide.axis === 'x' ? along.y / along.x : along.x / along.y));
    const far = Math.abs(guide.at - point[guide.axis]) * slope;
    const known = nearest[guide.axis];
    if (far <= reach && (known === undefined || far < known.far)) nearest[guide.axis] = { far, guide };
  }
  if (along === null) {
    const hits = AXES.flatMap((axis) => (nearest[axis] === undefined ? [] : [nearest[axis].guide]));
    return { x: nearest.x?.guide.at ?? point.x, y: nearest.y?.guide.at ?? point.y, hits };
  }
  const first = [nearest.x, nearest.y].filter((hit) => hit !== undefined).sort((a, b) => a.far - b.far)[0];
  if (first === undefined) return { ...point, hits: [] };
  const axis = first.guide.axis;
  const t = (first.guide.at - point[axis]) / along[axis];
  const slid = { x: point.x + t * along.x, y: point.y + t * along.y };
  slid[axis] = first.guide.at;
  const other = nearest[axis === 'x' ? 'y' : 'x'];
  const both = other !== undefined && Math.abs(other.guide.at - slid[other.guide.axis]) <= 0.5;
  return { ...slid, hits: both ? [first.guide, other.guide] : [first.guide] };
}

/** Which way a dragged handle pulls on each axis: -1 the left or top side, 1 the right or bottom, 0 neither. */
export interface Pull {
  x: -1 | 0 | 1;
  y: -1 | 0 | 1;
}

/**
 * A corner or side of `rect` dragged by `dx`, `dy`, caught by lines in front of the side it pulls (so the rect does
 * not fold over). With `keepRatio` a corner slides along the rect's diagonal.
 */
export function snapHandle(rect: Rect, pull: Pull, dx: number, dy: number, guides: readonly Guide[], reach = SNAP_PX, keepRatio = false): Snapped {
  const corner = { x: pull.x < 0 ? rect.x : rect.x + rect.w, y: pull.y < 0 ? rect.y : rect.y + rect.h };
  const diagonal = keepRatio && pull.x !== 0 && pull.y !== 0 && rect.w > 0 && rect.h > 0 ? { x: pull.x * rect.w, y: pull.y * rect.h } : null;
  let to = { x: corner.x + dx, y: corner.y + dy };
  if (diagonal !== null) {
    const tx = dx / diagonal.x;
    const ty = dy / diagonal.y;
    const t = Math.abs(tx) >= Math.abs(ty) ? tx : ty;
    to = { x: corner.x + t * diagonal.x, y: corner.y + t * diagonal.y };
  }
  const inFront = guides.filter((guide) => {
    const sign = guide.axis === 'x' ? (pull.x < 0 ? -1 : 1) : pull.y < 0 ? -1 : 1;
    return sign * (guide.at - corner[guide.axis]) + size(rect, guide.axis) > 0.5;
  });
  const caught = snapPoint(to, inFront, reach, { x: pull.x !== 0, y: pull.y !== 0 }, diagonal);
  if (caught.hits.length === 0) return { dx, dy, hits: [] };
  return { dx: pull.x !== 0 ? caught.x - corner.x : dx, dy: pull.y !== 0 ? caught.y - corner.y : dy, hits: caught.hits };
}

/**
 * The lines to draw for what caught `rect`: only those its own edges or middle now lie on, kept inside the picture
 * (`width` by `height`) so the far edge shows.
 */
export function guidesToDraw(hits: readonly Guide[], rect: Rect, width: number, height: number): Guide[] {
  const own = guidesOf([rect]);
  return hits.flatMap((hit) => {
    const across = hit.axis === 'x' ? width : height;
    const lies = own.some((line) => line.axis === hit.axis && Math.abs(line.at - hit.at) <= Math.max(0.5, across / 1000));
    return lies ? [{ ...hit, at: Math.min(hit.at, across - 1) }] : [];
  });
}

/** A rect given as fractions of the picture, in its pixels. */
export const inPixels = (rect: Rect, width: number, height: number): Rect => ({ x: rect.x * width, y: rect.y * height, w: rect.w * width, h: rect.h * height });
