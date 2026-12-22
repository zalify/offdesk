/**
 * The board's document layout: how a board splits into store documents and
 * how documents compose back into a board.
 *
 * ```
 * board/style           {pinnedStyle?}   preference for future illustrations
 * board/meta            {v: 1, title, order: [id…]}   drawing order, back to front
 * elements/<id>         one element, without its id
 * board/claim-<key>     an agent claim: {x, y, w, h} and/or {ids}
 * board/timer           the shared timer (always replaced whole)
 * board/inks            custom ink colors {colors: {"rrggbb": at}}
 * board/grid            snap to grid for everyone {snap: true|false} (always replaced whole)
 * board/pages           the pages {pages: {<id>: {name, at, parent, gone}}}
 * paint/<id>~<key>      paint kept beside a stroke or picture (see paint-docs.ts)
 * ```
 *
 * An element on a page other than the first carries that page's id in its
 * document's `page` field.
 *
 * One document per element lets people edit different elements at once
 * without conflicts; the order list lives in one small document.
 */

import { MEETING_PATH, projectMeeting } from './meeting.ts';
import type { DocumentMap, DocumentValue } from '@openartifactsai/live-store/engine';
import { ELEMENT_ID_PATTERN, MAX_BOARD_ELEMENTS, type Board, type BoardContent, type BoardElement, type BoardInk, type ClaimedArea, type DrawingStyle, type ElementId, type HexColor, type StoredElement, type TimerFields } from './schema.ts';
import { storedStickerOrder } from './table-stickers.ts';
import { persistedElementByDerived, persistedElementOf } from './derived.ts';
import { isDrawingStyle } from './drawn-svg/looks.ts';
import { EMPTY_SVG_DATA_URL, decodeSvgDataUrl, normalizeImageSource, svgBase64ToTextDataUrl } from './image-source.ts';
import { SCREEN_SKETCH_REASONS } from './screen-sketch/limits.ts';
import { canonicalValuesEqual, escapedJsonByteLength, jsonValueDepth } from './json.ts';
import { BOARD_PAGES_PATH, FIRST_PAGE_ID, isPageId, pagesFromRecord, pagesToRecord, type PageId } from './pages.ts';
import { PAINT_COLLECTION, composeElementPaint, namedPaintPaths, paintPath, splitElementPaint, type SplitPaint } from './paint-docs.ts';
import { drawingEditSummaries, type DrawingEditSummary } from './drawing-edits.ts';
import { drawingLayersOf } from './drawn-svg/layers.ts';

/** The meta document: title and drawing order. */
export const BOARD_META_PATH = 'board/meta';
export const BOARD_STYLE_PATH = 'board/style';

/** Older boards store their pin alongside the title. Clearing a pin also
 * clears that field so it cannot resurface the next time the board opens. */
export function pinnedDrawingStyle(records?: DocumentMap): DrawingStyle | false | undefined {
  const pin = records?.get(BOARD_STYLE_PATH)?.pinnedStyle;
  if (pin === false || isDrawingStyle(pin)) return pin;
  const previous = records?.get(BOARD_META_PATH)?.pinnedStyle;
  return isDrawingStyle(previous) ? previous : undefined;
}
/** The collection of element documents. */
export const ELEMENTS_COLLECTION = 'elements';
/** The shared timer document. */
export const BOARD_TIMER_PATH = 'board/timer';
/** The custom inks document. */
export const BOARD_INKS_PATH = 'board/inks';
/** Whether the board snaps to its grid for everyone. */
export const BOARD_GRID_PATH = 'board/grid';
/** Prefix of agent claim documents (`board/claim-<key>`). */
export const BOARD_CLAIM_PREFIX = 'board/claim-';
/** Collections the board reads. */
export const BOARD_COLLECTIONS = [ELEMENTS_COLLECTION, PAINT_COLLECTION, 'board', 'layout'] as const;
/** Largest single document the page writes. */
export const MAX_SYNC_RECORD_BYTES = 204_800;
/** Deepest document the page writes. */
export const MAX_SYNC_RECORD_DEPTH = 8;
/** Largest whole board the page keeps syncing (3.5 MiB). */
export const MAX_SYNC_BOARD_BYTES = 3_670_016;

export type { DocumentMap, DocumentValue };

