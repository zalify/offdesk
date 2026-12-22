/**
 * Lifting an arrow off the items it joins: the same line, drawn the same
 * way, with both ends turned into free points where it meets the items now.
 * A drag on a selected arrow's line moves it this way.
 */

import { MAX_ARROW_BENDS, MAX_ARROW_BOW, findArrowSide, type ArrowElement, type ArrowEndSide } from '../schema.ts';
import { arrowGeometry, bendOrigins, type BoardIndex, type ElementLayoutBoxResolver } from './layout.ts';
import { bendsFromRoute, type RoutePoint } from './routing.ts';

/** Whether an end side is a spot of its own on the item rather than one of the four sides. */
export function isCustomArrowSide(side: ArrowEndSide | undefined): boolean {
  return side !== undefined && findArrowSide(side) === undefined;
}

function sameRoute(a: readonly RoutePoint[] | undefined, b: readonly RoutePoint[]): boolean {
  return a !== undefined && a.length === b.length && a.every((point, index) => point[0] === b[index]![0] && point[1] === b[index]![1]);
}

/**
 * `arrow` with free ends where it is drawn now, keeping its look: an elbow
 * route stays the same route (as manual bends when free ends would route
 * it differently), a straight line stays straight and a curve keeps its
 * curve. `undefined` when the arrow cannot be drawn.
 */
export function liftArrow(arrow: ArrowElement, board: BoardIndex, layoutBox: ElementLayoutBoxResolver): ArrowElement | undefined {
  const drawn = arrowGeometry(arrow, board, layoutBox);
  if (drawn === undefined) return undefined;
  const { fromSide: _fromSide, toSide: _toSide, jog: _jog, bends: _bends, bow: _bow, bowAt: _bowAt, ...plain } = arrow;
  const loose: ArrowElement = { ...plain, from: [drawn.x1, drawn.y1], to: [drawn.x2, drawn.y2] };
  const start = { x: drawn.x1, y: drawn.y1 };
  const end = { x: drawn.x2, y: drawn.y2 };
  if (drawn.elbow !== undefined) {
    if (sameRoute(arrowGeometry(loose, board, layoutBox)?.elbow, drawn.elbow)) return loose;
    const bends = bendsFromRoute(drawn.elbow);
    if (bends !== undefined && bends.at.length <= MAX_ARROW_BENDS) {
      const origins = bendOrigins(bends.first, bends.at.length, start, end);
      return { ...loose, bends: [bends.first, ...bends.at.map((at, index) => at - origins[index]!)] };
    }
  }
  if (drawn.curve === undefined) {
    // Free ends on a slant would curve by default; a bow the arrow had set is kept at straight.
    const hadBow = arrow.bends === undefined && arrow.bow !== undefined;
    return hadBow || (start.x !== end.x && start.y !== end.y) ? { ...loose, bow: 0 } : loose;
  }
  // The bow that puts the curve's control point where it is now (the inverse of the bow's control point).
  const along = { x: end.x - start.x, y: end.y - start.y };
  const middle = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
  const control = drawn.curve.c;
  const lengthSquared = along.x * along.x + along.y * along.y || 1;
  const bow = ((control.x - middle.x) * -along.y + (control.y - middle.y) * along.x) / lengthSquared;
  const slide = ((control.x - middle.x) * along.x + (control.y - middle.y) * along.y) / lengthSquared;
  const bowAt = Math.round((1 + Math.min(MAX_ARROW_BOW, Math.max(-MAX_ARROW_BOW, slide))) * 500) / 1000;
  return { ...loose, bow: Math.max(-MAX_ARROW_BOW, Math.min(MAX_ARROW_BOW, Math.round(bow * 100) / 100)), ...(bowAt === 0.5 ? {} : { bowAt }) };
}
