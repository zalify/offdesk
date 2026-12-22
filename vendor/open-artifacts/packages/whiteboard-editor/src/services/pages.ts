/**
 * Pages of the board: opening one, and adding, renaming, duplicating,
 * moving and deleting pages. Each change of the page list is one undo step; deleting a
 * page also deletes what is on it, and undoing brings both back.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import {
  COORDINATE_LIMIT,
  FIRST_PAGE_ID,
  MAX_PAGE_NAME_CHARS,
  MAX_PAGES,
  applyBoardDiff,
  arrowBoundsBox,
  arrowEndIds,
  elementBounds,
  elementsBounds,
  moveElements,
  pageAnchorId,
  pageOf,
  boardPages,
  cleanPageName,
  createPageId,
  diffBoardContents,
  duplicateSelection,
  isElementLocked,
  pageContent,
  dropPlace,
  placePage,
  placementRectsOverlap,
  sliceChars,
  withChangedPages,
  wouldExceedElementLimit,
  withPageContent,
  type BoardContent,
  type BoardElement,
  type BoardPage,
  type Box,
  type ElementId,
  type HistoryStep,
  type ListedPage,
  type PageId,
  type PagePlace,
  type PlacedPage,
} from '@openartifactsai/whiteboard-core';
import type { Camera } from '../lib/camera.ts';
import { changeWholeBoard, onLocalChange, onOpenPageGone, setOpenPage, useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { canEditBoard, viewerAuthor } from './actions.ts';
import { BOARD_FULL_MESSAGE, announce, refuse } from './announce.ts';
import { currentMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import { notify } from './announce.ts';
import { fitOpenPage, revealElements } from './navigation.ts';

/** What the page list and its menus say. */
export const PAGE_MESSAGES = {
  list: uiText('Pages'),
  tipEdit: uiText('Pages: switch, add, rename, or delete a page'),
  tipView: uiText('Pages: switch pages'),
  add: uiText('New page'),
  rename: uiText('Rename page'),
  duplicate: uiText('Duplicate page'),
  duplicated: (name: string): string => uiFormat`Page \u201c${name}\u201d duplicated`,
  name: uiText('Page name'),
  addUnder: uiText('Add subpage'),
  addUnderNamed: (name: string): string => uiFormat`Add subpage to \u201c${name}\u201d`,
  addCard: uiText('Add card to current page'),
  copyLink: uiText('Copy link to page'),
  move: uiText('Move'),
  moveUp: uiText('Move up'),
  moveDown: uiText('Move down'),
  moveIn: uiText('Move into the page above'),
  onThis: uiText('Within this page\u2026'),
  toNew: uiText('To a new page'),
  to: (name: string): string => uiFormat`To \u201c${name}\u201d`,
  sent: (count: number, name: string): string => (count === 1 ? uiFormat`Moved 1 item to \u201c${name}\u201d.` : uiFormat`Moved ${count.toLocaleString('en-US')} items to \u201c${name}\u201d.`),
  sentHiding: (count: number, name: string): string =>
    count === 1
      ? uiFormat`Moved 1 item to \u201c${name}\u201d. Arrows that connect it to the other page are hidden.`
      : uiFormat`Moved ${count.toLocaleString('en-US')} items to \u201c${name}\u201d. Arrows that connect them to the other page are hidden.`,
  moveOut: uiText('Move out one level'),
  movedUp: uiText('Page moved up'),
  movedDown: uiText('Page moved down'),
  moved: (name: string): string => uiFormat`Moved \u201c${name}\u201d`,
  movedTo: (name: string, parent: string | undefined): string => (parent === undefined ? uiFormat`Moved \u201c${name}\u201d to the top level` : uiFormat`Moved \u201c${name}\u201d under \u201c${parent}\u201d`),
  folded: (shut: boolean): string => (shut ? uiText('Subpages hidden') : uiText('Subpages shown')),
  fold: (name: string, open: boolean): string => (open ? uiFormat`Hide subpages of \u201c${name}\u201d` : uiFormat`Show subpages of \u201c${name}\u201d`),
  under: (name: string): string => uiFormat`Subpage of \u201c${name}\u201d`,
  remove: uiText('Delete page'),
  last: uiText('A board needs at least one page.'),
  locked: uiText('Unlock the locked items on this page first.'),
  full: uiFormat`This board is at its page limit (${MAX_PAGES}).`,
  filled: uiText('The page stays, because someone has added to it.'),
  confirmRemove: uiText('Delete page'),
  button: (page: string, count: number): string => (count === 1 ? uiFormat`Pages, ${page}` : uiFormat`${count.toLocaleString('en-US')} pages, ${page}`),
  actions: (name: string): string => uiFormat`Page \u201c${name}\u201d actions`,
  shown: (name: string): string => uiFormat`Page \u201c${name}\u201d`,
  agentOn: (name: string): string => uiFormat`The agent\u2019s changes are on \u201c${name}\u201d`,
  deleted: (name: string): string => uiFormat`Page \u201c${name}\u201d deleted`,
  deletedAbove: (name: string, count: number, parent: string | undefined): string =>
    parent === undefined
      ? count === 1
        ? uiFormat`Page \u201c${name}\u201d deleted. Its subpage is now at the top level.`
        : uiFormat`Page \u201c${name}\u201d deleted. Its ${count.toLocaleString('en-US')} subpages are now at the top level.`
      : count === 1
        ? uiFormat`Page \u201c${name}\u201d deleted. Its subpage is now under \u201c${parent}\u201d.`
        : uiFormat`Page \u201c${name}\u201d deleted. Its ${count.toLocaleString('en-US')} subpages are now under \u201c${parent}\u201d.`,
  removeTitle: (name: string): string => uiFormat`Delete page \u201c${name}\u201d?`,
  removeMessage: (items: number, keys: string, subpages = false): string =>
    (items === 1
      ? uiFormat`Its one item will be deleted too. Undo (${keys}) brings it back until the board reloads.`
      : uiFormat`Its ${items.toLocaleString('en-US')} items will be deleted too. Undo (${keys}) brings them back until the board reloads.`) +
    (subpages ? uiText(' Its subpages stay and move up a level.') : ''),
  stepIsOn: (direction: 'undo' | 'redo', page: string): string =>
    direction === 'undo' ? uiFormat`The change to undo is on \u201c${page}\u201d. Undo again to take it back.` : uiFormat`The change to redo is on \u201c${page}\u201d. Redo again to apply it.`,
  deletedByOther: (name: string): string => uiFormat`Someone deleted \u201c${name}\u201d.`,
  big: uiText('This page is getting big. Ask the agent to move work into a new page to keep things quick.'),
  region: (page: string, count: number): string => (count === 1 ? uiFormat`Whiteboard, ${page}, ${count.toLocaleString('en-US')} item` : uiFormat`Whiteboard, ${page}, ${count.toLocaleString('en-US')} items`),
  mention: uiText('Mention a page'),
  listClosed: uiText('Page suggestions closed'),
  noPage: uiText('No other pages match'),
  linked: (name: string): string => uiFormat`Link to page \u201c${name}\u201d added`,
  // These name the key Enter on every platform, unlike the item hints, which say Return on a Mac.
  offered: (name: string, count: number): string =>
    count === 1 ? uiFormat`Mention \u201c${name}\u201d: press Enter.` : uiFormat`Mention \u201c${name}\u201d: press Enter. ${count.toLocaleString('en-US')} pages match.`,
  offeredFirst: (name: string, count: number, look: string): string =>
    count === 1
      ? uiFormat`Mention \u201c${name}\u201d: press Enter. Show as ${look}. Left and Right arrows change it.`
      : uiFormat`Mention \u201c${name}\u201d: press Enter. ${count.toLocaleString('en-US')} pages match. Show as ${look}. Left and Right arrows change it.`,
  showAs: uiText('Show as'),
  showingAs: (look: string): string => uiFormat`Show as ${look}`,
  look: { link: uiText('Link'), mention: uiText('Mention'), card: uiText('Card') },
} as const;

