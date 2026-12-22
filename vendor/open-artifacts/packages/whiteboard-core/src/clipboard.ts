/**
 * Board clipboard data: how copied elements travel between boards (and
 * between artifacts) and what plain text a copy carries for other apps.
 *
 * DOM-free. The editor owns the clipboard events: on copy it collects the
 * elements that move together, calls {@link boardClipboardCopy} and writes
 * `text/plain` plus {@link artifactClipboardHtml}; on paste it reads
 * `text/html` with {@link parseArtifactClipboardHtml} and hands the data to
 * {@link readBoardClipboardElements} and the paste edits.
 *
 * The payload rides inside the HTML flavor as a base64 attribute on a
 * `<span>` wrapping the escaped plain text, so other apps paste the text and
 * artifacts get the structured data back.
 */

import { ARTIFACT_ID } from '@openartifactsai/protocol';
import { parseBoardContent } from './normalize.ts';
import { orderCopyForReading } from './reading-order.ts';
import { HEX_COLOR_PATTERN, arrowEndIds, omitAuthorshipFields, type BoardElement, type ElementId, type TableElement } from './schema.ts';
import { copiedLines, copiedLinesText, copiedRun, lineWordsWithAddresses, type CopiedRun } from './copied-lines.ts';
import { copiedLinesHtml, copiedRunsHtml, escapeClipboardHtml } from './copied-html.ts';
import { htmlPieces } from './html-tags.ts';
import type { ElementMeasures } from './geometry.ts';
import { tableCellGrid, tableCellTextAlign, tableColumnIds, tableRowIds, tableToTsv } from './table.ts';
import { tableCellFill, tableCellToneFill } from './table-tints.ts';
import { blockColorHex, contrastRatio, parseRgbaColor, strongerContrastColor } from './theme.ts';
import { TEXT_PROFILE_BY_ELEMENT_TYPE, plainTextOfMarkup, textLinesWithSpans } from './text/markup.ts';
import { breakMarkdownLinkSyntax } from './text-limits.ts';
import { OWN_TABLE_ATTRIBUTES } from './pasted-grid.ts';

/* -------------------------------------------------------------------------- */
/* Artifact clipboard payload                                                 */
/* -------------------------------------------------------------------------- */

/** The payload kind whiteboard copies carry. */
export const BOARD_CLIPBOARD_KIND = 'whiteboard-elements';

/** The HTML attribute holding an artifact clipboard payload. */
export const ARTIFACT_CLIPBOARD_ATTRIBUTE = 'data-appifact-object';

/**
 * Finds the payload attribute in clipboard HTML; group 1 is the base64 payload. `data-open-artifact-object` is the
 * name a copy from before the rename carries (it also carries `data-appifact-object`, first).
 */
export const ARTIFACT_CLIPBOARD_PATTERN = /\bdata-(?:open-artifacts?|appifact)-object="([A-Za-z0-9+/=]+)"/;

/** The version marker inside every payload (bumped on incompatible changes). */
export const ARTIFACT_CLIPBOARD_VERSION = 1;

/** A clipboard payload: what kind of thing was copied and its data, and the artifact it was copied from when known. */
export interface ClipboardPayload<T = unknown> {
  kind: string;
  data: T;
  from?: string;
}

/** The JSON stored in the payload attribute. */
interface StoredClipboardPayload {
  openArtifacts?: typeof ARTIFACT_CLIPBOARD_VERSION;
  /** The version marker of a copy from before the rename (beside `appifact`). */
  openArtifact?: typeof ARTIFACT_CLIPBOARD_VERSION;
  appifact?: typeof ARTIFACT_CLIPBOARD_VERSION;
  kind: string;
  data: unknown;
  from?: string;
}

/** Bytes per `String.fromCharCode` call, so large payloads do not overflow the stack. */
const BASE64_CHUNK = 32768;

/** Base64 of a string's UTF-8 bytes (or of raw bytes). */
export function encodeClipboardUtf8(input: string | Uint8Array): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (let index = 0; index < bytes.length; index += BASE64_CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(index, index + BASE64_CHUNK));
  }
  return btoa(binary);
}