/** The meta document. */
export interface BoardMetaRecord {
  v: number;
  title: string;
  order: ElementId[];
  /** The style people pinned for the agent's next drawings. */
  pinnedStyle?: DrawingStyle;
}

/** The inks document. */
export interface BoardInksRecord {
  colors: Record<string, number>;
}

/**
 * Where dangling order entries go: an id listed in `board/meta` whose
 * element document is missing (not yet arrived, or deleted elsewhere) is
 * remembered with the id it followed, so the next write keeps its slot.
 */
export interface OrderCarry {
  after: Record<ElementId, ElementId | null>;
}

/** A composed board plus what the codec noticed. */
export interface ComposedBoard extends Board {
  /** Order slots of missing elements. */
  carry: OrderCarry;
  /** Element paths the order lists but the store lacks. */
  dangling: string[];
}

/** The element document path of an id. */
export function elementPath(id: ElementId): string {
  return `${ELEMENTS_COLLECTION}/${id}`;
}

/** The element id of an element document path, if it is one. */
export function elementIdOfPath(path: string): ElementId | undefined {
  if (!path.startsWith(`${ELEMENTS_COLLECTION}/`)) return undefined;
  const id = path.slice(ELEMENTS_COLLECTION.length + 1);
  return ELEMENT_ID_PATTERN.test(id) ? id : undefined;
}

/** The claim document path of a claim key. */
export function claimPath(key: string): string {
  return BOARD_CLAIM_PREFIX + key;
}

/**
 * The element without its id. A screen sketch keeps its markup and width
 * only (no width when it had none): its picture, height and words are drawn
 * again when the board is read.
 */
export function withoutElementId(element: BoardElement): StoredElement {
  const { id: _id, ...rest } = element;
  if (rest.type !== 'image' || (rest.sketch === undefined && rest.sketchWhy === undefined)) return rest as StoredElement;
  const { sketchWhy, ...image } = rest;
  if (image.sketch === undefined) return image as StoredElement;
  const { src: _src, h: _h, sketchWords: _words, sketchAt: _at, w, ...markup } = image;
  return (sketchWhy === SCREEN_SKETCH_REASONS.noWidth ? markup : { ...markup, w }) as unknown as StoredElement;
}

const storedElementCache = new WeakMap<BoardElement, StoredElement>();

/**
 * The stored form of an element (cached per element object). A derived
 * element (a sticker that followed its host for display) stores its
 * persisted twin instead; a drawing stores its SVG as text
 * ({@link svgBase64ToTextDataUrl}).
 */
export function toStoredElement(element: BoardElement): StoredElement {
  let stored = storedElementCache.get(element);
  if (stored === undefined) {
    const persisted = withoutElementId(persistedElementOf(element));
    stored = persisted.type === 'image' && typeof persisted.src === 'string' ? { ...persisted, src: svgBase64ToTextDataUrl(persisted.src) } : persisted;
    storedElementCache.set(element, stored);
  }
  return stored;
}

/** The meta record. */
export function createBoardMetaRecord(title: string, order: readonly ElementId[], version = 1): BoardMetaRecord {
  return { v: version, title, order: [...order] };
}

/** The inks record of a list of inks. */
export function inksToRecord(inks: readonly BoardInk[]): BoardInksRecord {
  return { colors: Object.fromEntries(inks.map((ink) => [ink.color.slice(1), ink.at])) };
}

const EMPTY_INKS_RECORD: BoardInksRecord = { colors: {} };
const INK_HEX_KEY_PATTERN = /^[0-9a-f]{6}$/;

/** Puts carried (dangling) ids back into an order list after the id they followed. */
export function applyOrderCarry(order: readonly ElementId[], carry: OrderCarry | undefined): ElementId[] {
  const result = [...order];
  if (carry === undefined) return result;
  for (const [id, after] of Object.entries(carry.after)) {
    if (result.includes(id)) continue;
    const index = after === null ? -1 : result.indexOf(after);
    result.splice(after === null ? 0 : index < 0 ? result.length : index + 1, 0, id);
  }
  return result;
}

/** The previous stored value when it equals the new one (keeps object identity). */
function reuseUnchanged(previous: DocumentMap | undefined, path: string, data: DocumentValue): DocumentValue {
  const stored = previous?.get(path);
  return stored !== undefined && (stored === data || canonicalValuesEqual(stored, data)) ? stored : data;
}

/**
 * What an edited drawing's document tells besides its paint: a summary of
 * where it was drawn on (see {@link drawingEditSummaries}), while its
 * strokes show.
 */
