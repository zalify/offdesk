/**
 * Moving a selected arrow by its line: once a drag on the line has gone a
 * little way, the arrow lets go of the two items it joins and moves whole,
 * keeping its look. Its ends take hold of what they are dropped on (not
 * while ⌘ or Ctrl is held); dropped back on the items it joined, it stays
 * as it was.
 */

import {
  arrowEndIds,
  arrowLegHandles,
  detouredArrow,
  isCustomArrowSide,
  isFramedBoxElement,
  layoutBoxResolver,
  liftArrow,
  measuredArrowGeometry,
  measuredArrowLabelBox,
  offsetArrowEnds,
  setArrowEnds,
  straightDragAxis,
  type ArrowElement,
  type BoardElement,
  type Box,
  type ElementId,
} from '@openartifactsai/whiteboard-core';
import type { Point } from '../lib/camera.ts';
import { arrowEndAt, type HitContext } from './hit.ts';

/** How far (CSS pixels) a drag on an arrow's line goes before the arrow lets go of its items. */
export const ARROW_LIFT_DISTANCE_PX = 24;
/** Within this distance (CSS pixels) of an end or bend handle a press is left to the handles. */
const HANDLE_REACH_PX = 32;

function distanceToBox(box: Box, at: Point): number {
  const dx = Math.max(box.x - at.x, 0, at.x - box.x - box.w);
  const dy = Math.max(box.y - at.y, 0, at.y - box.y - box.h);
  return Math.hypot(dx, dy);
}

/**
 * The arrow lifted off its items, ready to move, when a press at `at` on
 * `arrow` can move it whole: it is selected alone, in no group, joins two
 * items on their sides, and the press is away from its handles and label.
 */
export function arrowLiftOnPress(arrow: BoardElement, selection: ReadonlySet<ElementId>, at: Point, context: HitContext): ArrowElement | undefined {
  if (arrow.type !== 'arrow' || selection.size !== 1 || !selection.has(arrow.id) || arrow.groups !== undefined) return undefined;
  if (isCustomArrowSide(arrow.fromSide) || isCustomArrowSide(arrow.toSide)) return undefined;
  const joined = arrowEndIds(arrow).filter((id) => {
    const end = context.byId.get(id);
    return end !== undefined && isFramedBoxElement(end);
  });
  if (joined.length < 2) return undefined;
  const line = measuredArrowGeometry(arrow, context.byId, context.measures);
  if (line === undefined) return undefined;
  const reach = HANDLE_REACH_PX / context.zoom;
  const label = arrow.label ? measuredArrowLabelBox(arrow, line, context.byId, context.measures) : undefined;
  if (label !== undefined && distanceToBox(label, at) < reach / 4) return undefined;
  const handles = [
    { x: line.x1, y: line.y1 },
    { x: line.x2, y: line.y2 },
    ...arrowLegHandles(detouredArrow(arrow, context.byId, context.measures), line, context.byId, layoutBoxResolver(context.measures), label, context.zoom, false),
  ];
  if (handles.some((handle) => Math.hypot(handle.x - at.x, handle.y - at.y) < reach)) return undefined;
  return liftArrow(arrow, context.byId, layoutBoxResolver(context.measures));
}

/** How the pointer drags a lifted arrow. */
export interface LiftDrag {
  /** Where the press was and where the pointer is now, board units. */
  from: Point;
  to: Point;
  /** ⌘ or Ctrl held: the ends take hold of nothing. */
  free: boolean;
  /** Shift held: the arrow moves along one axis only. */
  straight: boolean;
  pointerType: string;
}

/**
 * Where a lifted arrow goes for a drag: moved whole, its ends joining what
 * they land on. `undefined` while the drag is too short, or while either
 * end would land back on the item it joined (the arrow stays as it was).
 */
export function liftedArrowAt(arrow: ArrowElement, lifted: ArrowElement, drag: LiftDrag, context: HitContext): ArrowElement | undefined {
  let dx = drag.to.x - drag.from.x;
  let dy = drag.to.y - drag.from.y;
  if (Math.hypot(dx, dy) * context.zoom < ARROW_LIFT_DISTANCE_PX) return undefined;
  const held = drag.straight ? straightDragAxis(dx, dy) : undefined;
  if (held === 'x') dx = 0;
  if (held === 'y') dy = 0;
  const moved = offsetArrowEnds(lifted, { from: lifted.from, to: lifted.to }, dx, dy);
  if (drag.free || typeof moved.from === 'string' || typeof moved.to === 'string') return moved;
  const from = arrowEndAt(context, { x: moved.from[0], y: moved.from[1] }, drag.pointerType, moved.to);
  const to = arrowEndAt(context, { x: moved.to[0], y: moved.to[1] }, drag.pointerType, from.end);
  if (from.end === arrow.from || to.end === arrow.to) return undefined;
  if (typeof from.end !== 'string' && typeof to.end !== 'string') return moved;
  return setArrowEnds(arrow, { from, to }) ?? moved;
}
