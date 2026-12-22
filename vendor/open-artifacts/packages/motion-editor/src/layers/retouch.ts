/**
 * Writes changes by hand on a layer (Appearance, hiding, text styles) into `modules/retouched.json`, lays values
 * being dragged on the stage without writing them, and makes each write an undo step.
 */

import { announce } from '@openartifactsai/editor-kit';
import { errorToast, toast } from '@openartifactsai/ui';
import {
  PALETTE_RETOUCH_PROPERTIES,
  RETOUCHED_MODULE,
  paletteLink,
  readSays,
  serializeRetouchedRecord,
  withCopySays,
  setRetouchProperty,
  type RetouchChange,
  type RetouchLayer,
  type RetouchProperty,
  type RetouchedRecord,
  type RetouchTarget,
} from '@openartifactsai/motion-core';
import type { LayerRow } from '@openartifactsai/motion-stage/protocol';
import { filmEngine } from '../engine/engine-context.ts';
import { filmColors } from '../engine/records.ts';
import { pushUndo } from '../engine/undo.ts';
import { writeFilmDocument } from '../host/live-film.ts';
import { useFilm } from '../stores/film.ts';
import { useWorking } from '../stores/working.ts';
import { appliesAcrossWords, applyChange, entryOf, entryTarget, knownEntryId, pairChange, takesEntries, touchKey, type EntryLook, type SeenTarget } from './entry.ts';
import { liveKey, useLayers } from './store.ts';
import { CANNOT_WRITE, CHANGE_STALE, RECORD_FULL } from './words.ts';
import { TEXT_CHANGE_REDONE, TEXT_CHANGE_UNDONE, TEXT_CHANGED, TEXT_RESET, WORDS_STEP } from '../text/words.ts';

export const RETOUCHED_PATH = `modules/${RETOUCHED_MODULE}`;
/** A value being dragged is written once the drag is let go, or has rested this long. */
export const RETOUCH_COMMIT_WAIT_MS = 400;

type Value = string | number | null;

/** One property of one thing to set (`v: null` takes it back). */
export interface LayerChange {
  row: LayerRow;
  /** How the film itself draws it (the row's look, or the asked look of a line of words). */
  look: EntryLook & Partial<Record<RetouchProperty, unknown>>;
  property: RetouchProperty;
  v: Value;
}

/** The record as this page last wrote it, until the store's decode brings it back. */
let written: { record: RetouchedRecord; from: RetouchedRecord | null } | null = null;

/** The record changes by hand go into: this page's last write while the film has not caught up, else the film's. */
export function currentRecord(): RetouchedRecord | null {
  const film = useFilm.getState().records.retouched;
  if (written !== null && film === written.from) return written.record;
  written = null;
  return film;
}

const digits = (): number => Math.floor(Math.random() * 1e6);

/** The entry a row's changes are in now, if any. */
export function rowEntry(row: LayerRow, look: EntryLook | null): RetouchLayer | null {
  if (look === null) return null;
  const id = knownEntryId(row, look, useLayers.getState().seen);
  return entryOf(currentRecord(), id);
}

/** Notes that this page made or used `target` for the row, and set `properties` on it, in this reading. */
export function remember(target: RetouchTarget, row: LayerRow, look: EntryLook & { kin: string }, properties: readonly RetouchProperty[]): void {
  useLayers.setState((state) => {
    const seen: SeenTarget[] = [
      ...state.seen.filter((each) => !(each.thing === row.id && each.cls === look.cls && each.kin === look.kin)),
      { thing: row.id, cls: look.cls, kin: look.kin, entry: target.id },
    ];
    const touched = new Set(state.touched);
    for (const property of properties) touched.add(touchKey(target.id, property));
    return { seen, touched };
  });
}

function save(record: RetouchedRecord): boolean {
  const text = serializeRetouchedRecord(record);
  const from = useFilm.getState().records.retouched;
  const ok = writeFilmDocument(RETOUCHED_PATH, text === null ? null : { kind: 'json', text });
  if (!ok) {
    const why = useWorking.getState().readOnlyReason;
    errorToast(why ? { title: CANNOT_WRITE, description: why } : CANNOT_WRITE);
    return false;
  }
  written = { record, from };
  filmEngine()?.send({ type: 'retouch', record });
  return true;
}

interface Step {
  target: RetouchTarget;
  property: RetouchProperty;
  before: RetouchChange['value'];
  after: RetouchChange['value'];
}

