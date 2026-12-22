/**
 * The view when the board's area gets wider or narrower: the board point in
 * the middle stays in the middle, and a selection that lay across the view
 * from side to side is brought back across it.
 */

import { panCameraToReveal, type Box, type Camera, type ViewSize } from '@openartifactsai/whiteboard-core';

/** True when the box lies inside the view from left to right and shows at least partly from top to bottom. */
function lyingAcross(camera: Camera, view: ViewSize, box: Box): boolean {
  const left = camera.x;
  const right = camera.x + view.w / camera.zoom;
  const top = camera.y;
  const bottom = camera.y + view.h / camera.zoom;
  return box.x >= left && box.x + box.w <= right && box.y < bottom && box.y + box.h > top;
}

/** The camera for a view that was `before` and is now `width` wide; `selection` is the selected items' bounds. */
export function cameraForNewWidth(camera: Camera, before: ViewSize, width: number, selection?: Box): Camera {
  const middle = camera.x + before.w / (2 * camera.zoom);
  const kept: Camera = { ...camera, x: middle - width / (2 * camera.zoom) };
  if (selection === undefined || !lyingAcross(camera, before, selection)) return kept;
  return { ...kept, x: panCameraToReveal(kept, selection, { w: width, h: before.h }).x };
}
