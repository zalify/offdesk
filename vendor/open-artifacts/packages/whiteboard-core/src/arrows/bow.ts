/**
 * Arrows drawn by a bow instead of an elbow route (`bow`): a straight line
 * when it is 0, otherwise a curve bulging to one side. An end on an element
 * points at the element's middle and stops at its outline, a little clear of
 * it; a curve's ends leave toward its control point. An end with a stated
 * side starts at the middle of that side, unless the line would run back
 * through the element from there.
 */

import { findArrowSide, type ArrowElement, type ArrowSide, type BoardElement } from '../schema.ts';
import type { RoutePoint } from './routing.ts';
import {
  NO_ARROW_SPREAD,
  arrowEndCenter,
  arrowEndSides,
  boxSideMidpoint,
  insetArrowEndsToOutline,
  outlineHitFraction,
  type ArrowEndGeometry,
  type ArrowEndPoint,
  type ArrowGeometry,
  type ArrowRouteFields,
  type BoardIndex,
  type ElementLayoutBoxResolver,
} from './layout.ts';

/** How far a bowed arrow's ends keep from the outlines they meet, at most. */
const END_GAP = 6;
/** How far along a curve its heads aim from, at most (and never past 0.3 of the way). */
const CURVE_HEAD_AIM = 10;
/** How far either way of the line an exit must be clear of its element, radians. */
const EXIT_SPREAD = 0.25;
/** Straight pieces a curve is drawn and hit with: about one per this length, an even count within the bounds. */
const CURVE_STEP = { length: 40, least: 16, most: 64 };