/** The UTF-8 text of base64, or `undefined` when it is not valid base64. */
export function decodeClipboardUtf8(base64: string): string | undefined {
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return new TextDecoder().decode(bytes);
  } catch {
    return undefined;
  }
}

export { escapeClipboardHtml };

/** Plain text as clipboard HTML: escaped, its line breaks kept, and spaced as typed when it holds a tab. */
export function plainTextClipboardHtml(text: string): string {
  const lines = escapeClipboardHtml(text).split(/\r\n|\r|\n/).join('<br>');
  return text.includes('\t') ? `<span style="white-space:pre-wrap">${lines}</span>` : lines;
}

/**
 * The `text/html` flavor of a copy: a `<span>` carrying the payload in
 * {@link ARTIFACT_CLIPBOARD_ATTRIBUTE} and showing `html`, or `text` when
 * there is no HTML of the copy.
 */
export function artifactClipboardHtml(payload: ClipboardPayload, text: string, html?: string): string {
  return `<span ${artifactClipboardAttributes(payload)}>${html ?? plainTextClipboardHtml(text)}</span>`;
}

/** The attributes that carry a payload on an element of clipboard HTML (the copy's `<span>`, or a picture of it). */
export function artifactClipboardAttributes(payload: ClipboardPayload): string {
  const stored: StoredClipboardPayload = { appifact: ARTIFACT_CLIPBOARD_VERSION, openArtifacts: ARTIFACT_CLIPBOARD_VERSION, kind: payload.kind, data: payload.data };
  if (payload.from !== undefined) stored.from = payload.from;
  const encoded = encodeClipboardUtf8(JSON.stringify(stored));
  return `${ARTIFACT_CLIPBOARD_ATTRIBUTE}="${encoded}" data-open-artifacts-object="${encoded}"`;
}

/** The payload inside clipboard HTML, or `undefined` when it carries none (or a broken one). */
export function parseArtifactClipboardHtml(html: string): ClipboardPayload | undefined {
  const encoded = html === '' ? undefined : ARTIFACT_CLIPBOARD_PATTERN.exec(html)?.[1];
  if (encoded === undefined) return undefined;
  const json = decodeClipboardUtf8(encoded);
  if (json === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(json);
    if (typeof value !== 'object' || value === null) return undefined;
    const record = value as Partial<StoredClipboardPayload>;
    if ((record.appifact ?? record.openArtifacts ?? record.openArtifact) !== ARTIFACT_CLIPBOARD_VERSION || typeof record.kind !== 'string' || !Object.hasOwn(record, 'data')) return undefined;
    return { kind: record.kind, data: record.data, ...(typeof record.from === 'string' && ARTIFACT_ID.test(record.from) ? { from: record.from } : {}) };
  } catch {
    return undefined;
  }
}

/**
 * The words of items copied from a board, for pasting into a text: their
 * stored texts, one after another, when every item copied holds formatted
 * text (notes, shapes, text); `undefined` for any other clipboard HTML.
 */
export function copiedItemsText(html: string): string | undefined {
  const payload = parseArtifactClipboardHtml(html);
  if (payload?.kind !== BOARD_CLIPBOARD_KIND || !Array.isArray(payload.data) || payload.data.length === 0) return undefined;
  const texts: string[] = [];
  for (const item of payload.data as unknown[]) {
    const { type, text } = typeof item === 'object' && item !== null ? (item as { type?: unknown; text?: unknown }) : {};
    if (typeof type !== 'string' || typeof text !== 'string' || !Object.hasOwn(TEXT_PROFILE_BY_ELEMENT_TYPE, type)) return undefined;
    if (TEXT_PROFILE_BY_ELEMENT_TYPE[type as keyof typeof TEXT_PROFILE_BY_ELEMENT_TYPE]?.marks !== 'on') return undefined;
    if (text.trim() !== '') texts.push(text);
  }
  return texts.join('\n');
}

/**
 * True when pasted text is just the names (or paths) of the pasted files,
 * as file managers put them beside the files themselves, or a lone URL, or
 * when the pasted `html` is a lone picture (a page's "Copy image" puts the
 * picture's address or name in the text); the files then win over the text.
 */
