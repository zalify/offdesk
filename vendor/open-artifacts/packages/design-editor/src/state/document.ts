/**
 * The document store: `canvas.json`, every artboard source, the undo
 * history and what has reached the server.
 *
 * Paths here are project paths (`Main.dc.html`, `canvas.json`); the
 * artifact API uses `project/<path>`.
 *
 * Saving works on three numbers per artboard: `source` (what the viewer
 * sees), `saved` (what the server holds, with its `hash`) and `pending`
 * (the operations that turn `saved` into `source`). Pending operations are
 * what lets a remote change be merged instead of overwritten: take their
 * version, replay ours on top.
 */

import { create } from 'zustand';
import { emptyCanvas, jsonEqual, mergeCanvas, parseCanvas, type Canvas } from '@openartifactsai/design-core';
import { roomRefusal } from '../lib/canvas-room.ts';
import { applyOp, replayOps, type BoardOp, type OpResult } from '../lib/ops.ts';
import {
  boardChanges,
  canvasChange,
  closeStep,
  joinSteps,
  noteBoard,
  noteCanvas,
  openStep,
  touchesBoard,
  type BoardHistory,
  type HistoryEntry,
  type OpenStep,
} from '../lib/undo-steps.ts';

export type { HistoryEntry } from '../lib/undo-steps.ts';

/** One artboard file. */
export interface BoardDoc {
  /** Current source; `null` while the file has not arrived yet. */
  source: string | null;
  /** Source the server holds. */
  saved: string | null;
  /** Hash of `saved` on the server; `null` when the server has no such file. */
  hash: string | null;
  /** Unsaved operations, oldest first. */
  pending: BoardOp[];
}

/** Save state shown in the toolbar. */
export type SaveState = 'saved' | 'dirty' | 'saving' | 'error' | 'offline' | 'readonly';

/** Longest undo history kept. */
const HISTORY_LIMIT = 200;

export interface DocumentState {
  status: 'loading' | 'ready' | 'error';
  error: string | null;
  title: string;
  readOnly: boolean;
  canvas: Canvas;
  /** The canvas the server holds (base of the three-way merge). */
  canvasSaved: Canvas;
  canvasHash: string | null;
  /** `canvas.json` could not be parsed; the editor shows the error and does not overwrite it. */
  canvasError: string | null;
  boards: Record<string, BoardDoc>;
  /** Artboards this tab deleted, not yet deleted on the server. */
  trash: string[];
  undo: HistoryEntry[];
  redo: HistoryEntry[];
  /** Hand edits made in this tab (reported in the view context). */
  edits: number;
  save: SaveState;
  /** Bumped on every local change; the sync service saves after it. */
  revision: number;
  /** Canvas before the current gesture (drag, resize), if one is running. */
  gesture: Canvas | null;
}

export interface DocumentActions {
  /** Loads the project. */
  load(input: { title: string; readOnly: boolean; canvas: { text: string | null; hash: string | null }; boards: Record<string, { text: string; hash: string }> }): void;
  fail(message: string): void;
  /**
   * Applies an edit to an artboard; returns `null` when it does not apply.
   * Consecutive edits with the same `coalesce` key share one undo step.
   */
  /** `silent`: kept out of undo (bookkeeping the person didn't do, such as a request mark). */
  editBoard(path: string, op: BoardOp, options?: { coalesce?: string; silent?: boolean }): OpResult | null;
  /**
   * Runs `run` as one undo step: whatever it changes in the canvas and the
   * artboard files is taken back together. Steps with the same `key` that
   * follow each other join (a held arrow key). `run` must not wait: the
   * step closes when it returns. A step inside a step joins the outer one.
   * During a gesture the canvas part stays with the gesture. `run` may
   * call `cancel` to take back the artboard and canvas changes it made
   * (not artboards it created or deleted); no step is recorded then.
   */
  transact<T>(run: (cancel: () => void) => T, options?: { key?: string; label?: string }): T;
  /** Changes the canvas. Outside a gesture each call is one undo step. */
  /** `label` names the step for undo and redo announcements ("Crop" → "Crop undone."). */
  updateCanvas(recipe: (canvas: Canvas) => Canvas, label?: string): void;
  /** Starts coalescing canvas changes into one undo step. */
  beginGesture(): void;
  /** Ends the gesture, recording one undo step when something changed. */
  endGesture(): void;
  /** Adds a new artboard file and its canvas entry. */
  createBoard(path: string, source: string, entry: Canvas['boards'][string]): void;
  /** Removes artboards from the canvas and deletes their files on save. */
  deleteBoards(paths: readonly string[]): void;
  editBoards(paths: readonly string[], op: BoardOp): number;
  undoLast(): HistoryEntry | null;
  redoLast(): HistoryEntry | null;
  /** Someone else changed an artboard: take theirs, replay our pending operations. Returns dropped count. */
  remoteBoard(path: string, text: string | null, hash: string | null, lost?: (ops: BoardOp[]) => void, ours?: 'keep' | 'discard'): number;
  /** Someone else changed the canvas: three-way merge. */
  remoteCanvas(text: string | null, hash: string | null): void;
  /** A save went through. */
  acknowledge(sent: SentBatch, hashes: Record<string, string | null>): void;
  setSave(save: SaveState): void;
  setTitle(title: string): void;
}

