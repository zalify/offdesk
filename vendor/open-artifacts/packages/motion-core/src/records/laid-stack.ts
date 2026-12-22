/**
 * The stack: what is laid on the picture and the titles, as timeline rows from the top (in front) down. A saved
 * record may carry its own rows (`stack`); anything they leave out goes where its layer puts it.
 */

import { MAX_HAND_TITLES } from './hand-titles.ts';
import { MAX_LAID_ITEMS, type LaidItem, type LaidRecord } from './laid.ts';

const TITLE_MARK = 't:';
/** A stack key: an item id, or a title's id after `t:`; ids are up to 12 lower-case letters and digits. */
const isStackKey = (key: string): boolean => /^[a-z0-9]{1,12}$/.test(key.startsWith(TITLE_MARK) ? key.slice(TITLE_MARK.length) : key);

/** A title's key in the stack. */
export const titleStackId = (id: string): string => `${TITLE_MARK}${id}`;
export const isTitleStackId = (key: string): boolean => key.startsWith(TITLE_MARK);
/** The title id a stack key names, or `null` for a laid item's. */
export const titleOfStackId = (key: string): string | null => (isTitleStackId(key) ? key.slice(TITLE_MARK.length) : null);

/** The rows a record names, each key once; `undefined` when none are left. */
export function parseLaidStack(input: unknown): string[][] | undefined {
  if (!Array.isArray(input)) return undefined;
  const seen = new Set<string>();
  const limit = MAX_LAID_ITEMS + MAX_HAND_TITLES;
  const rows: string[][] = [];
  for (const row of input) {
    if (!Array.isArray(row)) continue;
    const kept: string[] = [];
    for (const key of row) {
      if (typeof key !== 'string' || !isStackKey(key) || seen.has(key) || seen.size >= limit) continue;
      seen.add(key);
      kept.push(key);
    }
    if (kept.length > 0) rows.push(kept);
  }
  return rows.length > 0 ? rows : undefined;
}

export interface LaidStack {
  /** Rows from the top: keys of pictures, and of titles (`t:<id>`) when their ids were given. */
  rows: string[][];
  /** The first row that is not in front of the titles. */
  front: number;
}

const isPicture = (item: LaidItem): boolean => item.kind !== 'sound';

/**
 * Every picture of the record in a row, and every title too when `titles` (their ids, in list order) is given. The
 * saved rows stay as they are; a picture missing from them goes on a row of its own: a front one just over the first
 * title row (or under the last front row), a back one under it, below the titles too unless it is a shape. Titles
 * missing go just under the front ones, the latest on top.
 */
export function laidStack(record: LaidRecord, titles?: readonly string[]): LaidStack {
  const pictures = record.items.filter(isPicture);
  const known = new Set(pictures.map((item) => item.id));
  const rows = (record.stack ?? []).map((row) => row.filter((key) => isTitleStackId(key) || known.has(key))).filter((row) => row.length > 0);
  const rowOf = (key: string): number => rows.findIndex((row) => row.includes(key));
  const hasTitle = (row: readonly string[]): boolean => row.some(isTitleStackId);
  const frontIds = new Set(pictures.filter((item) => item.layer === 'front').map((item) => item.id));
  const frontLine = (): number => {
    const firstTitle = rows.findIndex(hasTitle);
    if (firstTitle >= 0) return firstTitle;
    let last = -1;
    rows.forEach((row, index) => {
      if (row.some((key) => frontIds.has(key))) last = index;
    });
    return last + 1;
  };
  const lastTitleRow = (): number => {
    let last = -1;
    rows.forEach((row, index) => {
      if (hasTitle(row)) last = index;
    });
    return last;
  };
  // Last first, so each one missing goes just over the one after it in the record.
  let below: string | null = null;
  for (const item of [...pictures].filter((each) => !frontIds.has(each.id)).reverse()) {
    if (rowOf(item.id) < 0) {
      let at = Math.max(below === null ? rows.length : rowOf(below), frontLine(), item.kind === 'shape' ? 0 : lastTitleRow() + 1);
      while (at < rows.length && hasTitle(rows[at]!)) at += 1;
      rows.splice(at, 0, [item.id]);
    }
    below = item.id;
  }
  below = null;
  for (const item of [...pictures].filter((each) => frontIds.has(each.id)).reverse()) {
    if (rowOf(item.id) < 0) rows.splice(Math.min(below === null ? rows.length : rowOf(below), frontLine()), 0, [item.id]);
    below = item.id;
  }
  const front = frontLine();
  if (titles === undefined) return { rows, front };
  const keys = titles.map(titleStackId);
  let above: string | null = null;
  for (const key of [...keys].reverse()) {
    if (rowOf(key) < 0) rows.splice(above === null ? front : rowOf(above) + 1, 0, [key]);
    above = key;
  }
  const wanted = new Set(keys);
  return { rows: rows.map((row) => row.filter((key) => !isTitleStackId(key) || wanted.has(key))).filter((row) => row.length > 0), front };
}