const OUTWARD: Readonly<Record<ArrowSide, ArrowEndPoint>> = {
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

/** The control point of the curve from `a` to `b` that bows by `bow`. */
export function bowControl(a: ArrowEndPoint, b: ArrowEndPoint, bow: number, bowAt = 0.5): ArrowEndPoint {
  // A quadratic at t = 1/2 gives its control point half the weight.
  const slide = bow === 0 ? 0 : (bowAt - 0.5) * 2;
  const dx = b.x - a.x, dy = b.y - a.y;
  return { x: (a.x + b.x) / 2 + dx * slide - dy * bow, y: (a.y + b.y) / 2 + dy * slide + dx * bow };
}

/** The point `t` (0–1) of the way along the curve from `a` to `b` with control point `c`. */
export function curvePoint(a: ArrowEndPoint, c: ArrowEndPoint, b: ArrowEndPoint, t: number): ArrowEndPoint {
  const u = 1 - t;
  return { x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y };
}

const apart = (p: ArrowEndPoint, q: ArrowEndPoint): number => Math.hypot(q.x - p.x, q.y - p.y);

/** The curve from `a` to `b` as points close enough together to draw it with straight pieces. */
export function curvePoints(a: ArrowEndPoint, c: ArrowEndPoint, b: ArrowEndPoint): RoutePoint[] {
  // The control polygon is never shorter than the curve, so it bounds the piece length.
  const pairs = Math.ceil((apart(a, c) + apart(c, b)) / CURVE_STEP.length / 2);
  const count = Math.max(CURVE_STEP.least, Math.min(CURVE_STEP.most, pairs * 2));
  const points: RoutePoint[] = [];
  for (let step = 0; step <= count; step++) {
    const at = curvePoint(a, c, b, step / count);
    points.push([at.x, at.y]);
  }
  return points;
}

/** The middle of an arrow's line: halfway along its curve, or between its ends. */
export function arrowLineMiddle(line: ArrowGeometry): ArrowEndPoint {
  return line.curve
    ? curvePoint({ x: line.x1, y: line.y1 }, line.curve.c, { x: line.x2, y: line.y2 }, 0.5)
    : { x: (line.x1 + line.x2) / 2, y: (line.y1 + line.y2) / 2 };
}

/**
 * The point an arrow end's head points away from: a little way along a
 * curve, the neighboring route point, or the other end.
 */
export function arrowEndNeighbor(line: ArrowGeometry, end: 'from' | 'to'): ArrowEndPoint {
  if (line.curve) {
    const along = Math.min(0.3, CURVE_HEAD_AIM / (Math.hypot(line.x2 - line.x1, line.y2 - line.y1) || 1));
    return curvePoint({ x: line.x1, y: line.y1 }, line.curve.c, { x: line.x2, y: line.y2 }, end === 'from' ? along : 1 - along);
  }
  const neighbor = line.elbow?.[end === 'from' ? 1 : line.elbow.length - 2];
  if (neighbor) return { x: neighbor[0], y: neighbor[1] };
  return end === 'from' ? { x: line.x2, y: line.y2 } : { x: line.x1, y: line.y1 };
}

/** One end of a bowed arrow while it is placed. */
interface BowEnd {
  element: BoardElement | undefined;
  geometry: ArrowEndGeometry;
  /** The middle of its side (stated or facing the other end), on the outline. */
  onSide: ArrowEndPoint;
  /** The side the arrow states for this end, while it holds. */
  stated: ArrowSide | undefined;
  center: ArrowEndPoint;
}

type EndPair = readonly [ArrowEndPoint, ArrowEndPoint];

/** Where the line from `toward` to the middle of the end's element enters its outline; only for an element end without a stated side. */
function aimedAt(end: BowEnd, toward: ArrowEndPoint, layoutBox: ElementLayoutBoxResolver): ArrowEndPoint | undefined {
  if (end.element === undefined || end.stated !== undefined) return undefined;
  const hit = outlineHitFraction(end.element, toward, end.center, layoutBox);
  return hit === undefined ? undefined : { x: toward.x + (end.center.x - toward.x) * hit, y: toward.y + (end.center.y - toward.y) * hit };
}

/** True when a line leaving the end at `from` toward `toward` (and a little either way of it) clears the end's element. */
function exitClears(end: BowEnd, from: ArrowEndPoint, toward: ArrowEndPoint, layoutBox: ElementLayoutBoxResolver): boolean {
  if (end.element === undefined || !('w' in end.geometry)) return true;
  const { element } = end;
  const middle = { x: end.geometry.x + end.geometry.w / 2, y: end.geometry.y + end.geometry.h / 2 };
  const angle = Math.atan2(toward.y - from.y, toward.x - from.x);
  const reach = end.geometry.w + end.geometry.h;
  const inward = 0.1 / (Math.hypot(middle.x - from.x, middle.y - from.y) || 1);
  const justInside = { x: from.x + (middle.x - from.x) * inward, y: from.y + (middle.y - from.y) * inward };
  return [-EXIT_SPREAD, 0, EXIT_SPREAD].every((turn) => {
    const far = { x: from.x + Math.cos(angle + turn) * reach, y: from.y + Math.sin(angle + turn) * reach };
    return (outlineHitFraction(element, far, justInside, layoutBox) ?? 1) >= 1 - 2 / reach;
  });
}

/** Each end where the line from the other end (or the curve's control point) meets it. */
function placeEnds(ends: readonly [BowEnd, BowEnd], bow: number, layoutBox: ElementLayoutBoxResolver, atFraction: number): EndPair {
  const both = (pick: (end: BowEnd, index: number) => ArrowEndPoint): EndPair => [pick(ends[0], 0), pick(ends[1], 1)];
  const anchors = both((end) => (end.stated !== undefined ? end.onSide : end.center));
  const first = both((end, index) => aimedAt(end, anchors[1 - index]!, layoutBox) ?? end.onSide);
  let at = both((end, index) => (first[1 - index] === ends[1 - index]!.onSide ? (aimedAt(end, first[1 - index]!, layoutBox) ?? end.onSide) : first[index]!));
  if (bow === 0) return at;
  const halfway = bowControl(at[0], at[1], bow / 2, 0.25 + atFraction / 2);
  const before = at;
  at = both((end, index) => aimedAt(end, halfway, layoutBox) ?? before[index]!);
  for (let pass = 0; pass < 2; pass++) {
    const control = bowControl(at[0], at[1], bow, atFraction);
    const was = at;
    at = both((end, index) =>
      end.stated !== undefined || exitClears(end, was[index]!, control, layoutBox) ? was[index]! : (aimedAt(end, control, layoutBox) ?? was[index]!),
    );
    if (at[0] === was[0] && at[1] === was[1]) break;
  }
  return at;
}

const lineCache = new WeakMap<object, { by: readonly unknown[]; line: ArrowGeometry }>();

/**
 * Where an arrow drawn by its `bow` goes: straight between its ends when the
 * bow is 0, otherwise along a curve (`curve`).
 */
export function bowedArrowGeometry(
  arrow: Pick<ArrowRouteFields, 'from' | 'to' | 'fromSide' | 'toSide' | 'bowAt'>,
  bow: number,
  from: ArrowEndGeometry,
  to: ArrowEndGeometry,
  board: BoardIndex,
  layoutBox: ElementLayoutBoxResolver,
): ArrowGeometry {
  const endElement = (ref: ArrowElement['from']): BoardElement | undefined => (typeof ref === 'string' ? board.get(ref) : undefined);
  const by = [bow, arrow.bowAt, arrow.fromSide, arrow.toSide, endElement(arrow.from), endElement(arrow.to), ...Object.values(from), ...Object.values(to)];
  const cached = lineCache.get(arrow);
  if (cached && cached.by.length === by.length && cached.by.every((value, index) => value === by[index])) return cached.line;

  const sides = arrowEndSides(arrow, from, to);
  const onSides = insetArrowEndsToOutline(
    [from, to].map((end, index) => {
      const at = 'w' in end ? boxSideMidpoint(end, sides[index]!) : end;
      return [at.x, at.y] as const;
    }),
    arrow,
    board,
    sides,
    NO_ARROW_SPREAD.exits,
    layoutBox,
  );
  const endOf = (ref: ArrowElement['from'], geometry: ArrowEndGeometry, stated: ArrowSide | undefined, index: number): BowEnd => ({
    element: endElement(ref),
    geometry,
    onSide: { x: onSides[index]?.[0] ?? 0, y: onSides[index]?.[1] ?? 0 },
    stated: 'w' in geometry ? stated : undefined,
    center: arrowEndCenter(geometry),
  });
  const compute = (at: number): ArrowGeometry => {
    const ends: [BowEnd, BowEnd] = [endOf(arrow.from, from, findArrowSide(arrow.fromSide), 0), endOf(arrow.to, to, findArrowSide(arrow.toSide), 1)];

    let points = placeEnds(ends, bow, layoutBox, at);
    // A stated side the line would double back from no longer holds.
    for (let pass = 0; pass < 2; pass++) {
      const toward = (index: number): ArrowEndPoint => (bow === 0 ? points[1 - index]! : bowControl(points[0], points[1], bow, at));
      const broken = ends.filter((end, index) => end.stated !== undefined && !exitClears(end, end.onSide, toward(index), layoutBox));
      if (broken.length === 0) break;
      for (const end of broken) end.stated = undefined;
      points = placeEnds(ends, bow, layoutBox, at);
    }

    // Keep the ends a little clear of the outlines.
    const gap = Math.min(END_GAP, Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y) / 3);
    const clear = (end: BowEnd, index: number): ArrowEndPoint => {
      const at = points[index]!;
      if (!('w' in end.geometry)) return at;
      const other = points[1 - index]!;
      const way =
        end.stated !== undefined ? OUTWARD[end.stated] : at === end.onSide ? { x: other.x - at.x, y: other.y - at.y } : { x: at.x - end.center.x, y: at.y - end.center.y };
      const scale = gap / (Math.hypot(way.x, way.y) || 1);
      return { x: at.x + way.x * scale, y: at.y + way.y * scale };
    };
    const start = clear(ends[0], 0);
    const end = clear(ends[1], 1);

    let line: ArrowGeometry = { x1: start.x, y1: start.y, x2: end.x, y2: end.y };
    if (bow !== 0) {
      const c = bowControl(start, end, bow, at);
      line = { ...line, curve: { c, points: curvePoints(start, c, end) } };
    }
    return line;
  };
  const at = arrow.bowAt ?? 0.5;
  let line = compute(at);
  if (bow !== 0 && at !== 0.5 && (typeof arrow.from === 'string' || typeof arrow.to === 'string')) {
    // Move an off-center handle back just far enough to clear both hosts.
    const hits = (candidate: ArrowGeometry) => [arrow.from, arrow.to].some((ref) => {
      const item = endElement(ref);
      if (!item) return false;
      const points = candidate.curve?.points ?? [];
      return points.some(([x, y], i) => {
        const prev = points[i - 1];
        return !!prev && outlineHitFraction(item, { x: prev[0], y: prev[1] }, { x, y }, layoutBox) !== undefined;
      });
    });
    if (hits(line)) {
      let safe = 0.5, near = at;
      for (let i = 0; i < 5; i++) {
        const test = (safe + near) / 2;
        if (hits(compute(test))) near = test;
        else safe = test;
      }
      line = compute(safe);
    }
  }
  lineCache.set(arrow, { by, line });
  return line;
}