const editsCache = new WeakMap<BoardElement, DrawingEditSummary[] | undefined>();

function drawingEdits(element: BoardElement): DrawingEditSummary[] | undefined {
  if (element.type !== 'image' || element.brushed === undefined || element.brushedOff === true) return undefined;
  if (editsCache.has(element)) return editsCache.get(element);
  const svg = decodeSvgDataUrl(element.src);
  const layerIds = (svg === undefined ? undefined : drawingLayersOf(svg))?.map((layer) => layer.id) ?? [];
  const edits = drawingEditSummaries(element.brushed, layerIds);
  editsCache.set(element, edits.length > 0 ? edits : undefined);
  return editsCache.get(element);
}

/**
 * An element's document and paint documents: a stroke's or picture's
 * paint is split off ({@link splitElementPaint}).
 */
function storedWithPaint(element: BoardElement, previous: DocumentMap | undefined, newPaintKey?: () => string): SplitPaint {
  const stored = toStoredElement(element) as DocumentValue;
  if (persistedElementByDerived.has(element)) return { element: stored, paints: new Map() };
  if (element.type !== 'stroke' && element.type !== 'image') return { element: stored, paints: new Map() };
  const split = splitElementPaint(element.id, stored, previous, newPaintKey);
  const edits = drawingEdits(element);
  return edits === undefined ? split : { ...split, element: { ...split.element, edits: edits.map((edit) => ({ ...edit })) } };
}

/**
 * Splits a board into documents. `previous` is the last known document map
 * (its unchanged values are reused, its timer, inks and claims are kept when
 * the board does not carry them, and paint documents no element names are
 * left as they are); `carry` puts dangling order ids back. `newPaintKey`
 * names a stroke's first paint document.
 */
export function decomposeBoard(board: Board, previous?: DocumentMap, carry?: OrderCarry, newPaintKey?: () => string): Map<string, DocumentValue> {
  const documents = new Map<string, DocumentValue>();
  const order: ElementId[] = [];
  const { paged } = board.content;
  for (const element of board.content.elements) {
    const path = elementPath(element.id);
    if (documents.has(path)) continue;
    order.push(element.id);
    // A board that says nothing of pages (built elsewhere) keeps each stored page.
    const page: unknown = paged === undefined ? previous?.get(path)?.page : Object.hasOwn(paged, element.id) ? paged[element.id] : undefined;
    const { element: stored, paints } = storedWithPaint(element, previous, newPaintKey);
    documents.set(path, reuseUnchanged(previous, path, isPageId(page) && page !== FIRST_PAGE_ID ? { ...stored, page } : stored));
    for (const [key, paint] of paints) documents.set(paintPath(element.id, key), reuseUnchanged(previous, paintPath(element.id, key), paint));
  }
  if (previous !== undefined) {
    const named = namedPaintPaths(previous);
    for (const [path, value] of previous) if (path.startsWith(`${PAINT_COLLECTION}/`) && !documents.has(path) && !named.has(path)) documents.set(path, value);
  }
  // Editors project the supplied sequence, but only producers change those inputs.
  if (previous) for (const [path, record] of previous) if (path.startsWith('layout/')) documents.set(path, record);
  const state = board.content.meeting ?? previous?.get(MEETING_PATH);
  if (state) documents.set(MEETING_PATH, reuseUnchanged(previous, MEETING_PATH, { ...state }));
  const previousMeta = previous?.get(BOARD_META_PATH);
  const version = previousMeta?.v;
  const pin = board.content.pinnedStyle;
  const changedPin = pin !== undefined && pin !== pinnedDrawingStyle(previous);
  const settings = changedPin ? (pin === false ? {} : { pinnedStyle: pin }) : previous?.get(BOARD_STYLE_PATH);
  if (settings !== undefined) documents.set(BOARD_STYLE_PATH, reuseUnchanged(previous, BOARD_STYLE_PATH, settings));
  const meta: BoardMetaRecord = {
    ...createBoardMetaRecord(board.title, applyOrderCarry(storedStickerOrder.get(board.content.elements) ?? order, carry), typeof version === 'number' && version > 1 ? version : 1),
    ...(!changedPin && isDrawingStyle(previousMeta?.pinnedStyle) ? { pinnedStyle: previousMeta.pinnedStyle } : {}),
  };
  documents.set(BOARD_META_PATH, reuseUnchanged(previous, BOARD_META_PATH, meta as unknown as DocumentValue));
  const timer =
    board.content.timer !== undefined ? reuseUnchanged(previous, BOARD_TIMER_PATH, { ...board.content.timer }) : previous?.get(BOARD_TIMER_PATH);
  if (timer !== undefined) documents.set(BOARD_TIMER_PATH, timer);
  const grid = board.content.snap !== undefined ? reuseUnchanged(previous, BOARD_GRID_PATH, { snap: board.content.snap }) : previous?.get(BOARD_GRID_PATH);
  if (grid !== undefined) documents.set(BOARD_GRID_PATH, grid);
  documents.set(
    BOARD_INKS_PATH,
    board.content.inks !== undefined
      ? reuseUnchanged(previous, BOARD_INKS_PATH, inksToRecord(board.content.inks) as unknown as DocumentValue)
      : (previous?.get(BOARD_INKS_PATH) ?? (EMPTY_INKS_RECORD as unknown as DocumentValue)),
  );
  const pages = board.content.pages !== undefined ? (pagesToRecord(board.content.pages) as unknown as DocumentValue) : previous?.get(BOARD_PAGES_PATH);
  if (pages !== undefined) documents.set(BOARD_PAGES_PATH, reuseUnchanged(previous, BOARD_PAGES_PATH, pages));
  if (board.content.claimed !== undefined) {
    for (const { key, ...area } of board.content.claimed) documents.set(claimPath(key), reuseUnchanged(previous, claimPath(key), area));
  } else {
    for (const [path, value] of previous ?? []) if (path.startsWith(BOARD_CLAIM_PREFIX)) documents.set(path, value);
  }
  return documents;
}

