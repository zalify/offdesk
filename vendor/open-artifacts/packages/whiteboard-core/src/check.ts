/**
 * Whole-board checks over the stored documents (see `codec.ts` for the
 * layout): what the editor would drop, refuse to sync or quietly repair.
 * Used by the type server's project check and by agent-side tools before
 * writing documents directly.
 *
 * Errors are what the board drops or refuses; warnings are what it repairs
 * on its own; info notes are harmless oddities.
 */

import { MEETING_INPUT, MEETING_PATH } from './meeting.ts';
import { anchoredIds } from './anchors.ts';
import {
  BOARD_CLAIM_PREFIX,
  BOARD_GRID_PATH,
  BOARD_INKS_PATH,
  BOARD_META_PATH,
  BOARD_STYLE_PATH,
  BOARD_TIMER_PATH,
  ELEMENTS_COLLECTION,
  MAX_SYNC_BOARD_BYTES,
  composeBoard,
  elementIdOfPath,
  refuseDocument,
  type DocumentValue,
} from './codec.ts';
import { UNKNOWN_SVG_PART, unknownSvgParts } from './drawn-svg/vetting.ts';
import { MAX_SVG_DATA_URL_CHARS, MAX_SVG_SOURCE_CHARS, UPLOADED_BLOB_PATH_PATTERN, normalizeImageSource } from './image-source.ts';
import { SCREEN_SKETCH_LIMITS } from './screen-sketch/limits.ts';
import { escapedJsonByteLength } from './json.ts';
import { normalizeClaimedAreas, normalizeElement } from './normalize.ts';
import { paintPlaceOfPath } from './paint-docs.ts';
import { normalizeStrokeReplay } from './stroke-replay.ts';
import { BOARD_PAGES_PATH, FIRST_PAGE_ID, isPageId } from './pages.ts';
import {
  DRAWING_STYLES,
  TEXT_ALIGNMENTS,
  MAX_ARROW_BOW,
  ELEMENT_ID_PATTERN,
  MAX_BOARD_ELEMENTS,
  FILL_COLOR_NAMES,
  STROKE_BRUSHES,
  TEXT_SIZE_PIXEL_RANGE,
  TEXT_SIZES,
  arrowEndIds,
  brushKeepsReplay,
  isBoxElement,
  isStrokeBrush,
  normalizeBoardTextSize,
  type BoardElement,
  type ElementId,
  type TableElement,
} from './schema.ts';
import { COLUMN_WIDTH_GUIDE, COLUMN_WIDTH_LIMITS, suggestedColumnWidth, tableRowIds, tableTintColor, toFiniteNumber, type TableData } from './table.ts';

/** Severity of a board finding. */
export type BoardCheckLevel = 'error' | 'warning' | 'info';

/** One finding, tied to a document path (`elements/n1`, `board/meta`, …) or a collection (`elements/`). */
export interface BoardCheckFinding {
  path: string;
  level: BoardCheckLevel;
  message: string;
}

/** Options of {@link checkBoardDocuments}. */
export interface BoardCheckOptions {
  /** How messages name a document (the type server passes `db/<path>.json`). Default: the path. */
  describe?: (path: string) => string;
  /** Whether an upload exists (`/_blob/<id>`); without it uploads are not checked. */
  blobExists?: (id: string) => boolean;
}

/* -------------------------------------------------------------------------- */
/* Drawings                                                                   */
/* -------------------------------------------------------------------------- */

/** More nested `<g>` than this and the page shows a grey box. */
export const MAX_DRAWING_GROUP_DEPTH = 5;
/** More `opacity` attributes than this and the page shows a grey box. */
export const MAX_DRAWING_OPACITY = 64;

