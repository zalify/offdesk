/**
 * Marks made ready for painting: cut to a little past the frame, measured
 * against a budget of work (a drawing that would take too long to paint is
 * shown plain instead), and placed through a layer's matrix.
 */

import type { LookMark } from '../drawn-svg/look-marks.ts';
import type { SvgMatrix } from '../drawn-svg/svg-geometry.ts';

export type PaintPoint = readonly [number, number];

/** An outline to paint: points in drawing units. */
export interface PaintOutline {
  points: readonly PaintPoint[];
  closed: boolean;
}

/** Paint as the painted looks read it: `#rrggbb`, or `ink` for the pen's own color. */
export interface PaintColor {
  color: string;
  alpha: number;
}

/** A mark ready to paint. */
export interface PaintMark {
  outlines: readonly PaintOutline[];
  evenOdd: boolean;
  fill: PaintColor | undefined;
  stroke: (PaintColor & { width: number; dashes: readonly number[]; round: boolean }) | undefined;
  box: readonly [number, number, number, number];
  seed: string;
  /** A screen sketch's own paper: laid as plain paper under the paint, never washed. */
  bare?: boolean;
  /** A screen sketch's dark board: it gets no rim. */
  board?: boolean;
}

/** Work a painting may take, shared by the layers of one drawing. */
export interface PaintBudget {
  marks: number;
  /** Painted area, as a share of the frame. */
  area: number;
  /** Outline length, as a share of the frame's half perimeter. */
  length: number;
}

export const freshBudget = (): PaintBudget => ({ marks: 0, area: 0, length: 0 });

/** How far a painting may go before it is shown plain instead. */
const PAINT_LIMITS = { aspect: 12, marks: 400, area: 9, length: 60, dashRuns: 400 } as const;

/** Drawing units per paint unit times 800: the drawing's long side, kept within three short sides. */
export function paintSpan([wide, tall]: readonly [number, number]): number {
  return Math.min(Math.max(wide, tall), 3 * Math.min(wide, tall));
}

/** Area that a box grown by `grow` on every side shares with the frame. */
function sharedArea([left, top, right, bottom]: readonly number[], grow: number, frame: readonly number[]): number {
  const across = Math.min(right + grow, frame[2]!) - Math.max(left - grow, frame[0]!);
  const down = Math.min(bottom + grow, frame[3]!) - Math.max(top - grow, frame[1]!);
  return across > 0 && down > 0 ? across * down : 0;
}

/** Length of an outline. */
export function outlineLength({ points, closed }: PaintOutline): number {
  let length = 0;
  for (let index = closed ? 0 : 1; index < points.length; index++) {
    const [a, b] = [points[(index + points.length - 1) % points.length]!, points[index]!];
    length += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return length;
}

/** The box round some outlines. */
export function outlinesBounds(outlines: readonly PaintOutline[]): [number, number, number, number] {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { points } of outlines)
    for (const [x, y] of points) {
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  return [left, top, right, bottom];
}

/** A filled ring cut to a box (each side in turn). */
function cutRing(points: readonly PaintPoint[], box: readonly [number, number, number, number]): PaintPoint[] {
  let ring: PaintPoint[] = [...points];
  const sides: readonly [axis: 0 | 1, edge: number, keepBelow: boolean][] = [
    [0, box[0], false],
    [1, box[1], false],
    [0, box[2], true],
    [1, box[3], true],
  ];
  for (const [axis, edge, keepBelow] of sides) {
    const inside = (point: PaintPoint): boolean => (keepBelow ? point[axis] <= edge : point[axis] >= edge);
    const kept: PaintPoint[] = [];
    ring.forEach((point, index) => {
      const next = ring[(index + 1) % ring.length]!;
      if (inside(point)) kept.push(point);
      if (inside(point) === inside(next)) return;
      const t = (edge - point[axis]) / (next[axis] - point[axis]);
      const other = 1 - axis;
      const crossing = point[other] + (next[other] - point[other]) * t;
      kept.push(axis === 0 ? [edge, crossing] : [crossing, edge]);
    });
    ring = kept;
  }
  return ring;
}

/** A line cut to a box: the pieces that lie inside it. */
function cutLine({ points, closed }: PaintOutline, box: readonly [number, number, number, number]): PaintOutline[] {
  if (points.every(([x, y]) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3])) return [{ points, closed }];
  const pieces: PaintOutline[] = [];
  let piece: PaintPoint[] = [];
  const close = (): void => {
    if (piece.length > 1) pieces.push({ points: piece, closed: false });
    piece = [];
  };
  for (let index = 0; index < (closed ? points.length : points.length - 1); index++) {
    const [a, b] = [points[index]!, points[(index + 1) % points.length]!];
    let [enter, leave] = [0, 1];
    for (const axis of [0, 1] as const) {
      const delta = b[axis] - a[axis];
      if (delta === 0) {
        if (a[axis] < box[axis] || a[axis] > box[axis + 2]!) leave = -1;
        continue;
      }
      const [t0, t1] = [(box[axis] - a[axis]) / delta, (box[axis + 2]! - a[axis]) / delta];
      enter = Math.max(enter, Math.min(t0, t1));
      leave = Math.min(leave, Math.max(t0, t1));
    }
    const at = (t: number): PaintPoint => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    if (enter > leave) {
      close();
      continue;
    }
    if (enter > 0) close();
    if (piece.length === 0) piece.push(at(enter));
    piece.push(at(leave));
    if (leave < 1) close();
  }
  close();
  return pieces;
}

