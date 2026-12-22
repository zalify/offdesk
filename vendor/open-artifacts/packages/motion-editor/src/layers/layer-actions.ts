/**
 * What can be done to a picked layer besides its looks: duplicate it, lock it, hide it (or delete it, if it is a
 * duplicate), from the keys, the menu on the picture and the menu of its row.
 */

import { setRetouchProperty, type RetouchChange, type RetouchedRecord, type RetouchTarget } from '@openartifactsai/motion-core';
import type { LayerRow } from '@openartifactsai/motion-stage/protocol';
import { onApplePlatform, toast, isComposingKey } from '@openartifactsai/ui';
import { showToolbarNote } from '../edit-tools/notes.ts';
import { LOCK, LOCKED, LOCKED_WHY, UNLOCK, UNLOCKED } from '../objects/words.ts';
import { UNDO } from '../recut/words.ts';
import { useFilm } from '../stores/film.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import { canDuplicate, deleteDuplicate, duplicateLayer, editsHold } from './copies.ts';
import { entryOf, entryTarget, takesEntries } from './entry.ts';
import type { FilmSize } from './place.ts';
import { isLocked } from './place-edit.ts';
import { pickLayer } from './reader.ts';
import { currentRecord, remember, setLayerProperty, writeEntryStep } from './retouch.ts';
import { useLayers } from './store.ts';
import { appearanceRow } from './tints.ts';
import { layerAccessibleLabel } from './tree.ts';
import * as words from './words.ts';

export const filmSizeNow = (): FilmSize => {
  const { meta, scenes } = useFilm.getState();
  return { width: meta?.width ?? scenes?.width ?? 1920, height: meta?.height ?? scenes?.height ?? 1080 };
};

/** A duplicate made by hand. */
export const isTwin = (row: LayerRow): boolean => row.look?.twin === true;

/** Lock is offered for the row: it has a look, and a change by hand holds at the moment on show. */
export function lockable(row: LayerRow): boolean {
  return appearanceRow(row).look !== null && editsHold();
}

/** Where a lock on the row goes: a duplicate's own entry, else the entry a change to the thing goes in. */
function lockTarget(row: LayerRow, record: RetouchedRecord | null): RetouchTarget | null {
  const look = row.look;
  if (look === null) return null;
  if (look.twin === true) {
    const own = entryOf(record, look.entry);
    return own === null ? null : { id: own.id, cls: own.cls, kin: own.kin, at: own.at, twin: true };
  }
  if (!takesEntries(row, look)) return null;
  const state = useLayers.getState();
  return entryTarget(row, look, record, state.seen, state.report?.lost ?? [], () => Math.floor(Math.random() * 1e6), 'lock');
}

/** Why the row cannot be duplicated here; undefined: it can. */
export const duplicateRefusal = (row: LayerRow): string | undefined => (canDuplicate(row, filmSizeNow()) ? undefined : words.CANT_DUPLICATE);

/** Locks or unlocks a layer, as one undo step. */
export function lockLayer(row: LayerRow, locks: boolean): boolean {
  const target = appearanceRow(row);
  const look = target.look;
  if (look === null) return false;
  if (isLocked(target) === locks) return true;
  const record = currentRecord();
  const where = lockTarget(target, record);
  if (where === null) return false;
  const before = entryOf(record, where.id)?.lock ?? null;
  const set = (value: RetouchChange['value']) => (now: RetouchedRecord) => setRetouchProperty(now, where, { property: 'lock', value } as RetouchChange);
  const done = writeEntryStep(
    locks ? LOCK : UNLOCK,
    (now) => {
      const next = set(locks ? { was: 0, v: 1 } : null)(now);
      return next === now && locks && !now.layers.some((layer) => layer.id === where.id) ? null : next;
    },
    set(before),
    locks ? [LOCKED, LOCKED, UNLOCKED] : [UNLOCKED, UNLOCKED, LOCKED],
  );
  if (done && look.kin !== null) remember(where, target, { ...look, kin: look.kin }, ['lock']);
  return done;
}

/** The row's own hide can be set here. */
export const hideOffered = (row: LayerRow): boolean => row.kind !== 'ground' && row.look?.hidden === 0 && editsHold();

/** Hides or shows a layer from its row, as one undo step. */
export function setLayerHidden(row: LayerRow, hidden: boolean): boolean {
  if (row.look === null) return false;
  return setLayerProperty({ row, look: row.look, property: 'hidden', v: hidden ? 1 : null }, hidden ? words.UNDO_HIDE : words.UNDO_SHOW);
}

/**
 * Backspace or Delete on the picked layer: a duplicate is deleted (unless it is locked), any other layer hidden with a
 * note that can take it back. Either way the pick lets go.
 */
export function removeLayer(row: LayerRow): boolean {
  if (row.kind === 'ground') return false;
  const twin = isTwin(row);
  if (twin && isLocked(appearanceRow(row))) {
    toast.add({ title: LOCKED_WHY });
    return false;
  }
  if ((!twin && row.look?.hidden !== 0) || !editsHold()) {
    toast.add({ title: words.CANT_HIDE });
    return false;
  }
  let done: boolean;
  if (twin) done = deleteDuplicate(row);
  else {
    done = setLayerHidden(row, true);
    if (done) showToolbarNote({ key: `layer-hidden:${row.id}`, text: words.layerHidden(layerAccessibleLabel(row)), action: UNDO });
  }
  pickLayer(null);
  return done;
}

export const duplicatePicked = (row: LayerRow): boolean => duplicateLayer(row, filmSizeNow());

const DUPLICATE_KEY = 'd';
const LOCK_KEY = 'l';

/** Where the focus may be for the picked layer's keys: on nothing in particular, on its frame, or in the layers. */
const keysReach = (focus: Element | null, list: boolean): boolean =>
  focus === null || focus === document.body || focus.closest('[data-layer-box]') !== null || (list && focus.closest('[data-layers-tree]') !== null);

/** The picked layer's keys: Cmd-D (Ctrl-D) duplicates, Shift-Cmd-L locks, Backspace or Delete hides. */
export function watchLayerKeys(view: Window, picked: () => LayerRow | null): () => void {
  const apple = onApplePlatform();
  const onKey = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || isComposingKey(event) || !editingShown(useWorking.getState())) return;
    const row = picked();
    if (row === null) return;
    const focus = view.document.activeElement;
    const mod = apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    const key = event.key.toLowerCase();
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
    let act: (() => void) | null = null;
    if (mod && !event.shiftKey && !event.altKey && key === DUPLICATE_KEY && keysReach(focus, true)) act = () => void duplicatePicked(row);
    else if (mod && event.shiftKey && !event.altKey && (key === LOCK_KEY || event.code === 'KeyL') && keysReach(focus, true)) act = () => void (lockable(row) && lockLayer(row, !isLocked(appearanceRow(row))));
    else if (plain && (event.key === 'Backspace' || event.key === 'Delete') && keysReach(focus, false)) act = () => void removeLayer(row);
    if (act === null) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat && view.document.querySelector('[data-layer-box][data-live]') === null) act();
  };
  view.addEventListener('keydown', onKey, true);
  return () => view.removeEventListener('keydown', onKey, true);
}
