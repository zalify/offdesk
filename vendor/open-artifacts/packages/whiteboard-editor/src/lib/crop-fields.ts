/**
 * The Exact crop fields shown while a picture is cropped: how much of the
 * picture each side leaves out (a percent of the whole picture) and how far
 * it is zoomed, and the frame and crop each typed value makes. The picture
 * stays where it is; only the frame's edges move.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import {
  MAX_ELEMENT_SIZE,
  cropImageToRect,
  imageCropNormalizedViewport,
  imageCropRect,
  maxImageCropZoom,
  resizeCropViewport,
  zoomImageCrop,
  type CropRect,
  type ImageCrop,
  type Size,
} from '@openartifactsai/whiteboard-core';
import { hintKeyNames } from './item-hints.ts';

/** A side of the crop frame. */
export type CropSide = 'w' | 'n' | 'e' | 's';

/** The sides, in the order the fields show them. */
export const CROP_SIDES: readonly CropSide[] = ['w', 'n', 'e', 's'];

/** The words of the fields. */
export const CROP_FIELD_WORDS = {
  name: uiText('Exact crop'),
  moves: uiText('Arrow keys move the image.'),
  canceled: uiText('Cropping canceled.'),
  doneTitle: (key: string = hintKeyNames().enter): string => uiFormat`Done cropping (or press ${key})`,
  zoom: { label: uiText('Zoom'), said: uiText('Zoom, percent') },
  w: { label: uiText('Left'), said: uiText('Left, percent cropped') },
  n: { label: uiText('Top'), said: uiText('Top, percent cropped') },
  e: { label: uiText('Right'), said: uiText('Right, percent cropped') },
  s: { label: uiText('Bottom'), said: uiText('Bottom, percent cropped') },
} as const;

/** Said as the fields open: how to use them. */
export function cropFieldsHow(key: string): string {
  return uiFormat`Cropping. Tab for the next field, ${key} when done. Escape closes the fields.`;
}

/** The smallest a frame gets from the fields, board units. */
export const CROP_FIELDS_MIN_FRAME = 40;

/** How much of the picture each side leaves out, in percent. */
export function croppedPercents(frame: Size, natural: Size, crop: ImageCrop): Record<CropSide, number> {
  const shown = imageCropNormalizedViewport(frame, natural, crop);
  return {
    w: shown.x * 100,
    n: shown.y * 100,
    e: (1 - shown.x - shown.w) * 100,
    s: (1 - shown.y - shown.h) * 100,
  };
}

/** Whether the picture spills past its frame, so the arrow keys can move it. */
export function cropMoves(frame: Size, natural: Size, crop: ImageCrop): boolean {
  const picture = imageCropRect(frame, natural, crop);
  return picture.w - frame.w >= 1 || picture.h - frame.h >= 1;
}

/** Keeps a frame within the largest item size, its untouched edges still. */
function withinMaxSize(rect: CropRect, side: CropSide): CropRect {
  const [w, h] = [Math.min(rect.w, MAX_ELEMENT_SIZE), Math.min(rect.h, MAX_ELEMENT_SIZE)];
  return { x: side === 'w' ? rect.x + rect.w - w : rect.x, y: side === 'n' ? rect.y + rect.h - h : rect.y, w, h };
}

/**
 * The frame (relative to the current one) and crop that leave out `percent`
 * of the picture on `side`, as far as the picture and the smallest frame allow.
 */
export function cropSideTo(frame: Size, natural: Size, crop: ImageCrop, side: CropSide, percent: number, minSize = CROP_FIELDS_MIN_FRAME): { frame: CropRect; crop: ImageCrop } {
  const picture = imageCropRect(frame, natural, crop);
  const part = percent / 100;
  // Where that edge goes, in the current frame's coordinates.
  const edge = {
    w: picture.x + picture.w * part,
    e: picture.x + picture.w * (1 - part),
    n: picture.y + picture.h * part,
    s: picture.y + picture.h * (1 - part),
  }[side];
  const along = side === 'w' || side === 'e' ? 'x' : 'y';
  const moved = side === 'e' ? edge - frame.w : side === 's' ? edge - frame.h : edge;
  const result = resizeCropViewport(frame, natural, crop, side, along === 'x' ? moved : 0, along === 'y' ? moved : 0, minSize);
  const kept = withinMaxSize(result.frame, side);
  return kept.w === result.frame.w && kept.h === result.frame.h ? result : { frame: kept, crop: cropImageToRect(frame, natural, crop, kept) };
}

