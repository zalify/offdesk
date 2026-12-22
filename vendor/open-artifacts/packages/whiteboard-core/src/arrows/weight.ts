/**
 * How an arrow's line looks at its `weight`: a thicker line has longer
 * dashes, bigger heads and circles, and its ends pulled in so the thick
 * line stays under its heads. Dashes of a thick line are fitted to it: a
 * whole dash at each end and one across every rounded corner.
 */

import type { ArrowHeadKind } from '../schema.ts';
import { arrowEndNeighbor } from './bow.ts';
import { ARROW_CIRCLE_RADIUS, ARROW_STROKE, THIN_ARROW_STROKE } from './labels.ts';
import type { ArrowGeometry } from './layout.ts';
import { roundedRouteCorners, type RoutePoint } from './routing.ts';

/** The look of an arrow's line and heads. */
export interface ArrowStrokeLook {
  width: number;
  dash: readonly number[];
  /** Length of a head. */
  head: number;
  /** Half a head's width, as a share of its length. */
  wing: number;
  /** Radius of a circle end. */
  ring: number;
  /** A thick line: dashes fitted to it, ends pulled in, and dashed heads drawn with a stem. */
  stem: boolean;
}

/** The look of an arrow without a weight. */
export const PLAIN_ARROW_LOOK: ArrowStrokeLook = {
  width: ARROW_STROKE.width,
  dash: ARROW_STROKE.dash,
  head: ARROW_STROKE.head,
  wing: ARROW_STROKE.wing,
  ring: ARROW_CIRCLE_RADIUS,
  stem: false,
};

/** Most dashes a fitted pattern has; past this the plain pattern repeats. */
const MOST_FITTED_DASHES = 100;
/** Least a fitted piece's dashes and gaps are scaled to before the piece is drawn solid. */
const LEAST_DASH_SCALE = 0.75;

/** The look of an arrow drawn at `weight` (the plain look without one). */
export function arrowStrokeLook(weight: number | undefined): ArrowStrokeLook {
  if (weight === undefined) return PLAIN_ARROW_LOOK;
  const extra = weight - THIN_ARROW_STROKE.width;
  return {
    width: weight,
    dash: THIN_ARROW_STROKE.dash.map((length) => length + extra * 2),
    head: THIN_ARROW_STROKE.head + extra * 2,
    wing: THIN_ARROW_STROKE.wing,
    ring: ARROW_CIRCLE_RADIUS + extra * 0.75,
    stem: true,
  };
}

/** How much wider than the thin line a thick line is. */
function extraWidth(look: ArrowStrokeLook): number {
  return look.stem ? Math.max(0, look.width - THIN_ARROW_STROKE.width) : 0;
}

/**
 * A thick arrow's line with its ends pulled in by half the extra width
 * (never more than a quarter of the last piece), and each end's look with
 * its head and circle no bigger than the line has room for.
 */
export function weightedArrowLine(
  line: ArrowGeometry,
  heads: readonly [ArrowHeadKind, ArrowHeadKind],
  look: ArrowStrokeLook,
): { line: ArrowGeometry; ends: readonly [ArrowStrokeLook, ArrowStrokeLook] } {
  const inset = extraWidth(look) / 2;
  if (inset === 0) return { line, ends: [look, look] };
  // A head has its own leg on a route; on a line it has its share of the line, or all of it when the other end is bare.
  const share = Math.hypot(line.x2 - line.x1, line.y2 - line.y1) / (heads.includes('none') ? 1 : 2);
  const routed = (line.elbow?.length ?? 0) > 2;
  const placed = (['from', 'to'] as const).map((end) => {
    const tip = end === 'from' ? { x: line.x1, y: line.y1 } : { x: line.x2, y: line.y2 };
    const toward = arrowEndNeighbor(line, end);
    const leg = Math.hypot(tip.x - toward.x, tip.y - toward.y) || 1;
    const step = Math.min(inset, leg / 4) / leg;
    const at: RoutePoint = [tip.x + (toward.x - tip.x) * step, tip.y + (toward.y - tip.y) * step];
    return { at, look: headWithin(look, (routed ? leg : share) - inset - look.width) };
  });
  const [from, to] = placed as [(typeof placed)[number], (typeof placed)[number]];
  return { line: withEnds(line, from.at, to.at), ends: [from.look, to.look] };
}

/** `look` with its head and circle no bigger than `room` allows (never smaller than the plain ones). */
function headWithin(look: ArrowStrokeLook, room: number): ArrowStrokeLook {
  const head = Math.min(look.head, Math.max(THIN_ARROW_STROKE.head, room));
  const ring = Math.min(look.ring, Math.max(ARROW_CIRCLE_RADIUS, room / 2));
  return { ...look, head, ring };
}

