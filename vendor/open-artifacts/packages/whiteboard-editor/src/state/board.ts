/**
 * The board store: the board as this page knows it (the live sync engine's
 * snapshot, normalized) plus a by-id index. A board has one or more pages;
 * `board` is the page open here, which is all the canvas and its tools see,
 * and `whole` is every page, which the sync engine saves. Edits go through
 * {@link changeBoard}, which puts the changed page back into the whole board,
 * hands that to the sync engine and records an undo step; the engine's
 * snapshot then flows back here.
 */

import { create } from 'zustand';
import { FIRST_PAGE_ID, boardPages, pageContent, withPageContent, type Board, type BoardContent, type BoardElement, type ElementId, type PageId } from '@openartifactsai/whiteboard-core';

/**
 * Where the board stands with its store: `cached` while the store is out of
 * reach and the board shown is the saved copy on this device (edits wait).
 */
export type SyncStatus = 'loading' | 'cached' | 'ready' | 'offline' | 'error';

export interface BoardState {
  /** The open page: the board as the canvas shows it. */
  board: Board;
  /** Every page of the board. */
  whole: Board;
  /** The page open here. */
  page: PageId;
  /** Elements of the open page by id. */
  byId: ReadonlyMap<ElementId, BoardElement>;
  /** Index of each element of the open page in drawing order (back to front). */
  order: ReadonlyMap<ElementId, number>;
  status: SyncStatus;
  /** Why the last change could not be saved (too large, over budget), until the next good save. */
  refusal: string | null;
  /** Local changes not yet acknowledged by the store. */
  pending: number;
  /** A fatal load error. */
  error: string | null;
  /** Why edits wait on this page (the store is out of reach, the browser is offline), while they do. */
  saveWhy: string | null;
  /** The store stayed out of reach too long: the waiting edits count as not saved. */
  saveOverdue: boolean;
  /** The initial camera, visible elements and toolbar can be shown. */
  revealed: boolean;
}

/** An empty board. */
export const EMPTY_BOARD: Board = { title: '', content: { elements: [] } };

function indexBoard(board: Board): Pick<BoardState, 'byId' | 'order'> {
  const byId = new Map<ElementId, BoardElement>();
  const order = new Map<ElementId, number>();
  board.content.elements.forEach((element, index) => {
    byId.set(element.id, element);
    order.set(element.id, index);
  });
  return { byId, order };
}

function sameList<T>(a: readonly T[] | undefined, b: readonly T[] | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.length !== b.length) return false;
  return a.every((item, index) => item === b[index]);
}

/** True when two page views hold the same things (so the older one can stay). */
function sameView(a: BoardContent, b: BoardContent): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)] as Array<keyof BoardContent>);
  for (const key of keys) {
    if (key === 'elements') {
      if (!sameList(a.elements, b.elements)) return false;
    } else if (key === 'claimed') {
      if (a.claimed !== b.claimed && JSON.stringify(a.claimed) !== JSON.stringify(b.claimed)) return false;
    } else if (a[key] !== b[key]) return false;
  }
  return true;
}

/** `page` while the board lists it; otherwise the first page listed. */
function openablePage(whole: Board, page: PageId): PageId {
  const listed = boardPages(whole.content);
  return listed.some((each) => each.id === page) ? page : (listed[0]?.id ?? FIRST_PAGE_ID);
}

/** One page of the whole board; `previous` when it shows the same. */
function viewOf(whole: Board, page: PageId, previous?: Board): Board {
  const content = pageContent(whole.content, page);
  if (previous !== undefined && previous.title === whole.title && sameView(previous.content, content)) return previous;
  return { ...whole, content };
}

export const useBoard = create<BoardState>()(() => ({
  board: EMPTY_BOARD,
  whole: EMPTY_BOARD,
  page: FIRST_PAGE_ID,
  ...indexBoard(EMPTY_BOARD),
  status: 'loading',
  refusal: null,
  pending: 0,
  error: null,
  saveWhy: null,
  saveOverdue: false,
  revealed: false,
}));

/** Shows or hides the board behind its opening veil (see services/reveal.ts). */
export function setBoardRevealed(revealed: boolean): void {
  if (useBoard.getState().revealed !== revealed) useBoard.setState({ revealed });
}

/** Told when the open page went away in a change from elsewhere, with the page's name. */
const goneListeners = new Set<(name: string) => void>();

/** Calls `listener` when someone else deletes the page open here; returns a function that stops. */
export function onOpenPageGone(listener: (name: string) => void): () => void {
  goneListeners.add(listener);
  return () => {
    goneListeners.delete(listener);
  };
}

/** Replaces the whole board (from the sync engine). Keeps identity when nothing changed. */
export function setBoardSnapshot(whole: Board, status?: Partial<Pick<BoardState, 'status' | 'refusal' | 'pending' | 'error' | 'saveWhy' | 'saveOverdue'>>): void {
  const current = useBoard.getState();
  const next: Partial<BoardState> = { ...status };
  let gone: string | undefined;
  if (whole !== current.whole) {
    const page = openablePage(whole, current.page);
    const board = viewOf(whole, page, page === current.page ? current.board : undefined);
    Object.assign(next, { whole, page });
    if (board !== current.board) Object.assign(next, { board }, indexBoard(board));
    if (page !== current.page && current.whole !== EMPTY_BOARD) gone = boardPages(current.whole.content).find((each) => each.id === current.page)?.name;
  }
  if (Object.keys(next).length) useBoard.setState(next);
  if (gone !== undefined) for (const listener of goneListeners) listener(gone);
}

