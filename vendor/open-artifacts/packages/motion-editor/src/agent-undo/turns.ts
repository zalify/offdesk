/**
 * The agent's turns, as the film shows them: the film as it was when the agent started, what it left when it
 * stopped, and whether taking that back is safe. Both ends are checked against a fresh read of the whole store, not
 * only what the page has seen. Pure but for the clock and the reads it is given.
 */

import { ASSETS_COLLECTION, FILM_SCRIPT_PATH, MAX_ASSETS, MAX_MODULES, MODULES_COLLECTION, decodeFilm } from '@openartifactsai/motion-core';
import type { DocumentValue } from '@openartifactsai/live-store';
import { RECORD_MODULES, readUndoRecords, recordChangeKind, type UndoRecords } from './records.ts';
import * as words from './words.ts';

/** The agent went idle less than this before it started: the page may not have the film it started from. */
export const IDLE_BEFORE_TURN_MS = 3000;
/** Someone else changed the film less than this before the agent started: the same. */
export const OWN_EDIT_RECENT_MS = 60_000;
/** The agent may change the film this long after it starts waiting on the person, without that counting as mixed. */
export const WAIT_GRACE_MS = 2000;
/** A change the page has not caught up with is offered anyway after this, while the page is in view. */
export const UNSEEN_END_MS = 35_000;
/** A read of the whole store that takes longer than this counts as failed. */
export const CHECK_MS = 10_000;

export type StoredFilm = ReadonlyMap<string, DocumentValue>;
type FilmPaths = ReadonlyMap<string, DocumentValue>;

const MODULE_PREFIX = `${MODULES_COLLECTION}/`;
const ASSET_PREFIX = `${ASSETS_COLLECTION}/`;

const isRecordPath = (path: string): boolean => path.startsWith(MODULE_PREFIX) && RECORD_MODULES.includes(path.slice(MODULE_PREFIX.length).split('~')[0] ?? '');

/**
 * The documents of the film the agent writes: its script, modules and assets (not its meta, other versions, or the
 * records the page writes, which an undo merges on their own).
 */
export function filmPaths(stored: StoredFilm): Map<string, DocumentValue> {
  const out = new Map<string, DocumentValue>();
  for (const [path, value] of stored)
    if (path === FILM_SCRIPT_PATH || (path.startsWith(MODULE_PREFIX) && !isRecordPath(path)) || path.startsWith(ASSET_PREFIX)) out.set(path, value);
  return out;
}

const canonical = (value: unknown): string =>
  Array.isArray(value)
    ? `[${value.map(canonical).join()}]`
    : typeof value === 'object' && value !== null
      ? `{${Object.entries(value)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
          .join()}}`
      : JSON.stringify(value);

export const sameStored = (a: DocumentValue | undefined, b: DocumentValue | undefined): boolean => a === b || (a !== undefined && b !== undefined && canonical(a) === canonical(b));

export const changedPaths = (a: FilmPaths, b: FilmPaths): string[] => [...new Set([...a.keys(), ...b.keys()])].filter((path) => !sameStored(a.get(path), b.get(path)));

const assetKey = (value: DocumentValue | undefined): string | null =>
  value === undefined ? null : `${typeof value.ref === 'string' ? value.ref : ''}|${typeof value.mime === 'string' ? value.mime : ''}`;

/** A picture, recording, video or font the film had is gone or another now. */
export const assetReplaced = (before: FilmPaths, after: FilmPaths): boolean =>
  [...before].some(([path, value]) => path.startsWith(ASSET_PREFIX) && assetKey(after.get(path)) !== assetKey(value));

/** A picture, recording, video or font was added: once another turn starts, the agent may have used it, so no redo. */
export const assetAdded = (before: FilmPaths, after: FilmPaths): boolean => [...after.keys()].some((path) => path.startsWith(ASSET_PREFIX) && !before.has(path));

/** The film has more modules than the player reads, or as many assets as it keeps: the page can't be sure of it whole. */
export function filmTooBig(stored: StoredFilm): boolean {
  let modules = 0;
  let assets = 0;
  for (const path of stored.keys()) {
    if (path.startsWith(MODULE_PREFIX)) modules++;
    else if (path.startsWith(ASSET_PREFIX)) assets++;
  }
  return assets >= MAX_ASSETS || modules > MAX_MODULES;
}

/** The whole store as read just now, and the assets in it the player can't read. */
export interface StoredRead {
  stored: StoredFilm;
  unread: string[];
}

