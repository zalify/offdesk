/**
 * The agent's change as a step of the page's undo history. Undo (or redo) first reads the whole store to be sure
 * nothing newer would be lost, then writes the film's documents back, keeps the person's records, and watches the
 * write until the store has it: writing again what did not land, and saying so when it can't be sure.
 */

import { decodeFilm, moduleDocumentPath } from '@openartifactsai/motion-core';
import type { DocumentValue } from '@openartifactsai/live-store';
import { UNDO_QUIET, type UndoDeclined, type UndoEntry } from '../engine/undo-stack.ts';
import { mergeRecordsForUndo, readUndoRecords, sameUndoRecords, type UndoRecords } from './records.ts';
import {
  assetAdded,
  changedPaths,
  filmPaths,
  filmTooBig,
  sameStored,
  type AgentChange,
  type StoredFilm,
  type StoredRead,
  type TurnClock,
} from './turns.ts';
import * as words from './words.ts';

/** The Undo button and the toast say it is checking after this. */
export const SLOW_CHECK_MS = 1000;
/** How long to wait between checks that an undo was saved (and, doubling, between reads of the store after it). */
export const SAVE_RECHECK_MS = 4000;
/** Reads of the store after an undo was saved, when one fails. */
export const STORE_RETRIES = 4;
/** The same words are not said twice within this. */
export const SAME_SAY_MS = 3000;
/** Writes of what did not land, at most. */
const MAX_ROUNDS = 3;

type Direction = 'undo' | 'redo';
const other = (direction: Direction): Direction => (direction === 'undo' ? 'redo' : 'undo');

/** How a write ended: the store has it, refused it, or the page can no longer write. */
export type SaveOutcome = 'saved' | 'refused' | 'locked';

/** What a step needs of the page. */
export interface StepPorts {
  /** The documents as the page has them. */
  stored(): StoredFilm;
  /** The whole store, read now. */
  read(): Promise<StoredRead | null>;
  /** Writes documents (`null`: deletes); `false` when the page may not write now. */
  write(changes: ReadonlyMap<string, DocumentValue | null>): boolean;
  /** Ends once the store has these documents (or refused one, or writing stopped). */
  saved(paths: readonly string[]): Promise<SaveOutcome>;
  /** Told after each change of the page's documents; `remote`: someone else made it. */
  subscribe(listener: (remote: boolean) => void): () => void;
  /** Why nothing may be written back now, or `null`. */
  busy(): string | null;
  readOnly(): boolean;
  /** The page is in view. */
  inView(): boolean;
  /** Says something in a toast (`sticky`: until closed); its id. */
  say(text: string, sticky?: boolean): string;
  close(id: string): void;
  announce(text: string): void;
  /** The film is about to be written: what was being edited is let go, and the focus goes to Play. */
  writes(): void;
  /** Offers the undo again (it could not be saved). */
  again(step: AgentStep): void;
  /** The other agent steps, oldest first. */
  steps(): readonly AgentStep[];
  history: StepHistory;
  clock: TurnClock;
}

/** The page's undo history, as a step sees it. */
export interface StepHistory {
  top(): UndoEntry | null;
  next(): UndoEntry | null;
  undone(entry: UndoEntry): boolean;
  undo(): void;
  redo(): void;
  drop(entry: UndoEntry): boolean;
}

export interface AgentStep extends UndoEntry {
  /** It could still be undone as the page stands. */
  holds(): boolean;
  /** Another turn started: an added picture, recording, video or font may be in use, so no redo. */
  passed(): void;
  /** Undo pressed in the toast: what stopped it, or `null`. */
  press(): Promise<string | null>;
}

/** Says through `show`, but not the same words again within {@link SAME_SAY_MS} (a sticky toast always shows). */
export function sayingOnce(
  clock: Pick<TurnClock, 'now'>,
  show: (text: string, sticky: boolean) => string,
): (text: string, sticky?: boolean) => string {
  let said = { text: '', at: Number.NEGATIVE_INFINITY };
  return (text, sticky = false) => {
    if (!sticky && text === said.text && clock.now() - said.at < SAME_SAY_MS) return '';
    said = { text, at: clock.now() };
    return show(text, sticky);
  };
}

