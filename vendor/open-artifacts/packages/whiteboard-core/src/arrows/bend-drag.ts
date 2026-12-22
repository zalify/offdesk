/**
 * Dragging one leg of an elbow arrow sideways to bend its route, or the
 * middle of a bowed arrow to curve it.
 *
 * A selected elbow arrow shows a handle on each leg that can move. Dragging
 * it slides the leg across its own direction (neighboring legs stretch) and
 * stores the new route as manual `bends`. A drag that lands back on the
 * automatic route, or on the straight line between the ends, clears the
 * bends instead, so an arrow straightens by being dragged back into line.
 *
 * A selected bowed arrow (straight or curved) shows one handle on the middle
 * of its line; dragging it across the line sets the bow that takes the
 * middle there, and near the straight line it snaps straight.
 *
 * The leg handle and clearance math runs in WebAssembly
 * (`crates/open-artifacts-wb-geom/src/bend_drag.rs`). The drag itself stays here: it
 * combines board lookups and arrow layouts that already run there.
 */

import { wbGeom } from '@openartifactsai/wasm-wb-geom';
import { encodePoints } from '../geom-codec.ts';
import { distanceToSegmentSq } from '../hit-test.ts';
import { MAX_ARROW_BENDS, MAX_ARROW_BOW, arrowBow, arrowHeads, findArrowSide, type ArrowBends, type ArrowElement } from '../schema.ts';
import { arrowLineMiddle, curvePoint } from './bow.ts';
import { ARROW_LABEL_HEIGHT, type ArrowLabelBox } from './labels.ts';
import {
  NO_ARROW_SPREAD,
  arrowEndAsBox,
  arrowEndCenter,
  arrowGeometry,
  bendOrigins,
  insetArrowEndsToOutline,
  resolveArrowEndGeometry,
  routeElbowArrow,
  routePlanForArrow,
  type ArrowGeometry,
  type BoardIndex,
  type ElementLayoutBoxResolver,
} from './layout.ts';
import { partRouting } from './part-ends.ts';
import {
  ARROW_POINT_SNAP_DISTANCE,
  bendsFromRoute,
  moveRouteSegment,
  routeFromBendsOrUndefined,
  type RouteBends,
  type RoutePoint,
} from './routing.ts';

/** How close (screen pixels) a dragged leg counts as back on the automatic route. */
export const ARROW_LEG_GRAB_PX = 4;

/** Extra room a fitted manual route must keep from the end boxes to count as routable. */
export const BEND_FIT_TOLERANCE = 4;

/** Handle reach from an arrow end, screen pixels: a leg handle this close to an end moves along the leg. */
export const ARROW_LEG_HANDLE_REACH = { fine: 24, coarse: 40 } as const;

/** The arrow without a manual route (no `bends`, `jog` or `bow`). */
function withoutRoute(arrow: ArrowElement): ArrowElement {
  const { bends: _bends, jog: _jog, bow: _bow, bowAt: _bowAt, ...rest } = arrow;
  return rest;
}

/**
 * The shortest end leg each end of `route` must keep: room for the arrow
 * head (bounded by how long the end leg already is, on this route or the
 * automatic one), or the plain minimum for an end without a head.
 */
export function arrowEndClearances(arrow: ArrowElement, route: readonly RoutePoint[], board: BoardIndex, layoutBox: ElementLayoutBoxResolver): [number, number] {
  const auto = arrowGeometry(withoutRoute(arrow), board, layoutBox)?.elbow ?? [];
  const heads = arrowHeads(arrow);
  const values = wbGeom().arrow_end_clearances(encodePoints(route), encodePoints(auto), heads[0] !== 'none', heads[1] !== 'none');
  return [values[0]!, values[1]!];
}

/**
 * What dragging leg `leg` of `route` to the point `x, y` does to the
 * arrow's manual route:
 * - `'same'`: the leg cannot move there (nothing changes);
 * - bends: the new manual route;
 * - `null`: the drag lands on the automatic or straight route (clear the bends);
 * - `undefined`: no valid route (keep the last one).
 *
 * `tolerance` is how close (board units) counts as landing on a route.
 */