/** Why a page cannot be deleted now. */
export type PageStays = 'last' | 'locked';

/** Where page steps are recorded (wired by the sync service). */
export interface PageHistory {
  seed(step: HistoryStep): void;
  /** Replaces what the running step announces (`null`: nothing). */
  stepSays(words: string | null): void;
}

let pageHistory: PageHistory | null = null;

/** Edits spanning pages share the undo stack used by page operations. */
export function recordAcrossPages(step: HistoryStep): void {
  pageHistory?.seed(step);
}

/** Connects page steps to the board's history (`null` to disconnect). */
export function setPageHistory(next: PageHistory | null): void {
  pageHistory = next;
}

/** The pages as listed, in tree order. */
export function listedPages(content: BoardContent = useBoard.getState().whole.content): ListedPage[] {
  return boardPages(content);
}

function listedPage(id: PageId, content: BoardContent = useBoard.getState().whole.content): ListedPage | undefined {
  return listedPages(content).find((page) => page.id === id);
}

/** Pages that show in the list without a stored entry (the first page, pages only elements name). */
function unstoredPages(content: BoardContent): BoardPage[] {
  return listedPages(content)
    .filter((page) => !(content.pages ?? []).some((stored) => stored.id === page.id))
    .map(({ under: _under, depth: _depth, ...page }) => page);
}