/**
 * An element as composed from its document. An image whose source is
 * invalid shows an empty drawing; a sketch that also carries a real picture
 * is that picture (the sketch is dropped, and the agent told why).
 */
function composedElement(id: ElementId, value: { [field: string]: unknown }): BoardElement {
  if (value.type !== 'image') return { ...value, id } as unknown as BoardElement;
  const picture = normalizeImageSource(value.src);
  if (typeof value.sketch === 'string') {
    if (value.src === EMPTY_SVG_DATA_URL || picture === undefined) return { ...value, id } as unknown as BoardElement;
    const { sketch: _sketch, ...rest } = value;
    return { ...rest, id, sketchWhy: SCREEN_SKETCH_REASONS.picture } as unknown as BoardElement;
  }
  return { ...value, id, src: picture ?? EMPTY_SVG_DATA_URL } as unknown as BoardElement;
}

/**
 * Composes documents into a board (not yet normalized: pass the content
 * through `parseBoardContent`). Elements follow `board/meta`'s order;
 * elements the order does not list come last, sorted by id. An image whose
 * source is invalid shows an empty drawing instead of disappearing.
 */
export function composeBoard(documents: DocumentMap): ComposedBoard {
  const meta = documents.get(BOARD_META_PATH);
  const order: ElementId[] = Array.isArray(meta?.order)
    ? meta.order.filter((id: unknown): id is string => typeof id === 'string' && ELEMENT_ID_PATTERN.test(id)).slice(0, MAX_BOARD_ELEMENTS)
    : [];
  const elements = new Map<ElementId, BoardElement>();
  const paged: Record<ElementId, PageId> = {};
  for (const [path, stored] of documents) {
    const id = elementIdOfPath(path);
    if (id === undefined) continue;
    const { page, ...value } = composeElementPaint(id, stored, documents);
    if (page !== undefined) paged[id] = page as PageId;
    elements.set(id, composedElement(id, value));
  }
  const ordered: BoardElement[] = [];
  const seen = new Set<ElementId>();
  const after: Record<ElementId, ElementId | null> = {};
  const dangling: string[] = [];
  order.forEach((id, index) => {
    if (seen.has(id)) return;
    const element = elements.get(id);
    if (element === undefined) {
      after[id] = index === 0 ? null : (order[index - 1] ?? null);
      dangling.push(elementPath(id));
      return;
    }
    seen.add(id);
    ordered.push(element);
  });
  for (const id of [...elements.keys()].sort()) {
    if (seen.has(id)) continue;
    seen.add(id);
    ordered.push(elements.get(id)!);
  }
  const timer = documents.get(BOARD_TIMER_PATH) as TimerFields | undefined;
  const snap = documents.get(BOARD_GRID_PATH)?.snap;
  const colors = documents.get(BOARD_INKS_PATH)?.colors;
  const inks =
    typeof colors === 'object' && colors !== null
      ? Object.entries(colors).flatMap(([hex, at]): BoardInk[] => (INK_HEX_KEY_PATTERN.test(hex) ? [{ color: `#${hex}` as HexColor, at: at as number }] : []))
      : undefined;
  // Read as stored; parseBoardContent puts the pages in order and fills in what is missing.
  const pages = pagesFromRecord(documents.get(BOARD_PAGES_PATH)) as BoardContent['pages'];
  const claimed = [...documents].flatMap(([path, value]): ClaimedArea[] =>
    path.startsWith(BOARD_CLAIM_PREFIX) ? [{ ...value, key: path.slice(BOARD_CLAIM_PREFIX.length) } as ClaimedArea] : [],
  );
  const content: BoardContent = {
    elements: ordered,
    ...(timer !== undefined ? { timer } : {}),
    ...(typeof snap === 'boolean' ? { snap } : {}),
    ...(inks !== undefined ? { inks } : {}),
    claimed,
    ...(pinnedDrawingStyle(documents) === undefined ? {} : { pinnedStyle: pinnedDrawingStyle(documents) }),
    ...(pages !== undefined ? { pages } : {}),
    paged,
  };
  return { title: typeof meta?.title === 'string' ? meta.title : '', content: projectMeeting(content, documents), carry: { after }, dangling };
}

