/**
 * Commenting from the keyboard and the menus, without side effects: the
 * words, the box an area comment starts from, the arrow keys' steps, what
 * a box covers (said aloud), where a pin goes on an item, and the empty
 * spot in view a comment on the board goes to.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import type { Box } from '@openartifactsai/whiteboard-core';
import { screenToBoard, type Camera, type Point } from './camera.ts';
import { hintKeyNames } from './item-hints.ts';

/** Screen pixels an arrow key moves the box by, or resizes it by with Shift. */
export const AREA_STEP_PX = 24;

/** Screen pixels the box's shorter side needs before it can be commented on. */
export const AREA_MIN_PX = 12;

/** Screen pixels a press is dragged to comment on the area at once (shorter: it sets the first corner). */
export const AREA_DRAG_PICK_PX = 48;

/** Screen pixels around the item the keyboard is on, for the first box. */
export const AREA_ITEM_PAD_PX = 12;

/** The first box when it is not around an item (screen pixels). */
export const AREA_START_SIZE = { w: 168, h: 120 } as const;

/** Screen pixels between the spots tried for a comment on the board. */
const SPOT_GRID_PX = 32;

/** Screen pixels a spot keeps from items. */
const SPOT_CLEAR_PX = 24;

/** Screen pixels the list of comments takes on the right while it is open. */
export const COMMENT_LIST_PX = 320;

/** The words of commenting, with the Return key's name. */
export function commentWords(key: string = hintKeyNames().enter) {
  return {
    comment: uiText('Comment'),
    onArea: uiText('Comment on an area\u2026'),
    choose: uiText('Choose an area to comment on'),
    opposite: uiText('Choose the opposite corner'),
    how: uiText('Click two corners, or use arrow keys.'),
    howBox: uiFormat`Use arrow keys to move, Shift+arrow keys to resize, and ${key} to comment.`,
    tap: uiText('Tap two corners.'),
    keys: uiFormat`Marking an area: arrow keys to move, Shift+arrow keys to resize, ${key} to comment, Escape to cancel.`,
    armed: uiFormat`Press ${key} again to start a new comment here.`,
    noSpot: uiText('No empty spot in view. You can zoom out or move around the board.'),
  };
}

/** The arrow keys' directions. */
export const AREA_KEY_STEPS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** Whether a box is big enough on screen to comment on. */
export function areaBigEnough(box: Box, zoom: number): boolean {
  return Math.min(box.w, box.h) * zoom >= AREA_MIN_PX;
}

/** The box after an arrow key: moved, or with `resize` grown or shrunk from its bottom right (never under one step). */
export function steppedArea(box: Box, [dx, dy]: readonly [number, number], resize: boolean, zoom: number): Box {
  const step = AREA_STEP_PX / zoom;
  return resize ? { ...box, w: Math.max(step, box.w + dx * step), h: Math.max(step, box.h + dy * step) } : { ...box, x: box.x + dx * step, y: box.y + dy * step };
}

/** The view, in screen pixels: its size and what the chrome covers at the top and bottom. */
export interface AreaView {
  w: number;
  h: number;
  top: number;
  bottom: number;
}

/**
 * The box an area comment starts from (board units): around the item the
 * keyboard is on when it takes less than half the view each way, else a
 * box in the middle of the view.
 */
export function startArea(camera: Camera, view: AreaView, item: Box | undefined): Box {
  const room = view.h - view.top - view.bottom;
  if (item && item.w * camera.zoom < view.w / 2 && item.h * camera.zoom < room / 2) {
    const pad = AREA_ITEM_PAD_PX / camera.zoom;
    return { x: item.x - pad, y: item.y - pad, w: item.w + 2 * pad, h: item.h + 2 * pad };
  }
  const corner = screenToBoard(camera, { x: (view.w - AREA_START_SIZE.w) / 2, y: view.top + (room - AREA_START_SIZE.h) / 2 });
  return { x: corner.x, y: corner.y, w: AREA_START_SIZE.w / camera.zoom, h: AREA_START_SIZE.h / camera.zoom };
}

/** What a box covers, said: its size, then nothing, the one item's name or how many. */
export function areaCoverMessage(box: Box, names: readonly string[]): string {
  const size = uiFormat`${Math.round(box.w).toLocaleString()} by ${Math.round(box.h).toLocaleString()}`;
  if (names.length === 0) return uiFormat`${size}, covers nothing`;
  if (names.length === 1) return uiFormat`${size}, covers ${names[0]}`;
  return uiFormat`${size}, covers ${names.length.toLocaleString()} items`;
}

/** Where a comment on an item is pinned: near its top right corner, inside the part of it in view (board units). */
export function itemPinPoint(item: Box, view: Box | undefined, zoom: number): Point {
  const left = Math.max(item.x, view?.x ?? -Infinity);
  const top = Math.max(item.y, view?.y ?? -Infinity);
  const right = Math.min(item.x + item.w, view ? view.x + view.w : Infinity);
  const bottom = Math.min(item.y + item.h, view ? view.y + view.h : Infinity);
  const shown = right > left && bottom > top ? { x: left, y: top, w: right - left, h: bottom - top } : item;
  const inset = Math.min(16 / zoom, Math.max(0, shown.w) / 4, Math.max(0, shown.h) / 4);
  return { x: shown.x + shown.w - inset, y: shown.y + inset };
}

/** A screen rectangle. */
export interface ScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * The empty spot nearest the middle of `view` (screen pixels), on a grid,
 * clear of every rectangle in `taken` and where `free` says the board shows.
 */
export function emptySpot(view: ScreenRect, taken: readonly ScreenRect[], free: (x: number, y: number) => boolean): Point | undefined {
  const cx = (view.left + view.right) / 2;
  const cy = (view.top + view.bottom) / 2;
  const across = Math.floor((cx - view.left - SPOT_CLEAR_PX) / SPOT_GRID_PX);
  const down = Math.floor((cy - view.top - SPOT_CLEAR_PX) / SPOT_GRID_PX);
  const cells: Array<[number, number]> = [];
  for (let i = -across; i <= across; i++) for (let j = -down; j <= down; j++) cells.push([i, j]);
  cells.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
  const near = (x: number, y: number, rect: ScreenRect): boolean => x > rect.left - SPOT_CLEAR_PX && x < rect.right + SPOT_CLEAR_PX && y > rect.top - SPOT_CLEAR_PX && y < rect.bottom + SPOT_CLEAR_PX;
  for (const [i, j] of cells) {
    const x = cx + i * SPOT_GRID_PX;
    const y = cy + j * SPOT_GRID_PX;
    if (!taken.some((rect) => near(x, y, rect)) && free(x, y)) return { x, y };
  }
  return undefined;
}
