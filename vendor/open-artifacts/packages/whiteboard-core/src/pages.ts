/**
 * Pages: a board holds one or more pages, each a canvas of its own, and
 * people see one at a time.
 *
 * ```
 * board/pages     {pages: {<id>: {name, at, parent, gone}}}
 * elements/<id>   … "page": "<id>"   (left out: the first page, p1)
 * ```
 *
 * The board's content keeps every element in one drawing order and says
 * which page each one is on in `paged` (elements on the first page are
 * left out). An arrow and a sticker riding something go wherever what they
 * hang on goes, so one never joins two pages.
 */

import { ridesHost } from './attachments.ts';
import { everyArrowEndId } from './groups.ts';
import { clampFiniteNumber } from './normalize.ts';
import { MAX_BOARD_ELEMENTS, arrowEndIds, type BoardContent, type BoardElement, type ClaimedArea, type ElementId } from './schema.ts';
import { sliceChars } from './text-limits.ts';

export type PageId = string;

/** The page every board starts with, and where elements with no `page` are. */
export const FIRST_PAGE_ID: PageId = 'p1';
/** Pages a board keeps, besides the deleted ones it remembers. */
export const MAX_PAGES = 40;
/** Longest page name, in characters. */
export const MAX_PAGE_NAME_CHARS = 120;
/** The pages document. */
export const BOARD_PAGES_PATH = 'board/pages';

const PAGE_AT_LIMIT = 1e15;
/** Longest page id, in characters. */
const MAX_PAGE_ID_CHARS = 24;
const LOWERCASE_LETTER = /[a-z]/;
const LOWERCASE_LETTERS_AND_DIGITS = /^[a-z\d]+$/;

/** One page of a board. */
export interface BoardPage {
  id: PageId;
  /** What people named it; '' until they do. */
  name: string;
  /** Its place among the pages under the same parent, low to high. */
  at: number;
  /** The page it sits under, as a subpage. */
  parent?: PageId;
  /** Deleted. Kept so that a late change to it can bring it back. */
  gone?: boolean;
  /** Stored without an `at` (written by hand): written back without one. */
  loose?: true;
}

/** One page as `board/pages` stores it. */
export interface StoredPage {
  name?: string;
  at?: number;
  parent?: PageId;
  gone?: boolean;
}

/** The `board/pages` document. */
export interface BoardPagesRecord {
  pages: Record<PageId, StoredPage>;
}

/** True for a page id: a lowercase letter, then up to 23 lowercase letters or digits. */
export function isPageId(value: unknown): value is PageId {
  return (
    typeof value === 'string' &&
    value.length <= MAX_PAGE_ID_CHARS &&
    LOWERCASE_LETTER.test(value.charAt(0)) &&
    LOWERCASE_LETTERS_AND_DIGITS.test(value) &&
    value !== 'constructor'
  );
}

/** A page name on one line, without control or direction characters; '' when nothing visible is left. */
export function cleanPageName(name: unknown): string {
  const text = sliceChars(typeof name === 'string' ? name : '', MAX_PAGE_NAME_CHARS)
    .replace(/\s+/g, ' ')
    .replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu, '')
    .trim();
  return /[^\s\p{Cf}]/u.test(text) ? text : '';
}

/**
 * Pages as the board keeps them: valid ids only, each once, in `at` order
 * (ties by id). A page stored without an `at` takes the next place after
 * the one before it. Keeps up to {@link MAX_PAGES} twice over of the live
 * pages and as many deleted ones, and always the first page.
 */
