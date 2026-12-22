/**
 * Aspect ratios beyond the four named shapes: any from 1:3 to 3:1, made as large as fits 1920 by 1080 (either way up)
 * in even pixels. A ratio is named as people write it: small whole numbers where they make that very size, else the
 * long side against 1, to two decimals (`2.39:1`).
 */

import { FILM_SHAPES, FILM_SHAPE_IDS, type FilmShape, type FilmShapeId } from './requests/scenes.ts';

export interface FilmSize {
  width: number;
  height: number;
}

/** A ratio's two terms, across then down. */
export type RatioPair = readonly [across: number, down: number];

/** A shape a film can play at: one of the four, or another ratio (`custom`). */
export type RatioShape = FilmShape & { id: FilmShapeId | 'custom' };

/** The box every shape fits in, either way up. */
export const SHAPE_BOX: Readonly<FilmSize> = { width: 1920, height: 1080 };
/** The largest term a typed ratio may have. */
export const MOST_RATIO_TERM = 9999;
/** How many times its short side a shape's long side may be. */
export const MOST_RATIO_SPREAD = 3;
/** How many ratios beyond the four a film may list. */
export const MOST_CUSTOM_RATIOS = 6;

/** The long terms tried when looking for a whole-number ratio, and the short term a name may have at most. */
const WHOLE_TERMS_TRIED = 32;
const WHOLE_NAME_TERM = 10;

/** Ratios people say in other terms than the smallest. */
const SAID_AS: ReadonlyMap<string, RatioPair> = new Map<string, RatioPair>([
  ['7:3', [21, 9]],
  ['8:5', [16, 10]],
  ['13:6', [19.5, 9]],
]);

/** One term of a written ratio: up to four digits, then up to two decimals. */
const RATIO_TERM = /^\d{1,4}(\.\d{1,2})?$/;

const toEven = (value: number): number => 2 * Math.round(value / 2);
const isSize = ({ width, height }: FilmSize): boolean => Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0;
const sameSize = (a: FilmSize, b: FilmSize): boolean => a.width === b.width && a.height === b.height;

/** `pair` laid the way `size` is: wide when it is at least as wide as tall. */
const laidAs = (size: FilmSize, [long, short]: RatioPair): RatioPair => (size.width >= size.height ? [long, short] : [short, long]);

/** The smallest whole-number ratio within a pixel of `size`, said as people say it, or null. */
export function wholeRatio(size: FilmSize): RatioPair | null {
  if (!isSize(size)) return null;
  const long = Math.max(size.width, size.height);
  const short = Math.min(size.width, size.height);
  for (let longTerm = 1; longTerm <= WHOLE_TERMS_TRIED; longTerm += 1) {
    const shortTerm = Math.round((longTerm * short) / long);
    if (shortTerm < 1 || Math.abs((long * shortTerm) / longTerm - short) > 1) continue;
    return laidAs(size, SAID_AS.get(`${longTerm}:${shortTerm}`) ?? [longTerm, shortTerm]);
  }
  return null;
}

/** `size`'s long side against 1, to two decimals. */
export function roundedRatio(size: FilmSize): RatioPair {
  const long = Math.max(size.width, size.height);
  const short = Math.min(size.width, size.height);
  return laidAs(size, [Math.round((100 * long) / short) / 100, 1]);
}

/** The size a ratio is made at: as large as fits the shape box, turned for a tall ratio, each side even. */
export function sizeOfRatio([across, down]: RatioPair): FilmSize {
  const spread = Math.max(across, down) / Math.min(across, down);
  const long = Math.min(SHAPE_BOX.width, toEven(SHAPE_BOX.height * spread));
  const short = Math.min(SHAPE_BOX.height, toEven(SHAPE_BOX.width / spread));
  return across >= down ? { width: long, height: short } : { width: short, height: long };
}

/** The ratio `size` is shown and compared by. */
export function shownRatio(size: FilmSize): RatioPair {
  const rounded = roundedRatio(size);
  const whole = wholeRatio(size);
  if (whole === null || Math.min(...whole) > WHOLE_NAME_TERM) return rounded;
  return sameSize(sizeOfRatio(whole), size) || !sameSize(sizeOfRatio(rounded), size) ? whole : rounded;
}

export const ratioName = ([across, down]: RatioPair): string => `${across}:${down}`;

/** `size`'s ratio as it is written in `"ratios"` and shown on its tile: `21:9`, `2.39:1`. */
export const sizeRatioName = (size: FilmSize): string => ratioName(shownRatio(size));

/** Two sizes are the same shape when they show the same ratio. */
export const sameShape = (a: FilmSize, b: FilmSize): boolean => sizeRatioName(a) === sizeRatioName(b);

/** The terms a written ratio names (`"21:9"`, `"2.39:1"`), or null. */
export function readRatioName(text: unknown): RatioPair | null {
  if (typeof text !== 'string') return null;
  const terms = text.split(':');
  if (terms.length !== 2 || !terms.every((term) => RATIO_TERM.test(term))) return null;
  return [Number(terms[0]), Number(terms[1])];
}

/** The named shape `size` rounds to, if any. */
function namedShapeOf(size: FilmSize): FilmShapeId | null {
  const key = ratioName(roundedRatio(size));
  return FILM_SHAPE_IDS.find((id) => ratioName(roundedRatio(FILM_SHAPES[id])) === key) ?? null;
}

/**
 * The shape a ratio makes: one of the four when it rounds to one, else a custom shape named by its shown ratio. Null
 * when a term is not above 0 and at most {@link MOST_RATIO_TERM}, or one side is more than three times the other.
 */
export function ratioShape(pair: RatioPair): RatioShape | null {
  const [across, down] = pair;
  if (![across, down].every((term) => Number.isFinite(term) && term > 0 && term <= MOST_RATIO_TERM)) return null;
  if (Math.max(across, down) > MOST_RATIO_SPREAD * Math.min(across, down)) return null;
  const size = sizeOfRatio(pair);
  const named = namedShapeOf(size);
  if (named !== null) return { id: named, ...FILM_SHAPES[named] };
  const shown = shownRatio(sizeOfRatio(shownRatio(size)));
  return { id: 'custom', ratio: ratioName(shown), ...sizeOfRatio(shown) };
}