/** The pictures in the order they are drawn, topmost first. */
export function laidStackPictures(record: LaidRecord): LaidItem[] {
  const byId = new Map(record.items.filter(isPicture).map((item) => [item.id, item]));
  return laidStack(record, []).rows.flatMap((row) => row.flatMap((key) => byId.get(key) ?? []));
}

/** One thing on a shown row: its key, its time on the timeline, and whether it is a tall block (not a shape or title). */
export interface ShownOnRow {
  key: string;
  span: readonly [number, number];
  tall: boolean;
}

/** A row as the timeline shows it: the keys on it (also those not on the timeline now) and those it draws. */
export interface ShownRow {
  keys: string[];
  shown: ShownOnRow[];
  /** In front of the titles. */
  front: boolean;
}

/** Whether two spans meet; a span shorter than `least` seconds keeps that much room around it. */
export function spansOverlap(a: readonly [number, number], b: readonly [number, number], least: number): boolean {
  const room = Math.min(a[1] - a[0], b[1] - b[0]) < least ? least : 0;
  return a[0] < b[1] + room - 0.001 && b[0] < a[1] + room - 0.001;
}

/** Whether `key` over `span` can go on `row`: everything else there is as tall and does not meet it. */
export function rowFits(row: ShownRow, key: string, span: readonly [number, number], tall: boolean, least: number): boolean {
  return row.shown.every((other) => other.key === key || (other.tall === tall && !spansOverlap(other.span, span, least)));
}

/**
 * The rows the timeline shows: each stack row, split where things on it would meet in time. `place` gives a key's time
 * on the timeline and height, or `null` when it is not on the timeline now.
 */
export function shownRows(stack: LaidStack, place: (key: string) => { span: readonly [number, number]; tall: boolean } | null, least: number): ShownRow[] {
  return stack.rows.flatMap((keys, index) => {
    const split: ShownRow[] = [];
    for (const key of keys) {
      const placed = place(key);
      let at: number;
      if (placed === null) at = Math.max(0, split.length - 1);
      else {
        let lastMeeting = -1;
        split.forEach((row, rowIndex) => {
          if (!rowFits(row, key, placed.span, placed.tall, least)) lastMeeting = rowIndex;
        });
        at = lastMeeting + 1;
      }
      const row = (split[at] ??= { keys: [], shown: [], front: index < stack.front });
      row.keys.push(key);
      if (placed !== null) row.shown.push({ key, ...placed });
    }
    return split;
  });
}

export const rowIndexOf = (rows: readonly ShownRow[], key: string): number => rows.findIndex((row) => row.keys.includes(key));

/** Where a thing can move to: onto row `join`, or onto a new row put at `gap`. */
export type RowSpot = { join: number } | { gap: number };

