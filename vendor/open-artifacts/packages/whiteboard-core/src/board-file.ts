/**
 * The board file: a self-contained JSON download of a board that people can
 * keep, share or hand to an agent, and that boards can import again.
 *
 * ```
 * {
 *   "format": "open-artifacts-whiteboard",
 *   "version": 1,
 *   "title": "Retro",
 *   "url": "https://…",          optional: where the board lives
 *   "preview": "data:image/png…", optional: a rendered picture (editor-made)
 *   "outline": "line\nline…",     the board's text in reading order
 *   "items": [ {id, type, …} ]    each element as drawn (see BoardFileItem)
 * }
 * ```
 *
 * Items are for people and other programs to read: boxes and points are
 * worked out, colors resolved, text comes with its size and alignment,
 * tables as rows of cell text, pictures embedded. Elements with no portable
 * form (embeds, timers, link cards, pictures left out) become labeled boxes,
 * so a file never carries runnable markup. The editor makes the items (they
 * need layout and the board's colors); this module holds their shape, the
 * outline read off them and the file around them. Files written before
 * items took this shape hold stored elements instead, and still read.
 */

import { parseBoardContent } from './normalize.ts';
import { FIRST_PAGE_ID, isPageId, type PageId } from './pages.ts';
import { ARROW_HEAD_KINDS, SHAPE_KINDS, TEXT_ALIGNMENTS, isStrokeBrush, type ArrowHeadKind, type Board, type BoardElement, type ShapeKind, type StrokeBrush, type TextAlign } from './schema.ts';

/** The `format` marker of a board file. */
export const BOARD_FILE_FORMAT = 'open-artifacts-whiteboard';

/** {@link BOARD_FILE_FORMAT} before the rename: files downloaded from 0.22 or earlier say this, and still import. */
export const LEGACY_BOARD_FILE_FORMAT = 'open-artifact-whiteboard';

/** The current board file version. */
export const BOARD_FILE_VERSION = 1;

/** The title a file gets when the board has none. */
export const BOARD_FILE_DEFAULT_TITLE = 'Whiteboard';

/** Longest file name stem, in characters. */
export const BOARD_FILE_NAME_MAX_CHARS = 100;

/** A board file. */
export interface BoardFile {
  format: typeof BOARD_FILE_FORMAT;
  version: typeof BOARD_FILE_VERSION;
  title: string;
  url?: string;
  /** The page it holds, when that is not the board's first page. */
  page?: PageId;
  /** A PNG data URL of the board, when the editor rendered one. */
  preview?: string;
  /** The board's text in reading order, one line per text (tables one line per row). */
  outline: string;
  items: BoardFileItem[];
}

/* -------------------------------------------------------------------------- */
/* Items                                                                      */
/* -------------------------------------------------------------------------- */

/** A box in board units: two decimals, coordinates within +/-1e6, sizes from 8 to 8000. */
export interface BoardFileBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A point in board units. */
export type BoardFilePoint = [x: number, y: number];

/** A stretch of text with one style. */
export interface BoardFileRun {
  text: string;
  bold?: true;
  italic?: true;
  code?: true;
  /** Where a link goes. */
  link?: string;
}

/** The text of a note, shape or text item. */
export interface BoardFileText {
  /** The words as drawn: list markers kept, inline markup gone, lines split by `\n`. */
  text: string;
  /** All of it is bold. */
  bold?: true;
  /** The same text as styled runs, when some of it is italic, code, a link, or bold while the rest is not. */
  rich?: BoardFileRun[];
  /** Font size, pixels. */
  size: number;
  /** Text color. */
  ink: string;
  align: TextAlign;
}

/** Fields of every item. */
export interface BoardFileItemBase {
  id: string;
  /** The outermost group the element is in. */
  group?: string;
}

/** A section: its tint (opaque) and its title on one line. */
export interface BoardFileSection extends BoardFileItemBase, BoardFileBox {
  type: 'section';
  color: string;
  text: string;
}

/** A sticky note. */
export interface BoardFileNote extends BoardFileItemBase, BoardFileBox, BoardFileText {
  type: 'note';
  /** Rotation, degrees. */
  turn?: number;
  /** The paper color. */
  color: string;
}

/** A shape, or the labeled box that stands in for an element with no portable form. */
export interface BoardFileShape extends BoardFileItemBase, BoardFileBox, BoardFileText {
  type: 'shape';
  turn?: number;
  kind: ShapeKind;
  /** Fill; none on a hollow shape. */
  color?: string;
  /** Outline color. */
  stroke?: string;
  /** Where a stand-in leads (a link card's or a left-out picture's address). */
  link?: string;
}