/** Writes changed page entries (and any page shown but not stored yet). */
function writePages(changed: (content: BoardContent) => readonly BoardPage[]): void {
  changeWholeBoard(
    (whole) => {
      const updates = changed(whole.content);
      if (updates.length === 0) return whole;
      const ids = new Set(updates.map((page) => page.id));
      const pages = withChangedPages(whole.content.pages, [...unstoredPages(whole.content).filter((page) => !ids.has(page.id)), ...updates]);
      return { ...whole, content: { ...whole.content, pages } };
    },
    { history: false },
  );
}

/** One page's content, read and written as the page sees it. */
function pageDocument(page: PageId): { content(): BoardContent; setContent(view: BoardContent): void } {
  return {
    content: () => pageContent(useBoard.getState().whole.content, page),
    setContent(view) {
      changeWholeBoard((whole) => ({ ...whole, content: withPageContent(whole.content, page, pageContent(whole.content, page), view) }), { history: false });
    },
  };
}

/** How many items are on a page. */
export function pageItemCount(page: PageId, content: BoardContent = useBoard.getState().whole.content): number {
  return pageContent(content, page).elements.length;
}

/** Why a page has to stay, if it does. */
export function pageStays(page: PageId, content: BoardContent = useBoard.getState().whole.content): PageStays | undefined {
  if (listedPages(content).length < 2) return 'last';
  return pageContent(content, page).elements.some(isElementLocked) ? 'locked' : undefined;
}

/** Where the view was on each page left this session. */
const cameras = new Map<PageId, Camera>();

function showPageView(page: PageId): void {
  const saved = cameras.get(page);
  if (saved !== undefined) useCamera.getState().setCamera(saved);
  else fitOpenPage();
}

/**
 * Opens a page here: the view goes back to where it was on that page, or
 * fits what is on it the first time. Returns whether another page opened.
 */
export function switchPage(page: PageId): boolean {
  const before = useBoard.getState().page;
  const camera = useCamera.getState().camera;
  setOpenPage(page);
  const open = useBoard.getState().page;
  if (open === before) return false;
  cameras.set(before, camera);
  showPageView(open);
  return true;
}

/** Opens a page here and says which. Returns whether another page opened. */
export function openPage(page: PageId): boolean {
  if (!switchPage(page)) return false;
  const listed = listedPage(useBoard.getState().page);
  if (listed) announce(PAGE_MESSAGES.shown(listed.name));
  return true;
}

function atPageLimit(content: BoardContent): boolean {
  return listedPages(content).length >= MAX_PAGES;
}

/** The next free "Page N" name. */
function nextPageName(pages: readonly ListedPage[]): string {
  let n = pages.length + 1;
  while (pages.some((page) => page.name === `Page ${n}`)) n += 1;
  return `Page ${n}`;
}

