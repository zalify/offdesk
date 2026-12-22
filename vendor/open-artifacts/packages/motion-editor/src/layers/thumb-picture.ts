/**
 * How a layer's small picture is framed: a square round what it draws, found from a still of it alone, and drawn
 * on a grey ground when it is almost all very dark or very light.
 */

/** A part of the film, in film pixels. */
export interface FilmRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where the ink of a sample lies, in sample pixels, and whether it is so dark or so light it needs a ground. */
export interface Ink extends FilmRect {
  stark: boolean;
}

/** Shown in the list, in pixels; drawn at twice that. */
export const THUMB_SIZE = 24;
/** The sample a still is read at, in pixels square. */
export const SAMPLE_SIZE = 96;
/** A square is never smaller than this share of the film's short side. */
const LEAST_SHARE = 0.1;
/** A thing longer than this many times its width is framed round part of it, this many times its width square. */
const LONG_RATIO = 4;
const LONG_SQUARE = 2.5;
/** How much of a sample must be covered for it to count as a picture; much less for the ground. */
export const LEAST_COVER = 0.03;
export const GROUND_LEAST_COVER = 0.002;
/** Mean lightness under which, or over which, the picture stands on {@link THUMB_GROUND}. */
const DARK = 0.2;
const LIGHT = 0.82;
export const THUMB_GROUND = '#87867f';
/** Room left round a thing drawn whole. */
export const THUMB_MARGIN = 0.1;

/** The square to read a thing in: round its middle, clamped to the film. Null when none of it is on the film. */
export function squareAround(box: FilmRect, width: number, height: number): FilmRect | null {
  const left = Math.max(0, box.x);
  const top = Math.max(0, box.y);
  const right = Math.min(width, box.x + box.w);
  const bottom = Math.min(height, box.y + box.h);
  const [across, down] = [right - left, bottom - top];
  const [short, long] = across < down ? [across, down] : [down, across];
  if (short < 1) return null;
  const wanted = long > LONG_RATIO * short ? LONG_SQUARE * short : long;
  const filmShort = Math.min(width, height);
  const side = Math.min(filmShort, Math.max(wanted, filmShort * LEAST_SHARE));
  const place = (middle: number, room: number): number => Math.min(room - side, Math.max(0, middle - side / 2));
  return { x: place((left + right) / 2, width), y: place((top + bottom) / 2, height), w: side, h: side };
}

/** The box round a square sample's ink (RGBA rows), or null when it covers less than `leastCover` of it. */
export function inkIn(pixels: ArrayLike<number>, size: number, leastCover: number = LEAST_COVER): Ink | null {
  let [minX, minY, maxX, maxY] = [size, size, -1, -1];
  let cover = 0;
  let light = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const at = (y * size + x) * 4;
      const alpha = (pixels[at + 3] ?? 0) / 255;
      if (alpha < 0.1) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      cover += alpha;
      const lum = 0.2126 * (pixels[at] ?? 0) + 0.7152 * (pixels[at + 1] ?? 0) + 0.0722 * (pixels[at + 2] ?? 0);
      light += (alpha * lum) / 255;
    }
  }
  if (cover < size * size * leastCover) return null;
  const mean = light / cover;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1, stark: mean < DARK || mean > LIGHT };
}

/** True for a box that covers nine tenths of the film or more each way. */
export const coversFilm = (box: FilmRect, width: number, height: number): boolean => box.w >= width * 0.9 && box.h >= height * 0.9;

/**
 * Where the sample's ink goes on a thumbnail `side` pixels square: a thing larger than its square keeps the sample's
 * scale (it is cut), anything else is drawn whole, centred, with a margin.
 */
export function inkPlace(ink: FilmRect, side: number, cut: boolean): FilmRect {
  if (cut) {
    const k = side / SAMPLE_SIZE;
    return { x: ink.x * k, y: ink.y * k, w: ink.w * k, h: ink.h * k };
  }
  const k = (side * (1 - 2 * THUMB_MARGIN)) / Math.max(ink.w, ink.h);
  return { x: (side - ink.w * k) / 2, y: (side - ink.h * k) / 2, w: ink.w * k, h: ink.h * k };
}
