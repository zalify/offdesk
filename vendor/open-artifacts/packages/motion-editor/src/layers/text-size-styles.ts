/**
 * The film's own text sizes offered on a line of words: which apply to it, which one it wears now, and the changes
 * that dress it in one.
 */

import type { RetouchProperty, TextSizeName, TextSizeStyle } from '@openartifactsai/motion-core';
import type { TypeLook } from '@openartifactsai/motion-stage/protocol';

/** A line height of `normal`, counted as a number where one is needed. */
const NORMAL_LEADING = 1.2;

const leadingNumber = (leading: number | 'normal'): number => (leading === 'normal' ? NORMAL_LEADING : leading);

/** Words drawn in an svg size by its units, which the film's sizes are not set in. */
const inSvg = (id: string): boolean => {
  const tail = id.slice(id.lastIndexOf('/') + 1);
  return tail === 'text' || tail === 'tspan' || tail === 'textpath';
};

/**
 * What a size knows of the line's typeface, where lines may take one: the typeface each slot shows (`shows`), the
 * typeface the line's code names and the one it shows, and the typeface picked for the line.
 */
export interface SizeFaces {
  shows(typeface: string): unknown;
  named: string;
  was: string;
  picked: string | undefined;
}

/** Whether a size sets the line in the typeface it shows now (a size that names no stack keeps any). */
export const keepsTypeface = (faces: SizeFaces, size: TextSizeStyle): boolean =>
  size.face === undefined || faces.named === size.face || faces.shows(faces.was) === faces.shows(size.face);

/** Whether the line wears a size's typeface: its own where none is picked, else the pick. */
const wearsTypeface = (faces: SizeFaces, size: TextSizeStyle): boolean =>
  faces.picked === undefined ? keepsTypeface(faces, size) : size.face !== undefined && faces.shows(faces.picked) === faces.shows(size.face);

/** The sizes a line may take: those within the range its size field allows; null with fewer than two. */
export function sizeStyleRows(sizes: readonly TextSizeStyle[], id: string, range: { min: number; max: number } | null): TextSizeStyle[] | null {
  if (range === null || inSvg(id)) return null;
  const rows = sizes.filter((size) => size.px >= range.min && size.px <= range.max);
  return rows.length < 2 ? null : rows;
}

/**
 * The size the line wears: its size and line height are one's, and (where lines may take a typeface) its typeface.
 * null where none, or its words set their own size.
 */
export function wornSizeStyle(
  rows: readonly TextSizeStyle[],
  shown: { px: number | null; leading: number | 'normal' | null },
  wordsOwnSize: boolean,
  faces: SizeFaces | null = null,
): TextSizeName | null {
  const px = shown.px;
  if (wordsOwnSize || px === null) return null;
  const leading = shown.leading;
  return (
    rows.find(
      (row) =>
        Math.abs(row.px - px) < 0.5 &&
        (leading === null || Math.abs(leadingNumber(row.leading) - leadingNumber(leading)) < 0.006) &&
        (faces === null || wearsTypeface(faces, row)),
    )?.name ?? null
  );
}

/** What the line shows now, besides the film's own look: what a pick keeps of Bold and Italic set by hand. */
export interface ShownType {
  weight: number | null;
  italic: boolean | null;
  /** Bold is pressed from this weight up (with the weight a font's weights come to, see `weightOf`). */
  boldFrom: number;
  /** The weight the line's font draws a weight at. */
  weightOf(weight: number): number;
  /** The size the line wears now, if any. */
  worn: TextSizeStyle | null;
}

/**
 * What dresses a line in a size: each style the film gives the line, set to the size's, or null (back to the film's)
 * where the two are one. Bold set on a line whose size is not bold stays when the new size is not bold either, and so
 * does Italic set on a line whose size is upright. Where lines may take a typeface (`faces`), the line takes the
 * size's, or its own back where the size keeps the one it shows.
 */
export function sizeStyleChanges(style: TextSizeStyle, film: TypeLook, shown?: ShownType, faces: SizeFaces | null = null): Array<[RetouchProperty, number | string | null]> {
  const changes: Array<[RetouchProperty, number | string | null]> = [];
  const filmPx = film.px;
  const samePx = filmPx !== null && Math.abs(style.px - filmPx) < 0.05;
  const orFilm = (value: number, filmValue: number | 'normal' | null): number | null =>
    (samePx || value === 0) && typeof filmValue === 'number' && Math.abs(value - filmValue) < 0.002 ? null : value;
  if (filmPx !== null) changes.push(['px', samePx ? null : style.px]);
  const was = shown?.worn ?? film;
  const keepsBold =
    shown !== undefined &&
    shown.weight !== null &&
    shown.weight >= shown.boldFrom &&
    was.weight !== null &&
    shown.weightOf(was.weight) < shown.boldFrom &&
    shown.weightOf(style.weight) < shown.boldFrom;
  const weight = keepsBold && shown.weight !== null ? shown.weight : style.weight;
  const italic = shown?.italic === true && was.italic === 0 ? 1 : style.italic;
  if (film.weight !== null) changes.push(['weight', weight === film.weight || weight === Math.round(film.weight / 100) * 100 ? null : weight]);
  if (film.italic !== null) changes.push(['italic', italic === film.italic ? null : italic]);
  if (film.leading !== null) changes.push(['leading', style.leading === 'normal' && film.leading === 'normal' ? null : orFilm(leadingNumber(style.leading), film.leading)]);
  if (film.tracking !== null) changes.push(['tracking', orFilm(style.tracking, film.tracking)]);
  if (faces !== null) changes.push(['face', keepsTypeface(faces, style) ? null : (style.face ?? null)]);
  return changes;
}

/** How large a size's name is drawn in the menu: 13px for 14px text up to 18px for 96px, growing by ratio between. */
export function sizeRowPreviewPx(px: number): number {
  const [smallText, largeText, smallRow, largeRow] = [14, 96, 13, 18];
  const along = Math.log(px / smallText) / Math.log(largeText / smallText);
  return Math.min(largeRow, Math.max(smallRow, smallRow + along * (largeRow - smallRow)));
}
