/**
 * Duplicates of a layer made by hand. Each is an entry under the record's `copies`, which the stage draws after every
 * frame where its original stands: it takes the original's changes by hand, but not its hide, move or lock, and a
 * move of its own that puts it a little away from the original.
 */

import { MAX_RETOUCHED_LAYERS, RETOUCH_MOVE_ORIGIN, type RetouchLayer, type RetouchedRecord } from '@openartifactsai/motion-core';
import type { LayerRow } from '@openartifactsai/motion-stage/protocol';
import { toast } from '@openartifactsai/ui';
import { useFilm } from '../stores/film.ts';
import { freshEntryId, takesEntries } from './entry.ts';
import { boxAt, moveTo, placedOf, standOf, writeMove, type FilmSize } from './place.ts';
import { isLocked, placeReader } from './place-edit.ts';
import { pickLayer } from './reader.ts';
import { currentRecord, rowEntry, showRecord, writeEntryStep } from './retouch.ts';
import { useLayers } from './store.ts';
import { stretchTakesRetouch } from './stretch.ts';
import { appearanceRow } from './tints.ts';
import { LOCKED_WHY } from '../objects/words.ts';
import * as words from './words.ts';

/** A duplicate lands this share of the picture's shorter side right of and below what it copies. */
export const COPY_OFFSET = 0.03;

/** Whether a change by hand would hold at the moment on show: the reading is of it, and its scene is final. */
export function editsHold(): boolean {
  const { report, stretch } = useLayers.getState();
  return report !== null && stretch !== null && stretchTakesRetouch(stretch, useFilm.getState().meta?.scenes ?? null);
}

/** The row a duplicate of `row` is made of: the row itself, or the one shape that is all of it. */
export const copiedRow = (row: LayerRow): LayerRow => appearanceRow(row);

/** The film's own thing, which can be drawn again, with a place the page can read. */
export function canDuplicate(row: LayerRow, film: FilmSize): boolean {
  const target = copiedRow(row);
  return target.look?.copy === 0 && takesEntries(target, target.look) && placedOf(target, film) !== null && editsHold();
}

/** Where a fresh duplicate of `row` goes, as its move: a little right of and below where the row stands now. */
export function nudgedMove(row: LayerRow, film: FilmSize): string | null {
  const target = copiedRow(row);
  const placed = placedOf(target, film);
  if (placed === null) return null;
  const stand = standOf(target, placed, placeReader(target));
  const box = boxAt(placed, stand);
  const off = COPY_OFFSET * Math.min(film.width, film.height);
  return writeMove(moveTo(placed, stand, box.x + off, box.y + off, film).by);
}

let made: { row: string; id: string } | null = null;

/** The duplicate's entry: the original's changes but its hide, move and lock, found as the original is now. */
function copyEntry(row: LayerRow, id: string, move: string): RetouchLayer | null {
  const look = row.look;
  if (!takesEntries(row, look)) return null;
  const own = rowEntry(row, look);
  const { hidden: _hidden, move: _move, lock: _lock, copy: _copy, says: _says, parts: _parts, ...kept } = own ?? ({} as Partial<RetouchLayer>);
  return {
    ...kept,
    id,
    cls: look.cls,
    kin: look.kin,
    at: look.at,
    copy: { was: 0, v: 1 },
    ...(move !== RETOUCH_MOVE_ORIGIN ? { move: { was: RETOUCH_MOVE_ORIGIN, v: move } } : {}),
  };
}

const withEntry = (record: RetouchedRecord, entry: RetouchLayer): RetouchedRecord | null =>
  record.layers.some((layer) => layer.id === entry.id) ? record : record.layers.length >= MAX_RETOUCHED_LAYERS ? null : { layers: [...record.layers, entry] };

const withoutEntry = (record: RetouchedRecord, id: string): RetouchedRecord => ({ layers: record.layers.filter((layer) => layer.id !== id) });

/** The entry id the duplicate of `row` being made takes: the same while it is dragged out and when it is let go. */
function madeId(row: LayerRow): string {
  if (made?.row === row.id) return made.id;
  const taken = new Set((currentRecord()?.layers ?? []).map((layer) => layer.id));
  made = { row: row.id, id: freshEntryId(row.id, taken, Math.floor(Math.random() * 1e6)) };
  return made.id;
}

/**
 * Duplicates a layer, its copy standing at `move`; the copy is picked once the layers are read again. With `preview`
 * it is only laid on the stage (a copy being dragged out). False when it cannot be made here.
 */