/** True for documents that are always replaced whole (never patched). */
export function isReplaceOnlyPath(path: string): boolean {
  return path === MEETING_PATH || path === BOARD_TIMER_PATH || path === BOARD_GRID_PATH || path === BOARD_STYLE_PATH;
}

/** Why a board stops saving once its documents outgrow {@link MAX_SYNC_BOARD_BYTES}. */
export const BOARD_OUT_OF_STORAGE = 'This board is out of storage. To keep saving, delete some items, like long pen strokes, drawings, or web embeds.';

/**
 * Why a document may not be written, or `undefined` when it may: too many
 * bytes, too deep, or the whole board over the live-sync budget.
 */
export function refuseDocument(path: string, value: unknown, boardBytes: number): string | undefined {
  const bytes = escapedJsonByteLength(value);
  const kb = Math.ceil(bytes / 1024);
  if (bytes > MAX_SYNC_RECORD_BYTES) {
    return path.startsWith(`${ELEMENTS_COLLECTION}/`)
      ? `An element is too large to sync (${kb} KB) — shorten its text or use a smaller image.`
      : `A change is too large to sync (${kb} KB).`;
  }
  if (jsonValueDepth(value) > MAX_SYNC_RECORD_DEPTH) return 'An element is nested too deeply to sync — it may be corrupt.';
  if (boardBytes > MAX_SYNC_BOARD_BYTES) return BOARD_OUT_OF_STORAGE;
  return undefined;
}

/** The codec as one object, for the sync engine. */
export interface DocumentCodec<T> {
  /** Collections to subscribe to. */
  readonly collections: readonly string[];
  /** The document that holds order and title. */
  readonly metaPath: string;
  decompose(value: T, previous?: DocumentMap, carry?: OrderCarry): Map<string, DocumentValue>;
  compose(documents: DocumentMap): ComposedBoard;
  replaceOnly(path: string): boolean;
  refuse(path: string, value: unknown, boardBytes: number): string | undefined;
}

/** The board codec. */
export const BOARD_RECORD_CODEC: DocumentCodec<Board> = {
  collections: BOARD_COLLECTIONS,
  metaPath: BOARD_META_PATH,
  decompose: decomposeBoard,
  compose: composeBoard,
  replaceOnly: isReplaceOnlyPath,
  refuse: refuseDocument,
};

/** Preflight a generated edit before it touches local history or sync.
 * Use the same escaped sizes as the record writer, over every page. */
export function boardFitsStorage(board: Board): boolean {
  let bytes = 0;
  for (const [path, value] of decomposeBoard(board)) {
    bytes += escapedJsonByteLength(value);
    if (bytes > MAX_SYNC_BOARD_BYTES || refuseDocument(path, value, 0) !== undefined) return false;
  }
  return true;
}
