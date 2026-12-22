/**
 * The colors a film's `base.css` names in custom properties, as rows a person can change one by one (Theme, Colors).
 * The page keeps each change in `recolored.json` like a palette pick: the color, wherever the film writes it.
 */

import { MAX_RECORD_CHARS } from '../json.ts';
import { MAX_RECOLORED_COLORS, PALETTE_COLOR_PATTERN, type RecoloredColor } from '../records/recolored.ts';
import type { FilmSource } from '../retype/sources.ts';
import { hexToRgb, rgbToHex } from './color.ts';
import { BASE_CSS_MODULE } from './film-palette.ts';
import { replaceSourceColors } from './scan.ts';

/** What a color is for in the film: its background, its text, or one of its palette colors. */
export type BaseColorPart = 'ground' | 'text' | 'main' | 'second' | 'accent';

/** The order rows come in: the parts first, in this order, then the rest as base.css has them. */
export const BASE_COLOR_PARTS: readonly BaseColorPart[] = ['ground', 'text', 'main', 'second', 'accent'];

export interface BaseColor {
  /** The custom property's name, without `--`. */
  name: string;
  /** The color as the film writes it: `#rrggbb`, lower case. */
  was: string;
  part: BaseColorPart | null;
}

/** How many rows the Colors section shows at most, and the range a setting may give. */
export const BASE_COLORS_MOST = 16;
export const BASE_COLORS_MOST_RANGE = [4, 64] as const;

const NAME_PATTERN = /^[a-z][a-z-]{0,31}$/;
const COMMENT_PATTERN = /\/\*[\s\S]*?(?:\*\/|$)/g;

const withoutComments = (css: string): string => css.replace(COMMENT_PATTERN, ' ');

/** Each custom property a stylesheet sets, by name, with its value in lower case; `null` for one set twice. */
export function cssCustomProperties(css: string): Map<string, string | null> {
  const found = new Map<string, string | null>();
  for (const match of withoutComments(css).matchAll(/(?<![\w-])--([\w-]+)\s*:\s*([^;{}]*)/g)) {
    const name = match[1]!;
    found.set(name, found.has(name) ? null : match[2]!.trim().toLowerCase());
  }
  return found;
}

/** The `color` the last top-level `#stage` rule sets (comments out), or `undefined` when none does. */
export function stageTextColor(css: string): string | undefined {
  const text = withoutComments(css);
  let found: string | undefined;
  let nesting = 0;
  // Pieces between braces and semicolons; at the top level, the piece before a `{` is that rule's selector list.
  for (const piece of text.matchAll(/([^{};]*)([{};]|$)/g)) {
    const [, before = '', mark] = piece;
    if (mark === '}') nesting = Math.max(0, nesting - 1);
    if (mark !== '{') continue;
    if (nesting === 0 && before.split(',').map((s) => s.trim()).includes('#stage')) {
      const rest = text.slice(piece.index + piece[0].length);
      const block = /^[^{}]*/.exec(rest)![0];
      for (const declared of block.matchAll(/(?<![\w-])color\s*:([^;]*)/g)) found = declared[1];
    }
    nesting += 1;
  }
  return found;
}