/** Adds a page after the others (or a subpage, last under `under`) and opens it; returns its id. */
export function addPage(under?: PageId): PageId | undefined {
  if (!canEditBoard()) return undefined;
  const content = useBoard.getState().whole.content;
  if (atPageLimit(content)) {
    refuse(PAGE_MESSAGES.full);
    return undefined;
  }
  const listed = listedPages(content);
  if (under !== undefined && !listed.some((each) => each.id === under)) return undefined;
  const page: BoardPage = {
    id: createPageId([...listed.map((each) => each.id), ...(content.pages ?? []).map((each) => each.id)]),
    name: nextPageName(listed),
    at: Math.max(...listed.map((each) => each.at), ...(content.pages ?? []).map((each) => each.at)) + 1,
    ...(under === undefined ? {} : { parent: under }),
  };
  writePages(() => [page]);
  openPage(page.id);
  pageHistory?.seed({
    label: uiText('add page'),
    do() {
      writePages((now) => {
        const { gone: _gone, ...entry } = (now.pages ?? []).find((each) => each.id === page.id) ?? page;
        return [entry];
      });
      openPage(page.id);
    },
    undo() {
      const now = useBoard.getState().whole.content;
      const why = pageItemCount(page.id, now) > 0 ? 'filled' : pageStays(page.id, now);
      if (why === undefined) return markGone(page.id);
      pageHistory?.stepSays(null);
      refuse(PAGE_MESSAGES[why]);
    },
    canDo: () => {
      const now = useBoard.getState().whole.content;
      return listedPage(page.id, now) !== undefined || !atPageLimit(now) || refuse(PAGE_MESSAGES.full);
    },
  });
  return page.id;
}

function markGone(page: PageId): void {
  writePages((content) => {
    const shown = listedPage(page, content);
    const stored = (content.pages ?? []).find((each) => each.id === page);
    const entry = stored ?? (shown ? { id: shown.id, name: shown.name, at: shown.at, ...(shown.parent !== undefined ? { parent: shown.parent } : {}) } : undefined);
    return entry === undefined ? [] : [{ ...entry, gone: true }];
  });
}

/** Renames a page; `false` when the name is empty or the same. */
export function renamePage(page: PageId, name: string): boolean {
  if (!canEditBoard()) return false;
  const listed = listedPage(page);
  const clean = cleanPageName(name);
  if (listed === undefined || clean === '' || clean === listed.name) return false;
  const named = (value: string) => () =>
    writePages((content) => {
      const shown = listedPage(page, content);
      if (shown === undefined) return [];
      const { under: _under, depth: _depth, ...entry } = shown;
      return [{ ...entry, name: value }];
    });
  named(clean)();
  pageHistory?.seed({ label: uiText('rename page'), do: named(clean), undo: named(listed.name) });
  return true;
}

/** Characters a copy's name keeps free for " copy" and its number. */
const COPY_NAME_ROOM = 10;
/** What may follow " copy" at the end of a copy's name: a number. */
const COPY_NUMBER = /^ [0-9]{1,9}$/;

/** `name` without a copy's ending (" copy", or " copy" and a number). */
function withoutCopyEnding(name: string): string {
  const at = name.lastIndexOf(' copy');
  if (at < 0) return name;
  const rest = name.slice(at + ' copy'.length);
  return rest === '' || COPY_NUMBER.test(rest) ? name.slice(0, at) : name;
}

/** The name of a copy of the page named `name`: " copy" in place of any copy ending, numbered from 2 when taken. */
export function copiedPageName(name: string, taken: readonly string[]): string {
  const base = `${sliceChars(withoutCopyEnding(name), MAX_PAGE_NAME_CHARS - COPY_NAME_ROOM)} copy`;
  let copy = base;
  for (let n = 2; taken.includes(copy); n += 1) copy = `${base} ${n}`;
  return copy;
}

/** An element as a page copy takes it: unlocked, keeping its groups. */
function unlockedCopy(element: BoardElement): BoardElement {
  if (!isElementLocked(element)) return element;
  const { locked: _locked, ...rest } = element;
  return rest as BoardElement;
}

/**
 * Copies a page into a new page right after it, under the same page, and
 * opens the copy: what is on it comes along unlocked, with arrows, groups
 * and stickers following their copies; comments and subpages stay. One undo
 * step, which keeps the copy when someone has added to it.
 */
