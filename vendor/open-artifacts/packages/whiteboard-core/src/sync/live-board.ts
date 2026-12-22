/**
 * The live board: the sync engine bound to the board codec, with helpers to
 * read and change the board's content and title.
 */

import { needsMeetingSave } from '../meeting.ts';
import { BOARD_RECORD_CODEC, type DocumentMap, type OrderCarry } from '../codec.ts';
import { STRAY_PAINT_TTL_MS, strayPaintChanges } from '../paint-docs.ts';
import { persistedElementByDerived } from '../derived.ts';
import type { ElementMeasures } from '../geometry.ts';
import { canonicalValuesEqual } from '../json.ts';
import { normalizeElement, parseBoardContent } from '../normalize.ts';
import { MAX_BOARD_ELEMENTS, type Board, type BoardContent, type BoardElement, type DrawingStyle, type ElementId } from '../schema.ts';
import { storedStickerOrder } from '../table-stickers.ts';
import { followStickerHosts, rebindStickersToHosts, unmarkFollowedStickers } from '../sticker-hosts.ts';
import { createLiveStore, type LiveCache, type LiveCodec, type LiveStore } from './engine.ts';
import { SYSTEM_TIMERS, type SyncTimers, type SyncTransport, type SyncWrite } from './transport.ts';

/**
 * After someone else moves a sticker's host, the stickers that followed it
 * on this page are written back after about this long (times 1–3, so pages
 * rarely write together).
 */
export const STICKER_FOLLOW_WRITE_DELAY_MS = 1000;

/**
 * `next` with every part that equals `previous` replaced by the previous
 * object (elements, timer, inks, claims, pages), so renders and memoized geometry
 * keep their identity. Returns `previous` itself when nothing changed.
 */
export function shareUnchangedContent(previous: BoardContent, next: BoardContent): BoardContent {
  if (previous === next) return previous;
  const before = new Map(previous.elements.map((element) => [element.id, element]));
  let sameElements = previous.elements.length === next.elements.length;
  const elements = next.elements.map((element, index): BoardElement => {
    const old = before.get(element.id);
    // A derived element equals its old copy only when both store the same twin.
    const kept =
      old !== undefined &&
      (old === element ||
        (canonicalValuesEqual(old, element) && canonicalValuesEqual(persistedElementByDerived.get(old), persistedElementByDerived.get(element))))
        ? old
        : element;
    if (kept !== previous.elements[index]) sameElements = false;
    return kept;
  });
  const share = <V>(a: V | undefined, b: V | undefined): V | undefined => (a === b || (a !== undefined && b !== undefined && canonicalValuesEqual(a, b)) ? a : b);
  const order = storedStickerOrder.get(next.elements);
  if (order) storedStickerOrder.set(sameElements ? previous.elements : elements, order);
  const timer = share(previous.timer, next.timer);
  const inks = share(previous.inks, next.inks);
  const claimed = share(previous.claimed, next.claimed);
  const meeting = share(previous.meeting, next.meeting);
  const pages = share(previous.pages, next.pages);
  const paged = share(previous.paged, next.paged);
  if (
    sameElements &&
    timer === previous.timer &&
    inks === previous.inks &&
    claimed === previous.claimed &&
    meeting === previous.meeting &&
    pages === previous.pages &&
    paged === previous.paged &&
    next.pinnedStyle === previous.pinnedStyle &&
    next.snap === previous.snap
  ) {
    return previous;
  }
  return {
    elements: sameElements ? previous.elements : elements,
    ...(timer !== undefined ? { timer } : {}),
    ...(inks !== undefined ? { inks } : {}),
    ...(claimed !== undefined ? { claimed } : {}),
    ...(meeting ? { meeting } : {}),
    ...(next.pinnedStyle !== undefined ? { pinnedStyle: next.pinnedStyle } : {}),
    ...(next.snap !== undefined ? { snap: next.snap } : {}),
    ...(pages !== undefined ? { pages } : {}),
    ...(paged !== undefined ? { paged } : {}),
  };
}

/** {@link shareUnchangedContent} for a whole board. */
export function shareUnchangedBoard(previous: Board, next: Board): Board {
  const content = shareUnchangedContent(previous.content, next.content);
  return content === previous.content && next.title === previous.title ? previous : { title: next.title, content };
}

/**
 * The board codec as the engine needs it. `parseContent` normalizes the
 * composed content (the editor may add steps, such as moving stickers with
 * their hosts).
 */
export function createBoardLiveCodec(
  parseContent: (raw: unknown) => BoardContent = parseBoardContent,
  onCompose?: (documents: DocumentMap) => void,
): LiveCodec<Board, OrderCarry> {
  return {
    collections: BOARD_RECORD_CODEC.collections,
    metaPath: BOARD_RECORD_CODEC.metaPath,
    decompose: (board, previous, carry) => BOARD_RECORD_CODEC.decompose(board, previous, carry),
    compose(documents) {
      onCompose?.(documents);
      const composed = BOARD_RECORD_CODEC.compose(documents);
      return { value: { title: composed.title, content: parseContent(composed.content) }, carry: composed.carry };
    },
    replaceOnly: BOARD_RECORD_CODEC.replaceOnly,
    refuse: BOARD_RECORD_CODEC.refuse,
    share: shareUnchangedBoard,
  };
}