export interface TurnClock {
  now(): number;
  after(ms: number, run: () => void): () => void;
}

/** Reads the whole store; `null` when it fails or takes longer than `ms`. */
export function readStoredFilm(read: () => Promise<StoredFilm>, clock: TurnClock, ms = CHECK_MS): Promise<StoredRead | null> {
  return new Promise((resolve) => {
    const stop = clock.after(ms, () => resolve(null));
    read()
      .then((stored) => {
        const film = decodeFilm(stored);
        const unread = [...stored.keys()].filter((path) => path.startsWith(ASSET_PREFIX) && !film.assets.some((asset) => path === `${ASSET_PREFIX}${asset.name}`));
        resolve({ stored, unread });
      })
      .catch(() => resolve(null))
      .finally(stop);
  });
}

/** What one turn of the agent changed. */
export interface AgentChange {
  before: FilmPaths;
  left: FilmPaths;
  /** Changed by the agent (the page's own edits left out). */
  paths: string[];
  /** The page's records as they stood when the turn ended (what the agent may have tidied in them). */
  records: UndoRecords;
  /** Why it can't be undone, or `null`. */
  no: string | null;
  began: number;
  /** The page shows what the agent left (else it was offered without the page catching up). */
  seen: boolean;
}

export interface TurnIo {
  /** The documents as the page has them. */
  stored(): StoredFilm;
  /** The whole store, read now. */
  read(): Promise<StoredRead | null>;
  /** The film can be watched now (live, writable, with a script, its scenes all in). */
  ready(): boolean;
  /** The store has loaded: what comes from it now is someone's edit, not the film arriving. */
  live(): boolean;
  /** The page is in view. */
  inView(): boolean;
  made(change: AgentChange): void;
  clock: TurnClock;
}

interface Ended {
  before: FilmPaths;
  left: FilmPaths;
  paths: string[];
  no: string | null;
  began: number;
}

interface OpenTurn {
  before: StoredFilm;
  began: number;
  /** The store as read when the turn started; `null` when the page may have missed the start. */
  first: Promise<StoredRead | null>;
  own: Set<string>;
  records: Map<string, string | null>;
  mixed: boolean;
  ends: number;
  ended: Ended | null;
}

/** Watches the agent's turns: told when the agent starts and stops, when it waits on the person, and of each change. */
export class TurnWatcher {
  readonly #io: TurnIo;
  #open: OpenTurn | null = null;
  #running = false;
  #idleSince = Number.POSITIVE_INFINITY;
  #heard = false;
  #otherEditAt = Number.NEGATIVE_INFINITY;
  #waitsSince = Number.POSITIVE_INFINITY;
  #last: StoredFilm;
  #wasLive: boolean;
  #stopUnseen: () => void = () => undefined;

  constructor(io: TurnIo) {
    this.#io = io;
    this.#last = io.stored();
    this.#wasLive = io.live();
  }

  /** A turn is open: what the agent does now is being watched, or what it did is not offered yet. */
  get open(): boolean {
    return this.#open !== null;
  }

  get running(): boolean {
    return this.#running;
  }

