/**
 * The colors a title may be inked in: the film's palette (its four named colors, or the first four colors its code
 * writes), as the page shows them now, then white and black. Pure.
 */

import { contrastRatio } from '../recolor/color.ts';
import { readBaseCssPalette } from '../recolor/film-palette.ts';
import { collectSourceColors } from '../recolor/scan.ts';
import type { FilmSource } from '../retype/sources.ts';
import type { RecoloredColor } from './recolored.ts';
import { HAND_TITLE_INKS } from './hand-titles.ts';

export const TITLE_WHITE = '#ffffff';
export const TITLE_BLACK = '#000000';
/** The contrast with the film's background a palette color needs to be a new title's ink. */
const READS_ON_GROUND = 4.5;

export interface TitleInk {
  /** What a title stores: a palette color's name, or `#rrggbb`. */
  name: string;
  /** The color it shows as. */
  value: string;
}

/** The inks offered, with `recolored` (the page's color changes) applied. A film whose code cannot be read offers white and black. */
export function filmInks(sources: readonly FilmSource[], recolored: readonly RecoloredColor[]): TitleInk[] {
  const shown = new Map(recolored.map((color) => [color.was, color.v]));
  const as = (color: string): string => shown.get(color) ?? color;
  let palette: TitleInk[] = [];
  try {
    palette =
      readBaseCssPalette(sources)?.map((color, index) => ({ name: HAND_TITLE_INKS[index]!, value: as(color) })) ??
      [...new Set([...collectSourceColors(sources)].map(as))]
        .filter((color) => color !== TITLE_WHITE && color !== TITLE_BLACK)
        .slice(0, 4)
        .map((color) => ({ name: color, value: color }));
  } catch {
    palette = [];
  }
  return [...palette, { name: TITLE_WHITE, value: TITLE_WHITE }, { name: TITLE_BLACK, value: TITLE_BLACK }];
}

/** A new title's ink: of main and second, the one that reads best on the background (when either reads), else white. */
export function defaultTitleInk(inks: readonly TitleInk[]): string {
  const ground = inks.find((ink) => ink.name === 'ground');
  if (ground === undefined) return TITLE_WHITE;
  const reads = inks
    .filter((ink) => ink.name === 'main' || ink.name === 'second')
    .map((ink) => ({ name: ink.name, by: contrastRatio(ink.value, ground.value) }))
    .filter((ink) => ink.by >= READS_ON_GROUND)
    .sort((a, b) => b.by - a.by);
  return reads[0]?.name ?? TITLE_WHITE;
}