/**
 * The places `key` can go, nearest first both ways, and where it is now among them. With `joins` false it only
 * moves between rows (onto new ones), never onto another's.
 */
export function rowSpots(rows: readonly ShownRow[], key: string, least: number, joins = true): { spots: (RowSpot | null)[]; now: number } {
  const at = rowIndexOf(rows, key);
  const mine = rows[at]?.shown.find((entry) => entry.key === key);
  if (mine === undefined) return { spots: [null], now: 0 };
  const alone = rows[at]!.shown.length === 1;
  const around = (index: number, gap: number): RowSpot[] => {
    if (rows[index]!.shown.length === 0) return [];
    return [...(joins && rowFits(rows[index]!, key, mine.span, mine.tall, least) ? [{ join: index }] : []), { gap }];
  };
  const up: RowSpot[] = alone ? [] : [{ gap: at }];
  for (let index = at - 1; index >= 0; index -= 1) up.push(...around(index, index));
  const down: RowSpot[] = alone ? [] : [{ gap: at + 1 }];
  for (let index = at + 1; index < rows.length; index += 1) down.push(...around(index, index + 1));
  return { spots: [...up.reverse(), null, ...down], now: up.length };
}

/**
 * The record with `key` moved to `spot` among the shown rows: the rows become the stack, each picture takes the layer
 * of its side of the titles, and the stack is only written when the plain order would not give the same rows.
 */
export function recordWithRowMove(record: LaidRecord, rows: readonly ShownRow[], key: string, spot: RowSpot, titles: readonly string[]): LaidRecord {
  let next = rows.map((row, index) => [...('join' in spot && spot.join === index ? [key] : []), ...row.keys.filter((each) => each !== key)]);
  if ('gap' in spot) next.splice(spot.gap, 0, [key]);
  next = next.filter((row) => row.length > 0);
  const wasFront = (each: string): boolean => rows[rowIndexOf(rows, each)]?.front === true;
  const firstTitle = next.findIndex((row) => row.some(isTitleStackId));
  const mineAt = next.findIndex((row) => row.includes(key));
  let lastFront = -1;
  next.forEach((row, index) => {
    if (row.some((each) => each !== key && wasFront(each))) lastFront = index;
  });
  const afterFront = lastFront + 1;
  const line = firstTitle >= 0 ? firstTitle : mineAt === afterFront && next[mineAt]!.length === 1 && wasFront(key) ? mineAt + 1 : afterFront;
  const byId = new Map(record.items.map((item) => [item.id, item]));
  const ordered: LaidItem[] = [];
  next.forEach((row, index) => {
    for (const each of row) {
      const item = byId.get(each);
      if (item === undefined || !isPicture(item)) continue;
      const inFront = index < line;
      if ((item.layer === 'front') === inFront) ordered.push(item);
      else {
        const placed: LaidItem = { ...item };
        if (inFront) placed.layer = 'front';
        else delete placed.layer;
        ordered.push(placed);
      }
    }
  });
  const placedIds = new Set(ordered.map((item) => item.id));
  const plain: LaidRecord = { ...record, items: [...ordered, ...record.items.filter((item) => !placedIds.has(item.id))] };
  delete plain.stack;
  return JSON.stringify(laidStack(plain, titles).rows) === JSON.stringify(next) ? plain : { ...plain, stack: next };
}

/** The record with `key` moved `step` places through its spots (±Infinity: as far as it goes), or as it was. */
export function movedRows(record: LaidRecord, rows: readonly ShownRow[], key: string, step: number, titles: readonly string[], least: number, joins = true): LaidRecord {
  const { spots, now } = rowSpots(rows, key, least, joins);
  const spot = spots[Math.max(0, Math.min(spots.length - 1, now + step))];
  return spot === null || spot === undefined ? record : recordWithRowMove(record, rows, key, spot, titles);
}

