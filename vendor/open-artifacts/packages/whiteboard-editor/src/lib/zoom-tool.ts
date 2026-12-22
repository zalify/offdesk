/**
 * The zoom tool, held on Z (when single-letter keys are on): a click zooms
 * in a step around the pointer, an ⌥-click zooms out a step, and dragging a
 * box zooms to show that box.
 */

import { shortcutLetter } from '@openartifactsai/ui/keys';
import { nextZoomStep, type Rect } from './camera.ts';

/** Zooms a click passes over, so each click makes a clear difference. */
export const ZOOM_TOOL_PASSES: ReadonlySet<number> = new Set([0.75, 1.25, 1.5, 3, 6]);

/** Below this many screen pixels on its longer side, a drag counts as a click. */
export const ZOOM_TOOL_MIN_BOX_PX = 16;

/** The zoom one click of the zoom tool goes to from `zoom`. */
export function zoomToolStep(zoom: number, direction: 1 | -1, min: number, max: number): number {
  let next = nextZoomStep(zoom, direction, min, max);
  while (ZOOM_TOOL_PASSES.has(next)) next = nextZoomStep(next, direction, min, max);
  return next;
}

/** True when a dragged board box is big enough on screen at `zoom` to zoom to. */
export function isZoomToolBox(box: Rect, zoom: number): boolean {
  return Math.max(box.w, box.h) * zoom >= ZOOM_TOOL_MIN_BOX_PX;
}

/** The fields of a key press {@link isZoomToolKey} reads. */
export interface ZoomToolKey {
  key: string;
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
}

/** True when a key press holds the zoom tool: Z (⌥ allowed), with single-letter keys on. */
export function isZoomToolKey(event: ZoomToolKey, keysOn: boolean): boolean {
  if (!keysOn || event.metaKey || event.ctrlKey || event.shiftKey) return false;
  return shortcutLetter(event) === 'z';
}