export function clipboardTextIsFileNames(files: readonly { name: string }[], text: string, html?: string): boolean {
  if (html !== undefined && lonePictureHtml(html)) return true;
  const trimmed = text.trim();
  if (trimmed === '' || /^https?:\/\/\S+$/.test(trimmed)) return true;
  const names = new Set(files.map((file) => file.name));
  return trimmed.split(/\r\n|\r|\n/).every((line) => names.has(clipboardFileBaseName(line)));
}

/** Whether clipboard HTML was written by an open artifact (a board, a text field, another artifact). */
export function ownClipboardHtml(html: string): boolean {
  return html.includes(ARTIFACT_CLIPBOARD_ATTRIBUTE) || html.includes('data-open-artifacts-');
}

/** Opening tags a page wraps a copied picture in. */
const PICTURE_WRAPPERS = new Set(['html', 'head', 'meta', 'body']);
/** Closing tags after it. */
const PICTURE_WRAPPER_ENDS = new Set(['body', 'html']);

/**
 * Whether clipboard HTML is one picture and nothing else (what a browser
 * writes for "Copy image"): wrapper tags and fragment comments around a
 * single `<img>`, no words.
 */
export function lonePictureHtml(html: string): boolean {
  let pictures = 0;
  let before = 0;
  let after = 0;
  for (const piece of htmlPieces(html.endsWith('\0') ? html.slice(0, -1) : html)) {
    if (piece === undefined) return false;
    if ('text' in piece) {
      if (piece.text.trim() !== '') return false;
      continue;
    }
    if ('comment' in piece) {
      if (piece.comment !== (pictures === 0 ? 'StartFragment' : 'EndFragment')) return false;
      if (pictures === 0 ? ++before > 12 : ++after > 6) return false;
      continue;
    }
    const { tag } = piece;
    if (tag.name === 'img' && !tag.closing) {
      pictures += 1;
      if (pictures > 1) return false;
    } else if (pictures === 0 && (tag.closing ? tag.name === 'head' : PICTURE_WRAPPERS.has(tag.name))) {
      if (++before > 12) return false;
    } else if (pictures === 1 && tag.closing && PICTURE_WRAPPER_ENDS.has(tag.name)) {
      if (++after > 6) return false;
    } else return false;
  }
  return pictures === 1;
}

/** The file name of a pasted path or `file:` URL (other text comes back trimmed). */
export function clipboardFileBaseName(text: string): string {
  let value = text.trim().replace(/^"(.*)"$/, '$1');
  if (!/^(file:\/\/|\/|\\\\|[A-Za-z]:[\\/])/i.test(value)) return value;
  if (/^file:/i.test(value)) {
    try {
      value = decodeURIComponent(value);
    } catch {
      // Keep the raw URL when it is not valid percent-encoding.
    }
  }
  return value.slice(Math.max(value.lastIndexOf('/'), value.lastIndexOf('\\')) + 1);
}

/* -------------------------------------------------------------------------- */
/* Plain text for other apps                                                  */
/* -------------------------------------------------------------------------- */

/** Every line break, including the Unicode ones. */
export const CLIPBOARD_TEXT_LINE_BREAK_PATTERN = /[\t\v\f\r\n\u0085\u2028\u2029]/g;

/** Line breaks other than `\n` (and tabs), which would split spreadsheet cells. */
export const CLIPBOARD_TEXT_CONTROL_BREAK_PATTERN = /[\t\v\f\r\u0085\u2028\u2029]/g;

/** Control, invisible and bidi-override characters that never belong in copied text. */
export const CLIPBOARD_UNSAFE_TEXT_CHARACTERS_PATTERN = /[\p{Cc}­؜​‎‏‪-‮⁠-⁤⁦-⁩﻿]/gu;