let writesInFlight = 0;
/** Undo writes not yet confirmed: nothing else is undone meanwhile. */
export const agentUndoWriting = (): boolean => writesInFlight > 0;

let undoneToast: string | null = null;

const QUIET_KEEP: UndoDeclined = { said: null, keep: true };
const QUIET_DROP: UndoDeclined = { said: null, keep: false };

/** The stored documents with `paths` taken from `from` (absent there: deleted). */
function withPaths(stored: StoredFilm, paths: readonly string[], from: ReadonlyMap<string, DocumentValue>): Map<string, DocumentValue> {
  const out = new Map(stored);
  for (const path of paths) {
    const value = from.get(path);
    if (value === undefined) out.delete(path);
    else out.set(path, value);
  }
  return out;
}

const writesBetween = (now: StoredFilm, next: StoredFilm, paths: readonly string[]): Map<string, DocumentValue | null> =>
  new Map(paths.filter((path) => !sameStored(now.get(path), next.get(path))).map((path) => [path, next.get(path) ?? null]));

interface Plan {
  next: Map<string, DocumentValue>;
  /** Every document the step writes: the agent's paths and the records put back. */
  paths: string[];
  shorter: boolean;
}

/** Why a document can't be stored, or `undefined`. */
export type DocumentRefusal = (value: DocumentValue) => string | undefined;