export function normalizePages(raw: unknown): BoardPage[] {
  const byId = new Map<PageId, Omit<BoardPage, 'at'> & { at: number | undefined }>();
  for (const entry of Array.isArray(raw) ? raw : []) {
    if (typeof entry !== 'object' || entry === null) continue;
    const fields = entry as Record<string, unknown>;
    if (!isPageId(fields.id) || byId.has(fields.id)) continue;
    byId.set(fields.id, {
      id: fields.id,
      name: cleanPageName(fields.name),
      at: fields.loose === true ? undefined : clampFiniteNumber(fields.at, -PAGE_AT_LIMIT, PAGE_AT_LIMIT),
      ...(isPageId(fields.parent) && fields.parent !== fields.id ? { parent: fields.parent } : {}),
      ...(typeof fields.gone === 'boolean' ? { gone: fields.gone } : {}),
    });
  }
  const sorted = [...byId.values()].sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity) || (a.id < b.id ? -1 : 1));
  let previousAt = 0;
  const placed: BoardPage[] = sorted.map((page) => {
    previousAt = page.at ?? previousAt + 1;
    return { ...page, at: previousAt, ...(page.at === undefined ? { loose: true as const } : {}) };
  });
  const keep = new Set<BoardPage>([
    ...placed.filter((page) => page.gone !== true).slice(0, MAX_PAGES * 2),
    ...placed.filter((page) => page.gone === true).slice(-MAX_PAGES * 2),
  ]);
  return placed.filter((page) => keep.has(page) || page.id === FIRST_PAGE_ID);
}

/** The pages a `board/pages` document holds; `undefined` when it is not one. Page entries written at its top level count too. */
export function pagesFromRecord(record: unknown): Array<StoredPage & { id: PageId }> | undefined {
  if (typeof record !== 'object' || record === null) return undefined;
  const fields = record as Record<string, unknown>;
  const listed = typeof fields.pages === 'object' && fields.pages !== null && !Array.isArray(fields.pages) ? (fields.pages as Record<string, unknown>) : {};
  const loose = Object.entries(fields).filter(
    ([key, value]) => /^p\d+$/.test(key) && !Object.hasOwn(listed, key) && typeof value === 'object' && value !== null,
  );
  const entries = [...Object.entries(listed), ...loose];
  return entries.flatMap(([id, value]) => (typeof value === 'object' && value !== null ? [{ ...(value as StoredPage), id }] : []));
}

/** The `board/pages` document for some pages. */
export function pagesToRecord(pages: readonly BoardPage[]): BoardPagesRecord {
  return {
    pages: Object.fromEntries(
      pages.map((page): [PageId, StoredPage] => [
        page.id,
        {
          ...(page.name !== '' ? { name: page.name } : {}),
          ...(page.loose !== true ? { at: page.at } : {}),
          ...(page.parent !== undefined ? { parent: page.parent } : {}),
          ...(page.gone !== undefined ? { gone: page.gone } : {}),
        },
      ]),
    ),
  };
}

/** The page an element is on. */
export function pageOf(content: Pick<BoardContent, 'paged'>, id: ElementId): PageId {
  const paged = content.paged;
  return paged !== undefined && Object.hasOwn(paged, id) ? (paged[id] ?? FIRST_PAGE_ID) : FIRST_PAGE_ID;
}

/**
 * The element whose page another one goes with: an arrow goes with what
 * its first end is on, a sticker or highlighter riding something with what
 * it rides; anything else with itself.
 */
export function pageAnchorId(element: BoardElement, byId: ReadonlyMap<ElementId, BoardElement>, seen: Set<ElementId> = new Set()): ElementId {
  seen.add(element.id);
  const hostId =
    element.type === 'arrow'
      ? arrowEndIds(element)[0]
      : ridesHost(element) && element.on !== undefined && element.x === element.on[3] && element.y === element.on[4]
        ? element.on[0]
        : undefined;
  const host = hostId === undefined ? undefined : byId.get(hostId);
  if (host === undefined || host.type === 'arrow' || (ridesHost(host) && ridesHost(element)) || seen.has(host.id)) return element.id;
  return pageAnchorId(host, byId, seen);
}

/**
 * Which page each element is on, from the pages read off their documents:
 * an element goes with its anchor ({@link pageAnchorId}). Elements on the
 * first page are left out; so is an element on a page the board doesn't
 * list once more than {@link MAX_PAGES} such pages turned up.
 */
