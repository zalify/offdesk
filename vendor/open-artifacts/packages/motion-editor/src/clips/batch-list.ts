/**
 * The list of files picked to add at once, as plain data: what each row says, moving a row up, the room a row may
 * take when it is trimmed or edited, and what the whole add came to. No DOM here, so it is tested on its own.
 */

import { PHOTO_LONGEST_SECONDS, cleanPhotoDesc, placeMediaInRoom, type AddVideoBlock, type AddVideoFilm } from '@openartifactsai/motion-core';
import * as words from './words.ts';

/** What the list needs of one picked file. */
export interface ListedFile {
  file: { name: string };
  kind: 'video' | 'photo' | null;
  /** Seconds it adds; 0 when it is left out. */
  seconds: number;
  /** For a video, where its part starts in the file. */
  start: number;
  /** Why it is left out, or `null`. */
  skip: string | null;
  facts: { duration: number } | null;
  /** For a photo, what it shows (for screen readers). */
  desc: string;
}

/** The row goes in when the list is added. */
export const isReady = (row: ListedFile): boolean => row.skip === null && row.kind !== null && row.seconds > 0;

const tenths = (value: number): number => Math.round(value * 10);

/** The row's second line: why it is left out, else how long it is (and of how much, for a trimmed video). */
export function rowLine(row: ListedFile): string {
  if (row.skip !== null) return row.skip;
  const whole = row.kind === 'video' ? row.facts?.duration : undefined;
  return whole !== undefined && tenths(whole) !== tenths(row.seconds) ? words.partOfWhole(row.seconds, whole) : words.fileSeconds(row.seconds);
}

/** A word beside the length: a photo that says nothing to screen readers yet. */
export const rowAside = (row: ListedFile): string | null =>
  row.kind === 'photo' && isReady(row) && cleanPhotoDesc(row.desc) === '' ? words.NO_DESCRIPTION : null;

/** The row moved above the ready row before it, with its new place among the ready rows; `null` when it is first. */
export function moveRowUp<T extends ListedFile>(rows: readonly T[], index: number): { rows: T[]; place: number; total: number } | null {
  const row = rows[index];
  if (row === undefined || !isReady(row)) return null;
  let above = -1;
  for (let at = index - 1; at >= 0; at--) {
    if (isReady(rows[at]!)) {
      above = at;
      break;
    }
  }
  if (above < 0) return null;
  const next = rows.filter((_, at) => at !== index);
  next.splice(above, 0, row);
  const ready = next.filter(isReady);
  return { rows: next, place: ready.indexOf(row) + 1, total: ready.length };
}

/** Short words for why a row was not added. */
export const blockNote = (block: AddVideoBlock): string => words.ROW_NOTES[block === 'form' ? 'failed' : block];

/** The rows as they first fit: the room shared in order, each `wanted` seconds at most, the rest marked with why. */
export function fitRows<T extends ListedFile>(rows: readonly T[], wanted: (row: T) => number, film: AddVideoFilm): T[] {
  const open = rows.map((row) => row.kind !== null && (row.skip === null || row.skip === words.LEFT_OUT));
  const placed = placeMediaInRoom(
    rows.filter((_, at) => open[at]).map((row) => ({ length: row.skip === words.LEFT_OUT ? 0 : wanted(row), video: row.kind === 'video' })),
    film,
  );
  let next = 0;
  return rows.map((row, at) => {
    if (!open[at]) return row;
    const fit = placed[next++]!;
    if (row.skip === words.LEFT_OUT) return row;
    return { ...row, seconds: fit.seconds, skip: fit.block === null ? null : blockNote(fit.block) };
  });
}

/** The longest the row may keep with the ready rows before and after it as they are. */
export function rowRoom(rows: readonly ListedFile[], index: number, film: AddVideoFilm): number {
  const row = rows[index];
  if (row === undefined || row.kind === null) return 0;
  const others = rows.filter((other, at) => at !== index && isReady(other)).map((other) => ({ length: other.seconds, video: other.kind === 'video' }));
  const cap = row.kind === 'video' ? Math.max(0, (row.facts?.duration ?? 0) - row.start) : PHOTO_LONGEST_SECONDS;
  return placeMediaInRoom([...others, { length: cap, video: row.kind === 'video' }], film).at(-1)?.seconds ?? 0;
}

/** What the add came to, read out once it is in (or not). */
export function addedSummary(added: { count: number; first: number; skipped: number; silent: number; videosOnly: boolean }): string {
  if (added.count === 0) return added.videosOnly ? words.NO_VIDEOS_ADDED : words.NOTHING_ADDED;
  return words.scenesAdded(added.count, added.first, added.skipped, added.silent, added.videosOnly);
}
