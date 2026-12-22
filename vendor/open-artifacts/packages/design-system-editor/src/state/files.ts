/**
 * The files store: the project's files as the server holds them, the
 * viewer's working copy, the undo history and the save state.
 *
 * Paths are project paths (`tokens.json`, `components/Button/README.md`);
 * the artifact API uses `project/<path>`.
 *
 * Three views of a file:
 * - `listing[path]`: the server's hash and size, for every file (binary too).
 * - `server[path]`: the server's text, for text files that were read.
 * - `texts[path]`: the working copy; `null` = deleted here. A path is dirty
 *   when its working copy, written back to disk form, differs from `server`.
 *
 * Some files are shown in a different form than they are stored: the README
 * is shown without its generated usage block. {@link fromDisk} and
 * {@link toDisk} convert between the two.
 */

import { create } from 'zustand';
import { autoMerge, mergeTokensText } from '../lib/merge.ts';
import { stripUsageBlock } from '@openartifactsai/design-system-core';

/** The server's record of one file. */
export interface ListedFile {
  hash: string;
  size: number;
}

/** Save state shown in the top bar. */
export type SaveState = 'saved' | 'dirty' | 'saving' | 'offline' | 'readonly';

/** One change in an undo step. */
export interface FileChange {
  path: string;
  before: string | null | undefined;
  after: string | null;
}

/** One undo step. */
export interface HistoryEntry {
  changes: FileChange[];
  /** Consecutive edits with the same key within {@link COALESCE_MS} merge into one step. */
  key?: string;
  at: number;
}

/** A file both sides changed. */
export interface Conflict {
  recovered?: boolean;
  path: string;
  /** Our working copy (shown form). */
  mine: string | null;
  /** Their text (disk form), `null` when they deleted it. */
  theirs: string | null;
  theirsHash: string | null;
}

/** One file in {@link FilesState.acknowledge}. */
export interface AckFile {
  /** The server's text (disk form); omitted for binary files. */
  text?: string;
  /** `null`: the file is gone. */
  hash: string | null;
  size?: number;
  /** The working copy takes this text even when it has unsaved changes. */
  adopt?: boolean;
  /**
   * The working copy stays as it is, even when it reads like the server's text before: a save's answer for a file
   * the viewer changed while it was on its way. Undo can bring the text back to what the server held before that
   * save (Remove a link, the save goes out, ⌘Z), and that text is still the viewer's change to save next.
   */
  keep?: boolean;
}

/** Longest undo history kept. */
const HISTORY_LIMIT = 200;
/** Window in which same-key edits merge into one undo step, ms. */
const COALESCE_MS = 1200;

/** README files carry a generated block the page hides. */
const isReadme = (path: string): boolean => path.toLowerCase() === 'readme.md';

/** The shown form of a stored file. */
export function fromDisk(path: string, text: string): string {
  return isReadme(path) ? stripUsageBlock(text) : text;
}

/**
 * The stored form of a shown file, given what the server holds. The README
 * keeps the server's generated block; the save adds the current one.
 */
export function toDisk(path: string, text: string, server: string | undefined): string {
  if (!isReadme(path) || server === undefined) return text;
  return fromDisk(path, server) === text ? server : text;
}

export interface FilesState {
  status: 'loading' | 'ready' | 'error';
  error: string | null;
  title: string;
  readOnly: boolean;
  /** Why the page is read-only, when it is for a reason other than the viewer's role. */
  readOnlyReason: 'off' | 'code' | 'index' | null;
  listing: Record<string, ListedFile>;
  server: Record<string, string>;
  texts: Record<string, string | null>;
  /** The exact listing entries being read, including the selected version. */
  reading: Record<string, ListedFile>;
  undo: HistoryEntry[];
  redo: HistoryEntry[];
  save: SaveState;
  conflicts: Conflict[];
  /** Hand edits made in this tab (reported to the agent). */
  edits: number;
  /** A version of the history shown read-only instead of the current files (see `services/history.ts`). */
  preview: number | null;