/** A row as drawn: its index among the rows, where its top is and how tall it is (any one unit, as the pointer's). */
export interface RowBand {
  index: number;
  top: number;
  height: number;
}

/**
 * Where `key`, over `span` and held at `y`, would land when let go. Over the middle half of a row it fits on, it joins
 * that row; nearer a row's edge, or over one it does not fit, it opens a new row above or below. Over its own row it
 * stays, unless it no longer fits there, when it takes a row of its own in that place. `null`: it stays where it is.
 */
export function rowDropSpot(
  rows: readonly ShownRow[],
  bands: readonly RowBand[],
  key: string,
  span: readonly [number, number],
  tall: boolean,
  y: number,
  least: number,
): RowSpot | null {
  const own = rowIndexOf(rows, key);
  let under = 0;
  bands.forEach((band, index) => {
    if (y >= band.top) under = index;
  });
  const band = bands[under];
  const row = band === undefined ? undefined : rows[band.index];
  if (band === undefined || row === undefined || own < 0) return null;
  const depth = (y - band.top) / Math.max(1, band.height);
  const fits = rowFits(row, key, span, tall, least);
  if (band.index === own && depth >= 0 && depth < 1) return fits ? null : { gap: own };
  if (fits && band.index !== own && depth > 0.25 && depth < 0.75) return { join: band.index };
  // Over a row it cannot join, the gap it is nearer to wins; leaving one's own row asks a little more of the pointer.
  const upper = depth < (fits ? 0.5 : band.index < own ? 0.7 : 0.3);
  const ownBand = bands.findIndex((each) => each.index === own);
  const gapBand = upper ? under : under + 1;
  if (rows[own]!.shown.length === 1 && (gapBand === ownBand || gapBand === ownBand + 1)) return null;
  return { gap: upper ? band.index : band.index + 1 };
}

/** Whether `key` can move `step` places. */
export function canMoveRow(rows: readonly ShownRow[], key: string, step: number, least: number, joins = true): boolean {
  const { spots, now } = rowSpots(rows, key, least, joins);
  return spots[now + step] !== undefined;
}

/** Which of the rows that show something `key` is on, from 1, and how many there are. */
export function rowPlace(rows: readonly ShownRow[], key: string): [number, number] {
  const showing = rows.filter((row) => row.shown.length > 0);
  return [showing.findIndex((row) => row.shown.some((entry) => entry.key === key)) + 1, showing.length];
}

/** Whether the item is already the whole top (front) or bottom (back) row. */
export function laidAtStackEnd(record: LaidRecord, item: LaidItem, end: 'front' | 'back', titles: readonly string[]): boolean {
  const { rows } = laidStack(record, titles);
  const row = end === 'front' ? rows[0] : rows[rows.length - 1];
  return row !== undefined && row.length === 1 && row[0] === item.id && (item.layer ?? 'back') === end;
}

/**
 * The record with `copy`, a copy of the item `sourceId`, laid just under it. What belongs to the source alone is not
 * copied (its lock, its hiding, its words and their language, how loud it was before it was muted, the scene it was
 * moved from); a copy of a video starts silent, so the sound does not play twice. Where rows were set by hand, the copy
 * gets a row of its own just above its source's.
 */
export function withLaidCopy(record: LaidRecord, copy: LaidItem, sourceId: string): LaidRecord {
  const { was: _was, next: _next, said: _said, lang: _lang, hidden: _hidden, locked: _locked, loud: _loud, ...kept } = copy;
  const fresh: LaidItem = kept.kind === 'video' ? { ...kept, level: 0 } : kept;
  const at = Math.max(0, record.items.findIndex((item) => item.id === sourceId));
  const items = [...record.items.slice(0, at), fresh, ...record.items.slice(at)];
  if (record.stack === undefined) return { ...record, items };
  const rows = laidStack(record).rows.flatMap((row) => (row.includes(sourceId) ? [[fresh.id], row] : [row]));
  return { ...record, items, stack: rows };
}