/** The property the stage's text color names (`second` when `#stage` sets no color), or `undefined`. */
function textProperty(css: string): string | undefined {
  const color = stageTextColor(css);
  if (color === undefined) return 'second';
  return /^\s*var\(\s*--([\w-]+)/.exec(color)?.[1];
}

/**
 * Up to `most` colors `base.css` names in custom properties, each color once: a property set once, to a `#rrggbb`
 * written as a literal (so a color the film works out is left alone). The parts come first, in
 * {@link BASE_COLOR_PARTS} order; the property the stage's text uses is the text (unless it is the ground).
 */
export function baseCssColors(sources: readonly FilmSource[], most: number = BASE_COLORS_MOST): BaseColor[] {
  const base = sources.find((source) => source.name === BASE_CSS_MODULE && source.kind === 'css');
  if (base === undefined || base.text.length > MAX_RECORD_CHARS) return [];
  // A color written as a literal changes when every literal does; one the stylesheet works out does not.
  const flipped = cssCustomProperties(replaceSourceColors(base, (hex) => rgbToHex(hexToRgb(hex).map((channel) => 255 - channel))));
  const text = textProperty(base.text);
  const partOf = (name: string): BaseColorPart | null => {
    if (name === text && name !== 'ground') return 'text';
    return name === 'ground' || name === 'main' || name === 'second' || name === 'accent' ? name : null;
  };
  const rank = (name: string): number => {
    const part = partOf(name);
    return part === null ? BASE_COLOR_PARTS.length : BASE_COLOR_PARTS.indexOf(part);
  };
  const candidates: Array<[string, string]> = [];
  for (const [name, value] of cssCustomProperties(base.text)) {
    if (value !== null && NAME_PATTERN.test(name) && PALETTE_COLOR_PATTERN.test(value) && flipped.get(name) !== value) candidates.push([name, value]);
  }
  candidates.sort((a, b) => rank(a[0]) - rank(b[0]));
  const rows: BaseColor[] = [];
  for (const [name, was] of candidates) {
    if (rows.length >= most) break;
    if (!rows.some((row) => row.was === was)) rows.push({ name, was, part: partOf(name) });
  }
  return rows;
}

const PART_LABELS: Record<BaseColorPart, string> = { ground: 'Background', text: 'Text', main: 'Main', second: 'Secondary', accent: 'Accent' };

/**
 * What each row is called: its part, else its name with dashes as spaces and a capital first. A name two rows share
 * is numbered from the second on.
 */
export function baseColorLabels(rows: readonly BaseColor[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const plain = row.part !== null ? PART_LABELS[row.part] : row.name.charAt(0).toUpperCase() + row.name.slice(1).replace(/-/g, ' ');
    const count = (seen.get(plain) ?? 0) + 1;
    seen.set(plain, count);
    return count === 1 ? plain : `${plain} ${count}`;
  });
}

/**
 * The record's pairs with `was` shown as `v` (`null`, or `was` itself: taken back). When that makes too many, pairs
 * for colors not in `kept` give way first; `null` when it still does not fit.
 */
export function withBaseColor(colors: readonly RecoloredColor[], was: string, v: string | null, kept: ReadonlySet<string>): RecoloredColor[] | null {
  const others = colors.filter((color) => color.was !== was);
  if (v === null || v === was) return others;
  const room = others.length < MAX_RECOLORED_COLORS ? others : others.filter((color) => kept.has(color.was));
  return room.length < MAX_RECOLORED_COLORS ? [...room, { was, v }] : null;
}

/** A row of the Colors section: the color it shows now, and whether a person changed it. */
export interface BaseColorRow extends BaseColor {
  v: string;
  changed: boolean;
}

/**
 * The Colors section's rows: each color as the record shows it (`live`: one being dragged), or as the film writes it
 * while the film shows its own colors (`fell`: it could not play in them; `original`: it shows its original text).
 */
export function baseColorRows(
  colors: readonly BaseColor[],
  pairs: readonly RecoloredColor[],
  state: { live: RecoloredColor | null; fell: boolean; original: boolean },
): BaseColorRow[] {
  return colors.map((color) => {
    const pair = pairs.find((each) => each.was === color.was);
    const v = state.live?.was === color.was ? state.live.v : pair === undefined || state.fell || state.original ? color.was : pair.v;
    return { ...color, v, changed: pair !== undefined };
  });
}

/** How many rows show at once: those with a part (all of them when none has one); the rest go under More colors. */
export const baseColorsShown = (colors: readonly Pick<BaseColor, 'part'>[]): number => colors.filter((color) => color.part !== null).length || colors.length;