export function bendsForDraggedSegment(
  arrow: ArrowElement,
  route: readonly RoutePoint[],
  leg: number,
  x: number,
  y: number,
  tolerance: number,
  board: BoardIndex,
  layoutBox: ElementLayoutBoxResolver,
): ArrowBends | null | undefined | 'same' {
  const parts = partRouting(arrow, board, layoutBox);
  if (parts === undefined) return segmentBends(arrow, route, leg, x, y, tolerance, board, layoutBox);
  // An arrow to a part of a screen sketch is dragged as routed to the part's band; its bends must still bend it as stored.
  const routed = parts.arrow === arrow ? undefined : arrowGeometry(parts.arrow, parts.board, layoutBox)?.elbow;
  const bends = segmentBends(parts.arrow, routed?.length === route.length ? routed : route, leg, x, y, tolerance, parts.board, layoutBox);
  if (parts.arrow === arrow || bends === null || bends === undefined || bends === 'same') return bends;
  return arrowGeometry({ ...arrow, bends }, board, layoutBox)?.bent === undefined ? undefined : bends;
}

function segmentBends(
  arrow: ArrowElement,
  route: readonly RoutePoint[],
  leg: number,
  x: number,
  y: number,
  tolerance: number,
  board: BoardIndex,
  layoutBox: ElementLayoutBoxResolver,
): ArrowBends | null | undefined | 'same' {
  const legStart = route[leg];
  const legEnd = route[leg + 1];
  const fromEnd = resolveArrowEndGeometry(arrow.from, board, layoutBox);
  const toEnd = resolveArrowEndGeometry(arrow.to, board, layoutBox);
  if (!legStart || !legEnd || !fromEnd || !toEnd) return undefined;
  const horizontal = Math.abs(legEnd[0] - legStart[0]) >= Math.abs(legEnd[1] - legStart[1]);
  const dragged = moveRouteSegment(route, leg, horizontal ? y : x, ['w' in fromEnd, 'w' in toEnd], arrowEndClearances(arrow, route, board, layoutBox));
  if (dragged.length === route.length && dragged.every((point, index) => point[0] === route[index]?.[0] && point[1] === route[index]?.[1])) return 'same';

  const unbent = withoutRoute(arrow);
  const straight = arrowGeometry(unbent, board, layoutBox);
  // A drag that keeps every corner on the straight line between the ends straightens the arrow.
  const straightResult =
    straight?.elbow?.length === 2 && dragged.every((point) => distanceToSegmentSq(point[0], point[1], straight.x1, straight.y1, straight.x2, straight.y2) < ARROW_POINT_SNAP_DISTANCE ** 2)
      ? null
      : undefined;
  const fit = bendsFromRoute(dragged);
  if (fit === undefined) return straightResult;
  // One bend back at the middle of a straight arrow: straight again.
  if (straight?.elbow?.length === 2 && fit.at.length === 1 && Math.abs((fit.at[0] ?? NaN) - (fit.first === 'h' ? straight.x1 + straight.x2 : straight.y1 + straight.y2) / 2) < tolerance) return null;
  if (fit.at.length > MAX_ARROW_BENDS) return undefined;

  const origins = bendOrigins(fit.first, fit.at.length, arrowEndCenter(fromEnd), arrowEndCenter(toEnd));
  const bends: ArrowBends = [fit.first, ...fit.at.map((at, index) => at - origins[index]!)];
  const candidate: ArrowElement = { ...unbent, bends };
  const candidateLine = arrowGeometry(candidate, board, layoutBox);
  if (!candidateLine?.bent) return straightResult;

  // Landing on the automatic route clears the bends.
  const matchesStraight = (elbow: readonly RoutePoint[] | undefined): boolean =>
    straight?.elbow?.length === elbow?.length &&
    (straight?.elbow ?? []).every((point, index) => Math.abs(point[0] - (elbow?.[index]?.[0] ?? NaN)) < tolerance && Math.abs(point[1] - (elbow?.[index]?.[1] ?? NaN)) < tolerance);
  const unbentPlan = routePlanForArrow(unbent, board, layoutBox);
  const autoExits = routeElbowArrow(unbent, fromEnd, toEnd, unbentPlan)?.exits ?? NO_ARROW_SPREAD.exits;
  const autoRoute = routeElbowArrow(candidate, fromEnd, toEnd, { exits: autoExits, stagger: 0, ...(unbentPlan.sides ? { sides: unbentPlan.sides } : {}) });
  if (
    matchesStraight(candidateLine.elbow) ||
    (autoRoute?.bent && autoRoute.pts.length === candidateLine.elbow?.length && matchesStraight(insetArrowEndsToOutline(autoRoute.pts, arrow, board, autoRoute.sides, autoRoute.exits, layoutBox)))
  )
    return null;

  // Keep the new bends when they route (with or without spreading); when the
  // old route did not route either, keep them anyway rather than getting stuck.
  const exitOptions = [NO_ARROW_SPREAD.exits, routePlanForArrow(candidate, board, layoutBox).exits];
  const routable = (bendsFit: RouteBends | undefined): boolean =>
    bendsFit === undefined ||
    exitOptions.some(
      (exits) =>
        routeFromBendsOrUndefined(
          arrowEndAsBox(fromEnd),
          'w' in fromEnd ? findArrowSide(arrow.fromSide) : undefined,
          arrowEndAsBox(toEnd),
          'w' in toEnd ? findArrowSide(arrow.toSide) : undefined,
          bendsFit.first,
          bendsFit.at,
          BEND_FIT_TOLERANCE,
          exits,
        ) !== undefined,
    );
  return routable(fit) || !routable(bendsFromRoute(route)) ? bends : straightResult;
}

