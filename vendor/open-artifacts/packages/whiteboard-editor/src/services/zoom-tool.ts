/**
 * Holding Z (with single-letter keys on) lays a sheet over the board: a
 * click on it zooms in a step around the pointer, an ⌥-click zooms out a
 * step, and a drag zooms to the dragged box (see `canvas/ZoomSheet.tsx`).
 *
 * - The tool lets go when Z comes up, when any other key goes down, when
 *   something off the sheet is pressed, and when the window loses focus.
 * - It does not start while typing, while Space pans, with a menu or dialog
 *   open, or while the board is busy (editing text, cropping, transforming).
 * - Escape cancels a drag; double-clicks on the sheet do nothing else.
 */

import { isComposingKey } from '@openartifactsai/ui/keys';
import { screenToBoard, type Point, type Rect } from '../lib/camera.ts';
import { isZoomToolBox, isZoomToolKey, zoomToolStep } from '../lib/zoom-tool.ts';
import { useInteraction } from '../selection/store.ts';
import { useBoard } from '../state/board.ts';
import { useCamera, zoomRange } from '../state/camera.ts';
import { usePreferences } from '../state/preferences.ts';
import { useSelection } from '../state/selection.ts';
import { useZoomTool } from '../state/zoom-tool.ts';
import { rectBetween } from '../tools/select.ts';
import { isTypingTarget } from './keyboard.ts';
import { announceZoom, fitTo, stopCameraGlideAloud, zoomTo } from './viewport.ts';

/** Marks the sheet (its value is `in` or `out`). */
export const ZOOM_SHEET_ATTRIBUTE = 'data-wb-zoom-sheet';

/** True when a DOM node is the zoom tool's sheet. */
export function isZoomSheet(target: EventTarget | null): boolean {
  return typeof Element !== 'undefined' && target instanceof Element && target.hasAttribute(ZOOM_SHEET_ATTRIBUTE);
}

/** True when the zoom tool may be used now: single-letter keys on, and nothing else under way on the board. */
export function zoomToolAllowed(): boolean {
  const selection = useSelection.getState();
  return usePreferences.getState().letterKeys && selection.editing === null && selection.cropping === null && useInteraction.getState().transform === null;
}

function hasOpenPopup(): boolean {
  return document.querySelector('[role="menu"][data-open], [role="dialog"][data-open], [role="alertdialog"][data-open], [role="listbox"][data-open]') !== null;
}

/** A click with the zoom tool at a viewport point: a step in, or out with ⌥. */
export function zoomToolClick(at: Point, out: boolean): void {
  stopCameraGlideAloud();
  const { min, max } = zoomRange();
  zoomTo(zoomToolStep(useCamera.getState().camera.zoom, out ? -1 : 1, min, max), at);
  announceZoom();
}

/** A drag with the zoom tool: shows the dragged board box. */
export function zoomToolFrame(box: Rect): void {
  stopCameraGlideAloud();
  fitTo(box, { maxZoom: zoomRange().max });
  announceZoom();
}

/** Where a press on the sheet is: its pointer, the viewport point, and ⌥. */
export interface SheetPointer {
  pointerId: number;
  /** Viewport point. */
  at: Point;
  altKey: boolean;
}

/** The box the current drag would zoom to, once it is big enough (none while ⌥ turns it into a click). */
export function zoomToolDragBox(): Rect | undefined {
  const { drag, out } = useZoomTool.getState();
  if (drag === null || out) return undefined;
  const box = rectBetween(drag.from, drag.to);
  return isZoomToolBox(box, useCamera.getState().camera.zoom) ? box : undefined;
}

/** A press on the sheet starts a drag. */
export function sheetDown(pointer: SheetPointer): void {
  const start = screenToBoard(useCamera.getState().camera, pointer.at);
  useZoomTool.setState({ out: pointer.altKey, drag: { pointerId: pointer.pointerId, from: start, to: start } });
}

