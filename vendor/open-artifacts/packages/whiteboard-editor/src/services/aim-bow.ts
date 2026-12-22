/**
 * "Bend arrow..." on a bowed arrow (straight or curved): its one handle starts
 * on the middle of its line; aiming it elsewhere curves the arrow as
 * dragging the handle there would.
 */

import { arrowBow, arrowGeometry, arrowLineMiddle, curveForDraggedHandle, layoutBoxResolver, setArrowBow, type ArrowElement } from '@openartifactsai/whiteboard-core';
import { smallestStep } from '../lib/aim.ts';
import type { Point } from '../lib/camera.ts';
import { useBoard } from '../state/board.ts';
import { currentMeasures } from '../state/measures.ts';
import { currentZoom } from '../tools/place.ts';

/** How close (board units) a handle aimed from the keyboard snaps the arrow straight. */
const KEY_BOW_SNAP = 0.5;
/** How close (screen pixels) a handle aimed with the pointer snaps the arrow straight. */
const POINTER_BOW_SNAP_PX = 8;

/** Where the handle of a bowed arrow starts: the middle of its line. `undefined` for an arrow without a bow. */
export function bowHandleStart(arrow: ArrowElement): Point | undefined {
  if (arrowBow(arrow) === undefined) return undefined;
  const line = arrowGeometry(arrow, useBoard.getState().byId, layoutBoxResolver(currentMeasures()));
  return line && arrowLineMiddle(line);
}

/** `arrow` (as it was when the aim started) curved as its handle aimed at `at` curves it. */
export function bowAimedAt(arrow: ArrowElement, at: Point, keyboard: boolean): ArrowElement {
  const start = bowHandleStart(arrow);
  if (start === undefined) return arrow;
  const snap = keyboard ? KEY_BOW_SNAP : POINTER_BOW_SNAP_PX / currentZoom();
  const curve = curveForDraggedHandle(arrow, at.x - start.x, at.y - start.y, snap, useBoard.getState().byId, layoutBoxResolver(currentMeasures()));
  return !curve || (curve.bow === arrow.bow && curve.bowAt === arrow.bowAt) ? arrow : setArrowBow(arrow, curve.bow, curve.bowAt);
}

/** The nearest spot from `at` along (`dx`, `dy`) whose aim gives `arrow` another bow than `now`; `undefined` when none does. */
export function nextBowSpot(arrow: ArrowElement, now: number | undefined, at: Point, dx: number, dy: number, fraction = 0.5): Point | undefined {
  const spot = (step: number): Point => ({ x: at.x + dx * step, y: at.y + dy * step });
  const step = smallestStep((tried) => {
    const moved = bowAimedAt(arrow, spot(tried), true);
    return moved.bow !== now || (moved.bowAt ?? 0.5) !== fraction;
  });
  return step === undefined ? undefined : spot(step);
}