/** What one save sent, to reconcile when it returns. */
export interface SentBatch {
  canvas: { canvas: Canvas; text: string } | null;
  boards: Record<string, { source: string; pendingCount: number }>;
  deleted: string[];
}

const parse = (text: string | null) => text === null ? { canvas: emptyCanvas(), error: null } : parseCanvas(text);

const push = (list: HistoryEntry[], entry: HistoryEntry): HistoryEntry[] => [...list.slice(-(HISTORY_LIMIT - 1)), entry];

/** The step `transact` has open, if any. Changes made while it is open push no entries of their own. */
let step: OpenStep | null = null;
/** The open step is to be taken back when it closes. */
let cancelled = false;
const cancelStep = (): void => {
  if (step) cancelled = true;
};

/** Notes the canvas for the open step (the gesture keeps it while one runs). */
const noteCanvasFor = (state: DocumentState): void => {
  if (step && !state.gesture) noteCanvas(step, state.canvas);
};

export const useDocument = create<DocumentState & DocumentActions>()((set, get) => ({
  status: 'loading',
  error: null,
  title: '',
  readOnly: false,
  canvas: emptyCanvas(),
  canvasSaved: emptyCanvas(),
  canvasHash: null,
  canvasError: null,
  boards: {},
  trash: [],
  undo: [],
  redo: [],
  edits: 0,
  save: 'saved',
  revision: 0,
  gesture: null,

  load({ title, readOnly, canvas, boards }) {
    const parsed = parse(canvas.text);
    const docs: Record<string, BoardDoc> = {};
    for (const [path, file] of Object.entries(boards)) docs[path] = { source: file.text, saved: file.text, hash: file.hash, pending: [] };
    set({
      status: 'ready',
      title: parsed.canvas.title || title,
      readOnly,
      canvas: parsed.canvas,
      canvasSaved: parsed.canvas,
      canvasHash: canvas.hash,
      canvasError: parsed.error,
      boards: docs,
      save: readOnly ? 'readonly' : 'saved',
    });
  },

  fail(message) {
    set({ status: 'error', error: message });
  },

  editBoard(path, op, options = {}) {
    const state = get();
    const board = state.boards[path];
    if (state.readOnly || !board?.source) return null;
    const result = applyOp(board.source, op);
    if (!result || result.source === board.source) return result;
    const after = { source: result.source, pending: [...board.pending, op] };
    if (options.silent) {
      set({ boards: { ...state.boards, [path]: { ...board, ...after } }, edits: state.edits + 1, revision: state.revision + 1 });
      return result;
    }
    if (step) {
      noteBoard(step, path, { source: board.source, pending: board.pending });
      set({ boards: { ...state.boards, [path]: { ...board, ...after } }, edits: state.edits + 1, revision: state.revision + 1 });
      return result;
    }
    const last = state.undo[state.undo.length - 1];
    const merge = options.coalesce && last?.scope === 'board' && last.path === path && last.key === options.coalesce && last.after.source === board.source;
    const before = merge ? last.before : { source: board.source, pending: board.pending };
    const entry: HistoryEntry = { scope: 'board', path, before, after, ...(options.coalesce ? { key: options.coalesce } : {}) };
    set({
      boards: { ...state.boards, [path]: { ...board, ...after } },
      undo: merge ? [...state.undo.slice(0, -1), entry] : push(state.undo, entry),
      redo: [],
      edits: state.edits + 1,
      revision: state.revision + 1,
    });
    return result;
  },

  transact(run, options = {}) {
    // A step inside a step joins it; cancelling it cancels the outer one.
    if (step) return run(cancelStep);
    const open = openStep();
    step = open;
    cancelled = false;
    try {
      return run(cancelStep);
    } finally {
      step = null;
      const state = get();
      if (cancelled) {
        cancelled = false;
        // Everything the step changed goes back; there is nothing to undo.
        const boards = { ...state.boards };
        for (const [path, before] of open.boards) if (boards[path]) boards[path] = { ...boards[path]!, ...before };
        set({ boards, ...(open.canvas ? { canvas: open.canvas } : {}), revision: state.revision + 1 });
      } else {
        const change = closeStep(open, { canvas: state.canvas, board: (path) => (state.boards[path]?.source != null ? { source: state.boards[path]!.source!, pending: state.boards[path]!.pending } : null) }, options.key);
        if (change) {
          const entry: HistoryEntry = options.label && change.scope === 'canvas' ? { ...change, label: options.label }
            : options.label && change.scope === 'files' ? { ...change, label: options.label }
            : options.label && change.scope === 'board' ? { scope: 'files', label: options.label, changes: [change], canvas: null }
            : options.label && change.scope === 'boards' ? { scope: 'files', label: options.label, changes: change.changes, canvas: null }
            : change;
          const joined = joinSteps(state.undo[state.undo.length - 1], entry);
          set({ undo: joined ? [...state.undo.slice(0, -1), joined] : push(state.undo, entry), redo: [] });
        }
      }
    }
  },

  updateCanvas(recipe, label) {
    const state = get();
    if (state.readOnly || state.canvasError) return;
    const next = recipe(state.canvas);
    if (next === state.canvas) return;
    noteCanvasFor(state);
    set({
      canvas: next,
      ...(state.gesture || step ? {} : { undo: push(state.undo, { scope: 'canvas', before: state.canvas, after: next, ...(label ? { label } : {}) }), redo: [] }),
      revision: state.revision + 1,
    });
  },

  beginGesture() {
    if (!get().gesture) set({ gesture: get().canvas });
  },

  endGesture() {
    const { gesture, canvas, undo } = get();
    if (!gesture) return;
    set({ gesture: null, ...(gesture !== canvas ? { undo: push(undo, { scope: 'canvas', before: gesture, after: canvas }), redo: [] } : {}) });
  },

  createBoard(path, source, entry) {
    const state = get();
    if (state.readOnly) return;
    const existing = state.boards[path];
    const canvas: Canvas = {
      ...state.canvas,
      boards: { ...state.canvas.boards, [path]: entry },
      order: [...state.canvas.order.filter((p) => p !== path), path],
    };
    noteCanvasFor(state);
    set({
      boards: { ...state.boards, [path]: { source, saved: existing?.saved ?? null, hash: existing?.hash ?? null, pending: [] } },
      canvas,
      trash: state.trash.filter((p) => p !== path),
      ...(step ? {} : { undo: push(state.undo, { scope: 'canvas', before: state.canvas, after: canvas }), redo: [] }),
      edits: state.edits + 1,
      revision: state.revision + 1,
    });
  },

  deleteBoards(paths) {
    const state = get();
    if (state.readOnly || paths.length === 0) return;
    const boards = { ...state.canvas.boards };
    for (const path of paths) delete boards[path];
    const canvas: Canvas = { ...state.canvas, boards, order: state.canvas.order.filter((p) => !paths.includes(p)) };
    if (canvas.cover && !Object.hasOwn(boards, canvas.cover)) delete canvas.cover;
    noteCanvasFor(state);
    set({
      canvas,
      trash: [...new Set([...state.trash, ...paths])],
      ...(step ? {} : { undo: push(state.undo, { scope: 'canvas', before: state.canvas, after: canvas }), redo: [] }),
      edits: state.edits + 1,
      revision: state.revision + 1,
    });
  },

  editBoards(paths, op) {
    const state = get();
    if (state.readOnly) return 0;
    const boards = { ...state.boards };
    const changes: BoardHistory[] = [];
    for (const path of paths) {
      const board = boards[path];
      if (!board?.source) continue;
      const result = applyOp(board.source, op);
      if (!result || result.source === board.source) continue;
      const after = { source: result.source, pending: [...board.pending, op] };
      boards[path] = { ...board, ...after };
      if (step) noteBoard(step, path, { source: board.source, pending: board.pending });
      changes.push({ scope: 'board', path, before: { source: board.source, pending: board.pending }, after });
    }
    if (changes.length) set({ boards, ...(step ? {} : { undo: push(state.undo, { scope: 'boards', changes }), redo: [] }), edits: state.edits + 1, revision: state.revision + 1 });
    return changes.length;
  },

  undoLast() {
    const state = get();
    const entry = state.undo[state.undo.length - 1];
    if (!entry || state.readOnly) return null;
    const files = reverted(state, entry, 'before');
    if (!files || historyRefusal(state, files, 'undo')) return null;
    set({ ...files, undo: state.undo.slice(0, -1), redo: push(state.redo, entry), revision: state.revision + 1 });
    return entry;
  },

  redoLast() {
    const state = get();
    const entry = state.redo[state.redo.length - 1];
    if (!entry || state.readOnly) return null;
    const files = reverted(state, entry, 'after');
    if (!files || historyRefusal(state, files, 'redo')) return null;
    set({ ...files, redo: state.redo.slice(0, -1), undo: push(state.undo, entry), revision: state.revision + 1 });
    return entry;
  },

  remoteBoard(path, text, hash, lost, ours = 'keep') {
    const state = get();
    const found = state.boards[path];
    const board = found && ours === 'discard' ? { ...found, pending: [] } : found;
    // Their change rewrites the history of this artboard: our undo steps would revert it.
    const clear = (list: HistoryEntry[]) => list.filter((entry) => !touchesBoard(entry, path));
    if (text === null) {
      if (!board) return 0;
      set({ boards: { ...state.boards, [path]: { ...board, saved: null, hash: null, ...(board.pending.length ? {} : { source: null }) } } });
      return 0;
    }
    const replay = board?.pending.length ? replayOps(text, board.pending) : { source: text, kept: [], dropped: 0, lost: [] };
    if (replay.lost.length) lost?.(replay.lost);
    set({
      boards: { ...state.boards, [path]: { source: replay.source, saved: text, hash, pending: replay.kept } },
      // A file of a deleted artboard written again is theirs now: the next save must not delete it.
      ...(state.trash.includes(path) ? { trash: state.trash.filter((entry) => entry !== path) } : {}),
      undo: clear(state.undo),
      redo: clear(state.redo),
      ...(replay.kept.length ? { revision: state.revision + 1 } : {}),
    });
    return replay.dropped;
  },

  remoteCanvas(text, hash) {
    const state = get();
    const parsed = parse(text);
    if (parsed.error) {
      set({ canvasError: parsed.error, canvasHash: hash });
      return;
    }
    const dirty = state.canvas !== state.canvasSaved;
    const canvas = dirty ? mergeCanvas(state.canvasSaved, state.canvas, parsed.canvas) : parsed.canvas;
    set({
      canvas,
      canvasSaved: parsed.canvas,
      canvasHash: hash,
      canvasError: null,
      title: parsed.canvas.title || state.title,
      ...(dirty ? { revision: state.revision + 1 } : {}),
    });
  },

  acknowledge(sent, hashes) {
    const state = get();
    const boards = { ...state.boards };
    for (const [path, { source, pendingCount }] of Object.entries(sent.boards)) {
      const board = boards[path];
      if (!board || !(path in hashes)) continue;
      boards[path] = { ...board, saved: source, hash: hashes[path] ?? null, pending: board.pending.slice(pendingCount) };
    }
    for (const path of sent.deleted) {
      const board = boards[path];
      if (board) boards[path] = { ...board, saved: null, hash: null };
    }
    // A deleted artboard stays in the trash, now with no hash: until it is back on the canvas its
    // source (kept for undo) is not written again. Before, it left the trash and the next save wrote it back.
    set({
      boards,
      ...(sent.canvas && 'canvas.json' in hashes ? { canvasSaved: sent.canvas.canvas, canvasHash: hashes['canvas.json'] ?? null } : {}),
    });
  },

  setSave(save) {
    if (get().save !== save) set({ save });
  },

  setTitle(title) {
    set({ title });
  },
}));