/** Options of {@link createLiveBoardDocument}. */
export interface LiveBoardOptions {
  transport: SyncTransport;
  /** Keeps a saved copy on the device, shown while the store is out of reach. */
  cache?: LiveCache;
  /** Viewers never write. */
  readOnly?: boolean;
  timers?: SyncTimers;
  formatTime?: (epochMs: number) => string;
  /** The board shown while loading. */
  initial?: Board;
  /** Normalizes composed content (default: `parseBoardContent`); stickers then follow their hosts. */
  parseContent?: (raw: unknown) => BoardContent;
  /** The page's measured sizes, so stickers find their hosts as drawn. */
  measures?: () => ElementMeasures | undefined;
}

/** A live board. */
export interface LiveBoardDocument extends LiveStore<Board> {
  content(): BoardContent;
  title(): string;
  /** Replaces the content (title kept). */
  setContent(content: BoardContent): boolean;
  /** Changes the content with a function of the current one. */
  updateContent(updater: (content: BoardContent) => BoardContent): boolean;
  setTitle(title: string): boolean;
  /** Pins a style for the agent's next drawings, or takes the pin off (`false`). Not an undo step. */
  setPinnedStyle(style: DrawingStyle | false): boolean;
  /** Turns snap to grid on or off for everyone. Not an undo step: content set later keeps it. */
  setSnap(on: boolean): boolean;
  /** Whether the stored board holds more items than a board shows ({@link MAX_BOARD_ELEMENTS}); the rest are left out. */
  holdsMore(): boolean;
}

/** Whether `raw` content holds more valid elements than `parsed` kept because of {@link MAX_BOARD_ELEMENTS}. */
export function holdsMoreThanShown(raw: unknown, parsed: BoardContent): boolean {
  if (parsed.elements.length < MAX_BOARD_ELEMENTS) return false;
  const stored = typeof raw === 'object' && raw !== null && Array.isArray((raw as { elements?: unknown }).elements) ? (raw as { elements: unknown[] }).elements : [];
  if (stored.length <= parsed.elements.length) return false;
  const taken = new Set<ElementId>();
  let valid = 0;
  for (const each of stored) {
    const element = normalizeElement(each, taken);
    if (element === undefined) continue;
    taken.add(element.id);
    valid += 1;
    if (valid > parsed.elements.length) return true;
  }
  return false;
}

/** An empty board. */
export const EMPTY_BOARD: Board = { title: '', content: { elements: [] } };

/** `content` pinning `style` (none when `undefined`), or `content` itself when it already does. */
function withPin(content: BoardContent, style: DrawingStyle | false | undefined): BoardContent {
  if (content.pinnedStyle === style) return content;
  const { pinnedStyle: _pinned, ...rest } = content;
  return style === undefined ? rest : { ...rest, pinnedStyle: style };
}

/** `content` with snap to grid set to `snap` (unset when `undefined`), or `content` itself when it already is. */
function withSnap(content: BoardContent, snap: boolean | undefined): BoardContent {
  if (content.snap === snap) return content;
  const { snap: _snap, ...rest } = content;
  return snap === undefined ? rest : { ...rest, snap };
}

/** `content` with `elements`, or `content` itself when they are the same array. */
function withElements(content: BoardContent, elements: readonly BoardElement[]): BoardContent {
  if (elements === content.elements) return content;
  const copy = [...elements];
  const stored = storedStickerOrder.get(elements);
  if (stored) storedStickerOrder.set(copy, stored);
  return { ...content, elements: copy };
}

/**
 * Creates a live board and starts loading it.
 *
 * Stickers sit on hosts: when someone else moves a host, its stickers
 * follow it on load as derived elements (shown moved, stored unmoved), and
 * a writing page stores the followed positions a moment later. Local edits
 * refresh the stickers' host records.
 */