/** The SVG text of a drawing's data URI: `undefined` when it does not decode. */
function drawingText(src: string): string | undefined {
  const comma = src.indexOf(',');
  if (comma < 0) return undefined;
  const body = src.slice(comma + 1);
  try {
    if (src.slice(0, comma).endsWith(';base64')) {
      const binary = atob(body.replace(/\s+/g, ''));
      return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
    }
    // The page drops line breaks and tabs before decoding.
    return decodeURIComponent(body.replace(/[\t\n\r]/g, ''));
  } catch {
    return undefined;
  }
}

/** Deepest nesting of `<g>` in an SVG text. */
function groupDepth(svg: string): number {
  let depth = 0;
  let deepest = 0;
  for (const match of svg.matchAll(/<(\/?)g(?=[\s/>])[^>]*?(\/?)>/g)) {
    if (match[1]) depth = Math.max(0, depth - 1);
    else if (!match[2]) deepest = Math.max(deepest, ++depth);
  }
  return deepest;
}

const countText = (count: number): string => count.toLocaleString('en-US');

/** Findings about a drawing over {@link MAX_SVG_SOURCE_CHARS} or {@link MAX_SVG_DATA_URL_CHARS}, with how much to cut. */
function drawingSizeFindings(src: string, svg: string, base64: boolean): Array<[BoardCheckLevel, string]> {
  const findings: Array<[BoardCheckLevel, string]> = [];
  if (svg.length > MAX_SVG_SOURCE_CHARS) {
    findings.push([
      'error',
      `The SVG is ${countText(svg.length)} characters, over the ${countText(MAX_SVG_SOURCE_CHARS)} limit: cut at least ${countText(svg.length - MAX_SVG_SOURCE_CHARS)}. The drawing shows as an empty picture.`,
    ]);
  }
  const stored = base64 ? src.length : 'data:image/svg+xml;base64,'.length + 4 * Math.ceil(new TextEncoder().encode(svg).length / 3);
  if (src.length > MAX_SVG_DATA_URL_CHARS) {
    findings.push([
      'error',
      `The SVG data URI is ${countText(src.length)} characters, over the ${countText(MAX_SVG_DATA_URL_CHARS)} limit: cut at least ${countText(src.length - MAX_SVG_DATA_URL_CHARS)}. The drawing shows as an empty picture.`,
    ]);
  } else if (stored > MAX_SVG_DATA_URL_CHARS) {
    findings.push([
      'error',
      `Stored as base64 this drawing takes ${countText(stored)} characters, over the ${countText(MAX_SVG_DATA_URL_CHARS)} limit: cut its SVG by at least ${countText(Math.ceil(((stored - MAX_SVG_DATA_URL_CHARS) * 3) / 4))} characters. The drawing shows as an empty picture.`,
    ]);
  }
  return findings;
}

/**
 * What keeps a screen sketch from being drawn: markup the board cannot take,
 * or no width.
 */
function screenSketchFindings(stored: { [field: string]: unknown }): string[] {
  const findings: string[] = [];
  const markup = stored.sketch as string;
  const most = SCREEN_SKETCH_LIMITS.chars;
  if (markup.trim() === '' || markup.length > most) findings.push(`A screen sketch needs markup of 1 to ${most} characters; the board shows a grey box.`);
  if (typeof stored.w !== 'number' || !Number.isFinite(stored.w)) findings.push('A screen sketch needs a numeric width "w" to be drawn; the board shows a grey box.');
  return findings;
}

/**
 * Findings about an image's SVG drawing (`data:image/svg+xml…`): a raw `#`,
 * a URI that does not decode or holds no `<svg>`, a drawing over the size
 * limits (saying by how much), and what makes the page
 * show a grey box instead (nesting, opacity layers, parts it does not know).
 * Empty for any other source.
 */