function historyRefusal(state: DocumentState, files: Partial<DocumentState>, direction: 'undo' | 'redo'): string | null {
  if (!files.canvas) return null;
  const count = Object.keys(files.canvas.notes).length - Object.keys(state.canvas.notes).length;
  return roomRefusal(state.canvas, count, direction);
}

/** A collaborator may have used the space freed by a delete. Leave the step available for later. */
export function historyRoomMessage(state: DocumentState, direction: 'undo' | 'redo'): string | null {
  const entry = state[direction].at(-1);
  const files = entry && reverted(state, entry, direction === 'undo' ? 'before' : 'after');
  return files ? historyRefusal(state, files, direction) : null;
}

/**
 * The canvas and artboards with an entry taken back (`before`) or made
 * again (`after`); `null` when one of its artboards is gone. The canvas
 * goes three-way, keeping whatever else changed since.
 */
function reverted(state: DocumentState, entry: HistoryEntry, side: 'before' | 'after'): Partial<DocumentState> | null {
  const other = side === 'before' ? 'after' : 'before';
  const boards = { ...state.boards };
  const changes = boardChanges(entry);
  for (const change of changes) {
    const board = boards[change.path];
    if (!board) return null;
    boards[change.path] = { ...board, ...change[side] };
  }
  const canvas = canvasChange(entry);
  const next = canvas ? mergeCanvas(canvas[other], canvas[side], state.canvas) : null;
  // Artboards the step takes off the canvas are deleted again; those it puts back are kept.
  const trash = next
    ? [...new Set([...state.trash.filter((path) => !(path in next.boards)), ...Object.keys(state.canvas.boards).filter((path) => !(path in next.boards) && state.boards[path])])]
    : state.trash;
  return {
    ...(changes.length ? { boards } : {}),
    ...(next ? { canvas: next, trash } : {}),
  };
}

