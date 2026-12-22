/**
 * `modules/hand-titles.json`: titles a person writes on a scene in the page. Each sits on one scene (by its id, or
 * `_<n>` for the n-th part of a film whose parts have none), placed in fractions of the frame, sized in fractions of
 * its shorter side, and shown for the whole scene or for `from`–`to` of the scene's own seconds.
 */

import { isPlainObject } from '../json.ts';
import { FILM_SCHEMA_VERSION } from '../limits.ts';
import { readVersionOneRecord, recordVersion, type RecordVersion } from './common.ts';

export const MAX_HAND_TITLES = 32;
/** Characters (code points) a title keeps. */
export const MAX_HAND_TITLE_LENGTH = 80;
/** A title's size, as a fraction of the frame's shorter side. */
export const MIN_HAND_TITLE_SIZE = 0.025;
export const MAX_HAND_TITLE_SIZE = 0.25;
/** The latest second of its scene a title's `from` or `to` may name. */
export const MAX_HAND_TITLE_TIME = 300;
/** The film's palette colors a title may be inked in by name (`--<name>` on the stage). */
export const HAND_TITLE_INKS = ['ground', 'main', 'second', 'accent'] as const;

export interface HandTitle {
  /** One to twelve of `a-z0-9`. */
  id: string;
  /** A scene id, or `_<n>`. */
  scene: string;
  text: string;
  /** The title's middle, 0–1 across and down the frame. */
  x: number;
  y: number;
  size: number;
  /** A palette color by name, or `#rrggbb`. */
  ink: string;
  /** Drawn on a plate of the film's ground (or whichever of black and white reads). */
  label?: true;
  from?: number;
  to?: number;
  /** Not drawn, kept in the list of titles. */
  hidden?: true;
  /** Kept as it is: nothing moves, changes or deletes it until it is unlocked. */
  locked?: true;
}