export function duplicatePage(page: PageId): boolean {
  if (!canEditBoard()) return false;
  const whole = useBoard.getState().whole.content;
  const listed = listedPages(whole);
  const source = listed.find((each) => each.id === page);
  if (source === undefined) return false;
  if (atPageLimit(whole)) return refuse(PAGE_MESSAGES.full);
  const originals = pageContent(whole, page).elements.map(unlockedCopy);
  if (wouldExceedElementLimit(whole, originals.length)) return refuse(BOARD_FULL_MESSAGE);
  const measures = page === useBoard.getState().page ? currentMeasures() : undefined;
  const copied = duplicateSelection({ elements: originals }, new Set(originals.map((element) => element.id)), 0, viewerAuthor().id, measures);
  const copyIds = new Set(copied.newIds);
  let copies = copied.content.elements.filter((element) => copyIds.has(element.id));
  const fresh: ListedPage = {
    id: createPageId([...listed.map((each) => each.id), ...(whole.pages ?? []).map((each) => each.id)]),
    name: copiedPageName(source.name, listed.map((each) => each.name)),
    at: source.at,
    depth: source.depth,
    ...(source.under === undefined ? {} : { parent: source.under, under: source.under }),
  };
  const siblings = listed.filter((each) => each.under === source.under);
  const next = siblings[siblings.indexOf(source) + 1];
  const placed = placePage([...listed, fresh], fresh.id, { ...(source.under === undefined ? {} : { under: source.under }), ...(next === undefined ? {} : { before: next.id }) });
  const writePlaces = (): void =>
    writePages((content) =>
      placed.flatMap(({ id, at, parent }): BoardPage[] => {
        const name = id === fresh.id ? fresh.name : listedPage(id, content)?.name;
        return name === undefined ? [] : [{ id, name, at, ...(parent === undefined ? {} : { parent }) }];
      }),
    );
  const doc = pageDocument(fresh.id);
  const fill = (): void => {
    const view = doc.content();
    const present = new Set(useBoard.getState().whole.content.elements.map((element) => element.id));
    doc.setContent({ ...view, elements: [...view.elements, ...copies.filter((element) => !present.has(element.id))] });
  };
  writePlaces();
  fill();
  switchPage(fresh.id);
  pageHistory?.seed({
    label: uiText('duplicate page'),
    do() {
      writePlaces();
      fill();
      openPage(fresh.id);
    },
    undo() {
      const now = useBoard.getState().whole.content;
      const on = pageContent(now, fresh.id).elements;
      const why = on.some((element) => !copyIds.has(element.id)) ? 'filled' : pageStays(fresh.id, now);
      if (why !== undefined) {
        pageHistory?.stepSays(null);
        refuse(PAGE_MESSAGES[why]);
        return;
      }
      copies = on;
      doc.setContent({ ...doc.content(), elements: [] });
      markGone(fresh.id);
    },
    canDo: () => {
      const now = useBoard.getState().whole.content;
      if (listedPage(fresh.id, now) === undefined && atPageLimit(now)) return refuse(PAGE_MESSAGES.full);
      const present = new Set(now.elements.map((element) => element.id));
      return !wouldExceedElementLimit(now, copies.filter((element) => !present.has(element.id)).length) || refuse(BOARD_FULL_MESSAGE);
    },
  });
  announce(PAGE_MESSAGES.duplicated(source.name));
  return true;
}

/** Where the page menu can move a page: up or down among its siblings, into the page above it, or out one level. */
export interface PageMoves {
  up?: PagePlace;
  down?: PagePlace;
  into?: PagePlace;
  out?: PagePlace;
}

/** The moves the page menu offers for a page. */
export function pageMoves(page: PageId, pages: readonly ListedPage[] = listedPages()): PageMoves {
  const listed = pages.find((each) => each.id === page);
  if (listed === undefined) return {};
  const siblings = pages.filter((each) => each.under === listed.under);
  const index = siblings.indexOf(listed);
  const [above, below] = [siblings[index - 1], siblings[index + 1]];
  const here = (before: PageId | undefined): PagePlace => ({ ...(listed.under === undefined ? {} : { under: listed.under }), ...(before === undefined ? {} : { before }) });
  const parent = listed.under;
  return {
    ...(above === undefined ? {} : { up: here(above.id) }),
    ...(below === undefined ? {} : { down: here(siblings[index + 2]?.id) }),
    ...(above === undefined ? {} : { into: { under: above.id } }),
    ...(parent === undefined ? {} : { out: dropPlace(pages, parent, 'after', new Set([parent])) }),
  };
}