/** Free text (also each word written over a screen sketch). */
export interface BoardFileTextItem extends BoardFileItemBase, BoardFileBox, BoardFileText {
  type: 'text';
  turn?: number;
}

/** A picture as the board shows it, embedded as a data URL. */
export interface BoardFileImage extends BoardFileItemBase, BoardFileBox {
  type: 'image';
  turn?: number;
  src: string;
  link?: string;
}

/** A freehand line through its points; `color` is the brush's color when it has one. */
export interface BoardFileStroke extends BoardFileItemBase {
  type: 'stroke';
  points: BoardFilePoint[];
  color: string;
  width: number;
  brush?: StrokeBrush;
}

/** An arrow along its drawn route. */
export interface BoardFileArrow extends BoardFileItemBase {
  type: 'arrow';
  /** The item it starts at, when it starts at one. */
  from?: string;
  to?: string;
  /** Corners of an elbow route, points along a curve, or the two ends of a straight line. */
  points: BoardFilePoint[];
  /** How the line runs when it is not an elbow route. */
  route?: 'straight' | 'curved';
  heads: [start: ArrowHeadKind, end: ArrowHeadKind];
  dash: boolean;
  color: string;
  label?: string;
}

/** A table: column widths, row heights and the text of every cell, row by row. */
export interface BoardFileTable extends BoardFileItemBase, BoardFileBox {
  type: 'table';
  /** The first row is a header. */
  head: boolean;
  /** The header's fill. */
  color: string;
  size: number;
  /** Text color of body cells. */
  ink: string;
  align: TextAlign;
  /** Each column's alignment, when some column has one of its own. */
  aligns?: TextAlign[];
  widths: number[];
  heights: number[];
  rows: string[][];
  /** Each cell's tint (`null`: none), when some cell has one. */
  fills?: (string | null)[][];
  /** Each tinted cell's text color (`null`: the table's). */
  cellInks?: (string | null)[][];
}

/** One item of a board file. */
export type BoardFileItem = BoardFileSection | BoardFileNote | BoardFileShape | BoardFileTextItem | BoardFileImage | BoardFileStroke | BoardFileArrow | BoardFileTable;

/** Options of {@link buildBoardFile}. */
export interface BoardFileOptions {
  /** Where the board lives (a share link). */
  url?: string;
  /** The page the file holds. */
  page?: PageId;
  /** A rendered picture of the board (PNG data URL). */
  preview?: string;
  /**
   * The elements in reading order, for the outline (the editor passes its
   * layout-aware reading order). Default: drawing order.
   */
  readingOrder?: (elements: readonly BoardElement[]) => readonly BoardElement[];
}

/** Image data URLs the file keeps byte for byte (everything else is made well-formed). */
const IMAGE_DATA_URL_PATTERN = /^data:image\/(?:png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/]*={0,2}$/;

/** A lone surrogate half (which JSON encoders and decoders disagree about). */
const UNPAIRED_SURROGATE_PATTERN = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** `text` with unpaired surrogates replaced by U+FFFD. */
function replaceUnpairedSurrogates(text: string): string {
  return text.replace(UNPAIRED_SURROGATE_PATTERN, '\uFFFD');
}

