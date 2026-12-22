/**
 * How an arrow being drawn is previewed, here and for the people watching:
 * a straight line or the curve of its bow, at its weight, with a head once
 * it is longer than the head.
 */

import { arrowEndNeighbor, arrowHeadPathData, arrowStrokeLook, bowControl, curvePoints, type ArrowGeometry } from '@openartifactsai/whiteboard-core';

/** A point, board units. */
interface Spot {
  x: number;
  y: number;
}

/** The preview of an arrow being drawn: its line's and head's SVG `d`, and how wide they are stroked. */
export interface DraftArrowLook {
  line: string;
  head: string | undefined;
  width: number;
}

/** The preview of an arrow from `from` to `to`, bowed by `bow` (straight without one) at `weight` (the default without one). */
export function draftArrowLook(from: Spot, to: Spot, bow: number | undefined, weight: number | undefined, bowAt?: number): DraftArrowLook {
  const look = arrowStrokeLook(weight);
  const control = bow === undefined || bow === 0 ? undefined : bowControl(from, to, bow, bowAt);
  const geometry: ArrowGeometry = { x1: from.x, y1: from.y, x2: to.x, y2: to.y, ...(control ? { curve: { c: control, points: curvePoints(from, control, to) } } : {}) };
  const line = control ? `M ${from.x} ${from.y} Q ${control.x} ${control.y} ${to.x} ${to.y}` : `M ${from.x} ${from.y} L ${to.x} ${to.y}`;
  const long = Math.hypot(to.x - from.x, to.y - from.y) > look.head;
  return { line, head: long ? arrowHeadPathData(to, arrowEndNeighbor(geometry, 'to'), look) : undefined, width: look.width };
}