/**
 * Moves a page to a place in the list (under another page, before one of
 * its pages) as one undo step, and says so: `says` when given, else where it went.
 */
export function movePageTo(page: PageId, place: PagePlace, says?: string): boolean {
  if (!canEditBoard()) return false;
  const pages = listedPages();
  const listed = pages.find((each) => each.id === page);
  if (listed === undefined) return false;
  const placed = placePage(pages, page, place);
  if (placed.length === 0) return false;
  const unchanged = placed.every(({ id, at, parent }) => {
    const now = pages.find((each) => each.id === id);
    return now !== undefined && now.at === at && now.under === parent;
  });
  if (unchanged) return false;
  const before: PlacedPage[] = placed.map(({ id }) => {
    const now = pages.find((each) => each.id === id)!;
    return { id, at: now.at, ...(now.parent === undefined ? {} : { parent: now.parent }) };
  });
  const writePlaces = (entries: readonly PlacedPage[]) => () =>
    writePages((content) =>
      entries.flatMap(({ id, at, parent }) => {
        const shown = listedPage(id, content);
        if (shown === undefined) return [];
        const { under: _under, depth: _depth, parent: _parent, ...entry } = shown;
        return [{ ...entry, at, ...(parent === undefined ? {} : { parent }) }];
      }),
    );
  writePlaces(placed)();
  pageHistory?.seed({ label: uiText('move page'), do: writePlaces(placed), undo: writePlaces(before) });
  const parentName = place.under === undefined ? undefined : pages.find((each) => each.id === place.under)?.name;
  announce(says ?? (place.under === listed.under ? PAGE_MESSAGES.moved(listed.name) : PAGE_MESSAGES.movedTo(listed.name, parentName)));
  return true;
}

/** Moves a page up or down among its siblings. */
export function movePage(page: PageId, direction: 'up' | 'down'): boolean {
  const place = pageMoves(page)[direction];
  return place !== undefined && movePageTo(page, place, direction === 'up' ? PAGE_MESSAGES.movedUp : PAGE_MESSAGES.movedDown);
}

/** Deletes a page and what is on it; the open page moves to a neighbour first. */
export function deletePage(page: PageId): boolean {
  if (!canEditBoard()) return false;
  const listed = listedPage(page);
  if (listed === undefined) return false;
  const why = pageStays(page);
  if (why !== undefined) return refuse(PAGE_MESSAGES[why]);
  const before = listedPages();
  const subpages = before.filter((each) => each.under === page).length;
  const aboveName = listed.under === undefined ? undefined : before.find((each) => each.id === listed.under)?.name;
  if (useBoard.getState().page === page) {
    const pages = listedPages();
    const at = pages.findIndex((each) => each.id === page);
    const neighbour = pages[at - 1] ?? pages[at + 1];
    if (neighbour !== undefined) switchPage(neighbour.id);
  }
  const doc = pageDocument(page);
  const diff = diffBoardContents(doc.content(), { elements: [] });
  const remove = (): void => {
    if (diff !== null) doc.setContent(applyBoardDiff(doc.content(), diff, 'forward'));
    markGone(page);
  };
  remove();
  pageHistory?.seed({
    label: uiText('delete page'),
    do: remove,
    undo() {
      writePages((content) => {
        const stored = (content.pages ?? []).find((each) => each.id === page);
        const { under: _under, depth: _depth, ...entry } = listed;
        return [stored !== undefined ? { ...stored, gone: false } : entry];
      });
      if (diff !== null) doc.setContent(applyBoardDiff(doc.content(), diff, 'back'));
      openPage(page);
    },
    canUndo: () => {
      const now = useBoard.getState().whole.content;
      return listedPage(page, now) !== undefined || !atPageLimit(now) || refuse(PAGE_MESSAGES.full);
    },
    canDo: () => {
      const now = useBoard.getState().whole.content;
      const stays = listedPage(page, now) === undefined ? undefined : pageStays(page, now);
      return stays === undefined || refuse(PAGE_MESSAGES[stays]);
    },
  });
  announce(subpages === 0 ? PAGE_MESSAGES.deleted(listed.name) : PAGE_MESSAGES.deletedAbove(listed.name, subpages, aboveName));
  return true;
}