/** The pointer moves over the sheet (`pressed`: its main button is still down). */
export function sheetMove(pointer: SheetPointer, pressed: boolean): void {
  const { drag } = useZoomTool.getState();
  const mine = drag !== null && drag.pointerId === pointer.pointerId;
  const next = !mine ? drag : pressed ? { ...drag, to: screenToBoard(useCamera.getState().camera, pointer.at) } : null;
  useZoomTool.setState({ out: pointer.altKey, drag: next });
}

/** The pointer comes up: a big enough box without ⌥ is shown, anything else is a click. */
export function sheetUp(pointer: SheetPointer): void {
  const { drag } = useZoomTool.getState();
  if (drag === null || drag.pointerId !== pointer.pointerId) return;
  useZoomTool.getState().setDrag(null);
  const box = rectBetween(drag.from, screenToBoard(useCamera.getState().camera, pointer.at));
  const framed = !pointer.altKey && isZoomToolBox(box, useCamera.getState().camera.zoom);
  if (framed) zoomToolFrame(box);
  else zoomToolClick(pointer.at, pointer.altKey);
}

/** The sheet lost the pointer: its drag ends with nothing done. */
export function sheetLost(pointerId: number): void {
  if (useZoomTool.getState().drag?.pointerId === pointerId) useZoomTool.getState().setDrag(null);
}

/** Installs the hold-Z keys; returns a function that removes them. */
export function installZoomTool(): () => void {
  if (typeof window === 'undefined') return () => {};
  const tool = useZoomTool.getState;
  let heldCode: string | undefined;
  let spaceDown = false;
  /** Whether each of the last two presses landed on the sheet. */
  let pressesOnSheet: [boolean, boolean] = [false, false];

  const letGo = (): void => {
    heldCode = undefined;
    tool().hold(false);
  };
  const resetAll = (): void => {
    letGo();
    tool().reset();
    spaceDown = false;
  };

  // Seen first, for every key: ⌥ turns clicks around, other keys let go.
  const watchKeys = (event: KeyboardEvent): void => {
    tool().setOut(event.altKey);
    if (event.code === 'Space') spaceDown = event.type === 'keydown';
    if (event.key === 'Alt') {
      if (heldCode !== undefined) event.preventDefault();
      return;
    }
    if (event.type === 'keydown' && event.key === 'Escape' && tool().drag !== null) {
      event.preventDefault();
      tool().setDrag(null);
      return;
    }
    if (event.type === 'keyup' ? event.code === heldCode : !event.repeat) letGo();
  };

  const takeHold = (event: KeyboardEvent): void => {
    if (heldCode !== undefined && event.code === heldCode) {
      event.preventDefault();
      return;
    }
    if (event.repeat || spaceDown || event.defaultPrevented || isComposingKey(event) || isTypingTarget(event.target)) return;
    if (!useBoard.getState().revealed || !isZoomToolKey(event, zoomToolAllowed()) || hasOpenPopup()) return;
    event.preventDefault();
    heldCode = event.code;
    tool().hold(true);
  };

  const onPress = (event: PointerEvent): void => {
    const onSheet = isZoomSheet(event.target);
    pressesOnSheet = [pressesOnSheet[1], onSheet];
    if (!onSheet) letGo();
  };
  const onDoubleClick = (event: MouseEvent): void => {
    if (pressesOnSheet.includes(true)) event.stopPropagation();
  };

  window.addEventListener('keydown', watchKeys, true);
  window.addEventListener('keyup', watchKeys, true);
  window.addEventListener('keydown', takeHold);
  window.addEventListener('blur', resetAll);
  window.addEventListener('pointerdown', onPress, true);
  window.addEventListener('dblclick', onDoubleClick, true);
  document.addEventListener('visibilitychange', resetAll);
  return () => {
    window.removeEventListener('keydown', watchKeys, true);
    window.removeEventListener('keyup', watchKeys, true);
    window.removeEventListener('keydown', takeHold);
    window.removeEventListener('blur', resetAll);
    window.removeEventListener('pointerdown', onPress, true);
    window.removeEventListener('dblclick', onDoubleClick, true);
    document.removeEventListener('visibilitychange', resetAll);
    resetAll();
  };
}