export function makeAgentChangeStep(change: AgentChange, ports: StepPorts, refuse: DocumentRefusal): AgentStep {
  const { paths } = change;
  // A change seen whole knows both ends: undo goes to the documents as they were before the agent's paths, redo to
  // what it left. One seen only partly starts with nothing and learns the ends as it steps.
  const whole = change.no === null;
  const target: Record<Direction, Map<string, DocumentValue>> = {
    undo: whole ? withPaths(change.left, paths, change.before) : new Map(),
    redo: new Map(whole ? change.left : []),
  };
  const added = assetAdded(change.before, change.left);
  let records: UndoRecords = change.records;
  let no = change.no;
  let passed = false;
  let going: 'go' | 'by' | null = null;
  let checking: Promise<void> | null = null;
  let pressed: { why: string | null } | null = null;
  let held: {
    stored: StoredFilm;
    records: UndoRecords;
    holds: boolean;
  } | null = null;

  const atTop = (direction: Direction): boolean => (direction === 'undo' ? ports.history.top() === step : ports.history.next() === step);
  const run = (direction: Direction, how: 'go' | 'by' | null): void => {
    going = how;
    try {
      ports.history[direction]();
    } finally {
      going = null;
    }
  };
  const tell = (text: string): void => {
    if (pressed !== null) pressed.why = text;
    else ports.say(text);
  };
  const busy = (): string | null => ports.busy() ?? (writesInFlight > 0 ? words.NOT_READY : null);

  const plan = (direction: Direction, stored: StoredFilm): Plan | string => {
    if (direction === 'redo' && (no !== null || passed)) return words.NO_REDO;
    if (no !== null) return no;
    const next = withPaths(stored, paths, target[direction]);
    const merge =
      changedPaths(filmPaths(stored), target[other(direction)]).length === 0
        ? mergeRecordsForUndo(records, decodeFilm(stored), decodeFilm(next))
        : null;
    if (merge === null) return direction === 'undo' ? words.NEWER_EDITS : words.NO_REDO;
    const recordPaths = merge.put.map(([name]) => moduleDocumentPath(name));
    for (const [name, text] of merge.put) {
      if (text === null) next.delete(moduleDocumentPath(name));
      else next.set(moduleDocumentPath(name), { kind: 'json', text });
    }
    const written = [...paths, ...recordPaths];
    if (
      filmTooBig(next) ||
      written.some((path) => {
        const value = next.get(path);
        return value !== undefined && refuse(value) !== undefined;
      })
    )
      return direction === 'undo' ? words.TOO_BIG : words.NO_REDO;
    return { next, paths: written, shorter: merge.shorter };
  };

  const failed = (): void => {
    no = words.NO_UNDO;
    ports.say(words.MAY_NOT_HAVE_SAVED, true);
  };

  /** Waits for the store to have the step's writes; writes again what did not land (at most {@link MAX_ROUNDS}). */
  const watch = async (
    direction: Direction,
    round: number,
    written: readonly string[],
    expected: StoredFilm,
    from: StoredFilm,
    done: (() => void) | null,
  ): Promise<void> => {
    const shown = ports.stored();
    let last = shown;
    const touched = new Set<string>();
    const stopWatching = ports.subscribe((remote) => {
      const now = ports.stored();
      if (!remote && now !== last) for (const path of written) if (!sameStored(last.get(path), now.get(path))) touched.add(path);
      last = now;
    });
    const end = (then: (() => void) | null): void => {
      stopWatching();
      writesInFlight--;
      (then ?? failed)();
    };
    let still: string | null = null;
    const stopStill = ports.clock.after(SAVE_RECHECK_MS, () => void (still = ports.say(words.STILL_SAVING, true)));
    const outcome = await ports.saved(written);
    stopStill();
    if (still !== null) ports.close(still);
    if (outcome === 'locked') return end(null);
    const refused = round === 1 && outcome === 'refused';
    if (refused) {
      // The store would not take it: the page goes back to what it showed, and the step back to where it was.
      stopWatching();
      ports.write(writesBetween(ports.stored(), from, written));
      writesInFlight--;
      return refusedBack(direction, from);
    }
    let read = await ports.read();
    const waiting = read === null ? ports.say(words.STILL_SAVING, true) : null;
    for (let tries = 0; read === null && tries < STORE_RETRIES && !ports.readOnly(); tries++) {
      await new Promise<void>((resolve) => void ports.clock.after(SAVE_RECHECK_MS * 2 ** tries, resolve));
      read = await ports.read();
    }
    if (waiting !== null) ports.close(waiting);
    if (read === null || filmTooBig(read.stored) || read.unread.some((path) => paths.includes(path))) return end(null);
    const store = read.stored;
    const has = (stored: StoredFilm, path: string): boolean => stored.has(path);
    // Someone else took a document away after the page wrote it: putting it back could lose their change.
    if (written.some((path) => !touched.has(path) && !has(store, path) && has(expected, path) && has(shown, path))) return end(null);
    const again = written.filter(
      (path) => !touched.has(path) && !sameStored(store.get(path), expected.get(path)) && sameStored(ports.stored().get(path), expected.get(path)),
    );
    if (again.length === 0) return end(written.every((path) => touched.has(path) || sameStored(store.get(path), expected.get(path))) ? done : null);
    if (round >= MAX_ROUNDS) return end(null);
    stopWatching();
    ports.writes();
    if (!ports.write(new Map(again.map((path) => [path, expected.get(path) ?? null])))) {
      writesInFlight--;
      return failed();
    }
    return watch(direction, round + 1, again, expected, from, done);
  };

  /** The write was refused and taken back: the step goes back to where it was, to be tried again. */
  const refusedBack = (direction: Direction, from: StoredFilm): void => {
    if (changedPaths(filmPaths(ports.stored()), filmPaths(from)).length > 0) return failed();
    if (!atTop(other(direction))) {
      no = words.NO_UNDO;
      return void ports.say(direction === 'undo' ? words.NO_UNDO : words.NO_REDO);
    }
    run(other(direction), 'by');
    if (direction === 'undo' && !step.holds()) return void ports.say(words.NO_UNDO);
    if (direction === 'undo' && busy() === null && ports.inView()) ports.again(step);
    else ports.say(words.NOT_SAVED);
  };

  const perform = (direction: Direction): UndoDeclined | typeof UNDO_QUIET => {
    const from = ports.stored();
    const planned = plan(direction, from);
    if (typeof planned === 'string') return QUIET_KEEP;
    const now = filmPaths(from);
    for (const path of paths) {
      const value = now.get(path);
      if (value !== undefined) target[other(direction)].set(path, value);
    }
    const kept = records;
    const fromToast = pressed !== null;
    records = readUndoRecords(decodeFilm(planned.next));
    ports.writes();
    if (!ports.write(writesBetween(from, planned.next, planned.paths))) {
      records = kept;
      return { said: words.NOT_SAVED, keep: true };
    }
    writesInFlight++;
    const done = (): void => {
      if (undoneToast !== null) ports.close(undoneToast);
      undoneToast = null;
      const said = direction === 'undo' ? words.UNDONE : words.REDONE;
      if (fromToast) ports.announce(said);
      else undoneToast = ports.say(said);
      if (planned.shorter) ports.say(words.SHORTENED_BACK);
    };
    void watch(direction, 1, planned.paths, planned.next, from, done);
    return UNDO_QUIET;
  };

  /** Reads the whole store first: an edit the page has not heard of yet must not be lost. */
  const check = async (direction: Direction): Promise<void> => {
    let slow: string | null = null;
    const stopSlow = ports.clock.after(SLOW_CHECK_MS, () => void (pressed === null && (slow = ports.say(words.CHECKING, true))));
    const read = await ports.read();
    stopSlow();
    if (slow !== null) ports.close(slow);
    checking = null;
    if (!atTop(direction)) return;
    const stop = busy();
    if (stop !== null || read === null) return tell(stop ?? words.CANT_CHECK);
    const shown = ports.stored();
    const refusal = [shown, read.stored].map((stored) => plan(direction, stored)).find((result) => typeof result === 'string');
    if (typeof refusal === 'string') {
      if (direction === 'undo') no = refusal;
      else passed = true;
      // Once more, now refused: says why and leaves the history.
      return run(direction, null);
    }
    if (!sameUndoRecords(readUndoRecords(decodeFilm(shown)), readUndoRecords(decodeFilm(read.stored)))) return tell(words.NOT_READY);
    run(direction, 'go');
  };

  /** Drops the agent steps on top of the history that can no longer be undone either. */
  const dropDead = (): void => {
    for (const one of [...ports.steps()].reverse()) {
      if (ports.history.top() !== one) continue;
      if (one.holds() || !ports.history.drop(one)) break;
    }
  };

  const attempt = (direction: Direction): UndoDeclined | typeof UNDO_QUIET => {
    if (going === 'go') return perform(direction);
    if (going === 'by') return UNDO_QUIET;
    if (checking !== null) return QUIET_KEEP;
    if (ports.readOnly()) no ??= words.NO_UNDO;
    if (no === null) {
      const stop = busy();
      if (stop !== null) {
        tell(stop);
        return QUIET_KEEP;
      }
    }
    const planned = plan(direction, ports.stored());
    if (typeof planned !== 'string') {
      checking = check(direction);
      return QUIET_KEEP;
    }
    ports.say(planned);
    no ??= words.NO_UNDO;
    if (direction === 'undo') queueMicrotask(dropDead);
    return QUIET_DROP;
  };

  const step: AgentStep = {
    label: words.AGENT_CHANGED,
    undid: words.UNDONE,
    redid: words.REDONE,
    undo: () => attempt('undo'),
    redo: () => attempt('redo'),
    holds() {
      const stored = ports.stored();
      if (held === null || held.stored !== stored || held.records !== records)
        held = {
          stored,
          records,
          holds: typeof plan('undo', stored) !== 'string',
        };
      return no === null && held.holds;
    },
    passed() {
      passed ||= added && ports.history.undone(step);
    },
    async press() {
      const mine: { why: string | null } = { why: null };
      pressed = mine;
      if (atTop('undo')) ports.history.undo();
      await checking;
      pressed = null;
      return mine.why;
    },
  };
  return step;
}