export function normalizePaged(raw: unknown, elements: readonly BoardElement[], pages: readonly BoardPage[]): Record<ElementId, PageId> {
  const stored = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const byId = new Map(elements.map((element) => [element.id, element]));
  const known = new Set(pages.map((page) => page.id));
  const read = (id: ElementId): unknown => (Object.hasOwn(stored, id) ? stored[id] : undefined);
  let unknown = 0;
  const entries: Array<[ElementId, PageId]> = [];
  for (const element of elements) {
    const page = read(pageAnchorId(element, byId));
    if (!isPageId(page) || page === FIRST_PAGE_ID) continue;
    if (!known.has(page)) {
      if (++unknown > MAX_PAGES) continue;
      known.add(page);
    }
    entries.push([element.id, page]);
  }
  return Object.fromEntries(entries);
}

/** The pages people can open: the ones not deleted, the first page always among them. */
export function livePages(pages: readonly BoardPage[] | undefined): BoardPage[] {
  const live = (pages ?? []).filter((page) => page.gone !== true);
  return live.some((page) => page.id === FIRST_PAGE_ID) ? live : [{ id: FIRST_PAGE_ID, name: '', at: 0 }, ...live];
}

/** The elements of one page, in the board's drawing order. */
export function pageElements(content: Pick<BoardContent, 'elements' | 'paged'>, page: PageId): BoardElement[] {
  return content.elements.filter((element) => pageOf(content, element.id) === page);
}

/** Every page id an element of the board is on, the first page included when anything is on it. */
export function pagesInUse(content: Pick<BoardContent, 'elements' | 'paged'>): Set<PageId> {
  return new Set(content.elements.map((element) => pageOf(content, element.id)));
}

/**
 * The claims shown on one page: an area claim on the page it names (the
 * first page when it names none), a claim of ids when one of them is there.
 * An area claim on a page the board doesn't have frames nothing anywhere.
 */
export function claimsOnPage(content: Pick<BoardContent, 'paged' | 'pages'>, claimed: readonly ClaimedArea[], page: PageId): ClaimedArea[] {
  const live = new Set(livePages(content.pages).map((each) => each.id));
  return claimed.flatMap((claim): ClaimedArea[] => {
    if (claim.x === undefined) return claim.ids === undefined || claim.ids.some((id) => pageOf(content, id) === page) ? [claim] : [];
    const on = claim.page ?? FIRST_PAGE_ID;
    if (on === page) return [claim];
    return live.has(on) ? [] : [{ key: claim.key }];
  });
}

/**
 * The board as one page shows it: the page's elements in drawing order (an
 * arrow only when both its ends are on the page), its claims, and none of
 * the page bookkeeping.
 */
export function pageContent(whole: BoardContent, page: PageId): BoardContent {
  const { pages: _pages, paged: _paged, claimed, ...rest } = whole;
  const here = new Set(whole.elements.flatMap((element) => (pageOf(whole, element.id) === page ? [element.id] : [])));
  const elements =
    here.size === whole.elements.length
      ? whole.elements
      : whole.elements.filter((element) => here.has(element.id) && (element.type !== 'arrow' || everyArrowEndId(element, (id) => here.has(id))));
  return { ...rest, elements, ...(claimed !== undefined ? { claimed: claimsOnPage(whole, claimed, page) } : {}) };
}

/**
 * Puts one page's changed content back into the whole board. The page's
 * elements take the places its elements had in the drawing order, in their
 * new order; what is new goes on top. Elements of other pages stay where
 * they are. New elements past the board's cap are left out. A deleted page
 * that gets something comes back; a page the list lacks is added unnamed.
 */