/** Room left between what is on a page and items moved onto it that would cover it. */
const SEND_GAP = 160;

/** Whether two boxes cover some of the same ground. */
const overlap = (a: Box, b: Box): boolean => placementRectsOverlap(a, b, 0);

/** What was moved to another page: the page, and how many arrows to items left behind are now hidden. */
export interface SentItems {
  page: PageId;
  name: string;
  hidden: number;
}

/**
 * Moves the selected items (with the arrows and stickers that go with them)
 * from the open page to another page, or to a new page when `target` is not
 * given, as one undo step. They keep their place unless they would cover
 * something there; then they go to the right of what is in their way.
 * The page they went to opens with them selected.
 */
export function sendToPage(ids: ReadonlySet<ElementId>, target?: PageId): SentItems | undefined {
  if (!canEditBoard() || ids.size === 0) return undefined;
  const whole = useBoard.getState().whole.content;
  const from = useBoard.getState().page;
  if (target === undefined && atPageLimit(whole)) {
    refuse(PAGE_MESSAGES.full);
    return undefined;
  }
  const listed = listedPages(whole);
  const fresh: BoardPage | undefined =
    target === undefined
      ? {
          id: createPageId([...listed.map((each) => each.id), ...(whole.pages ?? []).map((each) => each.id)]),
          name: nextPageName(listed),
          at: Math.max(...listed.map((each) => each.at), ...(whole.pages ?? []).map((each) => each.at)) + 1,
        }
      : undefined;
  const to = fresh ?? listed.find((each) => each.id === target);
  if (to === undefined || to.id === from) return undefined;
  const measures = currentMeasures();
  const source = pageContent(whole, from).elements;
  const box = elementsBounds(
    source.filter((element) => ids.has(element.id)),
    measures,
  ) ?? { x: 0, y: 0, w: 0, h: 0 };
  const there = pageContent(whole, to.id).elements;
  const thereById = new Map(there.map((element) => [element.id, element]));
  const inRow = there
    .flatMap((element) => (element.type === 'arrow' ? (arrowBoundsBox(element, thereById, measures) ?? []) : (elementBounds(element, measures) ?? [])))
    .filter((each) => overlap(each, { ...box, x: each.x }));
  const right = Math.max(...inRow.map((each) => each.x + each.w)) + SEND_GAP;
  const dx = inRow.some((each) => overlap(each, box)) && right + box.w < COORDINATE_LIMIT ? right - box.x : 0;
  const hidden = source.filter((element) => element.type === 'arrow' && new Set(arrowEndIds(element).map((end) => ids.has(end))).size > 1).length;
  let moved: ElementId[] = [];
  const carry = (fromPage: PageId, toPage: BoardPage, shift: number) => (): void => {
    changeWholeBoard(
      (current) => {
        const content = current.content;
        const byId = new Map(content.elements.map((element) => [element.id, element]));
        const going = new Set(content.elements.filter((element) => pageOf(content, element.id) === fromPage && ids.has(pageAnchorId(element, byId))).map((element) => element.id));
        if (going.size === 0) return current;
        moved = [...going];
        const paged = Object.fromEntries([
          ...Object.entries(content.paged ?? {}).filter(([id]) => !going.has(id)),
          ...(toPage.id === FIRST_PAGE_ID ? [] : [...going].map((id) => [id, toPage.id] as const)),
        ]);
        const stored = (content.pages ?? []).find((each) => each.id === toPage.id);
        const pages =
          stored !== undefined && stored.gone !== true
            ? content.pages
            : withChangedPages(content.pages, [
                ...unstoredPages(content).filter((each) => each.id !== toPage.id),
                stored !== undefined ? { ...stored, gone: false } : toPage,
              ]);
        const shifted = moveElements(content, going, shift, 0);
        return { ...current, content: { ...shifted, paged, ...(pages !== undefined ? { pages } : {}) } };
      },
      { history: false },
    );
  };
  const back: BoardPage = listed.find((each) => each.id === from) ?? { id: from, name: '', at: 0 };
  const show = (page: PageId, again: boolean): void => {
    switchPage(page);
    const here = new Set(moved);
    useSelection.getState().select(moved);
    if (again) revealElements(useBoard.getState().board.content.elements.filter((element) => here.has(element.id)));
  };
  carry(from, to, dx)();
  if (moved.length === 0) return undefined;
  pageHistory?.seed({
    label: uiText('move to page'),
    do: () => {
      carry(from, to, dx)();
      switchPage(to.id);
    },
    undo: () => {
      carry(to.id, back, -dx)();
      if (fresh !== undefined && pageItemCount(fresh.id) === 0) markGone(fresh.id);
      switchPage(from);
    },
    canDo: () => {
      const now = useBoard.getState().whole.content;
      return listedPage(to.id, now) !== undefined || !atPageLimit(now) || refuse(PAGE_MESSAGES.full);
    },
    canUndo: () => {
      const now = useBoard.getState().whole.content;
      return listedPage(from, now) !== undefined || !atPageLimit(now) || refuse(PAGE_MESSAGES.full);
    },
  });
  show(to.id, fresh === undefined);
  return { page: to.id, name: to.name, hidden };
}