/** Leading whitespace, quotes and joiners (which could hide a formula sign). */
export const CLIPBOARD_TEXT_LEADING_SPACE_PATTERN = /^[\s"‌‍]+/;

/** Zero-width joiners. */
export const CLIPBOARD_LEADING_JOINER_PATTERN = /[‌‍]/g;

/** Text that a spreadsheet would run as a formula gets a leading `'`. */
export function escapeSpreadsheetFormula(text: string): string {
  return /^[\s"]*[=+@-]/.test(text) ? `'${text}` : text;
}

/** Drops unsafe characters and joiners hiding in the leading whitespace. */
export function sanitizeClipboardText(text: string): string {
  return text
    .replace(CLIPBOARD_UNSAFE_TEXT_CHARACTERS_PATTERN, '')
    .replace(CLIPBOARD_TEXT_LEADING_SPACE_PATTERN, (lead) => lead.replace(CLIPBOARD_LEADING_JOINER_PATTERN, ''));
}

/** A table cell made safe for TSV: one line, no unsafe characters, no formula. */
export function sanitizeClipboardTableCell(text: string): string {
  return escapeSpreadsheetFormula(sanitizeClipboardText(text.replace(CLIPBOARD_TEXT_LINE_BREAK_PATTERN, ' ')));
}

/** A `](` with invisible characters (or backticks and them) between: spaced so no app reads a Markdown link. */
export function breakHiddenLinkSyntax(text: string): string {
  return text.replace(/\]([`\p{Cc}\p{Cf}]+)\(/gu, (whole, between: string) => (/[\p{Cc}\p{Cf}]/u.test(between) ? `]${between} (` : whole));
}

/** The most styled stretches a table cell carries as styled text; past it the cell is copied as typed. */
export const MAX_STYLED_RUNS_IN_CELL = 100;

/**
 * A table cell's words as copied: its lines (with their own list marks)
 * and their styles, or, when they cannot be carried that way (too many
 * styles, struck words, a link whose address cannot be handed on, a leading
 * joiner, Markdown link syntax in the words), the text as typed.
 */
export function copiedCell(markup: string): CopiedRun[] {
  const runs: CopiedRun[] = [];
  let carried = true;
  textLinesWithSpans(markup).forEach((line, index) => {
    const lead = (index > 0 ? '\n' : '') + (line.mark === '' ? '' : line.mark + ' ');
    if (lead !== '') runs.push({ text: lead });
    for (const token of line.spans) {
      const run = copiedRun(token, false);
      if ((token.kind === 'link' && run.href === undefined) || run.strike === true) carried = false;
      runs.push(run);
    }
  });
  const text = runs.map((run) => run.text).join('');
  const styled = runs.filter((run) => run.bold === true || run.italic === true || run.underline === true || run.strike === true || run.href !== undefined).length;
  const safe = sanitizeClipboardTableCell(text);
  if (carried && styled <= MAX_STYLED_RUNS_IN_CELL && !['\u200c', '\u200d'].includes(text.charAt(/^[\s"]*/.exec(text)?.[0].length ?? 0)) && breakMarkdownLinkSyntax(safe) === safe) return runs;
  return [{ text: breakHiddenLinkSyntax(plainTextOfMarkup(markup)) }];
}

/** The one table among items whose other items have no words, else `undefined`. */
export function soleTableOf(elements: readonly BoardElement[]): TableElement | undefined {
  const tables = elements.filter((element): element is TableElement => element.type === 'table');
  if (tables.length !== 1) return undefined;
  return selectionAsPlainText(elements.filter((element) => element.type !== 'table')) === '' ? tables[0] : undefined;
}

/**
 * The plain text of copied items, line by line: texts and arrow labels with
 * their list marks and their links' addresses in brackets, link cards as
 * their address, tables as TSV. When a table is among them every line is
 * made spreadsheet-safe, since the paste will likely land in one.
 */
export function selectionAsPlainText(elements: readonly BoardElement[]): string {
  if (!elements.some((element) => element.type === 'table')) return breakMarkdownLinkSyntax(copiedLinesText(copiedLines(elements)));
  const sole = soleTableOf(elements);
  const safeLines = (text: string): string => text.split('\n').map(spreadsheetSafeLine).join('\n');
  const cellText = (markup: string): string => {
    const runs = copiedCell(markup);
    if (sole !== undefined) return runs.map((run) => run.text).join('');
    return breakHiddenLinkSyntax(breakMarkdownLinkSyntax(lineWordsWithAddresses({ runs })));
  };
  return elements
    .map(omitAuthorshipFields)
    .map((element) => {
      if (element.type === 'table') return tableToTsv(element, (cell) => sanitizeClipboardTableCell(cellText(cell)));
      return safeLines(wordsBesideTable(element));
    })
    .filter((text) => text.trim() !== '')
    .join('\n');
}

/** A copied line beside a table: one line, no unsafe characters, no formula, no hidden link syntax. */
function spreadsheetSafeLine(line: string): string {
  return escapeSpreadsheetFormula(sanitizeClipboardText(breakHiddenLinkSyntax(line.replace(CLIPBOARD_TEXT_CONTROL_BREAK_PATTERN, ' '))));
}

/** The copied words of an item that is not a table, as the plain text of a copy with a table has them. */
function wordsBesideTable(element: BoardElement): string {
  return element.type === 'link' ? element.href : breakMarkdownLinkSyntax(copiedLinesText(copiedLines([element])));
}

/** A signed number the formula guard put a `'` before; HTML hands it on without one. */
const GUARDED_SIGNED_NUMBER = /^'[+-][$€£¥]?(?:0|[1-9]\d{0,8}|[1-9]\d{0,2}(?:[.,]\d{3}){1,4})(?:[.,]\d{1,6})?%?$/;

const BLACK = { r: 0, g: 0, b: 0, a: 1 };

/**
 * A table as an HTML `<table>`: a `<tr>` per row, its cells joined by
 * tabs, the header row in `<th>`. A cell keeps its fill (inked black or
 * white, whichever reads better; a light fill also as `data-bg`), its
 * column's alignment, and its styles when its safe text is just its words.
 * `undefined` for a table without words.
 */
export function tableClipboardHtml(table: TableElement): string | undefined {
  if (selectionAsPlainText([table]) === '') return undefined;
  const grid = tableCellGrid(table).map((row) => row.map((markup) => copiedCell(markup)));
  const words = (runs: readonly CopiedRun[]): string => runs.map((run) => run.text).join('');
  const safe = grid.map((row) => row.map((runs) => sanitizeClipboardTableCell(words(runs))));
  const quoted = safe.some((row) => row.some((text) => text.startsWith('"')));
  // Made safe as a cell is, but with no formula guard (as a piece inside the cell).
  const unguarded = (text: string): string => sanitizeClipboardTableCell('x' + text).slice(1);
  const rowIds = tableRowIds(table);
  const columnIds = tableColumnIds(table);
  const aligns = columnIds.map((columnId) => {
    const align = tableCellTextAlign(table, columnId);
    return align !== undefined && align !== 'left' ? `text-align:${align}` : '';
  });
  const cellHtml = (runs: readonly CopiedRun[], shown: string): string => {
    const plain = runs.map((run) => unguarded(run.text)).join('');
    if (shown !== plain && shown !== `'${plain}`) return escapeClipboardHtml(shown);
    return shown.slice(0, shown.length - plain.length) + copiedRunsHtml(runs, (piece) => escapeClipboardHtml(unguarded(piece)));
  };
  const cellTag = (rowIndex: number, columnIndex: number, runs: readonly CopiedRun[]): string => {
    const tag = table.head && rowIndex === 0 ? 'th' : 'td';
    const fill = tableCellFill(table, rowIds[rowIndex] ?? '', columnIds[columnIndex] ?? '');
    // A palette color goes out as a light board draws it in a table; a color of one's own as stored.
    const hex = fill === '' ? undefined : (tableCellToneFill(fill, 'light') ?? (HEX_COLOR_PATTERN.test(fill) ? fill : blockColorHex(fill)));
    const solid = hex !== undefined && HEX_COLOR_PATTERN.test(hex) ? hex : undefined;
    const style = (solid !== undefined ? `background-color:${solid};color:${strongerContrastColor(solid, '#ffffff', '#000000')};` : '') + (aligns[columnIndex] ?? '');
    const light = solid !== undefined && contrastRatio(BLACK, parseRgbaColor(solid) ?? BLACK) >= 7;
    const text = safe[rowIndex]?.[columnIndex] ?? '';
    const shown = !quoted && GUARDED_SIGNED_NUMBER.test(text) ? text.slice(1) : text;
    return `<${tag}${light ? ` data-bg="${solid}"` : ''}${style !== '' ? ` style="${style}"` : ''}>${cellHtml(runs, shown)}</${tag}>`;
  };
  const rows = grid.map((row, rowIndex) => `<tr>${row.map((runs, columnIndex) => cellTag(rowIndex, columnIndex, runs)).join('\t')}</tr>`);
  return `<table ${OWN_TABLE_ATTRIBUTES} style="border-collapse:collapse"><tbody>${rows.join('\n')}</tbody></table>`;
}

/**
 * What other apps see of copied items (in the order given): their lines
 * as paragraphs, section titles and lists ({@link copiedLinesHtml}); with a
 * table among them, each table as a table and every other item's lines as
 * spreadsheet-safe paragraphs. `undefined` when nothing shows.
 */
export function copiedItemsHtml(elements: readonly BoardElement[]): string | undefined {
  if (!elements.some((element) => element.type === 'table')) return copiedLinesHtml(copiedLines(elements)) || undefined;
  const html = elements
    .map(omitAuthorshipFields)
    .map((element) =>
      element.type === 'table'
        ? (tableClipboardHtml(element) ?? '')
        : copiedLinesText(copiedLines([element]))
            .split('\n')
            .map((line) => (line === '' ? '' : `<p>${escapeClipboardHtml(spreadsheetSafeLine(line))}</p>`))
            .join(''),
    )
    .join('');
  return html || undefined;
}

/* -------------------------------------------------------------------------- */
/* Copying board elements                                                     */
/* -------------------------------------------------------------------------- */

/** What a board copy puts on the clipboard. */
export interface BoardClipboardCopy {
  /** The payload data: the copied elements with only wholly copied groups. */
  data: BoardElement[];
  /** The `text/plain` flavor. */
  text: string;
  /** What other apps see of the `text/html` flavor, when the copy shows anything. */
  html?: string;
}

/**
 * The clipboard contents for `copied` (the elements that move together with
 * the selection, collected by the editor) taken from a board holding
 * `elements`. Groups survive only when the copy holds all their members.
 */
export function boardClipboardCopy(copied: readonly BoardElement[], elements: readonly BoardElement[], measures?: ElementMeasures): BoardClipboardCopy {
  const ordered = orderCopyForReading(copied, measures);
  const html = copiedItemsHtml(ordered);
  return { data: keepWholeGroups(copied, elements), text: selectionAsPlainText(ordered), ...(html !== undefined ? { html } : {}) };
}

/**
 * Board elements from a clipboard payload's data: normalized like any
 * stored board (unknown fields and broken elements dropped). Empty when the
 * data holds none.
 */
export function readBoardClipboardElements(data: unknown): BoardElement[] {
  return parseBoardContent({ elements: data }).elements;
}

/** The clipboard payload of a board copy, from the board `from` (its artifact id) when known. */
export function boardClipboardPayload(copy: BoardClipboardCopy, from?: string): ClipboardPayload<BoardElement[]> {
  return { kind: BOARD_CLIPBOARD_KIND, data: copy.data, ...(from !== undefined ? { from } : {}) };
}

/* Private group helpers (the grouping module owns the public versions). */

function groupMembers(elements: readonly BoardElement[]): Map<string, ElementId[]> {
  const members = new Map<string, ElementId[]>();
  for (const element of elements) {
    for (const group of element.groups ?? []) {
      const list = members.get(group);
      if (list === undefined) members.set(group, [element.id]);
      else list.push(element.id);
    }
  }
  return members;
}

/** Copied elements keep only groups whose members were all copied (loose arrows aside). */
function keepWholeGroups(copied: readonly BoardElement[], elements: readonly BoardElement[]): BoardElement[] {
  const members = groupMembers(elements);
  if (members.size === 0) return [...copied];
  const copiedIds = new Set(copied.map((element) => element.id));
  const looseArrows = new Set(
    elements.flatMap((element) =>
      element.type === 'arrow' && !arrowEndIds(element).every((id) => copiedIds.has(id)) ? [element.id] : [],
    ),
  );
  const whole = (group: string): boolean => members.get(group)?.every((id) => copiedIds.has(id) || looseArrows.has(id)) === true;
  return copied.map((element) => {
    if (element.groups === undefined || element.groups.every(whole)) return element;
    const { groups, ...rest } = element;
    const kept = groups.filter(whole);
    return (kept.length > 0 ? { ...rest, groups: kept } : rest) as BoardElement;
  });
}
