/**
 * Find in page over the words on the board: the text of notes, shapes,
 * free text, section titles, table cells and image alt text, item by item in reading
 * order. Labels and chrome are left out (screen-reader text, the agent
 * chip, a note's "last edited by", an empty title's hint), and so is an
 * item whose text is being edited.
 *
 * A board with more than one page is searched page by page in the list's
 * order: the open page from what is drawn, the others from their items'
 * text. A match on another page opens that page before it is shown, and
 * the count reads out the page's name.
 *
 * A new query starts from the match nearest the view: the first of an
 * item's matches, by how far its words are outside what shows (a picked
 * item in view first, then reading order); with none on the open page,
 * the first match on a later page.
 *
 * Revealing a match first brings its item into the middle of the view
 * when it is not all in view, and marks it as the current match (a shape
 * whose text is cut opens for it), then, two frames later, moves the view
 * by the least amount that shows the match itself clear of the chrome and
 * of the find bar. A match whose words stand too small on screen to see
 * gets a ring round its item, kept up to date as the zoom changes.
 */

import { uiText } from '../i18n/locale.ts';
import { boardFitsStorage, boardPages, type BoardElement, orderElementsForReading, pageElements, type ElementId } from '@openartifactsai/whiteboard-core';
import { screenToBoard } from '../lib/camera.ts';
import { elementDomId } from '../elements/item.tsx';
import { centreElementsIfHidden, revealBox } from '../services/navigation.ts';
import { canEditBoard } from '../services/actions.ts';
import { openPage, recordAcrossPages } from '../services/pages.ts';
import { changeWholeBoard, useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { currentMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import type { FindAdapter, FindMatch } from './find-controller.ts';
import { FIND_BAR_ATTR, clearFindHighlights, findTextRanges, nextFrame, paintFindHighlights, rangeRect, rectsOverlap } from './find-dom.ts';
import { mergeReplacement, planReplacement, type SearchHit, type TextChange } from './replace.ts';
import { countInWords, elementWords } from './page-words.ts';

/** The parts of an item that hold its words. */
export const FIND_WORDS_SELECTOR = '.wb-note-paper, .wb-shape-text, .wb-el.wb-text, .wb-container-title-text, .wb-table td, .wb-table th, .wb-sketch-word, .wb-alt, .wb-arrow-label:not(.wb-arrow-label-under)';
/** Parts inside them that are not its words. */
export const FIND_SKIP_SELECTOR = '.wb-sr, .sr-only, [aria-hidden="true"]:not(.wb-alt), [contenteditable]:not([contenteditable="false"]), .wb-note-author, .wb-container-hint, [data-wb-chrome]';
export { FIND_BAR_ATTR } from './find-dom.ts';
/** Room kept between the find bar and a match revealed under it, px. */
const BAR_GAP_PX = 8;
/** The attribute on the item that holds the current match (a cut shape opens for it while the find bar has focus). */
export const FIND_HIT_ATTR = 'data-wb-found';
/** The attribute on the item of a current match too small to see, ringed. */
export const FIND_RING_ATTR = 'data-wb-find-ring';
/** Words shorter than this on screen, px, are too small to see. */
const SMALL_WORDS_PX = 9;
/** The height taken for words that have no box, board units. */
const WORDS_HEIGHT_FALLBACK = 16;
/** The ring's width and its gap from the item, on screen, px. */
const RING_PX = 3;

/** Moves the current-match mark to `node` (or takes it away). */
function markFound(node: Element | null): void {
  for (const marked of document.querySelectorAll(`[${FIND_HIT_ATTR}]`)) if (marked !== node) marked.removeAttribute(FIND_HIT_ATTR);
  node?.setAttribute(FIND_HIT_ATTR, '');
}

const skipNonWords = (element: Element): boolean => element.matches(FIND_SKIP_SELECTOR);

/** The ranges of a query in one item's words. */
export function findWordRanges(item: Element, query: string, matchCase = false): AbstractRange[] {
  const holders = item.matches(FIND_WORDS_SELECTOR) ? [item] : [...item.querySelectorAll(FIND_WORDS_SELECTOR)];
  return holders.flatMap((holder) => findTextRanges(holder, query, { skip: skipNonWords, matchCase }));
}

/** An item's view, unless its text is being edited. */
function itemNode(id: ElementId): Element | null {
  const editing = useSelection.getState().editing;
  if (editing !== null && editing.id === id) return null;
  return document.getElementById(elementDomId(id));
}

/** The board's surface (the find bar and chrome are measured against it). */
function surfaceNode(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.wb-surface');
}

/** The part of the view not under the chrome, in client pixels. */
function clearView(): DOMRect | null {
  const surface = surfaceNode()?.getBoundingClientRect();
  if (!surface) return null;
  const { insets } = useCamera.getState();
  return new DOMRect(surface.left + insets.left, surface.top + insets.top, Math.max(0, surface.width - insets.left - insets.right), Math.max(0, surface.height - insets.top - insets.bottom));
}

/** How far a rectangle's center is outside another, px (0 inside it). */
function centerOutside(rect: DOMRect, view: DOMRect): number {
  const past = (value: number, low: number, high: number): number => (value < low ? low - value : value > high ? value - high : 0);
  return Math.hypot(past(rect.left + rect.width / 2, view.left, view.right), past(rect.top + rect.height / 2, view.top, view.bottom));
}

/** The part of an item that holds its words (the item itself when none does). */
function wordsOf(item: Element): Element {
  return item.matches(FIND_WORDS_SELECTOR) ? item : (item.querySelector(FIND_WORDS_SELECTOR) ?? item);
}

/**
 * Rings the item of a current match whose words are too small on screen
 * to see, and keeps it right as the zoom changes (measured a frame after,
 * once the view has caught up); `ring(null)` takes it away.
 */
function createSmallMatchRing(): (target: { node: HTMLElement; range: AbstractRange } | null) => void {
  let target: { node: HTMLElement; range: AbstractRange } | null = null;
  let stopWatching: (() => void) | undefined;
  let measuring = false;
  const unring = (node: Element): void => {
    node.removeAttribute(FIND_RING_ATTR);
    if (node instanceof HTMLElement) node.style.removeProperty('--wb-find-ring');
  };
  const place = (): void => {
    for (const ringed of document.querySelectorAll(`[${FIND_RING_ATTR}]`)) if (ringed !== target?.node) unring(ringed);
    if (target === null) return;
    const { zoom } = useCamera.getState().camera;
    const height = rangeRect(target.range)?.height ?? WORDS_HEIGHT_FALLBACK * zoom;
    if (height >= SMALL_WORDS_PX) return unring(target.node);
    target.node.setAttribute(FIND_RING_ATTR, '');
    target.node.style.setProperty('--wb-find-ring', `${RING_PX / zoom}px`);
  };
  const measureSoon = (): void => {
    if (measuring) return;
    measuring = true;
    requestAnimationFrame(() => {
      measuring = false;
      place();
    });
  };
  return (next) => {
    target = next;
    stopWatching?.();
    stopWatching = target === null ? undefined : useCamera.subscribe((state, previous) => state.camera.zoom !== previous.camera.zoom && measureSoon());
    place();
  };
}

/** Moves the view by the least amount that shows a client rectangle. */
function showClientRect(rect: DOMRect): void {
  const surface = surfaceNode()?.getBoundingClientRect();
  if (!surface) return;
  const { camera } = useCamera.getState();
  const corner = screenToBoard(camera, { x: rect.left - surface.left, y: rect.top - surface.top });
  revealBox({ x: corner.x, y: corner.y, w: rect.width / camera.zoom, h: rect.height / camera.zoom });
}

/** Creates the board's find adapter. `subscribe` hears when the searched words may have changed. */
export function createBoardFindAdapter(subscribe: (listener: () => void) => () => void): FindAdapter {
  let query = '';
  let matchCase = false;
  const hits = new Map<ElementId, SearchHit>();
  const ring = createSmallMatchRing();
  const rangesFor = (id: ElementId): AbstractRange[] => {
    const node = itemNode(id);
    return node ? findWordRanges(node, query, matchCase) : [];
  };
  return {
    search(text, _signal, filters) {
      hits.clear();
      matchCase = filters?.matchCase ?? false;
      query = text;
      if (text === '') return [];
      const { board, whole, page: open } = useBoard.getState();
      const pages = boardPages(whole.content);
      const matches: FindMatch[] = [];
      const add = (snapshot: BoardElement, count: number, page: string | undefined): void => {
        const id = snapshot.id;
        if (count > 0) hits.set(id, { snapshot, count });
        for (let nth = 0; nth < count; nth++) matches.push({ key: `${id}|${nth}`, id, nth, ...(page !== undefined ? { page } : {}) });
      };
      for (const listed of pages.length > 1 ? pages : [undefined]) {
        if (listed === undefined || listed.id === open) {
          for (const element of orderElementsForReading(board.content.elements, currentMeasures())) {
            const node = itemNode(element.id);
            if (node) add(element, findWordRanges(node, text, matchCase).length, listed?.id);
          }
          continue;
        }
        if (filters?.currentPage) continue;
        for (const element of orderElementsForReading(pageElements(whole.content, listed.id))) add(element, countInWords(elementWords(element), text, matchCase), listed.id);
      }
      return matches;
    },
    replace(matches, insertion) {
      if (!canEditBoard()) return { changed: 0, skipped: matches.length };
      const chosen = new Map<ElementId, Set<number>>();
      for (const { id, nth } of matches) {
        if (!chosen.has(id)) chosen.set(id, new Set());
        chosen.get(id)!.add(nth);
      }
      const edits = new Map<ElementId, TextChange>();
      for (const [id, indices] of chosen) {
        const hit = hits.get(id);
        const edit = hit && planReplacement(hit, indices, query, insertion, matchCase);
        if (edit) edits.set(id, edit);
      }
      const apply = (undo: boolean): number => {
        const written = new Set<ElementId>();
        let count = 0;
        const saved = changeWholeBoard((board) => {
          const elements = board.content.elements.map((element) => {
            const edit = edits.get(element.id);
            if (!edit || useSelection.getState().editing?.id === element.id) return element;
            const updated = mergeReplacement(element, edit, undo);
            if (updated !== element) {
              written.add(element.id);
              count += edit.count;
            }
            return updated;
          });
          if (!count) return board;
          const result = { ...board, content: { ...board.content, elements } };
          return boardFitsStorage(result) ? result : board;
        }, { history: false });
        for (const id of edits.keys()) if (!saved || !written.has(id)) edits.delete(id);
        return saved ? count : 0;
      };
      const changed = apply(false);
      if (changed) recordAcrossPages({ label: uiText('replace text'), do: () => { apply(false); }, undo: () => { apply(true); } });
      return { changed, skipped: matches.length - changed };
    },
    startAt(found) {
      const view = clearView();
      const { page: open, whole } = useBoard.getState();
      const picked = new Set(useSelection.getState().ids);
      let best = -1;
      let bestScore = Number.POSITIVE_INFINITY;
      if (view !== null) {
        found.forEach((match, at) => {
          if (match.nth !== 0 || (match.page !== undefined && match.page !== open)) return;
          const node = itemNode(match.id);
          if (!node) return;
          const score = centerOutside(wordsOf(node).getBoundingClientRect(), view) || (picked.has(match.id) ? -1 : 0);
          if (score < bestScore) [best, bestScore] = [at, score];
        });
      }
      if (best !== -1) return best;
      const pages = boardPages(whole.content);
      const later = new Set(pages.slice(pages.findIndex((listed) => listed.id === open) + 1).map((listed) => listed.id));
      return found.findIndex((match) => match.page !== undefined && later.has(match.page));
    },
    describe: (match) => (match.page === undefined ? undefined : boardPages(useBoard.getState().whole.content).find((listed) => listed.id === match.page)?.name),
    async reveal(match, signal) {
      if (match.page !== undefined && match.page !== useBoard.getState().page) {
        if (!boardPages(useBoard.getState().whole.content).some((listed) => listed.id === match.page) || !openPage(match.page)) return false;
        await nextFrame();
        if (signal.aborted) return undefined;
      }
      const element = useBoard.getState().byId.get(match.id);
      if (!element) return false;
      centreElementsIfHidden([element]);
      await nextFrame();
      await nextFrame();
      if (signal.aborted) return undefined;
      const node = itemNode(match.id);
      markFound(node);
      const range = rangesFor(match.id)[match.nth];
      if (range === undefined) return false;
      ring(node instanceof HTMLElement ? { node, range } : null);
      for (let attempt = 0; attempt < 2; attempt++) {
        const rect = rangeRect(range);
        const view = clearView();
        if (rect === null || view === null) return undefined;
        const bar = document.querySelector(`[${FIND_BAR_ATTR}]`)?.getBoundingClientRect() ?? null;
        const outside = rect.left < view.left || rect.right > view.right || rect.top < view.top || rect.bottom > view.bottom;
        if (!outside && (bar === null || !rectsOverlap(rect, bar))) return undefined;
        const underBar = bar !== null && rect.right > bar.left && rect.left < bar.right ? Math.max(0, bar.bottom + BAR_GAP_PX - view.top) : 0;
        showClientRect(new DOMRect(rect.left, rect.top - underBar, rect.width, rect.height + underBar));
        await nextFrame();
        if (signal.aborted) return undefined;
      }
      return undefined;
    },
    paint(matches, current) {
      if (matches[current] === undefined) {
        markFound(null);
        ring(null);
      }
      const ranges: AbstractRange[] = [];
      let currentRange: AbstractRange | null = null;
      const cache = new Map<ElementId, AbstractRange[]>();
      matches.forEach((match, index) => {
        let found = cache.get(match.id);
        if (found === undefined) cache.set(match.id, (found = rangesFor(match.id)));
        const range = found[match.nth];
        if (range === undefined) return;
        ranges.push(range);
        if (index === current) currentRange = range;
      });
      paintFindHighlights(ranges, currentRange);
    },
    clear() {
      query = '';
      hits.clear();
      markFound(null);
      ring(null);
      clearFindHighlights();
    },
    subscribe,
  };
}