export function withPageContent(whole: BoardContent, page: PageId, before: BoardContent, after: BoardContent): BoardContent {
  const shown = new Set(before.elements.map((element) => element.id));
  const elsewhere = new Set(whole.elements.flatMap((element) => (shown.has(element.id) ? [] : [element.id])));
  let room = MAX_BOARD_ELEMENTS - elsewhere.size - after.elements.filter((element) => shown.has(element.id)).length;
  const kept = after.elements.filter((element) => shown.has(element.id) || (!elsewhere.has(element.id) && room-- > 0));
  const keptIds = new Set(kept.map((element) => element.id));
  const placed = kept.filter((element) => element.type !== 'arrow' || everyArrowEndId(element, (id) => keptIds.has(id)));
  const elements: BoardElement[] = [];
  let next = 0;
  for (const element of whole.elements) {
    if (elsewhere.has(element.id)) elements.push(element);
    else if (next < placed.length) elements.push(placed[next++]!);
  }
  elements.push(...placed.slice(next));
  const paged: Record<ElementId, PageId> = Object.fromEntries([
    ...Object.entries(whole.paged ?? {}).filter(([id]) => elsewhere.has(id)),
    ...(page === FIRST_PAGE_ID ? [] : placed.map((element): [ElementId, PageId] => [element.id, page])),
  ]);
  const { claimed: _shownClaims, ...changed } = after;
  const merged: BoardContent = { ...whole, ...changed, elements, paged, ...(whole.pages !== undefined ? { pages: whole.pages } : {}) };
  if (after.claimed !== before.claimed && after.claimed !== undefined) merged.claimed = mergeClaims(whole.claimed ?? [], before.claimed ?? [], after.claimed);
  if (merged.claimed === undefined) delete merged.claimed;
  const listed = whole.pages?.find((each) => each.id === page);
  if (listed?.gone === true) {
    const changedHere = placed.length !== shown.size || placed.some((element) => !shown.has(element.id));
    return changedHere ? { ...merged, pages: replacePage(whole.pages ?? [], { ...withoutGone(listed) }) } : merged;
  }
  if (listed !== undefined || page === FIRST_PAGE_ID || placed.length === 0) return merged;
  return { ...merged, pages: withListedPages(whole.pages, [page]) };
}

/** The claims after a page changed some: the ones it showed are replaced by what it now holds. */
function mergeClaims(whole: readonly ClaimedArea[], before: readonly ClaimedArea[], after: readonly ClaimedArea[]): ClaimedArea[] {
  const shownKeys = new Set(before.map((claim) => claim.key));
  const afterKeys = new Set(after.map((claim) => claim.key));
  return [...whole.filter((claim) => !shownKeys.has(claim.key) && !afterKeys.has(claim.key)), ...after];
}

function withoutGone(page: BoardPage): BoardPage {
  const { gone: _gone, ...rest } = page;
  return rest;
}

/** The page list with one page replaced (by id). */
export function replacePage(pages: readonly BoardPage[], page: BoardPage): BoardPage[] {
  return pages.map((each) => (each.id === page.id ? page : each));
}

/** The page list with the first page and some others listed, unnamed and after the rest, when they aren't yet. */
export function withListedPages(pages: readonly BoardPage[] | undefined, ids: readonly PageId[]): BoardPage[] {
  const list = [...(pages ?? [])];
  let at = list.reduce((most, page) => Math.max(most, page.at), 0);
  for (const id of [FIRST_PAGE_ID, ...ids]) {
    if (list.some((page) => page.id === id)) continue;
    list.push({ id, name: '', at: ++at });
  }
  return list;
}

/** A page as the page list shows it. */
export interface ListedPage {
  id: PageId;
  /** Its name, or "Page n" while it has none. */
  name: string;
  at: number;
  parent?: PageId;
  /** The nearest page above it that the list shows (its parent, unless that one is not shown). */
  under?: PageId;
  /** How many pages it sits under. */
  depth: number;
}

/** "Page n" for the n-th page, or the next number no page is named with. */
function unnamedPageName(pages: readonly { name: string }[], start: number): string {
  let n = start;
  while (pages.some((page) => page.name === `Page ${n}`)) n += 1;
  return `Page ${n}`;
}

