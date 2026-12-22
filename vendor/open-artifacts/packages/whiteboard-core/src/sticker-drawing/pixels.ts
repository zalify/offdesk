/**
 * Pixel stickers: a title and a square grid of cells, row by row, as stored on a sticker element.
 *
 * Two grids are read:
 * - 12 by 12 (144 cells): `.` empty, `#` ink, `r o g b m p n y w` red, ochre, green, blue, plum, rose, brown, grey and
 *   white, `W` cream.
 * - 16 by 16 (256 cells): `.` empty, `k` ink, the same eight colour letters (no white), `2`–`9` the pale tint of red,
 *   rose, ochre, green, blue, plum, brown and grey, `W` cream.
 *
 * At least {@link MIN_PIXEL_CELLS} cells are painted. `pose` is a second frame shown while it moves (same size, 1 to
 * {@link MAX_POSE_CHANGES} cells different); `move` how it moves for a moment when it lands.
 */

import { cleanStickerTitle } from './lines.ts';

/** How a pixel sticker moves for a moment. */
export const PIXEL_STICKER_MOVES = ['hop', 'bob', 'shake', 'still'] as const;
export type PixelStickerMove = (typeof PIXEL_STICKER_MOVES)[number];

/** The cells a grid side may use, by side. */
export const PIXEL_GRIDS: Readonly<Record<12 | 16, string>> = {
  12: '.#rogbmpnywW',
  16: '.krogbmpny23456789W',
};

/** Hue letters in the order the pale-tint digits count them (`1` is not used: it would be vermilion). */
export const PIXEL_TINT_ORDER = 'vrpogbmny';

/** Fewest painted cells of a grid. */
export const MIN_PIXEL_CELLS = 12;
/** Most cells a pose may change. */
export const MAX_POSE_CHANGES = 48;

/** A pixel sticker's stored fields. */
export interface PixelDrawing {
  title: string;
  grid: string;
  pose?: string;
  move?: PixelStickerMove;
}

/** The side of a grid, or `undefined` when it is not one of the two grids. */
export function pixelGridSide(grid: unknown): 12 | 16 | undefined {
  if (typeof grid !== 'string') return undefined;
  for (const side of [12, 16] as const) {
    if (grid.length !== side * side) continue;
    const cells = PIXEL_GRIDS[side];
    if ([...grid].every((cell) => cells.includes(cell))) return side;
  }
  return undefined;
}

const paintedCells = (grid: string): number => grid.length - grid.split('.').length + 1;

function cellsDiffering(a: string, b: string): number {
  let count = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) count++;
  return count;
}

const isPixelMove = (value: unknown): value is PixelStickerMove => (PIXEL_STICKER_MOVES as readonly unknown[]).includes(value);

/** A pixel sticker's fields as stored, or `undefined` when they do not make one. */
export function readPixelDrawing(input: { title?: unknown; grid?: unknown; pose?: unknown; move?: unknown }): PixelDrawing | undefined {
  const side = pixelGridSide(input.grid);
  if (side === undefined) return undefined;
  const grid = input.grid as string;
  if (paintedCells(grid) < MIN_PIXEL_CELLS) return undefined;
  const title = cleanStickerTitle(input.title);
  if (title === '') return undefined;
  const pose = pixelGridSide(input.pose) === side && paintedCells(input.pose as string) >= MIN_PIXEL_CELLS ? (input.pose as string) : undefined;
  const changes = pose === undefined ? 0 : cellsDiffering(grid, pose);
  const move = isPixelMove(input.move) ? input.move : undefined;
  return { title, grid, ...(changes > 0 && changes <= MAX_POSE_CHANGES ? { pose } : {}), ...(move !== undefined ? { move } : {}) };
}

/** The rows of a grid. */
export function pixelRows(grid: string): string[] {
  const side = Math.round(Math.sqrt(grid.length));
  return Array.from({ length: side }, (_, row) => grid.slice(row * side, (row + 1) * side));
}
