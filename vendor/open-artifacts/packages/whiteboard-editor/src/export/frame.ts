/**
 * The frame of a board picture: which part of the board it shows, how far
 * it is scaled, and the picture's size in pixels, plus the download name.
 *
 * The picture shows every element with a margin, scaled up to 2× for
 * crisp text but never past the longest-edge limit, under a title bar.
 */

import {
  arrowEndIds,
  elementsBounds,
  IMAGE_FRAME_PADDING,
  imageCropNormalizedViewport,
  isSvgBase64DataUrl,
  showsTextPlaceholder,
  type BoardElement,
  type Box,
  type ElementMeasures,
  type ImageElement,
} from '@openartifactsai/whiteboard-core';
import { stickerOutlinePadding } from './look.ts';

/** Margin around the board's content, board units. */
export const EXPORT_PADDING = 64;
/** Longest edge of a picture, pixels. */
export const EXPORT_MAX_PX = 4096;
/** Height of the title bar above the board, pixels. */
export const EXPORT_TITLE_BAR_PX = 64;
/** Largest scale a picture is drawn at. */
export const EXPORT_MAX_SCALE = 2;

/** Where and how large a board picture is drawn. */
export interface ExportFrame {
  /** The board area shown (content plus margin), board units. */
  board: Box;
  /** Picture width, pixels. */
  width: number;
  /** Picture height including the title bar, pixels. */
  height: number;
  /** Pixels per board unit. */
  scale: number;
  /** Height of the title bar, pixels. */
  titleBar: number;
}

/**
 * The elements a picture is framed around: all but texts that show only
 * their placeholder (not drawn), unless an arrow joins one.
 */
export function framedElements(elements: readonly BoardElement[]): BoardElement[] {
  const joined = new Set(elements.flatMap((element) => (element.type === 'arrow' ? arrowEndIds(element) : [])));
  return elements.filter((element) => !showsTextPlaceholder(element) || joined.has(element.id));
}

/**
 * The frame that shows `elements`, with the longest edge at most `maxPx`;
 * `undefined` for an empty board.
 */
export function exportFrameFor(elements: readonly BoardElement[], measures?: ElementMeasures, maxPx = EXPORT_MAX_PX): ExportFrame | undefined {
  const bounds = elementsBounds(framedElements(elements), measures);
  if (!bounds) return undefined;
  const pad = exportPadding(elements);
  const board: Box = { x: bounds.x - pad, y: bounds.y - pad, w: bounds.w + pad * 2, h: bounds.h + pad * 2 };
  const scale = Math.min(EXPORT_MAX_SCALE, maxPx / board.w, (maxPx - EXPORT_TITLE_BAR_PX) / board.h);
  return { board, width: Math.round(board.w * scale), height: Math.round(board.h * scale) + EXPORT_TITLE_BAR_PX, scale, titleBar: EXPORT_TITLE_BAR_PX };
}

/** The margin of a board picture: {@link EXPORT_PADDING}, or more for a sticker's white rim. */
function exportPadding(elements: readonly BoardElement[]): number {
  return Math.max(EXPORT_PADDING, ...elements.map((element) => (element.type === 'sticker' ? stickerOutlinePadding(Math.min(element.w, element.h)) : 0)));
}

/** A length in whole pixels, never less than one. */
function wholePixels(length: number): number {
  return Math.max(1, Math.round(length));
}

/** Longest edge of the picture a copy of items puts on the clipboard, pixels. */
export const COPY_PICTURE_MAX_PX = 2560;
/** Margin around copied items in their picture, board units, unless a section or a sticker is among them (then the export's). */
export const COPY_PICTURE_PADDING = 24;

/**
 * The frame of the picture a copy of `elements` puts on the clipboard: the
 * items with a small margin (the export's around a section or a sticker),
 * no title bar, scaled up to twice their size but never past {@link COPY_PICTURE_MAX_PX}.
 * `undefined` when nothing in them is drawn.
 */
export function copiedItemsFrame(elements: readonly BoardElement[], measures?: ElementMeasures): ExportFrame | undefined {
  const bounds = elementsBounds(framedElements(elements), measures);
  if (!bounds) return undefined;
  const roomy = elements.some((element) => element.type === 'container' || element.type === 'sticker');
  const pad = roomy ? exportPadding(elements) : COPY_PICTURE_PADDING;
  const board: Box = { x: bounds.x - pad, y: bounds.y - pad, w: bounds.w + pad * 2, h: bounds.h + pad * 2 };
  const scale = Math.min(EXPORT_MAX_SCALE, COPY_PICTURE_MAX_PX / Math.max(board.w, board.h));
  return { board, width: wholePixels(board.w * scale), height: wholePixels(board.h * scale), scale, titleBar: 0 };
}

/** The part of a picture's file a copy of it shows, and the size it is drawn at. */
export interface PictureCopyArea {
  /** Source rectangle in the file, pixels. */
  source: Box;
  width: number;
  height: number;
}

/**
 * What a copy of the picture `image` (its file `natural` pixels large)
 * shows: a photo's crop at the file's own resolution, a drawing at twice
 * its size on the board (its crop, or all of it), never longer than
 * {@link EXPORT_MAX_PX}. An uncropped photo shows the whole file.
 */
export function pictureCopyArea(image: ImageElement, natural: { w: number; h: number }): PictureCopyArea {
  const drawing = isSvgBase64DataUrl(image.src);
  let view: Box = { x: 0, y: 0, w: 1, h: 1 };
  if (image.crop) {
    const shown = drawing ? image : { w: image.w - 2 * IMAGE_FRAME_PADDING, h: image.h - 2 * IMAGE_FRAME_PADDING };
    view = imageCropNormalizedViewport(shown, natural, image.crop);
  }
  const source: Box = { x: view.x * natural.w, y: view.y * natural.h, w: view.w * natural.w, h: view.h * natural.h };
  const size = drawing ? { w: 2 * image.w, h: 2 * image.h } : { w: source.w, h: source.h };
  const fit = Math.min(1, EXPORT_MAX_PX / Math.max(size.w, size.h));
  return { source, width: wholePixels(size.w * fit), height: wholePixels(size.h * fit) };
}

/** Longest download name stem, in characters. */
export const PNG_FILENAME_MAX_CHARS = 120;

/**
 * The download name of a board picture: the title (else "whiteboard")
 * without control characters, with characters file systems refuse
 * (`/ \ : * ? " < > | %`) turned into spaces, at most
 * {@link PNG_FILENAME_MAX_CHARS} characters, plus `.png` (or `.<extension>`).
 */
export function boardPngFilename(title: string, extension = 'png'): string {
  const cleaned = title
    .replace(/\p{Cc}/gu, '')
    .replace(/[/\\:*?"<>|%]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const stem = [...cleaned].slice(0, PNG_FILENAME_MAX_CHARS).join('').trim();
  return `${stem || 'whiteboard'}.${extension}`;
}