  /** Initial load. */
  load(input: { opening?: boolean; title: string; readOnly: boolean; listing: Record<string, ListedFile>; server: Record<string, string> }): void;
  fail(message: string): void;
  /** Edits one or more files as one undo step. */
  edit(changes: Record<string, string | null>, key?: string): void;
  undoStep(): HistoryResult;
  redoStep(): HistoryResult;
  /** Drops a file from the undo and redo history (the viewer took another version of it); whether any step changed. */
  forgetEdits(path: string): boolean;
  setSave(save: SaveState): void;
  /**
   * Records what the server now holds (after a read, a save or a remote
   * change). The working copy follows when it had no unsaved change, or
   * when `adopt` says so (the text is ours, or the viewer chose theirs).
   */
  acknowledge(files: Record<string, AckFile>): void;
  addConflict(conflict: Conflict): void;
  resolveConflict(path: string): void;
  setReading(path: string, reading: ListedFile | null): void;
}

/** What an undo or redo did; `skipped` names the files changed since, which left the step nothing safe to apply. */
type HistoryResult = 'applied' | 'empty' | { skipped: string[] };

/** Replay only the part of a file an edit changed. A save receipt may have
 * updated lastChange and someone else may have edited a different line or
 * token. A collision in any file makes the whole command unsafe to replay. */
function replay(texts: FilesState['texts'], entry: HistoryEntry, redo: boolean): { texts: FilesState['texts'] } | { clashes: string[] } {
  const next = { ...texts };
  const clashes: string[] = [];
  for (const { path, before, after } of entry.changes) {
    const base = (redo ? before : after) ?? null;
    const wanted = (redo ? after : before) ?? null;
    const current = texts[path] ?? null;
    if (base === wanted) continue;
    if (base === current) {
      // A new file can already be on disk or in a pending write. Keep the
      // deletion explicit so an arriving receipt cannot bring the file back.
      next[path] = wanted;
    } else if (current === null || base === null || wanted === null || current === wanted) {
      clashes.push(path);
    } else if (path === 'design-system.json' || path === 'tokens.json') {
      const combined = mergeTokensText(base, wanted, current);
      if (!combined || combined.conflicts.length) clashes.push(path);
      else next[path] = combined.text;
    } else {
      const combined = autoMerge(path, base, wanted, current);
      if (!combined) clashes.push(path);
      else next[path] = combined.text;
    }
  }
  return clashes.length ? { clashes } : { texts: next };
}

function step(state: FilesState, set: (patch: Partial<FilesState>) => void, redo: boolean): HistoryResult {
  const take = redo ? state.redo : state.undo;
  const entry = take.at(-1);
  if (!entry || state.readOnly || state.preview !== null) return 'empty';
  const replayed = replay(state.texts, entry, redo);
  const rest = take.slice(0, -1);
  if ('clashes' in replayed) {
    set(redo ? { redo: rest } : { undo: rest });
    return { skipped: replayed.clashes };
  }
  const { texts } = replayed;
  const stacks = redo ? { undo: [...state.undo, { ...entry, at: 0 }], redo: rest }
    : { undo: rest, redo: [...state.redo, entry] };
  set({ texts, ...stacks, edits: state.edits + 1 });
  return 'applied';
}