function replay(steps: readonly Step[], which: 'before' | 'after'): void {
  let record = currentRecord() ?? { layers: [] };
  for (const step of which === 'before' ? [...steps].reverse() : steps)
    record = setRetouchProperty(record, step.target, { property: step.property, value: step[which] } as RetouchChange);
  save(record);
}

/**
 * A colour set by hand names the palette colours it came from and went to, when the film's code writes them, so it
 * follows them when the palette changes.
 */
function withPaletteLink(change: RetouchChange | null): RetouchChange | null {
  if (change === null || change.value === null || !isPaletteProperty(change.property)) return change;
  const { film, records } = useFilm.getState();
  const value = change.value;
  if (film === null || value === undefined || typeof value.was !== 'string' || typeof value.v !== 'string') return change;
  const link = paletteLink(value.was, value.v, filmColors(film), records.recolored?.colors ?? []);
  return Object.keys(link).length === 0 ? change : ({ ...change, value: { ...value, ...link } } as RetouchChange);
}

const isPaletteProperty = (property: RetouchProperty): boolean => (PALETTE_RETOUCH_PROPERTIES as readonly RetouchProperty[]).includes(property);

/**
 * Writes changes on one or more things as one undo step. `label` names it for undo's toast. False when nothing was
 * written (the record is full, the page may not write, the film changed under the reading).
 */
export function setLayerProperties(changes: readonly LayerChange[], label: string): boolean {
  dropLive(changes);
  if (changes.length === 0) return false;
  const state = useLayers.getState();
  if (state.revision !== useFilm.getState().revision) {
    toast.add({ title: CHANGE_STALE });
    return false;
  }
  const lost = state.report?.lost ?? [];
  let record = currentRecord();
  const steps: Step[] = [];
  const made: Array<{ target: RetouchTarget; row: LayerRow; look: EntryLook & { kin: string }; property: RetouchProperty }> = [];
  for (const change of changes) {
    if (!takesEntries(change.row, change.look)) continue;
    const look = change.look;
    const target = entryTarget(change.row, look, record, useLayers.getState().seen, lost, digits, change.property);
    const pair = withPaletteLink(pairChange(change.property, look[change.property] as Value | undefined, change.v, appliesAcrossWords(look, change.property, entryOf(record, target.id))));
    if (pair === null) continue;
    const before = (entryOf(record, target.id)?.[change.property] ?? null) as RetouchChange['value'];
    const result = applyChange(record, target, pair);
    if (!result.took) {
      toast.add({ title: RECORD_FULL });
      return false;
    }
    record = result.record;
    steps.push({ target, property: change.property, before, after: pair.value });
    made.push({ target, row: change.row, look, property: change.property });
    remember(target, change.row, look, [change.property]);
  }
  if (steps.length === 0 || record === null || !save(record)) return false;
  pushUndo({ label, undo: () => replay(steps, 'before'), redo: () => replay(steps, 'after') });
  return true;
}

export const setLayerProperty = (change: LayerChange, label: string): boolean => setLayerProperties([change], label);

const recordNow = (): RetouchedRecord => currentRecord() ?? { layers: [] };

/**
 * Writes a change to whole entries as one undo step: `apply` makes it on the record as it is at the time (null: the
 * record has no room), `back` takes it back. `said`: what is announced as it is done, redone and undone.
 */
export function writeEntryStep(
  label: string,
  apply: (record: RetouchedRecord) => RetouchedRecord | null,
  back: (record: RetouchedRecord) => RetouchedRecord,
  said: readonly [done: string, redone: string, undone: string],
): boolean {
  dropLive([]);
  if (useLayers.getState().revision !== useFilm.getState().revision) {
    toast.add({ title: CHANGE_STALE });
    return false;
  }
  const after = apply(recordNow());
  if (after === null) {
    toast.add({ title: RECORD_FULL });
    return false;
  }
  if (!save(after)) return false;
  announce(said[0]);
  pushUndo({
    label,
    undo: () => void (save(back(recordNow())) && announce(said[2])),
    redo: () => {
      const again = apply(recordNow());
      if (again !== null && save(again)) announce(said[1]);
    },
  });
  return true;
}

/** Words for a line of a duplicate; `''` gives the line back the words of what it copies. */
export interface CopyWords {
  id: string;
  key: string;
  text: string;
}

/**
 * Writes words into duplicates' lines as one undo step. `quietly`: with no step of its own (it goes with the change
 * that asked for it), and nothing said when the duplicate is gone. False when nothing could be written.
 */