/** Opens another page of the board here. */
export function setOpenPage(page: PageId): void {
  const current = useBoard.getState();
  const open = openablePage(current.whole, page);
  if (open === current.page) return;
  const board = viewOf(current.whole, open);
  useBoard.setState({ page: open, board, ...indexBoard(board) });
}

/** Options of a change. */
export interface ChangeOptions {
  /** Short undo label, e.g. `Move`. */
  label?: string;
  /**
   * Merge with the previous undo step when it has the same key (a drag's
   * intermediate frames, typing). Omit for a step of its own.
   */
  coalesce?: string;
  /** Skip the undo history (remote-driven or cosmetic changes). */
  history?: boolean;
  /**
   * A follow-up of the change just made (a correction once the page has
   * measured it): joins that change's undo step, keeping its label.
   */
  follows?: boolean;
  /** Items to select again once this step is undone (what a delete took away from the selection). */
  reselectOnUndo?: readonly ElementId[];
}

/** Receives local changes of the whole board: the sync engine plus history (wired by `services/sync.ts`). */
export type BoardSink = (next: Board, previous: Board, options: ChangeOptions) => void;

let sink: BoardSink | null = null;

/** Wires the store to the sync engine. */
export function setBoardSink(next: BoardSink | null): void {
  sink = next;
}

/** Others told about local changes of the open page (after the sink), e.g. the live gesture sender. */
const localListeners = new Set<BoardSink>();

/** Calls `listener` after every local change, with the open page before and after; returns a function that stops. */
export function onLocalChange(listener: BoardSink): () => void {
  localListeners.add(listener);
  return () => {
    localListeners.delete(listener);
  };
}

/** Others told about remote changes (another page's or the agent's edit arriving), e.g. live gestures. */
const remoteListeners = new Set<(next: Board, previous: Board) => void>();

/** Calls `listener` after the open page took a remote change; returns a function that stops. */
export function onRemoteChange(listener: (next: Board, previous: Board) => void): () => void {
  remoteListeners.add(listener);
  return () => {
    remoteListeners.delete(listener);
  };
}

/** Tells the remote-change listeners (the sync engine calls this once the store shows the change). */
export function tellRemoteChange(next: Board, previous: Board): void {
  if (next === previous) return;
  for (const listener of remoteListeners) listener(next, previous);
}

/**
 * Applies a local change to the open page. `recipe` returns the next page
 * (or the same board for "nothing to do"). The store updates at once
 * (optimistic); the sync engine saves the whole board and may later merge
 * remote edits.
 */
export function changeBoard(recipe: (board: Board) => Board, options: ChangeOptions = {}): boolean {
  const current = useBoard.getState();
  const previous = current.board;
  const next = recipe(previous);
  if (next === previous) return false;
  const wholePrevious = current.whole;
  const whole: Board = {
    ...wholePrevious,
    title: next.title,
    content: next.content === previous.content ? wholePrevious.content : withPageContent(wholePrevious.content, current.page, previous.content, next.content),
  };
  const board = viewOf(whole, current.page, next);
  useBoard.setState({ whole, board, ...indexBoard(board) });
  sink?.(whole, wholePrevious, options);
  for (const listener of localListeners) listener(board, previous, options);
  return true;
}

/** Changes the whole board, every page (page bookkeeping, versions); the open page follows. */
export function changeWholeBoard(recipe: (whole: Board) => Board, options: ChangeOptions = {}): boolean {
  const current = useBoard.getState();
  const wholePrevious = current.whole;
  const whole = recipe(wholePrevious);
  if (whole === wholePrevious) return false;
  const previous = current.board;
  const page = openablePage(whole, current.page);
  const board = viewOf(whole, page, page === current.page ? previous : undefined);
  useBoard.setState({ whole, page, ...(board !== previous ? { board, ...indexBoard(board) } : {}) });
  sink?.(whole, wholePrevious, options);
  if (board !== previous && page === current.page) for (const listener of localListeners) listener(board, previous, options);
  return true;
}

/** Changes the open page's elements with a function over the element list. */
export function changeElements(recipe: (elements: readonly BoardElement[]) => readonly BoardElement[], options?: ChangeOptions): boolean {
  return changeBoard((board) => {
    const elements = recipe(board.content.elements);
    return elements === board.content.elements ? board : { ...board, content: { ...board.content, elements: [...elements] } };
  }, options);
}

/** Replaces some elements by id (`patch` returns the same object to skip one). */
export function updateElements(ids: Iterable<ElementId>, patch: (element: BoardElement) => BoardElement, options?: ChangeOptions): boolean {
  const wanted = new Set(ids);
  if (wanted.size === 0) return false;
  return changeElements((elements) => {
    let changed = false;
    const next = elements.map((element) => {
      if (!wanted.has(element.id)) return element;
      const updated = patch(element);
      if (updated !== element) changed = true;
      return updated;
    });
    return changed ? next : elements;
  }, options);
}

/** The current element of an id, on the open page. */
export function elementById(id: ElementId): BoardElement | undefined {
  return useBoard.getState().byId.get(id);
}

/** Selects one element by id, re-rendering only when that element changes. */
export function useElement(id: ElementId): BoardElement | undefined {
  return useBoard((state) => state.byId.get(id));
}