/**
 * Marks ready to paint over a `size` drawing, or `undefined` when the
 * drawing is not one to paint (a part must be drawn as it is, it is too
 * long or narrow, a line is wider than the drawing, or the work runs past
 * the budget). `frame` is the part of the drawing painted (all of it by
 * default); `budget` is shared by every layer of one drawing.
 */
export function prepareMarks(marks: readonly (LookMark & Pick<PaintMark, 'bare' | 'board'>)[], size: readonly [number, number], frame: readonly [number, number, number, number] = [0, 0, size[0], size[1]], budget: PaintBudget = freshBudget()): PaintMark[] | undefined {
  const [wide, tall] = size;
  budget.marks += marks.length;
  if (!(wide > 0 && tall > 0) || wide / tall > PAINT_LIMITS.aspect || tall / wide > PAINT_LIMITS.aspect || budget.marks > PAINT_LIMITS.marks) return undefined;
  const unit = paintSpan(size) / 800;
  const ready: PaintMark[] = [];
  for (const mark of marks) {
    if (mark.kept !== undefined) return undefined;
    const width = mark.stroke?.width ?? 0;
    if (width > Math.min(wide, tall)) return undefined;
    const reach = 40 * unit + width;
    const box = [frame[0] - reach, frame[1] - reach, frame[2] + reach, frame[3] + reach] as const;
    const outlines = mark.outlines.flatMap((outline): PaintOutline[] => {
      if (mark.fill === undefined || outline.points.length <= 2) return cutLine(outline, box);
      const ring = cutRing(outline.points, box);
      return ring.length > 2 ? [{ points: ring, closed: outline.closed }] : [];
    });
    if (outlines.length === 0) continue;
    const perimeter = outlines.reduce((sum, outline) => sum + outlineLength(outline), 0);
    if (!Number.isFinite(perimeter)) return undefined;
    const bounds = outlinesBounds(outlines);
    const frameArea = wide * tall;
    const share = sharedArea(bounds, 9 * unit + 1.6 * width, frame) / frameArea;
    if (mark.fill !== undefined) budget.area += share;
    if (mark.stroke !== undefined) budget.area += share + (width * perimeter) / frameArea;
    budget.length += perimeter / (wide + tall);
    if (budget.area > PAINT_LIMITS.area || budget.length > PAINT_LIMITS.length) return undefined;
    const pattern = mark.stroke?.dashes.reduce((sum, dash) => sum + dash, 0) ?? 0;
    ready.push({
      outlines,
      evenOdd: mark.evenOdd,
      fill: mark.fill,
      stroke: mark.stroke && { color: mark.stroke.color, alpha: mark.stroke.alpha, width: mark.stroke.width, round: mark.stroke.round, dashes: pattern > 0 && perimeter / pattern <= PAINT_LIMITS.dashRuns ? mark.stroke.dashes : [] },
      box: bounds,
      seed: mark.seed,
      ...(mark.bare === true && { bare: true }),
      ...(mark.board === true && { board: true }),
    });
  }
  return ready;
}

/** A mark moved through a matrix (its line width and dashes scaled with it). */
export function placeMark(mark: PaintMark, [a, b, c, d, e, f]: SvgMatrix): PaintMark {
  const outlines = mark.outlines.map(({ points, closed }) => ({ closed, points: points.map(([x, y]): PaintPoint => [a * x + c * y + e, b * x + d * y + f]) }));
  const grows = Math.sqrt(Math.abs(a * d - b * c));
  return {
    ...mark,
    outlines,
    box: outlinesBounds(outlines),
    stroke: mark.stroke && { ...mark.stroke, width: mark.stroke.width * grows, dashes: mark.stroke.dashes.map((dash) => dash * grows) },
  };
}

/** True when a matrix only turns, scales evenly and moves. */
export function isRigidMatrix([a, b, c, d]: SvgMatrix): boolean {
  const scale = a * a + b * b;
  return Math.abs(scale - c * c - d * d) < 1e-6 * scale && Math.abs(a * c + b * d) < 1e-6 * scale;
}
