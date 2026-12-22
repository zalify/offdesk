/**
 * Drawn stickers: a sticker that carries its own picture, either hand-drawn
 * lines ({@link LineDrawing}) or a grid of pixels ({@link PixelDrawing}).
 */

import { LINE_STICKER_MOVES, readLineDrawing, type LineDrawing, type LineStickerMove, type StickerHue } from './lines.ts';
import { PIXEL_STICKER_MOVES, readPixelDrawing, type PixelDrawing, type PixelStickerMove } from './pixels.ts';

export * from './lines.ts';
export * from './pixels.ts';
export { readPathRuns, type PathRuns, type Run } from './path.ts';

/** The picture a sticker carries, tagged by kind. */
export type StickerDrawing = ({ kind: 'lines' } & LineDrawing) | ({ kind: 'pixels' } & PixelDrawing);

/** The fields a drawn sticker may store. */
export interface StickerDrawingFields {
  title?: unknown;
  strokes?: unknown;
  hue?: unknown;
  fills?: unknown;
  move?: unknown;
  grid?: unknown;
  pose?: unknown;
}

/** The stored fields of a drawing, without its kind. */
export type StoredStickerDrawing = LineDrawing | PixelDrawing;

/** Reads a drawing from stored fields: pixels first, then lines. */
export function readStickerDrawing(input: StickerDrawingFields): StickerDrawing | undefined {
  const pixels = readPixelDrawing(input);
  if (pixels !== undefined) return { kind: 'pixels', ...pixels };
  const lines = readLineDrawing(input);
  return lines === undefined ? undefined : { kind: 'lines', ...lines };
}

/** The drawing fields of a sticker element that was already read. */
export interface StickerDrawingSlots {
  title?: string;
  strokes?: readonly string[];
  hue?: StickerHue;
  fills?: string;
  move?: LineStickerMove | PixelStickerMove;
  grid?: string;
  pose?: string;
}

const isPixelMove = (move: string | undefined): move is PixelStickerMove => (PIXEL_STICKER_MOVES as readonly string[]).includes(move ?? '');
const isLineMove = (move: string | undefined): move is LineStickerMove => (LINE_STICKER_MOVES as readonly string[]).includes(move ?? '');

/** The picture of a sticker element that was already read, or `undefined` for a catalog sticker. */
export function stickerDrawingOf(sticker: StickerDrawingSlots): StickerDrawing | undefined {
  const { title, grid, strokes, move } = sticker;
  if (title === undefined) return undefined;
  if (grid !== undefined) {
    return { kind: 'pixels', title, grid, ...(sticker.pose !== undefined ? { pose: sticker.pose } : {}), ...(isPixelMove(move) ? { move } : {}) };
  }
  if (strokes === undefined) return undefined;
  return {
    kind: 'lines',
    title,
    strokes: [...strokes],
    ...(sticker.hue !== undefined ? { hue: sticker.hue } : {}),
    ...(sticker.fills !== undefined ? { fills: sticker.fills } : {}),
    ...(isLineMove(move) ? { move } : {}),
  };
}

/** The stored fields of a drawing (its kind dropped), ready to spread onto a sticker element. */
export function storedDrawing(drawing: StickerDrawing): StoredStickerDrawing {
  const { kind: _kind, ...fields } = drawing;
  return fields;
}

/** A key that is the same for two stickers carrying the same picture. */
export function stickerDrawingKey(drawing: StickerDrawing): string {
  return drawing.kind === 'pixels'
    ? ['pixels', drawing.title, drawing.grid, drawing.pose ?? '', drawing.move ?? ''].join('\n')
    : ['lines', drawing.title, drawing.hue ?? '', drawing.fills ?? '', drawing.move ?? '', ...drawing.strokes].join('\n');
}