const ID_PATTERN = /^[a-z0-9]{1,12}$/;
const SCENE_PATTERN = /^(?:[a-z][a-z0-9-]{0,31}|_\d{1,2})$/;
const INK_PATTERN = /^(?:ground|main|second|accent|#[0-9a-f]{6})$/;

/** How a part of the film is named in a title's `scene`: its id, else `_<index>`. */
export const sceneKeyOrIndex = (key: string | null | undefined, index: number): string => key ?? `_${index}`;

export const handTitlesVersion = (input: unknown): RecordVersion => recordVersion(input, 'titles');

// ---- the words ----------------------------------------------------------------------------------------------------

const ZWNJ = '‌';
const ZWJ = '‍';
const VS16 = '️';
const isJoiner = (char: string | undefined): boolean => char === ZWNJ || char === ZWJ;
const NEVER_SHOWN = /^[\p{Cf}\p{Co}\p{Cs}\p{Noncharacter_Code_Point}\p{Default_Ignorable_Code_Point}⠀￼\u{16fe4}]$/u;
const TAKES_VS16 = /^[\p{Extended_Pictographic}0-9#*]$/u;
const TAKES_JOINER = /^[\p{L}\p{M}\p{Extended_Pictographic}\p{Emoji_Modifier}]$/u;
const MARK = /^\p{M}$/u;
const BLANK = /^[\p{Cc}\s]$/u;
const SHOWS = /[^\p{M}\s‌‍]/u;
/** Marks one letter may carry. */
const MOST_MARKS = 8;

/** Hidden and private characters go; the joiners and the emoji selector stay only where they shape what shows. */
function dropHidden(chars: readonly string[]): string[] {
  const kept = chars.filter((char) => isJoiner(char) || char === VS16 || !NEVER_SHOWN.test(char));
  const selected: string[] = [];
  for (const char of kept) if (char !== VS16 || TAKES_VS16.test(selected[selected.length - 1] ?? '')) selected.push(char);
  return selected.filter((char, i) => !isJoiner(char) || (TAKES_JOINER.test(selected[i - 1] ?? '') && !isJoiner(selected[i + 1])));
}

/** A letter keeps its first {@link MOST_MARKS} marks (each perhaps after a joiner); the rest of the pile goes. */
function capMarks(chars: readonly string[]): string[] {
  const out: string[] = [];
  let marks = 0;
  for (let i = 0; i < chars.length; i++) {
    const char = chars[i]!;
    const markHere = MARK.test(char);
    const joinedMark = isJoiner(char) && MARK.test(chars[i + 1] ?? '');
    if (!markHere && !joinedMark) {
      marks = 0;
      out.push(char);
      continue;
    }
    // A joiner before a mark is part of that mark.
    const unit = joinedMark ? [char, chars[++i]!] : [char];
    marks++;
    if (marks <= MOST_MARKS) out.push(...unit);
  }
  return out;
}

/** Each run of blanks and controls as one space. */
function oneSpace(chars: readonly string[]): string {
  let text = '';
  let blank = false;
  for (const char of chars) {
    if (BLANK.test(char)) blank = true;
    else {
      if (blank) text += ' ';
      blank = false;
      text += char;
    }
  }
  return blank ? `${text} ` : text;
}

/**
 * A title's words as kept: hidden and private characters out, at most eight marks on a letter, blanks as one space,
 * trimmed and cut to {@link MAX_HAND_TITLE_LENGTH} characters. `''` when nothing that shows is left.
 */
export function cleanHandTitleText(input: string): string {
  const spaced = oneSpace(capMarks(dropHidden(Array.from(input.slice(0, MAX_HAND_TITLE_LENGTH * 4))))).trim();
  const cut = Array.from(spaced).slice(0, MAX_HAND_TITLE_LENGTH).join('').trim();
  return SHOWS.test(cut) ? cut : '';
}

// ---- the record ---------------------------------------------------------------------------------------------------

const between = (value: unknown, low: number, high: number): value is number => typeof value === 'number' && value >= low && value <= high;

/** One entry as the page keeps it, or `null`: anything out of bounds drops the title whole, nothing is clamped. */
function readTitle(value: unknown): HandTitle | null {
  if (!isPlainObject(value)) return null;
  const { id, scene, text, x, y, size, ink, label, from, to, hidden, locked } = value;
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) return null;
  if (typeof scene !== 'string' || !SCENE_PATTERN.test(scene) || typeof text !== 'string') return null;
  if (!between(x, 0, 1) || !between(y, 0, 1) || !between(size, MIN_HAND_TITLE_SIZE, MAX_HAND_TITLE_SIZE)) return null;
  if (typeof ink !== 'string' || !INK_PATTERN.test(ink)) return null;
  if (from !== undefined && !between(from, 0, MAX_HAND_TITLE_TIME)) return null;
  if (to !== undefined && !(between(to, 0, MAX_HAND_TITLE_TIME) && to > (from ?? 0))) return null;
  const words = cleanHandTitleText(text);
  if (words === '') return null;
  const title: HandTitle = { id, scene, text: words, x, y, size, ink };
  if (label === true) title.label = true;
  if (from !== undefined) title.from = from;
  if (to !== undefined) title.to = to;
  if (hidden === true) title.hidden = true;
  if (locked === true) title.locked = true;
  return title;
}

/** The titles the page shows: of the first {@link MAX_HAND_TITLES} entries, each that reads, the first of an id. */
export function parseHandTitles(input: unknown): HandTitle[] {
  const record = readVersionOneRecord(input, 'titles');
  if (record === null) return [];
  const titles: HandTitle[] = [];
  for (const entry of (record.titles as unknown[]).slice(0, MAX_HAND_TITLES)) {
    if (isPlainObject(entry) && titles.some((title) => title.id === entry.id)) continue;
    const title = readTitle(entry);
    if (title !== null) titles.push(title);
  }
  return titles;
}

/** The record's text, its fields in a fixed order; `null` when there are no titles (the module goes). */
export function serializeHandTitles(titles: readonly HandTitle[]): string | null {
  if (titles.length === 0) return null;
  return JSON.stringify({
    v: FILM_SCHEMA_VERSION,
    titles: titles.map((title) => ({
      id: title.id,
      scene: title.scene,
      text: title.text,
      x: title.x,
      y: title.y,
      size: title.size,
      ink: title.ink,
      label: title.label,
      from: title.from,
      to: title.to,
      hidden: title.hidden,
      locked: title.locked,
    })),
  });
}

/**
 * The titles on scenes the film still has: a scene id that `scenes.json` lists, or `_<n>` while the part at `n` has
 * no id. Without the parts, every `_<n>` title counts.
 */
export function liveHandTitles(
  titles: readonly HandTitle[],
  sceneIds: readonly string[],
  parts: ReadonlyArray<{ key: string | null }> | null,
): HandTitle[] {
  return titles.filter((title) =>
    title.scene.startsWith('_')
      ? parts === null || parts.some((part, index) => sceneKeyOrIndex(part.key, index) === title.scene)
      : sceneIds.includes(title.scene),
  );
}

/** Whether the title shows at second `local` of its scene. */
export const handTitleShows = (title: Pick<HandTitle, 'from' | 'to'>, local: number): boolean =>
  !(local < (title.from ?? 0)) && !(title.to !== undefined && local >= title.to);

/** The margin a title keeps from the frame's edges: 2% of its shorter side. */
export const titleEdge = (width: number, height: number): number => Math.round(Math.min(width, height) * 0.02);

/** Where a box `w`×`h` centred on (x, y) of the frame goes, kept inside the frame's margin where it fits. */
export function titleBox(x: number, y: number, w: number, h: number, width: number, height: number): { left: number; top: number } {
  const edge = titleEdge(width, height);
  const keep = (middle: number, size: number, room: number): number => Math.max(edge, Math.min(middle - size / 2, room - edge - size));
  return { left: keep(x * width, w, width), top: keep(y * height, h, height) };
}