/**
 * Whether taking an entry back (`before`) or making it again (`after`) would
 * change nothing: the canvas has changed since in a way that leaves the step
 * nothing to do (what it moved is gone, or already where the step puts it).
 */
export function stepChangesNothing(state: DocumentState, entry: HistoryEntry, side: 'before' | 'after'): boolean {
  const files = reverted(state, entry, side);
  if (!files) return false;
  if (files.boards && boardChanges(entry).some((change) => files.boards![change.path]?.source !== state.boards[change.path]?.source)) return false;
  return !files.canvas || jsonEqual(files.canvas, state.canvas);
}

/** True when something has not reached the server. */
export function isDirty(state: DocumentState): boolean {
  if (state.readOnly) return false;
  if (state.canvas !== state.canvasSaved) return true;
  if (state.trash.some((path) => state.boards[path]?.hash)) return true;
  return Object.entries(state.boards).some(([path, board]) => board.source !== null && boardNeedsWrite(state, path, board));
}

/** An artboard must be written: changed, or listed on the canvas but missing on the server. */
export function boardNeedsWrite(state: DocumentState, path: string, board: BoardDoc): boolean {
  if (board.source === null) return false;
  // Deleted: written again only once it is back on the canvas.
  if (state.trash.includes(path) && !(path in state.canvas.boards)) return false;
  if (board.source !== board.saved) return true;
  return board.hash === null && path in state.canvas.boards;
}