/** One field: its words, value, limits and step. */
export interface CropField {
  key: CropSide | 'zoom';
  label: string;
  said: string;
  value: number;
  min: number;
  max: number;
  step: number;
}

/** The fields for a picture's frame and crop: the four sides, then the zoom. */
export function cropFields(frame: Size, natural: Size, crop: ImageCrop, minSize = CROP_FIELDS_MIN_FRAME): CropField[] {
  const now = croppedPercents(frame, natural, crop);
  const sides = CROP_SIDES.map((side): CropField => {
    const value = Math.max(0, Math.round(now[side]));
    const furthest = cropSideTo(frame, natural, crop, side, 100, minSize);
    const most = Math.floor(croppedPercents(furthest.frame, natural, furthest.crop)[side]);
    return { key: side, ...CROP_FIELD_WORDS[side], value, min: 0, max: Math.max(value, most), step: 5 };
  });
  return [...sides, { key: 'zoom', ...CROP_FIELD_WORDS.zoom, value: Math.round(crop.zoom * 100), min: 100, max: maxImageCropZoom(crop) * 100, step: 10 }];
}

/** The crop at `percent` zoom, around the frame's middle. */
export function cropZoomTo(frame: Size, natural: Size, crop: ImageCrop, percent: number): ImageCrop {
  return zoomImageCrop(frame, natural, crop, percent / 100 / crop.zoom);
}

/** Said as cropping starts: the keys it takes. */
export function croppingKeysMessage(sides: boolean, field = false): string {
  if (field) return uiText('Cropping. Press Enter when done. Arrow keys adjust the selected field. Focus the picture to move it with arrow keys and zoom with plus or minus.');
  return sides
    ? uiText('Cropping. Press Enter when done. Drag an edge to crop. Arrow keys move the image. Plus and minus zoom it.')
    : uiText('Cropping. Press Enter when done. Arrow keys move the image. Plus and minus zoom it.');
}

/** What takes its own Return and Space while cropping (the crop bar's buttons, links). */
export const CROP_PRESSABLE = 'button, a[href], [role="button"]:not([aria-disabled="true"])';

/** How much one press of + or − zooms the picture. */
export const CROP_KEY_ZOOM = 1.1;

/** Keys that only modify others, or compose them: they never end cropping. */
const HELD_KEYS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'OS', 'Hyper', 'Super', 'Fn', 'FnLock', 'Symbol', 'SymbolLock', 'CapsLock', 'NumLock', 'ScrollLock', 'Dead', 'Process', 'Unidentified']);

const ARROW_STEPS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** What a key does to a crop under way. */
export type CropKeyAction =
  /** Moves the picture by this many screen pixels. */
  | { kind: 'pan'; dx: number; dy: number }
  /** Zooms the picture by this factor. */
  | { kind: 'zoom'; factor: number }
  /** Ends cropping, the key used up (Return, Escape). */
  | { kind: 'done' }
  /** Ends cropping and lets the key go on to do its own thing. */
  | { kind: 'leave' }
  /** Not for cropping (Space, Tab, the browser's zoom keys, ⌘Z…). */
  | { kind: 'pass' };

/** What `event` does while a picture is cropped. */
export function cropKeyAction(event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'altKey' | 'metaKey' | 'ctrlKey'>, singleKeys: boolean): CropKeyAction {
  const command = event.metaKey || event.ctrlKey;
  if (event.key === 'Enter' || event.key === 'Escape') return { kind: 'done' };
  // ⌘Z and ⌘Y belong to the board's undo (which cancels the crop); the browser's zoom keys stay its own.
  if (command && /^[zy01=+-]$/i.test(event.key)) return { kind: 'pass' };
  if (!command && !event.altKey) {
    const arrow = ARROW_STEPS[event.key];
    if (arrow) {
      const step = event.shiftKey ? 10 : 1;
      return { kind: 'pan', dx: arrow[0] * step, dy: arrow[1] * step };
    }
    if (event.key === '+' || event.key === '=') return { kind: 'zoom', factor: CROP_KEY_ZOOM };
    if (event.key === '-' || event.key === '_') return { kind: 'zoom', factor: 1 / CROP_KEY_ZOOM };
    if (!singleKeys && event.key.length === 1) return { kind: 'pass' };
  }
  if (event.key === ' ' || event.key === 'Tab' || HELD_KEYS.has(event.key)) return { kind: 'pass' };
  return { kind: 'leave' };
}