const listedCache = new WeakMap<object, ListedPage[]>();

/**
 * The pages people see, in list order: each page followed by its subpages.
 * The first page is always there; so is every page an element is on, listed
 * or not; a deleted page only while something is still on it.
 */
export function boardPages(content: Pick<BoardContent, 'elements' | 'paged' | 'pages'>): ListedPage[] {
  const cached = listedCache.get(content);
  if (cached !== undefined) return cached;
  const stored = content.pages ?? [];
  const inUse = pagesInUse(content);
  const isListed = (id: PageId): boolean => stored.some((page) => page.id === id);
  const unlisted = [...inUse].filter((id) => id !== FIRST_PAGE_ID && !isListed(id)).sort();
  const all: BoardPage[] = [
    ...(isListed(FIRST_PAGE_ID) ? [] : [{ id: FIRST_PAGE_ID, name: '', at: (stored[0]?.at ?? 2) - 1 }]),
    ...stored,
    ...unlisted.map((id, index) => ({ id, name: '', at: (stored.at(-1)?.at ?? 1) + 1 + index })),
  ];
  const kept = all.filter((page) => page.gone !== true || inUse.has(page.id));
  const shown = (kept.length > 0 ? kept : all.filter((page) => page.id === FIRST_PAGE_ID)).map(({ gone: _gone, loose: _loose, ...page }) => ({ ...page }));
  shown.forEach((page, index) => {
    if (page.name === '') shown[index] = { ...page, name: unnamedPageName(shown, index + 1) };
  });
  const result = pageTree(shown, all);
  listedCache.set(content, result);
  return result;
}

/** Puts pages in tree order, each under the nearest shown page above it, leaving out loops. */
function pageTree(shown: ReadonlyArray<Omit<ListedPage, 'depth' | 'under'>>, all: readonly BoardPage[]): ListedPage[] {
  const shownIds = new Set(shown.map((page) => page.id));
  const parentOf = new Map(all.map((page) => [page.id, page.parent]));
  const climb = (start: PageId, step: (id: PageId) => PageId | undefined, stop: (id: PageId) => boolean): PageId | undefined => {
    const seen = new Set<PageId>();
    let at = step(start);
    while (at !== undefined && !stop(at) && !seen.has(at)) {
      seen.add(at);
      at = step(at);
    }
    return at !== undefined && stop(at) ? at : undefined;
  };
  const nearest = new Map(shown.map((page) => [page.id, climb(page.id, (id) => parentOf.get(id), (id) => shownIds.has(id))]));
  const placed = shown.map((page): Omit<ListedPage, 'depth'> => {
    const under = nearest.get(page.id);
    const loops = under !== undefined && climb(page.id, (id) => nearest.get(id), (id) => id === page.id) !== undefined;
    return under === undefined || loops ? { ...page } : { ...page, under };
  });
  const below = (under: PageId | undefined, depth: number): ListedPage[] =>
    placed.filter((page) => page.under === under).flatMap((page) => [{ ...page, depth }, ...below(page.id, depth + 1)]);
  return below(undefined, 0);
}

/** The page list with some pages changed or added (by id), in `at` order; a deleted page that changes comes back. */
export function withChangedPages(pages: readonly BoardPage[] | undefined, changed: readonly BoardPage[]): BoardPage[] {
  const list = pages ?? [];
  const updated = changed.map((page): BoardPage => {
    const before = list.find((each) => each.id === page.id);
    return before?.gone === undefined || page.gone !== undefined ? page : { gone: false, ...page };
  });
  return [...list.filter((page) => !changed.some((each) => each.id === page.id)), ...updated]
    .map(({ loose: _loose, ...page }): BoardPage => {
      const { under: _under, depth: _depth, ...rest } = page as BoardPage & Partial<ListedPage>;
      return rest;
    })
    .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
}