export function drawingFindings(src: unknown): Array<[BoardCheckLevel, string]> {
  if (typeof src !== 'string' || !src.startsWith('data:image/svg+xml')) return [];
  const base64 = src.slice(0, Math.max(0, src.indexOf(','))).endsWith(';base64');
  if (!base64 && src.includes('#')) {
    return [['error', 'A "#" in an SVG data URI ends it: write a colour as %23F6BD78 (and a lone % as %25). The drawing shows as an empty picture.']];
  }
  const svg = drawingText(src);
  if (svg === undefined) return [['error', 'The SVG data URI does not decode (a lone % is written %25).']];
  const findings = drawingSizeFindings(src, svg, base64);
  if (!/^\s*(?:<\?xml[^>]*\?>\s*)?<svg[\s>]/i.test(svg)) return [...findings, ['error', 'The SVG data URI holds no <svg> element.']];
  const depth = groupDepth(svg);
  if (depth > MAX_DRAWING_GROUP_DEPTH) {
    findings.push(['error', `<g> groups nest ${depth} deep; with more than ${MAX_DRAWING_GROUP_DEPTH} nested <g> the page shows a grey box instead of the drawing. Flatten the groups.`]);
  }
  const opacity = svg.match(/\sopacity\s*=/g)?.length ?? 0;
  if (opacity > MAX_DRAWING_OPACITY) {
    findings.push(['error', `${opacity} opacity attributes; from the ${MAX_DRAWING_OPACITY + 1}th the page shows a grey box instead of the drawing. Use fill-opacity / stroke-opacity, or fewer.`]);
  }
  if (normalizeImageSource(src) === undefined) return findings; // reported as a source the board does not allow
  const parts = unknownSvgParts(svg).filter((part) => !(part === UNKNOWN_SVG_PART && findings.length));
  if (parts.length) {
    findings.push([
      'error',
      `The page shows a grey box instead of this drawing: it has ${parts.join(', ')}. Keep to path, rect, circle, ellipse, line, polyline, polygon, g, defs and gradients with plain attributes.`,
    ]);
  }
  return findings;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Hex keys of the inks document. */
const INK_KEY_PATTERN = /^[0-9a-f]{6}$/;

/**
 * Findings about a stored table's column widths: a `w` that is not a
 * number is dropped (the column is fitted to its text instead), one
 * outside {@link COLUMN_WIDTH_LIMITS} is kept within them, and, given the
 * normalized `table`, one narrower than {@link suggestedColumnWidth}
 * breaks its longest word across lines.
 */
export function tableColumnFindings(cols: unknown, table?: TableData): Array<[BoardCheckLevel, string]> {
  if (typeof cols !== 'object' || cols === null || Array.isArray(cols)) return [];
  const findings: Array<[BoardCheckLevel, string]> = [];
  const { min, max } = COLUMN_WIDTH_LIMITS;
  for (const [id, column] of Object.entries(cols)) {
    if (typeof column !== 'object' || column === null || !('w' in column) || column.w === undefined) continue;
    const width = toFiniteNumber(column.w);
    if (width === undefined) {
      findings.push(['warning', `Column ${id}'s "w" is its width, a number from ${min} to ${max}: the board ignores ${JSON.stringify(column.w)} and fits the column to its text.`]);
    } else if (width < min || width > max) {
      findings.push(['info', `Column ${id}'s "w" of ${width} is outside ${min}–${max}: the board draws it ${Math.round(Math.min(max, Math.max(min, width)))} wide.`]);
    } else if (table?.cols[id] !== undefined) {
      const least = suggestedColumnWidth(table, id);
      if (width < least) {
        findings.push(['info', `Column ${id} is ${width} wide, narrower than its longest word wants: give it a "w" of at least ${least} (${COLUMN_WIDTH_GUIDE.perLetter} for each letter of that word, plus ${COLUMN_WIDTH_GUIDE.pad}).`]);
      }
    }
  }
  return findings;
}

/**
 * Findings about a stored table's `fills` and `heat`: colors that are not
 * a block color name or `#rrggbb`, and rows or columns the table does not
 * have (the board ignores both). `""` clears a color and is not reported.
 */
export function tableTintFindings(fills: unknown, heat: unknown, table: TableData & Pick<TableElement, 'head'>): Array<[BoardCheckLevel, string]> {
  const findings: Array<[BoardCheckLevel, string]> = [];
  const look = (where: string, value: unknown, known: boolean): void => {
    if (!known) findings.push(['warning', `${where} names a row or column the table does not have: the board ignores it.`]);
    else if (value !== '' && tableTintColor(value) === undefined) {
      findings.push(['warning', `${where} is ${JSON.stringify(value)}, not a table color (${FILL_COLOR_NAMES} or #rrggbb): the board ignores it.`]);
    }
  };
  for (const [rowId, cells] of isPlainObject(fills) ? Object.entries(fills) : []) {
    for (const [colId, value] of isPlainObject(cells) ? Object.entries(cells) : []) {
      look(`"fills" ${rowId} / ${colId}`, value, Object.hasOwn(table.rows, rowId) && Object.hasOwn(table.cols, colId));
    }
  }
  const heatMaps = isPlainObject(heat) ? heat : {};
  const headRowId = table.head ? tableRowIds(table)[0] : undefined;
  const shaded = { cols: 0, rows: 0 };
  for (const axis of ['cols', 'rows'] as const) {
    const colors = heatMaps[axis];
    for (const [id, value] of isPlainObject(colors) ? Object.entries(colors) : []) {
      if (axis === 'rows' && id === headRowId) findings.push(['warning', `"heat" rows ${id} is the header row, which is never shaded: the board ignores it.`]);
      else look(`"heat" ${axis} ${id}`, value, Object.hasOwn(table[axis], id));
      if (value !== '') shaded[axis] += 1;
    }
  }
  if (shaded.cols > 0 && shaded.rows > 0) {
    findings.push(['info', '"heat" shades both columns and rows; where they cross, the column\'s shade shows. Heat maps read best along one axis: keep "cols" or "rows".']);
  }
  return findings;
}

/** A stored "size" the board does not take: on items with text, a named size or a pixel size from 8 to 400. */
function textSizeFinding(size: unknown, element: BoardElement): string | undefined {
  if (size === undefined) return undefined;
  const hasText = element.type === 'text' || element.type === 'note' || element.type === 'shape' || element.type === 'table';
  if (hasText ? normalizeBoardTextSize(size) !== undefined : (TEXT_SIZES as readonly unknown[]).includes(size)) return undefined;
  const range = TEXT_SIZE_PIXEL_RANGE;
  return `"size" is ${JSON.stringify(size)}; size is one of ${TEXT_SIZES.join(', ')}${hasText ? `, or a pixel size from ${range.min} to ${range.max}` : ''}. The board ignores it.`;
}

/**
 * Findings about a stored arrow's `flow`: it moves only a dashed line and is
 * exactly `true`; anything else is dropped and the line stands still.
 */
export function arrowFlowFindings(arrow: Record<string, unknown>): Array<[BoardCheckLevel, string]> {
  if (arrow.flow === undefined) return [];
  if (arrow.flow !== true) return [['warning', `"flow" is ${JSON.stringify(arrow.flow)}; it is true or left out. The board drops it and the line stands still.`]];
  if (arrow.dash !== true) return [['warning', '"flow" moves the dashes of a dashed line: add "dash": true, or the board drops "flow" and draws a still solid line.']];
  return [];
}

/** Findings about a stroke's brush and replay recipe, read with its paint documents. */
export function strokeBrushFindings(stroke: { brush?: unknown; wet?: unknown; widths?: unknown }): Array<[BoardCheckLevel, string]> {
  const findings: Array<[BoardCheckLevel, string]> = [];
  const { brush, wet } = stroke;
  const known = isStrokeBrush(brush);
  if (brush !== undefined && !known) {
    findings.push(['warning', `"brush" is ${JSON.stringify(brush)}; a stroke's brush is one of ${STROKE_BRUSHES.join(', ')}, or left out. The board drops it and draws a plain pen line.`]);
  }
  if (known && stroke.widths !== undefined) findings.push(['warning', `"widths" is for plain pen lines: the board drops it on a ${brush} stroke.`]);
  if (wet !== undefined) {
    if (!brushKeepsReplay(known ? brush : undefined)) findings.push(['warning', '"wet" is kept only on pencil, marker and watercolor strokes: the board drops it.']);
    else if (normalizeStrokeReplay(wet) === undefined) findings.push(['warning', '"wet" is not a replay recipe the board reads: the board drops it and draws the stroke without it.']);
  }
  return findings;
}

const PAGE_SHAPE = '{"pages": {<id>: {"name", "at", "parent"}}}';

/** Findings about `board/pages`: its shape, its ids, and each page's fields. */
export function pagesFindings(record: Record<string, unknown>): Array<[BoardCheckLevel, string]> {
  const findings: Array<[BoardCheckLevel, string]> = [];
  const extra = Object.keys(record).filter((key) => key !== 'pages');
  if (extra.length > 0) findings.push(['warning', `It is ${PAGE_SHAPE}; the board ignores ${extra.map((key) => JSON.stringify(key)).join(', ')}.`]);
  if (!isPlainObject(record.pages)) {
    findings.push(['error', `"pages" is {<id>: {"name", "at", "parent"}}: the board lists no pages.`]);
    return findings;
  }
  const ids = new Set(Object.keys(record.pages));
  for (const [id, page] of Object.entries(record.pages)) {
    if (!isPageId(id)) {
      findings.push(['error', `${JSON.stringify(id)} is not a page id: a lowercase letter, then up to 23 lowercase letters or digits (p and a number). The board drops it.`]);
      continue;
    }
    if (!isPlainObject(page)) {
      findings.push(['error', `pages.${id} is {"name", "at", "parent"}: the board drops it.`]);
      continue;
    }
    if (page.name !== undefined && typeof page.name !== 'string') findings.push(['warning', `pages.${id}.name is the page's name, a string: the board shows it unnamed.`]);
    if (page.at !== undefined && (typeof page.at !== 'number' || !Number.isFinite(page.at))) findings.push(['warning', `pages.${id}.at is a number that sorts the list: the board puts it after the page before it.`]);
    if (page.parent !== undefined && page.parent !== null && !(isPageId(page.parent) && ids.has(page.parent) && page.parent !== id)) {
      findings.push(['warning', `pages.${id}.parent is the id of another page here, or null: the board lists it at the top level.`]);
    }
    if (page.gone !== undefined && typeof page.gone !== 'boolean') findings.push(['warning', `pages.${id}.gone is true for a deleted page: the board ignores it.`]);
  }
  return findings;
}

/** True for paths the board reads. */
function isKnownPath(path: string): boolean {
  return (
    path === BOARD_META_PATH ||
    path === BOARD_STYLE_PATH ||
    path === MEETING_PATH ||
    MEETING_INPUT.test(path) ||
    path.startsWith('looks/') ||
    path === BOARD_TIMER_PATH ||
    path === BOARD_INKS_PATH ||
    path === BOARD_GRID_PATH ||
    path === BOARD_PAGES_PATH ||
    path.startsWith(BOARD_CLAIM_PREFIX) ||
    path.startsWith(`${ELEMENTS_COLLECTION}/`) ||
    paintPlaceOfPath(path) !== undefined
  );
}

/**
 * Checks a board's documents (path → parsed value). Covers the meta
 * document, sync limits, element validity, drawing order, the element cap,
 * arrow ends, inks and agent claims.
 */
export function checkBoardDocuments(
  documents: ReadonlyMap<string, DocumentValue>,
  options: BoardCheckOptions = {},
): BoardCheckFinding[] {
  const describe = options.describe ?? ((path: string) => path);
  const findings: BoardCheckFinding[] = [];
  const add = (path: string, level: BoardCheckLevel, message: string): void => void findings.push({ path, level, message });

  // The meta document: title and drawing order.
  const pin = documents.get(BOARD_STYLE_PATH)?.pinnedStyle;
  if (pin !== undefined && pin !== false && !(DRAWING_STYLES as readonly unknown[]).includes(pin))
    add(BOARD_STYLE_PATH, 'warning', 'The drawing style is unknown. Choose one of ' + DRAWING_STYLES.join(', ') + '.');
  const meta = documents.get(BOARD_META_PATH);
  const order: unknown[] = Array.isArray(meta?.order) ? meta.order : [];
  if (meta === undefined) {
    add(BOARD_META_PATH, 'error', 'Missing: the board has no title or drawing order. Write {"v": 1, "title": "…", "order": []}.');
  } else {
    if (!Array.isArray(meta.order)) add(BOARD_META_PATH, 'error', '"order" must be an array of element ids, back to front.');
    if (typeof meta.title !== 'string') add(BOARD_META_PATH, 'warning', '"title" should be a string: the board shows no title.');
    const seen = new Set<unknown>();
    for (const id of order) {
      if (typeof id !== 'string' || !ELEMENT_ID_PATTERN.test(id)) add(BOARD_META_PATH, 'warning', `"order" holds ${JSON.stringify(id)}, which is not an element id: it is skipped.`);
      else if (seen.has(id)) add(BOARD_META_PATH, 'warning', `"order" lists ${id} more than once: only the first counts.`);
      seen.add(id);
    }
  }

  // Sync limits.
  let boardBytes = 0;
  for (const [path, value] of documents) {
    boardBytes += escapedJsonByteLength(value);
    const refusal = refuseDocument(path, value, 0);
    if (refusal !== undefined) add(path, 'error', refusal);
    if (!isKnownPath(path)) add(path, 'info', 'The board does not read this document.');
    else if (path.startsWith(`${ELEMENTS_COLLECTION}/`) && elementIdOfPath(path) === undefined) {
      add(path, 'error', 'Not a valid element id (1–40 of A–Z a–z 0–9 _ . ~ : @ + -): the board ignores this document.');
    }
  }
  if (boardBytes > MAX_SYNC_BOARD_BYTES) {
    add(
      `${ELEMENTS_COLLECTION}/`,
      'warning',
      `The board is ${Math.ceil(boardBytes / 1024)} KB, over the 3.5 MB a board holds: pages stop saving. Remove inline images or embeds (an image is an upload, not a data: URI), or split the board.`,
    );
  }

  // Elements against the drawing order.
  const composed = composeBoard(documents);
  for (const path of composed.dangling) {
    add(BOARD_META_PATH, 'warning', `"order" lists ${path.slice(ELEMENTS_COLLECTION.length + 1)}, but ${describe(path)} does not exist.`);
  }
  const ordered = new Set(order.filter((id): id is string => typeof id === 'string'));
  const kept: BoardElement[] = [];
  const taken = new Set<ElementId>();
  for (const raw of composed.content.elements) {
    const path = `${ELEMENTS_COLLECTION}/${raw.id}`;
    const stored = documents.get(path);
    if (stored?.type === 'image' && typeof stored.sketch === 'string') {
      for (const message of screenSketchFindings(stored)) add(path, 'error', message);
    } else if (stored?.type === 'image') {
      const drawing = drawingFindings(stored.src);
      for (const [level, message] of drawing) add(path, level, message);
      if (!drawing.some(([level]) => level === 'error') && normalizeImageSource(stored.src) === undefined) {
        add(path, 'error', 'The image "src" is not allowed: use an uploaded /_blob/<id> URL, an https URL, or a small data: URL. It shows as an empty drawing.');
      }
      if (stored.style !== undefined) {
        if (typeof stored.src !== 'string' || !stored.src.startsWith('data:image/svg+xml')) {
          add(path, 'warning', 'Only SVG drawings take a "style": the board ignores it on this image.');
        } else if (!(DRAWING_STYLES as readonly unknown[]).includes(stored.style)) {
          add(path, 'error', `"style" is ${JSON.stringify(stored.style)}; a drawing's style is one of ${DRAWING_STYLES.join(', ')}. The board draws it without one.`);
        }
      }
      const blob = typeof stored.src === 'string' && UPLOADED_BLOB_PATH_PATTERN.test(stored.src) ? stored.src.slice(-32) : undefined;
      if (blob && options.blobExists && !options.blobExists(blob)) {
        add(path, 'error', `/_blob/${blob} is not an upload of this board: upload the image first and use the url it prints.`);
      }
    }
    if (stored?.type === 'arrow') {
      if (stored.bowAt !== undefined && (typeof stored.bowAt !== 'number' || Math.abs(stored.bowAt - 0.5) > MAX_ARROW_BOW / 2))
        add(path, 'warning', 'The curve position bowAt should be a number between -0.25 and 1.25.');
      for (const [level, message] of arrowFlowFindings(stored)) add(path, level, message);
    }
    if (raw.type === 'stroke') {
      for (const [level, message] of strokeBrushFindings(raw)) add(path, level, message);
    }
    if (stored?.page !== undefined && !isPageId(stored.page)) {
      add(path, 'error', '"page" is the id of the page it is on (from board/pages, or the page in the view context), or left out for the first page, p1. The board puts it on p1.');
    }
    const element = normalizeElement(raw, taken);
    if (element === undefined) {
      add(path, 'error', `Not a valid ${typeof raw.type === 'string' ? `"${raw.type}" ` : ''}element: the board drops it.`);
      continue;
    }
    if (element.id !== raw.id) add(path, 'warning', `The id ${raw.id} is taken: the board gives this element the id ${element.id}.`);
    const size = textSizeFinding(stored?.size, element);
    if (size !== undefined) add(path, 'error', size);
    if (element.type === 'sticker' && stored?.cell !== undefined) {
      if (!element.cell) add(path, 'warning', 'The sticker needs a table id and a row id to follow a cell.');
      else {
        const [id, row] = element.cell;
        const table = documents.get(`elements/${id}`);
        if (table?.type !== 'table' || !table.rows || !Object.hasOwn(table.rows, row))
          add(path, 'warning', 'The referenced table row is missing. The sticker keeps its last location.');
      }
    }
    if (element.type === 'table') {
      const aligns = stored?.aligns;
      if (aligns !== undefined) {
        if (!aligns || typeof aligns !== 'object' || Array.isArray(aligns))
          add(path, 'warning', 'Set aligns to a map of column ids and alignments.');
        else for (const [col, side] of Object.entries(aligns)) {
          if (side === '') continue;
          if (!Object.hasOwn(element.cols, col)) add(path, 'warning', `The column "${col}" in aligns is missing.`);
          else if (!(TEXT_ALIGNMENTS as readonly unknown[]).includes(side))
            add(path, 'warning', `Choose left, center, right or an empty string for the alignment of column "${col}".`);
        }
      }
      for (const [level, message] of [...tableColumnFindings(stored?.cols, element), ...tableTintFindings(stored?.fills, stored?.heat, element)]) add(path, level, message);
    }
    taken.add(element.id);
    kept.push(element);
    if (!ordered.has(raw.id)) add(path, 'warning', `Not listed in ${describe(BOARD_META_PATH)} "order": it is drawn on top of everything.`);
  }
  const keptIds = new Set(kept.map((element) => element.id));
  for (const element of kept) {
    for (const target of anchoredIds(element)) {
      const path = `${ELEMENTS_COLLECTION}/${element.id}`;
      if (target === element.id) add(path, 'warning', `It links to itself (#element=${target}): following the link goes nowhere.`);
      else if (!keptIds.has(target)) add(path, 'warning', `It links to #element=${target}, which is not on the board: point it at an element that is, or remove the link.`);
    }
  }
  if (kept.length > MAX_BOARD_ELEMENTS) {
    add(`${ELEMENTS_COLLECTION}/`, 'warning', `${kept.length} elements; a board shows at most ${MAX_BOARD_ELEMENTS.toLocaleString('en-US')}, across all its pages, and drops the rest.`);
  }

  // Arrow ends attach to boxes that exist.
  const boxes = new Set(kept.filter(isBoxElement).map((element) => element.id));
  for (const element of kept) {
    if (element.type !== 'arrow') continue;
    for (const end of arrowEndIds(element)) {
      if (!boxes.has(end)) {
        add(`${ELEMENTS_COLLECTION}/${element.id}`, 'error', `The arrow points to ${end}, which is missing or cannot hold an arrow end: the board drops the arrow.`);
      }
    }
  }

  // An arrow shows only when both its ends are on one page.
  const storedPage = (id: ElementId): string => {
    const page = documents.get(`${ELEMENTS_COLLECTION}/${id}`)?.page;
    return isPageId(page) ? page : FIRST_PAGE_ID;
  };
  for (const element of kept) {
    if (element.type !== 'arrow') continue;
    const [from, to] = arrowEndIds(element);
    if (from === undefined || to === undefined || storedPage(from) === storedPage(to)) continue;
    add(
      `${ELEMENTS_COLLECTION}/${element.id}`,
      'warning',
      `It joins ${from} (page ${storedPage(from)}) and ${to} (page ${storedPage(to)}): an arrow joins two things on one page, so it shows on neither. Move one end's element to the other's page, or remove the arrow.`,
    );
  }

  // Pages.
  const pagesDocument = documents.get(BOARD_PAGES_PATH);
  if (pagesDocument !== undefined) for (const [level, message] of pagesFindings(pagesDocument)) add(BOARD_PAGES_PATH, level, message);

  // Snap to grid, set from the page for everyone.
  const grid = documents.get(BOARD_GRID_PATH);
  if (grid !== undefined && 'snap' in grid && typeof grid.snap !== 'boolean') add(BOARD_GRID_PATH, 'warning', '"snap" must be true or false: the board ignores it.');

  // Custom inks.
  const colors = documents.get(BOARD_INKS_PATH)?.colors;
  if (colors !== undefined) {
    if (typeof colors !== 'object' || colors === null || Array.isArray(colors)) {
      add(BOARD_INKS_PATH, 'warning', '"colors" must map "rrggbb" hex keys to times: the board ignores it.');
    } else {
      for (const [key, at] of Object.entries(colors)) {
        if (!INK_KEY_PATTERN.test(key) || typeof at !== 'number' || !Number.isFinite(at)) {
          add(BOARD_INKS_PATH, 'warning', `The ink ${JSON.stringify(key)} is not a lower-case "rrggbb" key with a time: it is skipped.`);
        }
      }
    }
  }

  // Agent claims: `{}` ends one; one that still frames something should end once the work is written.
  for (const [path, value] of documents) {
    if (!path.startsWith(BOARD_CLAIM_PREFIX)) continue;
    const key = path.slice(BOARD_CLAIM_PREFIX.length);
    const [claim] = normalizeClaimedAreas([{ ...value, key }]);
    const marks = [
      claim?.x !== undefined ? 'an area' : '',
      claim?.ids !== undefined ? `${claim.ids.length} element${claim.ids.length === 1 ? '' : 's'}` : '',
    ].filter((mark) => mark !== '');
    if (marks.length > 0) {
      add(path, 'warning', `This claim still frames ${marks.join(' and ')} for everyone: once the work is written, set it to {} so the frame goes.`);
    } else if (Object.keys(value).length > 0) {
      add(path, 'warning', 'The board reads no area or elements from this claim (x, y, w, h are numbers; ids are element ids): it frames nothing. Set it to {} once the work is written.');
    }
  }

  return findings;
}
