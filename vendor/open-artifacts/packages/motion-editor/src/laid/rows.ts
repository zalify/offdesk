/**
 * The timeline rows of what is laid over the picture, with the titles on rows among them: the record's stack, each
 * row split where things on it play at once. Rows above the first title row are in front of the titles.
 */

import { useMemo, useSyncExternalStore } from 'react';
import { create } from 'zustand';
import {
  HAND_TITLES_MODULE,
  canMoveRow,
  isTitleStackId,
  laidSpan,
  laidStack,
  movedRows,
  recordWithRowMove,
  parseHandTitles,
  rowPlace,
  shownRows,
  titleOfStackId,
  type LaidPart,
  type LaidRecord,
  type RowBand,
  type RowSpot,
  type ShownRow,
} from '@openartifactsai/motion-core';
import { filmSource } from '../host/live-film.ts';
import { useTimelineSeams, type RowTitle } from '../timeline/lanes.ts';
import { recordText } from '../tweaks/record-documents.ts';
import { changeLaid, laidEndNow, laidNow, laidParts, useLaidUi } from './state.ts';
import * as words from './words.ts';

/** A thing shorter on the timeline than this many pixels keeps that much room around it on its row. */
export const ROW_ROOM_PX = 24;
export const PICTURE_ROW_HEIGHT = 18;
export const TITLE_ROW_HEIGHT = 22;

const titleIdsOf = (text: string | null): string[] => (text === null ? [] : parseHandTitles(text).map((title) => title.id));

/** Every title's id in list order, shown or not: their places in the stack are kept either way. */
export const titleIdsNow = (): string[] => titleIdsOf(recordText(HAND_TITLES_MODULE));

const readTitles = (): string | null => recordText(HAND_TITLES_MODULE);
const onRecord = (listener: () => void): (() => void) => filmSource.subscribe(listener);

export function useTitleIds(): readonly string[] {
  const text = useSyncExternalStore(onRecord, readTitles, readTitles);
  return useMemo(() => titleIdsOf(text), [text]);
}

/** The rows for `record`, the titles' times (`null`: the titles take no room) and `least`, seconds of room for short things. */
export function laidRows(record: LaidRecord, parts: readonly LaidPart[], titles: readonly RowTitle[] | null, titleIds: readonly string[], least: number): ShownRow[] {
  const end = laidEndNow(record, parts);
  return shownRows(
    laidStack(record, titleIds),
    (key) => {
      const titleId = titleOfStackId(key);
      if (titleId !== null) {
        const title = titles?.find((entry) => entry.id === titleId);
        return title === undefined ? null : { span: [title.at, title.end], tall: false };
      }
      const item = record.items.find((entry) => entry.id === key);
      const span = item === undefined ? null : laidSpan(item, parts, end);
      return item === undefined || span === null ? null : { span: [span.start, span.end], tall: item.kind !== 'shape' };
    },
    least,
  );
}

/** The rows that draw something, as the timeline shows them. */
export const drawnRows = (rows: readonly ShownRow[]): ShownRow[] => rows.filter((row) => row.shown.length > 0);

export const rowHeight = (row: ShownRow): number => (row.shown.some((entry) => isTitleStackId(entry.key)) ? TITLE_ROW_HEIGHT : PICTURE_ROW_HEIGHT);

/**
 * The rows' height in all (`full`), and the lane's (`shown`): no more than `room` when there is one, but always the first
 * row. The rest scrolls.
 */
export function rowsLaneHeight(rows: readonly ShownRow[], room: number | null): { full: number; shown: number } {
  const drawn = rows.filter((row) => row.shown.length > 0);
  const full = drawn.reduce((sum, row) => sum + rowHeight(row), 0);
  if (room === null || drawn.length === 0) return { full, shown: full };
  return { full, shown: Math.min(full, Math.max(rowHeight(drawn[0]!), room)) };
}

/** Where each row that draws something sits in the rows' lane, in pixels from its top. */
export function rowBands(rows: readonly ShownRow[]): RowBand[] {
  const bands: RowBand[] = [];
  let top = 0;
  rows.forEach((row, index) => {
    if (row.shown.length === 0) return;
    const height = rowHeight(row);
    bands.push({ index, top, height });
    top += height;
  });
  return bands;
}

/** The mark of where a dragged block would land: across a whole row it joins, or a line where a new row opens. */
export type RowDropMark = { join: true; top: number; height: number } | { join: false; top: number };

export const useRowDrop = create<{ mark: RowDropMark | null }>()(() => ({ mark: null }));

/** The mark for `spot` among `bands`. */
export function rowDropMark(bands: readonly RowBand[], spot: RowSpot | null): RowDropMark | null {
  if (spot === null) return null;
  if ('join' in spot) {
    const band = bands.find((each) => each.index === spot.join);
    return band === undefined ? null : { join: true, top: band.top, height: band.height };
  }
  const below = bands.find((each) => each.index >= spot.gap);
  const last = bands.at(-1);
  if (below !== undefined) return { join: false, top: Math.max(0, below.top - 1) };
  return last === undefined ? null : { join: false, top: last.top + last.height - 1 };
}

/** `record` with `key` taken to `spot` among `rows` (the rows as they were when its drag began). */
export const rowDropped = (record: LaidRecord, rows: readonly ShownRow[], key: string, spot: RowSpot): LaidRecord => recordWithRowMove(record, rows, key, spot, titleIdsNow());

/** The rows of `record` (the page's own by default) with the titles as the timeline shows them now. */
export function rowsNow(record: LaidRecord = laidNow()): ShownRow[] {
  return laidRows(record, laidParts(), useTimelineSeams.getState().rowTitles?.titles ?? null, titleIdsNow(), useLaidUi.getState().least);
}

/** `record` with `key` (an item's id, or a title's stack key) moved `step` places through the rows. */
export function rowMoved(record: LaidRecord, key: string, step: number, joins = true): LaidRecord {
  return movedRows(record, rowsNow(record), key, step, titleIdsNow(), useLaidUi.getState().least, joins);
}

export const canRowMove = (key: string, step: number, joins = true): boolean => canMoveRow(rowsNow(), key, step, useLaidUi.getState().least, joins);

/** What a move says: which row `key` is on in `record`. */
export const rowSaid = (record: LaidRecord, key: string): string => words.rowOf(...rowPlace(drawnRows(rowsNow(record)), key));

/** Moves `key` a step up (`-1`) or down a row, as one step to undo, and says which row it is on. */
export function moveRow(key: string, step: number): void {
  const moved = rowMoved(laidNow(), key, step);
  changeLaid(words.ORDER_LAID, (record) => rowMoved(record, key, step), rowSaid(moved, key));
}

/** The lane the rows are drawn in. */
export const LAID_ROWS_LANE = 'laid-rows';