export function duplicateLayer(row: LayerRow, film: FilmSize, move: string | null = null, preview = false): boolean {
  const target = copiedRow(row);
  if (!canDuplicate(row, film)) {
    if (!preview) {
      made = null;
      toast.add({ title: words.CANT_DUPLICATE });
    }
    return false;
  }
  const at = move ?? nudgedMove(row, film);
  if (at === null) return false;
  const entry = copyEntry(target, madeId(target), at);
  if (entry === null) return false;
  if (preview) {
    const record = withEntry(currentRecord() ?? { layers: [] }, entry);
    if (record !== null) showRecord(record);
    return record !== null;
  }
  made = null;
  const done = writeEntryStep(
    words.UNDO_DUPLICATE,
    (record) => withEntry(record, entry),
    (record) => withoutEntry(record, entry.id),
    [words.LAYER_DUPLICATED, words.LAYER_DUPLICATED, words.COPY_DELETED],
  );
  if (done) useLayers.setState({ made: { entry: entry.id, from: useLayers.getState().pickedId ?? row.id } });
  return done;
}

/** Entry ids for the duplicates of a group being dragged out, by row: the same while dragged and when let go. */
const groupMade = new Map<string, string>();

/**
 * Duplicates several layers as one step, each copy at its move; with `preview` they are only laid on the stage. The
 * new entries' ids, or null when one cannot be made here.
 */
export function duplicateLayers(list: readonly { row: LayerRow; move: string }[], film: FilmSize, preview = false): string[] | null {
  if (list.some(({ row }) => !canDuplicate(row, film))) return null;
  const taken = new Set([...(currentRecord()?.layers ?? []).map((layer) => layer.id), ...groupMade.values()]);
  const entries: RetouchLayer[] = [];
  for (const { row, move } of list) {
    const target = copiedRow(row);
    let id = groupMade.get(target.id);
    if (id === undefined) {
      id = freshEntryId(target.id, taken, Math.floor(Math.random() * 1e6));
      taken.add(id);
      groupMade.set(target.id, id);
    }
    const entry = copyEntry(target, id, move);
    if (entry === null) return null;
    entries.push(entry);
  }
  const withAll = (record: RetouchedRecord): RetouchedRecord | null => entries.reduce<RetouchedRecord | null>((now, entry) => (now === null ? null : withEntry(now, entry)), record);
  if (preview) {
    const record = withAll(currentRecord() ?? { layers: [] });
    if (record !== null) showRecord(record);
    return record === null ? null : entries.map((entry) => entry.id);
  }
  groupMade.clear();
  const ids = entries.map((entry) => entry.id);
  const done = writeEntryStep(
    words.UNDO_DUPLICATE,
    withAll,
    (record) => ids.reduce(withoutEntry, record),
    [words.LAYER_DUPLICATED, words.LAYER_DUPLICATED, words.COPY_DELETED],
  );
  return done ? ids : null;
}

/** Lets go of a duplicate being dragged out without making it. */
export function dropDuplicate(): void {
  if (made === null && groupMade.size === 0) return;
  made = null;
  groupMade.clear();
  showRecord(currentRecord() ?? { layers: [] });
}

/** Deletes a duplicate made by hand. A locked one stays, and says so. */
export function deleteDuplicate(row: LayerRow): boolean {
  const entry = row.look?.entry ?? null;
  const copy = (currentRecord()?.layers ?? []).find((layer) => layer.id === entry && layer.copy !== undefined);
  if (copy === undefined) return false;
  if (isLocked(row)) {
    toast.add({ title: LOCKED_WHY });
    return false;
  }
  return writeEntryStep(
    words.UNDO_DELETE,
    (record) => withoutEntry(record, copy.id),
    (record) => withEntry(record, copy) ?? record,
    [words.COPY_DELETED, words.COPY_DELETED, words.LAYER_DUPLICATED],
  );
}

/** Picks a duplicate just made once a reading lists it, if what it was made from is still picked. */
export function pickMadeCopy(): void {
  const { made: copy, report, pickedId } = useLayers.getState();
  if (copy === null || report?.rows == null) return;
  const row = findRow(report.rows, (each) => each.look?.entry === copy.entry);
  if (row === null) return;
  useLayers.setState({ made: null });
  if (pickedId === copy.from) pickLayer(row, 'keep');
}

function findRow(rows: readonly LayerRow[], test: (row: LayerRow) => boolean): LayerRow | null {
  for (const row of rows) {
    if (test(row)) return row;
    const inner = findRow(row.kids, test);
    if (inner !== null) return inner;
  }
  return null;
}