export function createLiveBoardDocument(options: LiveBoardOptions): LiveBoardDocument {
  const parse = options.parseContent ?? parseBoardContent;
  const measures = options.measures ?? (() => undefined);
  const timers = options.timers ?? SYSTEM_TIMERS;
  let more = false;
  let paintDocuments: DocumentMap | undefined;
  let paintTimer: unknown;
  const tidyPaint = (): void => {
    timers.clearTimeout(paintTimer);
    paintTimer = undefined;
    if (paintDocuments === undefined || store.getSnapshot().loadState !== 'live' || !store.canEdit()) return;
    const { changes, strays } = strayPaintChanges(paintDocuments, timers.now());
    if (strays) paintTimer = timers.setTimeout(tidyPaint, STRAY_PAINT_TTL_MS + STICKER_FOLLOW_WRITE_DELAY_MS);
    if (changes.size === 0) return;
    const writes = [...changes].map(([path, change]): SyncWrite => (change === null ? { op: 'delete', path } : { op: 'update', path, patch: change }));
    store.writeNow(writes).catch(() => {});
  };
  const store = createLiveStore<Board>({
    transport: options.transport,
    codec: createBoardLiveCodec(
      (raw) => {
        const parsed = parse(raw);
        more = holdsMoreThanShown(raw, parsed);
        return withElements(parsed, followStickerHosts(parsed.elements, measures()));
      },
      (documents) => {
        paintDocuments = documents;
        if (strayPaintChanges(documents, timers.now()).changes.size === 0) return;
        timers.clearTimeout(paintTimer);
        paintTimer = timers.setTimeout(tidyPaint, STICKER_FOLLOW_WRITE_DELAY_MS * (1 + 2 * timers.random()));
      },
    ),
    initial: options.initial ?? EMPTY_BOARD,
    ...(options.cache !== undefined ? { cache: options.cache } : {}),
    ...(options.readOnly !== undefined ? { readOnly: options.readOnly } : {}),
    ...(options.timers !== undefined ? { timers: options.timers } : {}),
    ...(options.formatTime !== undefined ? { formatTime: options.formatTime } : {}),
  });
  const setContent = (content: BoardContent): boolean => {
    const board = store.value();
    if (content === board.content) return store.canEdit();
    const elements = rebindStickersToHosts(board.content.elements, content.elements, measures());
    const next = withSnap(withPin(withElements(content, elements), board.content.pinnedStyle), board.content.snap);
    // History can restore a section, but it must not rewind the meeting feed.
    return store.commit({ title: board.title, content: board.content.meeting && next.meeting !== board.content.meeting
      ? { ...next, meeting: board.content.meeting } : next });
  };

  // Store the positions of stickers that followed a host someone else moved.
  let settleTimer: unknown;
  let firstRemoteAt: number | undefined;
  const scheduleStickerWrite = (retried = false): void => {
    timers.clearTimeout(settleTimer);
    const delay = STICKER_FOLLOW_WRITE_DELAY_MS * (1 + 2 * timers.random());
    const dueAt = timers.now() + delay;
    settleTimer = timers.setTimeout(() => {
      // The page slept through the delay: wait once more so a waking page does not write stale positions.
      if (!retried && timers.now() - dueAt >= STICKER_FOLLOW_WRITE_DELAY_MS) return scheduleStickerWrite(true);
      firstRemoteAt = undefined;
      if (store.getSnapshot().loadState !== 'live') return;
      const board = store.value();
      const elements = unmarkFollowedStickers(board.content.elements);
      if (elements !== board.content.elements) store.commit({ title: board.title, content: withElements(board.content, elements) });
    }, delay);
  };
  // Only an editable live document can publish a projection. A second editor
  // may have saved it while we were waiting. Always read the latest value.
  let meetingTimer: unknown;
  let lastLayout: BoardContent['meeting'];
  const unsubscribe = store.subscribe((change) => {
    const layout = store.value().content.meeting;
    if (layout && layout !== lastLayout && needsMeetingSave(layout) && store.getSnapshot().loadState === 'live' && store.canEdit()) {
      lastLayout = layout;
      timers.clearTimeout(meetingTimer);
      meetingTimer = timers.setTimeout(() => {
        const board = store.value();
        if (board.content.meeting !== layout || !store.canEdit() || store.getSnapshot().loadState !== 'live') return;
        store.commit({ ...board });
      }, 250 + timers.random() * 500);
    }
    if (!change.remote || !store.canEdit()) return;
    firstRemoteAt ??= timers.now();
    // A steady stream of remote edits must not postpone the write forever.
    if (timers.now() - firstRemoteAt <= 5 * STICKER_FOLLOW_WRITE_DELAY_MS) scheduleStickerWrite();
  });

  return {
    ...store,
    content: () => store.value().content,
    title: () => store.value().title,
    holdsMore: () => more,
    setContent,
    updateContent: (updater) => setContent(updater(store.value().content)),
    setTitle(title) {
      const board = store.value();
      return title === board.title ? store.canEdit() : store.commit({ title, content: board.content });
    },
    setPinnedStyle(style) {
      const board = store.value();
      return style === board.content.pinnedStyle ? store.canEdit() : store.commit({ title: board.title, content: withPin(board.content, style) });
    },
    setSnap(on) {
      const board = store.value();
      return on === board.content.snap ? store.canEdit() : store.commit({ title: board.title, content: withSnap(board.content, on) });
    },
    dispose() {
      unsubscribe();
      timers.clearTimeout(meetingTimer);
      timers.clearTimeout(settleTimer);
      timers.clearTimeout(paintTimer);
      store.dispose();
    },
  };
}