/** A handle that drags one leg of an arrow. */
export interface ArrowLegHandle {
  /** Index of the leg (it runs from route point `leg` to `leg + 1`). */
  leg: number;
  /** Where the handle sits, board units. */
  x: number;
  y: number;
  /** Whether the leg runs horizontally (the handle drags up and down). */
  level: boolean;
}

/** Room a bow handle keeps from a label on the line, past half the label. */
const BOW_HANDLE_LABEL_ROOM = 18;
/** Farthest a bow handle slides off the middle for a label, as a share of the way along the line. */
const BOW_HANDLE_MOST_SLIDE = 0.3;

/** The handle of a bowed arrow drawn as `line`: on the middle of its line, slid back off a label on it; none within `reach` of an end. */
function bowHandle(line: ArrowGeometry, label: ArrowLabelBox | undefined, reach: number): ArrowLegHandle[] {
  const from = { x: line.x1, y: line.y1 };
  const to = { x: line.x2, y: line.y2 };
  const span = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const level = Math.abs(to.x - from.x) >= Math.abs(to.y - from.y);
  const slide = label?.onLine ? Math.min(BOW_HANDLE_MOST_SLIDE, ((level ? label.w : ARROW_LABEL_HEIGHT) / 2 + BOW_HANDLE_LABEL_ROOM) / span) : 0;
  const at = curvePoint(from, line.curve?.c ?? arrowLineMiddle(line), to, 0.5 - slide);
  const nearEnd = [from, to].some((end) => Math.hypot(at.x - end.x, at.y - end.y) < reach);
  return nearEnd ? [] : [{ leg: 0, x: at.x, y: at.y, level }];
}

/**
 * The leg handles of a selected arrow drawn as `line`: one at the middle of
 * each leg that can move, slid along the leg off the label and away from the
 * end handles. A straight arrow gets no handle too close to its ends. A
 * bowed arrow has one handle, on the middle of its line.
 *
 * `zoom` is the camera zoom; `coarse` is a touch pointer (wider reach).
 */