/** Moves the selection to another page (a new one when `target` is not given) and says where. */
export function sendSelectionToPage(target?: PageId): boolean {
  const ids = new Set(useSelection.getState().ids);
  const count = ids.size;
  const sent = sendToPage(ids, target);
  if (sent === undefined) return false;
  const message = sent.hidden > 0 ? PAGE_MESSAGES.sentHiding(count, sent.name) : PAGE_MESSAGES.sent(count, sent.name);
  announce(message);
  notify(message);
  return true;
}

/** True when a page other than the first is open, or the board has more than one page. */
export function boardHasPages(content: BoardContent, open: PageId): boolean {
  return open !== FIRST_PAGE_ID || listedPages(content).length > 1;
}

/** Every this many items on a page, a change that adds to it suggests moving work to a new page. */
const BIG_PAGE_STEP = 800;

/**
 * Says when someone else deleted the page open here (the board has gone to
 * another), and suggests a new page each time the open page grows past
 * another {@link BIG_PAGE_STEP} items from changes made here, as notices
 * (`tell`). Returns a function that stops.
 */
export function installPageNotices(tell: (message: string) => void = notify): () => void {
  const step = (count: number): number => Math.floor((count - 1) / BIG_PAGE_STEP);
  const reached = new Map<PageId, number>();
  // A remote deletion or an undo can remove the open page. The store then picks a replacement
  // without going through switchPage. Give it its own view before the tab remembers the camera.
  const stopFallback = useBoard.subscribe((state, previous) => {
    if (state.page === previous.page || state.whole === previous.whole || previous.status === 'loading') return;
    if (!listedPage(previous.page, state.whole.content)) showPageView(state.page);
  });
  const stopGone = onOpenPageGone((name) => {
    tell(PAGE_MESSAGES.deletedByOther(name));
    const open = boardPages(useBoard.getState().whole.content).find((each) => each.id === useBoard.getState().page);
    if (open !== undefined) announce(PAGE_MESSAGES.shown(open.name));
    // Focus on an item of the page that went would be lost: it goes to the board.
    if (typeof document !== 'undefined' && document.activeElement?.closest('.wb-layer') != null) document.querySelector<HTMLElement>('.wb-surface')?.focus({ preventScroll: true });
  });
  const stopBig = onLocalChange((next, previous) => {
    const page = useBoard.getState().page;
    const [before, after] = [previous.content.elements.length, next.content.elements.length];
    const most = reached.get(page) ?? Math.max(0, step(before));
    reached.set(page, most);
    if (!canEditBoard() || after <= before || step(after) <= most) return;
    reached.set(page, step(after));
    tell(PAGE_MESSAGES.big);
  });
  return () => {
    stopFallback();
    cameras.clear();
    stopGone();
    stopBig();
  };
}