/** The pages a page sits under in the list, nearest first. */
export function pageAncestors(pages: readonly ListedPage[], id: PageId): ListedPage[] {
  const chain: ListedPage[] = [];
  const seen = new Set<PageId>([id]);
  let under = pages.find((page) => page.id === id)?.under;
  while (under !== undefined && !seen.has(under)) {
    seen.add(under);
    const page = pages.find((each) => each.id === under);
    if (page === undefined) break;
    chain.push(page);
    under = page.under;
  }
  return chain;
}

/** Where a page goes in the list: under a page (none: the top level), before one of its pages (none: last). */
export interface PagePlace {
  under?: PageId;
  before?: PageId;
}

/** A page's new place in the list, as `board/pages` stores it. */
export interface PlacedPage {
  id: PageId;
  at: number;
  parent?: PageId;
}

/**
 * What changes for a page to go to a place: its own `at` and `parent`, and
 * the `at` of pages beside it when there is no room between them. Empty
 * when it can't go there (under itself or one of its own subpages).
 */
export function placePage(pages: readonly ListedPage[], id: PageId, place: PagePlace): PlacedPage[] {
  const page = pages.find((each) => each.id === id);
  if (page === undefined) return [];
  if (place.under !== undefined && (place.under === id || !pages.some((each) => each.id === place.under) || pageAncestors(pages, place.under).some((each) => each.id === id))) return [];
  const siblings = pages.filter((each) => each.under === place.under && each.id !== id);
  const found = place.before === undefined ? -1 : siblings.findIndex((each) => each.id === place.before);
  const index = found < 0 ? siblings.length : found;
  const before = siblings[index - 1];
  const after = siblings[index];
  const parent = place.under === undefined ? {} : { parent: place.under };
  const at = before === undefined ? (after === undefined ? 1 : after.at - 1) : after === undefined ? before.at + 1 : (before.at + after.at) / 2;
  if ((before === undefined || at > before.at) && (after === undefined || at < after.at)) return [{ id, at, ...parent }];
  return [...siblings.slice(0, index), page, ...siblings.slice(index)].map((each, position) =>
    each.id === id ? { id, at: position + 1, ...parent } : { id: each.id, at: position + 1, ...(each.parent === undefined ? {} : { parent: each.parent }) },
  );
}

/** A place, leaving out what is not given. */
function placeOf(under: PageId | undefined, before: PageId | undefined): PagePlace {
  return { ...(under === undefined ? {} : { under }), ...(before === undefined ? {} : { before }) };
}

/** Where a page dropped on a row goes: before it, into it (last), or after it (first under it while its subpages show). */
export function dropPlace(pages: readonly ListedPage[], target: PageId, zone: 'before' | 'into' | 'after', folded: ReadonlySet<PageId> = new Set()): PagePlace {
  const under = pages.find((page) => page.id === target)?.under;
  if (zone === 'before') return placeOf(under, target);
  if (zone === 'into') return { under: target };
  const first = pages.find((page) => page.under === target);
  if (first !== undefined && !folded.has(target)) return { under: target, before: first.id };
  const siblings = pages.filter((page) => page.under === under);
  return placeOf(under, siblings[siblings.findIndex((page) => page.id === target) + 1]?.id);
}

/** The names of a page and the pages it sits under, outermost first, joined with " / ". */
export function pagePath(pages: readonly ListedPage[], id: PageId): string {
  const chain: string[] = [];
  const seen = new Set<PageId>();
  let page = pages.find((each) => each.id === id);
  while (page !== undefined && !seen.has(page.id)) {
    seen.add(page.id);
    chain.unshift(page.name);
    const under = page.under;
    page = under === undefined ? undefined : pages.find((each) => each.id === under);
  }
  return chain.join(' / ');
}

/** A fresh id for a page made on the board: `p` and nine letters or digits. */
export function createPageId(taken: Iterable<PageId>): PageId {
  const used = new Set(taken);
  for (;;) {
    let id = 'p';
    for (let index = 0; index < 9; index++) id += Math.floor(Math.random() * 36).toString(36);
    if (!used.has(id)) return id;
  }
}