export function sayCopyWords(lines: readonly CopyWords[], quietly = false): boolean {
  const record = recordNow();
  const copies = record.layers.filter((layer) => layer.copy !== undefined && lines.some((line) => line.id === layer.id));
  if (copies.length === 0) {
    if (!quietly) toast.add({ title: CHANGE_STALE });
    return false;
  }
  const after = withCopySays(record, lines);
  if (after === null) {
    toast.add({ title: RECORD_FULL });
    return false;
  }
  if (after === record) return true;
  if (quietly) return save(after);
  const before = lines.map((line) => ({ ...line, text: readSays(copies.find((copy) => copy.id === line.id) ?? {}).get(line.key) ?? '' }));
  if (!save(after)) return false;
  announce(lines.every((line) => line.text === '') ? TEXT_RESET : TEXT_CHANGED);
  const put = (words: readonly CopyWords[], said: string): void => {
    const next = withCopySays(recordNow(), words);
    if (next !== null && save(next)) announce(said);
  };
  pushUndo({ label: WORDS_STEP, undo: () => put(before, TEXT_CHANGE_UNDONE), redo: () => put(lines, TEXT_CHANGE_REDONE) });
  return true;
}

/** Lays a record on the stage without writing it (a duplicate being dragged out). */
export const showRecord = (record: RetouchedRecord): void => void filmEngine()?.send({ type: 'retouch', record });

let commitTimer: ReturnType<typeof setTimeout> | undefined;
let waiting: { changes: LayerChange[]; label: string } | null = null;

function dropLive(changes: readonly LayerChange[]): void {
  if (commitTimer !== undefined) clearTimeout(commitTimer);
  commitTimer = undefined;
  waiting = null;
  const live = useLayers.getState().live;
  if (live.size === 0) return;
  const next = new Map(live);
  for (const change of changes) next.delete(liveKey(change.row.id, change.property));
  if (changes.length === 0) next.clear();
  useLayers.setState({ live: next });
}

/** Puts `changes` on the stage as they would stand once written, writing nothing. */
function showLive(changes: readonly LayerChange[]): void {
  const state = useLayers.getState();
  const live = new Map(state.live);
  let record = currentRecord() ?? { layers: [] };
  for (const change of changes) {
    if (!takesEntries(change.row, change.look)) continue;
    live.set(liveKey(change.row.id, change.property), change.v ?? '');
    const target = entryTarget(change.row, change.look, record, state.seen, state.report?.lost ?? [], () => 0, change.property);
    const pair = pairChange(change.property, change.look[change.property] as Value | undefined, change.v, appliesAcrossWords(change.look, change.property, entryOf(record, target.id)));
    if (pair !== null) record = applyChange(record, target, pair).record;
  }
  useLayers.setState({ live });
  filmEngine()?.send({ type: 'retouch', record });
}

/**
 * Shows values being dragged on a control on the stage without writing them; they are written when the drag is let go
 * ({@link commitLive}) or rests for {@link RETOUCH_COMMIT_WAIT_MS}.
 */
export function previewLayerProperties(changes: readonly LayerChange[], label: string): void {
  showLive(changes);
  waiting = { changes: [...changes], label };
  if (commitTimer !== undefined) clearTimeout(commitTimer);
  commitTimer = setTimeout(commitLive, RETOUCH_COMMIT_WAIT_MS);
}

/**
 * Shows where a layer is being dragged to on the picture. Nothing is written however long the pointer rests: the
 * drag writes when it is let go and leaves the record as it was when it is called off.
 */
export function showLayerDrag(changes: readonly LayerChange[]): void {
  commitLive();
  showLive(changes);
}

/** Writes the values being dragged. */
export function commitLive(): void {
  const now = waiting;
  if (now === null) return;
  setLayerProperties(now.changes, now.label);
}

/** Lets go of values being dragged without writing them (the stage shows the record again). */
export function cancelLive(): void {
  if (waiting === null && useLayers.getState().live.size === 0) return;
  dropLive([]);
  filmEngine()?.send({ type: 'retouch', record: currentRecord() });
}

/** The value a control shows: what is being dragged, else what the entry sets (where it counts), else the film's. */
export function shownValue(row: LayerRow, look: (EntryLook & Partial<Record<RetouchProperty, unknown>>) | null, property: RetouchProperty, counts: (entry: RetouchLayer) => boolean): Value {
  if (look === null) return null;
  const live = useLayers.getState().live.get(liveKey(row.id, property));
  if (live !== undefined) return live === '' ? null : live;
  const entry = rowEntry(row, look);
  const pair = entry?.[property];
  if (entry !== null && pair !== undefined && counts(entry)) return pair.v as Value;
  return (look[property] ?? null) as Value;
}