export const useFiles = create<FilesState>()((set, get) => ({
  status: 'loading',
  error: null,
  title: '',
  readOnly: true,
  readOnlyReason: null,
  listing: {},
  server: {},
  texts: {},
  reading: {},
  undo: [],
  redo: [],
  save: 'saved',
  conflicts: [],
  edits: 0,
  preview: null,

  load({ title, readOnly, listing, server, opening }) {
    const texts: Record<string, string> = {};
    for (const [path, text] of Object.entries(server)) texts[path] = fromDisk(path, text);
    set({ status: opening ? 'loading' : 'ready', title, readOnly, listing, server, texts, save: readOnly ? 'readonly' : 'saved' });
  },

  fail(message) {
    set({ status: 'error', error: message });
  },

  edit(changes, key) {
    const state = get();
    if (state.readOnly || state.preview !== null) return;
    const texts = { ...state.texts };
    const list: FileChange[] = [];
    for (const [path, after] of Object.entries(changes)) {
      const before = state.texts[path];
      if (before === after) continue;
      list.push({ path, before, after });
      texts[path] = after;
    }
    if (!list.length) return;
    const now = Date.now();
    const last = state.undo[state.undo.length - 1];
    let undo: HistoryEntry[];
    if (key && last?.key === key && now - last.at < COALESCE_MS
        && last.changes.every(({ path, after }) => after === state.texts[path])) {
      // Merge: keep the first `before` of each path.
      const merged = [...last.changes];
      for (const change of list) {
        const existing = merged.findIndex((c) => c.path === change.path);
        if (existing >= 0) merged[existing] = { ...merged[existing]!, after: change.after };
        else merged.push(change);
      }
      undo = [...state.undo.slice(0, -1), { changes: merged, key, at: now }];
    } else {
      undo = [...state.undo, { changes: list, ...(key ? { key } : {}), at: now }].slice(-HISTORY_LIMIT);
    }
    set({ texts, undo, redo: [], edits: state.edits + 1 });
  },

  undoStep() {
    return step(get(), set, false);
  },

  redoStep() {
    return step(get(), set, true);
  },

  forgetEdits(path) {
    const { undo, redo } = get();
    const touches = (entry: HistoryEntry): boolean => entry.changes.some((change) => change.path === path);
    if (!undo.some(touches) && !redo.some(touches)) return false;
    const without = (entries: HistoryEntry[]): HistoryEntry[] => entries.flatMap((entry) => {
      if (!touches(entry)) return [entry];
      const changes = entry.changes.filter((change) => change.path !== path);
      return changes.length ? [{ ...entry, changes }] : [];
    });
    set({ undo: without(undo), redo: without(redo) });
    return true;
  },

  setSave(save) {
    if (get().save !== save) set({ save });
  },

  acknowledge(files) {
    const state = get();
    const listing = { ...state.listing };
    const server = { ...state.server };
    const texts = { ...state.texts };
    for (const [path, { text, hash, size, adopt = false, keep = false }] of Object.entries(files)) {
      // Is the working copy still what the server held before? Then it follows the server.
      const clean = !keep && (path in state.server ? texts[path] === fromDisk(path, state.server[path]!) : !(path in texts));
      if (hash === null) {
        delete listing[path];
        delete server[path];
        if (adopt || clean) delete texts[path];
        continue;
      }
      listing[path] = { hash, size: size ?? (typeof text === 'string' ? new TextEncoder().encode(text).length : state.listing[path]?.size ?? 0) };
      if (typeof text === 'string') {
        server[path] = text;
        if (adopt || clean || texts[path] === undefined) texts[path] = fromDisk(path, text);
      }
    }
    set({ listing, server, texts });
  },

  addConflict(conflict) {
    set({ conflicts: [...get().conflicts.filter((c) => c.path !== conflict.path), conflict] });
  },

  resolveConflict(path) {
    set({ conflicts: get().conflicts.filter((c) => c.path !== path) });
  },

  setReading(path, reading) {
    const next = { ...get().reading };
    if (reading) next[path] = reading;
    else delete next[path];
    set({ reading: next });
  },
}));

/** Finish a drag or a field edit. A subsequent command starts its own undo step. */
export function finishEdit(key: string): void {
  const { undo } = useFiles.getState();
  const last = undo.at(-1);
  if (last?.key === key) useFiles.setState({ undo: [...undo.slice(0, -1), { changes: last.changes, at: 0 }] });
}

/** Paths whose working copy differs from the server (excluding generated files). */
export function dirtyPaths(state: Pick<FilesState, 'texts' | 'server' | 'listing'>): string[] {
  const out: string[] = [];
  for (const [path, text] of Object.entries(state.texts)) {
    if (text === null) {
      if (path in state.listing) out.push(path);
    } else if (toDisk(path, text, state.server[path]) !== state.server[path]) {
      out.push(path);
    }
  }
  return out;
}

/** True while anything is unsaved. */
export const isDirty = (state: Pick<FilesState, 'texts' | 'server' | 'listing'>): boolean => dirtyPaths(state).length > 0;

/** The working copy as a map, with binary paths present as empty strings (for the core helpers). */
export function fileMap(state: Pick<FilesState, 'texts' | 'listing'>): Map<string, string> {
  const map = new Map<string, string>();
  for (const path of Object.keys(state.listing)) map.set(path, '');
  for (const [path, text] of Object.entries(state.texts)) {
    if (text === null) map.delete(path);
    else map.set(path, text);
  }
  return map;
}