export function arrowLegHandles(arrow: ArrowElement, line: ArrowGeometry, board: BoardIndex, layoutBox: ElementLayoutBoxResolver, label: ArrowLabelBox | undefined, zoom: number, coarse: boolean): ArrowLegHandle[] {
  const elbow = line.elbow;
  const reach = (coarse ? ARROW_LEG_HANDLE_REACH.coarse : ARROW_LEG_HANDLE_REACH.fine) / zoom;
  if (!elbow) return arrowBow(arrow) === undefined ? [] : bowHandle(line, label, reach);
  const clearances = arrowEndClearances(arrow, elbow, board, layoutBox);
  const labelValues = label ? Float64Array.of(1, label.onLine ? 1 : 0, label.x, label.y, label.w, label.h) : new Float64Array(6);
  const lineValues = Float64Array.of(line.x1, line.y1, line.x2, line.y2, line.bent ? 1 : 0);
  const values = wbGeom().arrow_leg_handles(encodePoints(elbow), typeof arrow.from === 'string', typeof arrow.to === 'string', clearances[0], clearances[1], labelValues, reach, zoom, lineValues);
  const handles: ArrowLegHandle[] = [];
  for (let index = 0; index + 3 < values.length; index += 4) handles.push({ leg: values[index]!, x: values[index + 1]!, y: values[index + 2]!, level: values[index + 3] === 1 });
  return handles;
}

/** How close a dragged bow handle's bow is found. */
const BOW_FOUND_WITHIN = 0.005;
/** Least sideways drag of a bow handle that changes the bow, board units. */
const LEAST_BOW_PULL = 1;

/**
 * The bow `arrow` takes when its bow handle is dragged by (`dx`, `dy`): the
 * bow (within {@link MAX_ARROW_BOW}, to two decimals) that takes the middle
 * of its line as far across the straight line as the handle went; 0 when
 * that lands within `snap` of the straight line; the bow it has for a drag
 * along the line. `undefined` for an arrow without a bow, or ends that
 * cannot be placed.
 */
export function bowForDraggedHandle(arrow: ArrowElement, dx: number, dy: number, snap: number, board: BoardIndex, layoutBox: ElementLayoutBoxResolver): number | undefined {
  const bow = arrowBow(arrow);
  const straight = arrowGeometry({ ...arrow, bow: 0 }, board, layoutBox);
  if (bow === undefined || straight === undefined) return undefined;
  const chord = { x: straight.x2 - straight.x1, y: straight.y2 - straight.y1 };
  const span = Math.hypot(chord.x, chord.y) || 1;
  const across = (x: number, y: number): number => (y * chord.x - x * chord.y) / span;
  const middleAcross = (tried: number): number => {
    const middle = arrowLineMiddle(arrowGeometry({ ...arrow, bow: tried }, board, layoutBox) ?? straight);
    return across(middle.x, middle.y);
  };
  const pull = across(dx, dy);
  if (Math.abs(pull) < LEAST_BOW_PULL) return bow;
  const wanted = middleAcross(bow) + pull;
  if (Math.abs(wanted - middleAcross(0)) < snap) return 0;
  let low = -MAX_ARROW_BOW;
  let high = MAX_ARROW_BOW;
  while (high - low > BOW_FOUND_WITHIN) {
    const tried = (low + high) / 2;
    if (middleAcross(tried) < wanted) low = tried;
    else high = tried;
  }
  return Math.round(((low + high) / 2) * 100) / 100 + 0;
}

/** Project the dragged handle onto the chord as well as its normal.
 * The half-way snap is in board units, independent of arrow length. */
export function curveForDraggedHandle(
  arrow: ArrowElement, dx: number, dy: number, snap: number, board: BoardIndex, layoutBox: ElementLayoutBoxResolver,
): Pick<ArrowElement, 'bow' | 'bowAt'> | undefined {
  const geometry = arrowGeometry(arrow, board, layoutBox);
  if (!geometry || arrowBow(arrow) === undefined) return undefined;
  const vx = geometry.x2 - geometry.x1, vy = geometry.y2 - geometry.y1;
  const length = Math.hypot(vx, vy);
  if (length < 1e-6) return { bow: arrow.bow, bowAt: arrow.bowAt };
  const shift = (dx * vx + dy * vy) / (length * length);
  const start = arrow.bow ? (arrow.bowAt ?? 0.5) : 0.5;
  const fraction = Math.abs(start + shift - 0.5) * length < snap ? 0.5 : start + shift;
  const bound = MAX_ARROW_BOW / 2;
  const bowAt = Math.round(Math.min(0.5 + bound, Math.max(0.5 - bound, fraction)) * 1000) / 1000;
  const bow = bowForDraggedHandle({ ...arrow, bowAt }, dx, dy, snap, board, layoutBox);
  return bow && bowAt !== 0.5 ? { bow, bowAt } : { bow };
}