/** Remove a share parameter without changing the other query parameters or their escaping. */
function withoutShareKeys(word: string): string {
  return word.replace(/([?&#;])(?:sk=[A-Za-z0-9_-]{16,64}&)+/gi, '$1')
    .replace(/[?&#;]sk=[A-Za-z0-9_-]{16,64}(?![A-Za-z0-9_-])/gi, '')
    .replace(/(^|[^A-Za-z0-9])sk=[A-Za-z0-9_-]{16,64}(?![A-Za-z0-9_-])/gi, '$1');
}

/** Links in board text can also be URL- or HTML-encoded. Keep ordinary text byte-for-byte. */
function scrubExportLinks(text: string): string {
  return text.replace(/\S+/g, (word) => {
    const clean = withoutShareKeys(word);
    if (!/[%&]/.test(clean)) return clean;
    let decoded = clean;
    for (let round = 0; round < 8; round++) {
      const next = decoded
        .replace(/(?:%[0-9a-f]{2})+/gi, (bytes) => {
          try { return decodeURIComponent(bytes); } catch { return bytes; }
        })
        .replace(/&#(?:x([0-9a-f]{1,6})|(\d{1,7}));/gi, (_, hex: string | undefined, decimal: string) =>
          String.fromCodePoint(Math.min(0x10ffff, hex ? parseInt(hex, 16) : Number(decimal))))
        .replace(/&amp;/gi, '&');
      if (decoded === next) break;
      decoded = next;
    }
    const scrubbed = withoutShareKeys(decoded);
    return scrubbed === decoded ? clean : scrubbed;
  });
}

/**
 * `JSON.stringify` replacer for board files: strings (other than image data
 * URLs, kept as they are) lose unpaired surrogates, so every reader parses
 * the file the same way.
 */
export function boardFileJsonReplacer(_key: string, value: unknown): unknown {
  return typeof value === 'string' && !IMAGE_DATA_URL_PATTERN.test(value) ? replaceUnpairedSurrogates(scrubExportLinks(value)) : value;
}

/** The title of an HTML document (its `<title>`, whitespace collapsed), if any. */
export function htmlDocumentTitle(html: string): string | undefined {
  const title = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html)?.[1]?.replace(/\s+/g, ' ').trim();
  return title === undefined || title === '' ? undefined : title;
}

/** Just the `<title>` tag of an embed's HTML (empty when it has none). */
export function htmlTitleTagFor(html: string): string {
  const title = htmlDocumentTitle(html);
  return title === undefined ? '' : `<title>${title.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</title>`;
}

/** Joins a text's lines with spaces, so each outline entry is one line. */
function joinLinesWithSpaces(text: string): string {
  return text.replace(/\s*[\r\n]+\s*/g, ' ').trim();
}

/** What an item contributes to the outline: a table its rows, anything else its words. */
function itemOutlineLines(item: BoardFileItem | undefined): string[] {
  if (item === undefined) return [];
  if (item.type === 'table') return item.rows.map((cells) => cells.join(' '));
  if ('text' in item) return [item.text];
  if (item.type === 'arrow' && item.label !== undefined) return [item.label];
  return [];
}

/**
 * The outline of a board file: the elements' words on their own lines in
 * the order given, read off their items (tables one line per row, cells
 * joined by spaces; a screen sketch each of its words; stand-in boxes
 * their labels). Elements without an item (stickers) add nothing.
 */
export function boardFileOutline(elements: readonly BoardElement[], items: readonly BoardFileItem[]): string {
  const itemsById = new Map(items.map((item) => [item.id, item]));
  return elements
    .flatMap((element) => {
      if (element.type === 'image' && element.sketch !== undefined) return (element.sketchWords ?? []).map((word) => word.text);
      return itemOutlineLines(itemsById.get(element.id));
    })
    .map(joinLinesWithSpaces)
    .filter((line) => line !== '')
    .join('\n');
}

/** Builds the board file of a board from its items. */
export function buildBoardFile(board: Board, items: readonly BoardFileItem[], options: BoardFileOptions = {}): BoardFile {
  const title = board.title.trim() !== '' ? board.title.trim() : BOARD_FILE_DEFAULT_TITLE;
  const ordered = options.readingOrder?.(board.content.elements) ?? board.content.elements;
  return {
    format: BOARD_FILE_FORMAT,
    version: BOARD_FILE_VERSION,
    title,
    ...(options.url !== undefined ? { url: options.url } : {}),
    ...(options.page !== undefined && options.page !== FIRST_PAGE_ID ? { page: options.page } : {}),
    ...(options.preview !== undefined ? { preview: options.preview } : {}),
    outline: boardFileOutline(ordered, items),
    items: [...items],
  };
}

/** The file's JSON text. */
export function serializeBoardFile(file: BoardFile): string {
  return JSON.stringify(file, boardFileJsonReplacer);
}

/** The download name of a board file: its title (at most 100 characters) plus `.json`. */
export function boardFileName(title: string): string {
  const stem = [...scrubExportLinks(title).trim()].slice(0, BOARD_FILE_NAME_MAX_CHARS).join('').trim();
  return `${stem !== '' ? stem : BOARD_FILE_DEFAULT_TITLE}.json`;
}

/** What {@link parseBoardFile} reads from any board file. */
export interface ParsedBoardFileHeader {
  title: string;
  url?: string;
  page?: PageId;
  /** The PNG data URL of the board, when the file has one. */
  preview?: string;
  /** `""` when the file has none. */
  outline: string;
}

/**
 * A board file read back: its items as drawn, or, from a file written
 * before items took that shape, its stored elements (normalized like any
 * stored board, broken ones dropped).
 */
export type ParsedBoardFile = ParsedBoardFileHeader & ({ holds: 'items'; items: BoardFileItem[] } | { holds: 'elements'; elements: BoardElement[] });

type Fields = Readonly<Record<string, unknown>>;

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function isOneOf<T extends string>(choices: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (choices as readonly string[]).includes(value);
}

/** Element types a board file only ever held as stored elements. */
const STORED_ONLY_TYPES: ReadonlySet<unknown> = new Set(['container', 'sticker', 'html', 'timer', 'link']);
/** Fields of a stored image that a drawn picture never has. */
const STORED_IMAGE_FIELDS = ['crop', 'video', 'href', 'style', 'alt', 'sketch'] as const;

/**
 * True for an item only a stored element looks like: a type only stored
 * boards have, a stored field, or a drawn item's field missing or in its
 * stored form (a named size, rows by id, an arrow without its two heads,
 * a stroke placed by `x`/`y` with flat points).
 */
function looksStored(item: Fields): boolean {
  if (STORED_ONLY_TYPES.has(item.type) || 'tilt' in item || 'textAlign' in item) return true;
  switch (item.type) {
    case 'note':
    case 'shape':
    case 'text':
      return !isFiniteNumber(item.size) || !isString(item.ink);
    case 'table':
      return !Array.isArray(item.rows) || isFields(item.cols);
    case 'arrow':
      return !Array.isArray(item.heads) || 'head' in item;
    case 'stroke':
      return 'x' in item || (Array.isArray(item.points) && typeof item.points[0] === 'number');
    case 'image':
      return STORED_IMAGE_FIELDS.some((field) => field in item);
    default:
      return false;
  }
}

/**
 * Whether a board file's items are stored elements (a file written before
 * items took their drawn shape): some item has a type, field or form only
 * a stored element has. An empty list, or one of bare pictures, reads as
 * drawn items.
 */
export function boardFileHoldsElements(items: readonly unknown[]): boolean {
  return items.some((item) => isFields(item) && looksStored(item));
}

function readBox(item: Fields): BoardFileBox | undefined {
  const { x, y, w, h } = item;
  return isFiniteNumber(x) && isFiniteNumber(y) && isFiniteNumber(w) && isFiniteNumber(h) ? { x, y, w, h } : undefined;
}

function readPoints(value: unknown): BoardFilePoint[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const points: BoardFilePoint[] = [];
  for (const point of value) {
    if (!Array.isArray(point) || point.length !== 2 || !isFiniteNumber(point[0]) || !isFiniteNumber(point[1])) return undefined;
    points.push([point[0], point[1]]);
  }
  return points;
}

function readRun(value: unknown): BoardFileRun | undefined {
  if (!isFields(value) || !isString(value.text)) return undefined;
  return {
    text: value.text,
    ...(value.bold === true ? { bold: true } : {}),
    ...(value.italic === true ? { italic: true } : {}),
    ...(value.code === true ? { code: true } : {}),
    ...(isString(value.link) ? { link: value.link } : {}),
  };
}

function readList<T>(value: unknown, read: (entry: unknown) => T | undefined): T[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const list: T[] = [];
  for (const entry of value) {
    const found = read(entry);
    if (found === undefined) return undefined;
    list.push(found);
  }
  return list;
}

const readNumber = (value: unknown): number | undefined => (isFiniteNumber(value) ? value : undefined);
const readString = (value: unknown): string | undefined => (isString(value) ? value : undefined);
const readTint = (value: unknown): string | null | undefined => (value === null || isString(value) ? value : undefined);
const readAlign = (value: unknown): TextAlign | undefined => (isOneOf(TEXT_ALIGNMENTS, value) ? value : undefined);

function readText(item: Fields): BoardFileText | undefined {
  const { text, size, ink, align } = item;
  if (!isString(text) || !isFiniteNumber(size) || !isString(ink) || !isOneOf(TEXT_ALIGNMENTS, align)) return undefined;
  const rich = readList(item.rich, readRun);
  return { text, ...(item.bold === true ? { bold: true } : {}), ...(rich !== undefined ? { rich } : {}), size, ink, align };
}

function readHeads(value: unknown): [ArrowHeadKind, ArrowHeadKind] | undefined {
  if (!Array.isArray(value) || value.length !== 2) return undefined;
  const [start, end] = value;
  return isOneOf(ARROW_HEAD_KINDS, start) && isOneOf(ARROW_HEAD_KINDS, end) ? [start, end] : undefined;
}

function readTable(item: Fields, base: BoardFileItemBase, box: BoardFileBox): BoardFileTable | undefined {
  const { head, color, size, ink } = item;
  const align = readAlign(item.align);
  const widths = readList(item.widths, readNumber);
  const heights = readList(item.heights, readNumber);
  const rows = readList(item.rows, (row) => readList(row, readString));
  if (typeof head !== 'boolean' || !isString(color) || !isFiniteNumber(size) || !isString(ink) || !align || !widths || !heights || !rows) return undefined;
  const aligns = readList(item.aligns, readAlign);
  const fills = readList(item.fills, (row) => readList(row, readTint));
  const cellInks = readList(item.cellInks, (row) => readList(row, readTint));
  return {
    ...base,
    type: 'table',
    ...box,
    head,
    color,
    size,
    ink,
    align,
    ...(aligns ? { aligns } : {}),
    widths,
    heights,
    rows,
    ...(fills ? { fills } : {}),
    ...(cellInks ? { cellInks } : {}),
  };
}

function readArrow(item: Fields, base: BoardFileItemBase): BoardFileArrow | undefined {
  const points = readPoints(item.points);
  const heads = readHeads(item.heads);
  if (!points || !heads || typeof item.dash !== 'boolean' || !isString(item.color)) return undefined;
  return {
    ...base,
    type: 'arrow',
    ...(isString(item.from) ? { from: item.from } : {}),
    ...(isString(item.to) ? { to: item.to } : {}),
    points,
    ...(item.route === 'straight' || item.route === 'curved' ? { route: item.route } : {}),
    heads,
    dash: item.dash,
    color: item.color,
    ...(isString(item.label) ? { label: item.label } : {}),
  };
}

/** One drawn item of a board file, or `undefined` when it is not one. */
export function readBoardFileItem(value: unknown): BoardFileItem | undefined {
  if (!isFields(value) || !isString(value.id)) return undefined;
  const base: BoardFileItemBase = { id: value.id, ...(isString(value.group) ? { group: value.group } : {}) };
  const turn = isFiniteNumber(value.turn) ? { turn: value.turn } : {};
  const link = isString(value.link) ? { link: value.link } : {};
  if (value.type === 'stroke') {
    const points = readPoints(value.points);
    const brush = isStrokeBrush(value.brush) ? { brush: value.brush } : {};
    return points && isString(value.color) && isFiniteNumber(value.width) ? { ...base, type: 'stroke', points, color: value.color, width: value.width, ...brush } : undefined;
  }
  if (value.type === 'arrow') return readArrow(value, base);
  const box = readBox(value);
  if (!box) return undefined;
  switch (value.type) {
    case 'section':
      return isString(value.color) && isString(value.text) ? { ...base, type: 'section', ...box, color: value.color, text: value.text } : undefined;
    case 'image':
      return isString(value.src) ? { ...base, type: 'image', ...box, ...turn, src: value.src, ...link } : undefined;
    case 'table':
      return readTable(value, base, box);
  }
  const text = readText(value);
  if (!text) return undefined;
  switch (value.type) {
    case 'note':
      return isString(value.color) ? { ...base, type: 'note', ...box, ...turn, color: value.color, ...text } : undefined;
    case 'text':
      return { ...base, type: 'text', ...box, ...turn, ...text };
    case 'shape':
      if (!isOneOf(SHAPE_KINDS, value.kind)) return undefined;
      return {
        ...base,
        type: 'shape',
        ...box,
        ...turn,
        kind: value.kind,
        ...(isString(value.color) ? { color: value.color } : {}),
        ...(isString(value.stroke) ? { stroke: value.stroke } : {}),
        ...text,
        ...link,
      };
    default:
      return undefined;
  }
}

/**
 * Reads a board file (text or parsed JSON). Returns `undefined` when it is
 * not a board file of a version this code reads. Items that are not items
 * of their kind are dropped. To put stored elements on a board, paste them
 * (fresh ids, offset to a free spot) with the paste edits.
 */
export function parseBoardFile(input: unknown): ParsedBoardFile | undefined {
  let value: unknown = input;
  if (typeof input === 'string') {
    try {
      value = JSON.parse(input);
    } catch {
      return undefined;
    }
  }
  if (!isFields(value)) return undefined;
  const { format, version, items } = value;
  if ((format !== BOARD_FILE_FORMAT && format !== LEGACY_BOARD_FILE_FORMAT) || version !== BOARD_FILE_VERSION || !Array.isArray(items)) return undefined;
  const header: ParsedBoardFileHeader = {
    title: isString(value.title) && value.title.trim() !== '' ? value.title.trim() : BOARD_FILE_DEFAULT_TITLE,
    ...(isString(value.url) ? { url: value.url } : {}),
    ...(isPageId(value.page) ? { page: value.page } : {}),
    ...(isString(value.preview) ? { preview: value.preview } : {}),
    outline: isString(value.outline) ? value.outline : '',
  };
  if (boardFileHoldsElements(items)) return { ...header, holds: 'elements', elements: parseBoardContent({ elements: items }).elements };
  return { ...header, holds: 'items', items: items.flatMap((item) => readBoardFileItem(item) ?? []) };
}
