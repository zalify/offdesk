/**
 * The color rows of the board's color popovers: the names they show, what
 * is said for the current color, and how a chip is painted.
 */

import { uiText } from '../i18n/locale.ts';
import type { CSSProperties } from 'react';
import { formatColor, mixedPair, parseColor } from '@openartifactsai/ui/color';
import { INK_COLOR_NAMES, capitalizeFirstLetter, highlighterPalette, inkColorHex, inkPalette, inkSwatchName, type BoardInk } from '@openartifactsai/whiteboard-core';
import { colorName } from './color-names.ts';

/** One color of a color popover: a swatch, with `code` when its label is only the color's code. */
export interface ColorRow {
  name: string;
  label: string;
  value: string;
  code?: string;
}

/** What is said for a missing color. */
export const NONE_LABEL = uiText('None');
/** What is said for items in different colors. */
export const MIXED_LABEL = uiText('Mixed');

/** A checkerboard: a see-through color. */
const CLEAR_PAINT = 'repeating-conic-gradient(#d4d4d8 0% 25%, #ffffff 0% 50%) 0 0 / 8px 8px';

/** A row's shown name: the color's own name for a code (counted on from the other names), else its label. */
export function shownColorNames(rows: readonly ColorRow[]): Map<string, string> {
  const seen = new Map<string, number>();
  for (const row of rows) if (row.code === undefined) seen.set(row.label, 1);
  const names = new Map<string, string>();
  for (const row of rows) {
    if (row.code === undefined) {
      names.set(row.name, row.label);
      continue;
    }
    const plain = colorName(row.code);
    if (plain === undefined) {
      names.set(row.name, row.label);
      continue;
    }
    const count = (seen.get(plain) ?? 0) + 1;
    seen.set(plain, count);
    names.set(row.name, count === 1 ? plain : `${plain} ${count}`);
  }
  return names;
}

/** The current color as said after the control's name. */
export function currentColorText(rows: readonly ColorRow[], current: string | undefined, paint: string | undefined, code: string | undefined, none: boolean): string | undefined {
  if (none) return NONE_LABEL;
  if (paint === undefined) return MIXED_LABEL;
  const row = current === undefined ? undefined : rows.find((entry) => entry.name === current);
  if (row !== undefined && row.code === undefined) return row.label;
  const named = code ?? row?.code;
  return named === undefined ? undefined : colorName(named);
}

/** A color as `#rrggbb` (lower case), or `undefined` when it is not one. */
export function hexOf(color: string): string | undefined {
  const parsed = parseColor(color);
  return parsed === null ? undefined : formatColor({ ...parsed.rgba, a: 1 }, 'hex').toLowerCase();
}

/** The paint of a chip: a color, two halves of a mix, slashed for none, dashed when nothing reads. */
export function chipStyle(paint: string | undefined, mixed: readonly (string | null)[] | undefined): { style: CSSProperties; dashed: boolean } {
  if (paint !== undefined) return { style: { background: paint }, dashed: false };
  const pair = mixed === undefined ? null : mixedPair(mixed);
  if (pair === null) return { style: {}, dashed: true };
  const [a, b] = pair;
  return { style: { background: `linear-gradient(90deg, ${a} 50%, ${b} 50%), ${CLEAR_PAINT}` }, dashed: false };
}

/** The label of the plain-ink row. */
export const DEFAULT_INK_LABEL = uiText('Default');

/** The plain ink and the nine tones, then the board's own inks; a row's name is the ink it stands for, painted by `drawn`. */
export function inkSwatches(current: string | undefined, added: readonly BoardInk[] | undefined, drawn: (ink: string) => string): ColorRow[] {
  const palette = inkPalette(current);
  const shown = new Set(palette.map((entry) => entry.ink.toLowerCase()));
  return [
    ...palette.map(({ ink, tone }) => ({ name: ink, value: drawn(ink), label: tone === undefined ? DEFAULT_INK_LABEL : uiText(capitalizeFirstLetter(tone)) })),
    ...(added ?? [])
      .filter((entry) => !shown.has(inkSwatchName(entry.color)))
      .map((entry) => ({ name: entry.color, value: drawn(entry.color), label: entry.color.toUpperCase(), code: inkColorHex(entry.color) })),
  ];
}

/** The highlighter tones as rows, around a current color given as its light code; a row's name is the code it writes. */
export function highlighterSwatches(current: string | undefined, drawn: (ink: string) => string): ColorRow[] {
  return highlighterPalette(current).map(({ tone, ink }) => ({ name: ink, value: drawn(ink), label: uiText(capitalizeFirstLetter(tone)) }));
}

/** The five named inks as rows (for highlighters picked with other lines: each draws them in its own way). */
export function namedInkSwatches(drawn: (ink: string) => string): ColorRow[] {
  return INK_COLOR_NAMES.map((name) => ({ name, value: drawn(name), label: name === 'ink' ? DEFAULT_INK_LABEL : uiText(capitalizeFirstLetter(name === 'terracotta' ? 'orange' : name)) }));
}

/** The row a stored ink picks out. */
export function currentInkSwatch(stored: string | undefined): string | undefined {
  return stored === undefined ? undefined : inkSwatchName(stored);
}

/** A stored ink as `#rrggbb` (lower case). */
export function inkCode(ink: string): string {
  return inkColorHex(ink).toLowerCase();
}
