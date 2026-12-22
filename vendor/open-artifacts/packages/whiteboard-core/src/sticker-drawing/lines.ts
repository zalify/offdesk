/**
 * Hand-drawn stickers: a title and line paths, as stored on a sticker element.
 *
 * - `strokes`: 1 to 32 SVG paths (see `path.ts`), each at most 600 characters, 3,000 in all, numbers within ±400,
 *   1,500 points and a length of 4,000 at most, each path and all together.
 * - `hue`: the drawing's one colour.
 * - `fills`: one mark a stroke, in order: `f` filled in the colour, `p` filled in its pale tint, `-` a bare line;
 *   or a colour of its own: `R` red, `P` rose, `O` ochre, `G` green, `B` blue, `M` plum, `N` brown, `Y` grey,
 *   `2` to `9` the pale tints of those (in the pixel tint order), `W` white, `K` black. A drawing with
 *   fills is drawn as flat shapes under a bold line, fitted to the sticker; without, as loose lines with the
 *   largest closed shape coloured in. Fills are not read with `vermilion`.
 * - `move`: how it moves for a moment when it lands; a drawing with fills keeps none.
 */

import { readPathRuns } from './path.ts';

/** The marks `fills` may hold, one a stroke: bare, the hue, its tint, then the colours of their own and their tints. */
const FILL_MARKS = new Set(['-', 'f', 'p', ...'RPOGBMNYWK', ...'23456789']);

/** Whether `fills` is a run of fill marks. */
export function isStrokeFills(fills: string): boolean {
  return fills.length > 0 && [...fills].every((mark) => FILL_MARKS.has(mark));
}

/** Colours a hand-drawn sticker can be. */
export const STICKER_HUES = ['vermilion', 'red', 'rose', 'ochre', 'green', 'blue', 'plum', 'brown', 'grey'] as const;
export type StickerHue = (typeof STICKER_HUES)[number];

/** How a hand-drawn sticker moves for a moment. */
export const LINE_STICKER_MOVES = ['beat', 'bob', 'flicker', 'flutter', 'hop', 'nod', 'rattle', 'scuttle', 'shake', 'sparkle', 'spin', 'sway', 'swing', 'turn'] as const;
export type LineStickerMove = (typeof LINE_STICKER_MOVES)[number];

/** Caps of a hand-drawn sticker. */
export const LINE_STICKER_LIMITS = {
  strokes: 32,
  /** Characters of one path, spaces at its ends not counted. */
  pathChars: 600,
  /** Characters of all paths together. */
  chars: 3000,
  /** No number of a path, or point it reaches, past this either way. */
  coordinate: 400,
  points: 1500,
  length: 4000,
} as const;

/** The longest sticker title, in characters. */
export const MAX_STICKER_TITLE_CHARS = 40;

/** The glyph a drawn sticker stands for in text and to readers that cannot draw it. */
export const DRAWN_STICKER_GLYPH = '✏️';

/** A hand-drawn sticker's stored fields. */
export interface LineDrawing {
  title: string;
  strokes: string[];
  hue?: StickerHue;
  fills?: string;
  move?: LineStickerMove;
}

const ZWNJ = '\u200c';
const ZWJ = '\u200d';
const BLANK_BRAILLE = '⠀';
const isJoiner = (char: string): boolean => char === ZWNJ || char === ZWJ;

/** Kinds of characters nobody sees: controls, format marks, private use, surrogates, line and paragraph separators. */
const UNSEEN_CATEGORY = /^[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}]$/u;
const UNSEEN_PROPERTY = /^[\p{Noncharacter_Code_Point}\p{Default_Ignorable_Code_Point}]$/u;

/** Dropped from titles; the two joiners stay, as emoji and some scripts need them. */
function unseen(char: string): boolean {
  if (isJoiner(char)) return false;
  return char === BLANK_BRAILLE || UNSEEN_CATEGORY.test(char) || UNSEEN_PROPERTY.test(char);
}

/** Each word without joiners at its ends, and each run of joiners down to its first. */
function tidyJoiners(text: string): string {
  return text
    .split(' ')
    .map((word) => {
      const kept: string[] = [];
      for (const char of word) if (!(isJoiner(char) && isJoiner(kept.at(-1) ?? ''))) kept.push(char);
      while (kept.length && isJoiner(kept[0]!)) kept.shift();
      while (kept.length && isJoiner(kept.at(-1)!)) kept.pop();
      return kept.join('');
    })
    .join(' ');
}

/**
 * A sticker title, or a short line typed for one: one line, unseen characters dropped, spaces collapsed, at most
 * `maxChars` characters (`""` when nothing is left).
 */
export function cleanStickerTitle(value: unknown, maxChars: number = MAX_STICKER_TITLE_CHARS): string {
  if (typeof value !== 'string') return '';
  const visible = [...value.slice(0, 4000).replace(/\s/g, ' ')].filter((char) => !unseen(char)).join('');
  const line = tidyJoiners(visible).replace(/ +/g, ' ').trim();
  return tidyJoiners([...line].slice(0, maxChars).join('')).trim();
}

/** The sizes of one stroke, or `undefined` when it is not one. */
export function measureStroke(stroke: unknown): { path: string; points: number; length: number } | undefined {
  if (typeof stroke !== 'string' || stroke.length > 2 * LINE_STICKER_LIMITS.pathChars) return undefined;
  const path = stroke.trim();
  if (path.length > LINE_STICKER_LIMITS.pathChars) return undefined;
  const read = readPathRuns(path, LINE_STICKER_LIMITS.coordinate);
  if (read === undefined || read.points > LINE_STICKER_LIMITS.points || read.length > LINE_STICKER_LIMITS.length) return undefined;
  return { path, points: read.points, length: read.length };
}

const isHue = (value: unknown): value is StickerHue => (STICKER_HUES as readonly unknown[]).includes(value);
const isLineMove = (value: unknown): value is LineStickerMove => (LINE_STICKER_MOVES as readonly unknown[]).includes(value);

/** A hand-drawn sticker's fields as stored, or `undefined` when they do not make one. */
export function readLineDrawing(input: { title?: unknown; strokes?: unknown; hue?: unknown; fills?: unknown; move?: unknown }): LineDrawing | undefined {
  const { strokes } = input;
  if (!Array.isArray(strokes) || strokes.length === 0 || strokes.length > LINE_STICKER_LIMITS.strokes) return undefined;
  const measured = strokes.map(measureStroke);
  const title = cleanStickerTitle(input.title);
  if (title === '' || measured.some((stroke) => stroke === undefined)) return undefined;
  const sized = measured as { path: string; points: number; length: number }[];
  const paths = sized.map((stroke) => stroke.path);
  if (paths.join('').length > LINE_STICKER_LIMITS.chars) return undefined;
  if (sized.reduce((sum, stroke) => sum + stroke.points, 0) > LINE_STICKER_LIMITS.points) return undefined;
  if (sized.reduce((sum, stroke) => sum + stroke.length, 0) > LINE_STICKER_LIMITS.length) return undefined;
  const hue = isHue(input.hue) ? input.hue : undefined;
  const fills = typeof input.fills === 'string' && input.fills.length === paths.length && isStrokeFills(input.fills) && hue !== 'vermilion' ? input.fills : undefined;
  const move = fills === undefined && isLineMove(input.move) ? input.move : undefined;
  return { title, strokes: paths, ...(hue !== undefined ? { hue } : {}), ...(fills !== undefined ? { fills } : {}), ...(move !== undefined ? { move } : {}) };
}