/** `line` with its ends (and a route's first and last points) at `from` and `to`. */
function withEnds(line: ArrowGeometry, from: RoutePoint, to: RoutePoint): ArrowGeometry {
  const moved: ArrowGeometry = { ...line, x1: from[0], y1: from[1], x2: to[0], y2: to[1] };
  if (line.elbow) moved.elbow = [from, ...line.elbow.slice(1, -1), to];
  return moved;
}

const distance = (a: RoutePoint, b: RoutePoint): number => Math.hypot(b[0] - a[0], b[1] - a[1]);

/**
 * The dash pattern of a dashed arrow. A thick line's pattern is fitted to its
 * pieces (the stretches between rounded corners, each with half of the
 * corners beside it): a whole dash at each end of the arrow, half a dash on
 * each side of a corner, and the dashes and gaps between scaled to fit. A
 * piece too short to fit dashes is drawn solid.
 */
export function fittedArrowDash(line: ArrowGeometry, heads: readonly [ArrowHeadKind, ArrowHeadKind], look: ArrowStrokeLook): readonly number[] {
  if (!look.stem) return look.dash;
  const [dash = 0, gap = 0] = look.dash;
  const start: RoutePoint = [line.x1, line.y1];
  const end: RoutePoint = [line.x2, line.y2];
  const corners = line.elbow ? roundedRouteCorners(line.elbow, [heads[0] !== 'none', heads[1] !== 'none']) : [];
  const halfCorner = (index: number): number => {
    const corner = corners[index];
    return corner === undefined ? 0 : (2 * distance(corner.a, corner.b) + distance(corner.a, corner.corner) + distance(corner.corner, corner.b)) / 6;
  };
  const pieces =
    line.curve && !line.elbow
      ? [line.curve.points.reduce((sum, point, index, points) => sum + (index === 0 ? 0 : distance(points[index - 1]!, point)), 0)]
      : [...corners, undefined].map((corner, index) => halfCorner(index - 1) + distance(corners[index - 1]?.b ?? start, corner?.a ?? end) + halfCorner(index));
  const endDashes = (index: number): [number, number] => [index === 0 ? dash : dash / 2, index === pieces.length - 1 ? dash : dash / 2];
  const gaps = pieces.map((length, index) => {
    const [first, last] = endDashes(index);
    return Math.max(0, Math.round((length - first - last + dash) / (dash + gap)));
  });
  if (gaps.reduce((sum, count) => sum + count, 0) > MOST_FITTED_DASHES) return look.dash;
  const pattern = [0];
  const extend = (length: number): void => {
    pattern[pattern.length - 1] = (pattern.at(-1) ?? 0) + length;
  };
  pieces.forEach((length, index) => {
    const [first, last] = endDashes(index);
    const count = gaps[index] ?? 0;
    const scale = length / (first + last + (count - 1) * dash + count * gap);
    if (count === 0 || scale < LEAST_DASH_SCALE) return extend(length);
    extend(first * scale);
    for (let step = 1; step <= count; step++) pattern.push(gap * scale, (step === count ? last : dash) * scale);
  });
  extend(dash);
  return [...pattern, gap];
}

/** SVG `d` of an arrow head at `tip` pointing away from `from`; a dashed thick line's head has a stem. */
export function arrowHeadPathData(tip: { x: number; y: number }, from: { x: number; y: number }, look: ArrowStrokeLook = PLAIN_ARROW_LOOK, dashed = false): string {
  const length = Math.hypot(tip.x - from.x, tip.y - from.y) || 1;
  const ux = (tip.x - from.x) / length;
  const uy = (tip.y - from.y) / length;
  const back = { x: tip.x - ux * look.head, y: tip.y - uy * look.head };
  const wing = look.head * look.wing;
  const chevron = `M ${back.x - uy * wing} ${back.y + ux * wing} L ${tip.x} ${tip.y} L ${back.x + uy * wing} ${back.y - ux * wing}`;
  return dashed && look.stem ? `${chevron} M ${tip.x} ${tip.y} L ${back.x} ${back.y}` : chevron;
}

/** The middle of a circle end of radius `ring` at `tip`, set back toward `from`. */
export function arrowRingCenter(tip: { x: number; y: number }, from: { x: number; y: number }, ring: number): { x: number; y: number } {
  const length = Math.hypot(from.x - tip.x, from.y - tip.y) || 1;
  return { x: tip.x + ((from.x - tip.x) / length) * ring, y: tip.y + ((from.y - tip.y) / length) * ring };
}