  activity(state: 'working' | 'idle' | 'unknown'): void {
    const now = this.#io.clock.now();
    // A page opened while the agent was already at work counts it as idle long before: the turn's start was not missed here.
    if (!this.#heard && state === 'working') this.#idleSince = Number.NEGATIVE_INFINITY;
    this.#heard = true;
    if (state === 'idle' && this.#idleSince === Number.POSITIVE_INFINITY) this.#idleSince = now;
    const running = state === 'working';
    if (running === this.#running) return;
    this.#running = running;
    if (running) {
      // A turn that ended but is still being read goes on: the agent started again before the page caught up.
      if (this.#open === null || this.#open.ended !== null) this.#begin();
      this.#idleSince = Number.POSITIVE_INFINITY;
    } else void this.#end();
  }

  /** The agent waits on the person (it asked something). */
  waits(on: boolean): void {
    this.#waitsSince = on ? Math.min(this.#waitsSince, this.#io.clock.now()) : Number.POSITIVE_INFINITY;
  }

  /** The page came into view or went out of it. */
  viewChanged(): void {
    if (this.#io.inView() && this.#idleSince !== Number.POSITIVE_INFINITY) this.#idleSince = this.#io.clock.now();
    this.#settle();
  }

  /** The stored film changed; `remote`: someone other than this page changed it. */
  changed(remote: boolean): void {
    const previous = this.#last;
    const next = this.#io.stored();
    this.#last = next;
    const wasLive = this.#wasLive;
    this.#wasLive = this.#io.live();
    if (previous === next) return;
    const paths = changedPaths(filmPaths(previous), filmPaths(next));
    const now = this.#io.clock.now();
    const turn = this.#open;
    if (turn === null) {
      // The film arriving as the store loads is no one's edit.
      if (remote && wasLive && paths.length > 0 && !this.#running) this.#otherEditAt = now;
      return;
    }
    if (remote && paths.length > 0 && now - this.#waitsSince > WAIT_GRACE_MS) turn.mixed = true;
    const before = filmPaths(turn.before);
    const was = filmPaths(previous);
    for (const path of paths) {
      if (remote ? turn.own.has(path) : !turn.own.has(path) && !sameStored(was.get(path), before.get(path))) turn.mixed = true;
      if (!remote) turn.own.add(path);
    }
    const [previousRecords, nextFilm] = [readUndoRecords(decodeFilm(previous)), decodeFilm(next)];
    const nextRecords = readUndoRecords(nextFilm);
    for (const [name, text] of turn.records) {
      if (previousRecords.get(name) === nextRecords.get(name)) continue;
      const kind = recordChangeKind(name, text, nextFilm);
      // The agent tidying a record, or the page tidying it after the agent, is not a change of the person's.
      if (kind === 'tidied' && (remote || !this.#running)) continue;
      if (remote && kind === 'other') turn.mixed = true;
      turn.records.set(name, nextRecords.get(name) ?? null);
    }
    this.#settle();
  }

  stop(): void {
    this.#stopUnseen();
    this.#open = null;
  }

  #begin(): void {
    this.#finish(false);
    if (!this.#io.ready()) return;
    const now = this.#io.clock.now();
    const before = this.#io.stored();
    this.#last = before;
    const unsure = now - this.#idleSince < IDLE_BEFORE_TURN_MS || now - this.#otherEditAt < OWN_EDIT_RECENT_MS;
    this.#open = {
      before,
      began: now,
      first: unsure ? Promise.resolve(null) : this.#io.read(),
      own: new Set(),
      records: readUndoRecords(decodeFilm(before)),
      mixed: false,
      ends: 0,
      ended: null,
    };
  }

  async #end(): Promise<void> {
    const turn = this.#open;
    if (turn === null) return;
    const ends = ++turn.ends;
    const [first, last] = await Promise.all([turn.first, this.#io.read()]);
    if (this.#open !== turn || ends !== turn.ends || this.#running) return;
    const before = filmPaths(turn.before);
    const page = filmPaths(this.#io.stored());
    const stored = last?.stored ?? this.#io.stored();
    const left = filmPaths(stored);
    // The page's own edits stand as the page has them.
    for (const path of turn.own) {
      const value = page.get(path);
      if (value === undefined) left.delete(path);
      else left.set(path, value);
    }
    const paths = changedPaths(before, left).filter((path) => !turn.own.has(path));
    if (paths.length === 0) {
      this.#open = null;
      return;
    }
    const sure = first !== null && changedPaths(filmPaths(first.stored), before).length === 0;
    turn.ended = {
      before,
      left,
      paths,
      no:
        filmTooBig(turn.before) || filmTooBig(stored)
          ? words.TOO_BIG
          : first === null || !sure
            ? words.MISSED_START
            : assetReplaced(before, left) || first.unread.some((path) => paths.includes(path))
              ? words.MEDIA_REPLACED
              : null,
      began: turn.began,
    };
    this.#settle();
  }

  /** Offers an ended turn once the page shows what the agent left; one it can't undo at once; else after a while in view. */
  #settle(): void {
    const ended = this.#open?.ended;
    if (ended == null) return;
    if (changedPaths(filmPaths(this.#io.stored()), ended.left).length === 0) return this.#finish(true);
    if (ended.no !== null) return this.#finish(false);
    this.#stopUnseen();
    if (this.#io.inView()) this.#stopUnseen = this.#io.clock.after(UNSEEN_END_MS, () => this.#finish(false));
  }

  #finish(seen: boolean): void {
    this.#stopUnseen();
    this.#stopUnseen = () => undefined;
    const turn = this.#open;
    this.#open = null;
    if (turn?.ended == null) return;
    this.#io.made({
      ...turn.ended,
      ...(seen ? { left: filmPaths(this.#io.stored()) } : {}),
      records: turn.records,
      no: turn.ended.no ?? (turn.mixed ? words.EDITS_WHILE_WORKING : null),
      seen,
    });
  }
}
