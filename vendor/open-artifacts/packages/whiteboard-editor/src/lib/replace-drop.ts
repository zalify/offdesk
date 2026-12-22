/**
 * Replacing a picture by dropping a file on it with ⌥ (Alt) held. While one
 * picture or video file is dragged over a picture that can take it, a hint
 * says to hold the key; holding it rings the picture instead. Dropping then
 * replaces the picture with the file; any other drop adds the file as new.
 *
 * Pure: unit-tested. `services/drop.ts` follows the drag and
 * `ui/ReplaceHint.tsx` draws the hint and the ring.
 */

import { uiFormat } from '../i18n/locale.ts';
import { isElementLocked, isSvgBase64DataUrl, type ImageElement } from '@openartifactsai/whiteboard-core';
import { isImageFile, isVideoFile, partlyOpenedFormat } from './media.ts';

/** Whether a dropped file can replace `image`: a drawn picture or a sketch is drawn, not chosen, and a locked one stays. */
export function takesDroppedReplacement(image: ImageElement): boolean {
  return image.sketch === undefined && !isSvgBase64DataUrl(image.src) && !isElementLocked(image);
}

/** A dragged item, as far as a drag tells before the drop. */
interface DraggedItem {
  kind: string;
  type: string;
}

/** Whether a drag carries exactly one file of the kind that can replace a picture (`video`) or a video. */
export function dragOffersReplacement(items: readonly DraggedItem[], video: boolean): boolean {
  const files = items.filter((item) => item.kind === 'file');
  const only = files.length === 1 ? files[0] : undefined;
  if (only === undefined) return false;
  if (video) return only.type.startsWith('video/');
  return only.type === '' || only.type.startsWith('image/');
}

/** The file that replaces a picture (`video`) or a video, dropped with ⌥ held (`alt`): one file of the matching kind, else `undefined`. */
export function droppedReplacement(files: readonly File[], alt: boolean, video: boolean): File | undefined {
  const only = alt && files.length === 1 ? files[0] : undefined;
  if (only === undefined) return undefined;
  const matches = video ? isVideoFile(only) : isImageFile(only) || partlyOpenedFormat(only) !== undefined;
  return matches ? only : undefined;
}

/** The key held to replace, as the platform names it. */
export function replaceKeyName(apple: boolean): string {
  return apple ? '\u2325' : 'Alt';
}

/** The hint shown over a picture a dragged file can replace. */
export function replaceHintText(apple: boolean): string {
  return uiFormat`Hold ${replaceKeyName(apple)} to replace`;
}

/** A box on the screen. */
export interface ScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Where the hint goes: the picture (its middle, size and turn), its box on the screen, the board's, and whether the key is held. */
export interface ReplaceSpot {
  x: number;
  y: number;
  w: number;
  h: number;
  deg: number;
  outer: ScreenRect;
  view: ScreenRect;
  held: boolean;
}

/** Room the hint keeps: from the picture's top, from the board's top, and the least picture it fits on. */
export const REPLACE_HINT_ROOM = { inset: 20, clear: 64, roomy: { w: 140, h: 56 } } as const;

/** A box placed on the screen, turned by `rotate` degrees when turned. */
export interface PlacedBox {
  left: number;
  top: number;
  width: number;
  height: number;
  rotate?: number;
}

/** Space the ring keeps from the board's edges. */
const RING_EDGE = 2;

/** `rect` cut to `view` less `margin` on each side. */
function clampInto(rect: ScreenRect, view: ScreenRect, margin: number): ScreenRect {
  return {
    left: Math.max(rect.left, view.left + margin),
    top: Math.max(rect.top, view.top + margin),
    right: Math.min(rect.right, view.right - margin),
    bottom: Math.min(rect.bottom, view.bottom - margin),
  };
}

/** `rect` placed relative to the board's box `view`. */
function relativeTo(rect: ScreenRect, view: ScreenRect): PlacedBox {
  return { left: rect.left - view.left, top: rect.top - view.top, width: rect.right - rect.left, height: rect.bottom - rect.top };
}

/**
 * The hint's middle (over the part of the picture in view, near its top;
 * under it when the picture is too small) and the ring's box (relative to
 * the board, kept 2 px inside it unless the picture is turned).
 */
export function placeReplaceHint(spot: ReplaceSpot): { hint: { left: number; top: number }; ring: PlacedBox } {
  const { outer, view } = spot;
  const { inset, clear, roomy } = REPLACE_HINT_ROOM;
  const shownLeft = Math.max(outer.left, view.left);
  const shownRight = Math.min(outer.right, view.right);
  const fitsOn = shownRight - shownLeft >= roomy.w && outer.bottom - outer.top >= roomy.h;
  const hint = { left: (shownLeft + shownRight) / 2, top: fitsOn ? Math.max(outer.top + inset, view.top + clear) : outer.bottom + inset * 0.75 };
  if (spot.deg === 0) return { hint, ring: relativeTo(clampInto(outer, view, RING_EDGE), view) };
  const own = { left: spot.x - spot.w / 2, top: spot.y - spot.h / 2, right: spot.x + spot.w / 2, bottom: spot.y + spot.h / 2 };
  return { hint, ring: { ...relativeTo(own, view), rotate: spot.deg } };
}

/** How far a computed 2D `transform` turns, in degrees: none for `none`, or when it mirrors. */
export function matrixTurn(transform: string): number {
  if (!transform.startsWith('matrix(')) return 0;
  const [a, b, c, d] = transform.slice('matrix('.length, -1).split(',').map((part) => Number.parseFloat(part));
  if (a === undefined || b === undefined || c === undefined || d === undefined) return 0;
  const mirrored = a * d - b * c <= 0;
  return mirrored ? 0 : (Math.atan2(b, a) * 180) / Math.PI;
}

/**
 * The picture's middle and its own size and turn, from its box on the
 * screen (`box`), its layout size (`offset`) and how far it and the
 * elements around it are turned (`deg`).
 */
export function turnedBox(box: { left: number; top: number; width: number; height: number }, offset: { w: number; h: number }, deg: number): Pick<ReplaceSpot, 'x' | 'y' | 'w' | 'h' | 'deg'> {
  const middle = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  const flat = { ...middle, w: box.width, h: box.height, deg: 0 };
  if (deg % 180 === 0) return flat;
  const radians = (deg * Math.PI) / 180;
  const zoom = box.width / (offset.w * Math.abs(Math.cos(radians)) + offset.h * Math.abs(Math.sin(radians)));
  return Number.isFinite(zoom) ? { ...middle, w: offset.w * zoom, h: offset.h * zoom, deg } : flat;
}
