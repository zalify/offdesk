/**
 * A table in a paste, read for the board to make a table item of: a grid
 * of words from another app's HTML table, from tab-separated text or from
 * a Markdown table, with each cell's formatting and fill. An HTML table is
 * checked against the plain text the app put beside it, as formatted text
 * is, so a cell never shows words the app did not copy.
 */

import { htmlPieces, readHtmlText, type HtmlTag } from './html-tags.ts';
import { layoutOf, lookInside, marksOfLooks, pastedHref, styleDeclarations, type PastedLook, type PastedMark } from './pasted-lines.ts';
import { blankedCodeAndEscapes, starsEscapedWhereLoose } from './markdown-stars.ts';
import { matchKey, prefersRaised, withRaisedNumbers } from './superscripts.ts';
import { parseTsvGrid } from './table.ts';
import { tokenizeInlineMarkdown } from './text/inline-markdown.ts';
import { parseRgbaColor } from './theme.ts';

/** How one pasted cell looks: its words' formatting and its fill (`#rrggbb`). */
export interface PastedCellLook {
  marks?: PastedMark[];
  fill?: string;
}

/** A pasted grid: rows of words, whether the first row is a header, and the look of cells keyed `"<row>.<column>"`. */
export interface PastedGrid {
  rows: string[][];
  header: boolean;
  looks?: Record<string, PastedCellLook>;
  /** Each column's alignment, when some column has one. */
  aligns?: PastedColumnAlign[];
}

/** How a pasted column is aligned (`undefined`: as the table is). */
export type PastedColumnAlign = 'center' | 'right' | undefined;

/** The limits on reading a grid from a paste. */
export const PASTED_GRID_LIMITS = {
  /** Longest paste read for a grid. */
  chars: 2_000_000,
  /** Most cells (and Markdown table lines). */
  cells: 20_000,
  /** Most formatting runs a cell keeps; a cell with more keeps none. */
  marksInCell: 100,
  /** Most formatting runs kept over the whole paste. */
  marksInPaste: 2_000,
  /** Most link-address characters kept over the whole paste. */
  addressChars: 100_000,
} as const;

/** One cell as read, before the limits on formatting apply. */
interface ReadCell {
  marks: PastedMark[];
  fill?: string;
  align?: string;
}

/** A grid as read: words, a header flag and what was read of each cell. */
interface ReadGrid {
  rows: string[][];
  header: boolean;
  cells: ReadCell[][];
}

const NO_CELL: ReadCell = { marks: [] };

/** Rows padded to the widest, when there are at least two rows and `narrowest` columns and not too many cells. */
function paddedRows(rows: readonly (readonly (string | undefined)[])[], narrowest = 2): string[][] | undefined {
  const width = rows.reduce((widest, row) => Math.max(widest, row.length), 0);
  if (rows.length < 2 || width < narrowest || rows.length * width > PASTED_GRID_LIMITS.cells) return undefined;
  return rows.map((row) => Array.from({ length: width }, (_, column) => row[column] ?? ''));
}

/** Text without spaces, in capitals and with digits raised: what is compared with the plain text. */
const compacted = matchKey;

/* ------------------------------------------------------------------------ */
/* HTML tables                                                              */
/* ------------------------------------------------------------------------ */

/** Tags that start a new line inside a cell. */
const CELL_LINE_TAGS = new Set(['br', 'hr', 'p', 'div', 'pre', 'blockquote', 'li', 'ol', 'ul', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

/** Tags that hold nothing, so they are never open. */
const VOID_TAGS = new Set(['br', 'hr', 'wbr', 'input', 'col', 'meta', 'link']);

/** How deep elements inside a cell are followed. */
const MAX_CELL_DEPTH = 64;

/** How many cells, rows and spans a table may hold before it is given up on. */
const TABLE_READ_BUDGET = 3 * PASTED_GRID_LIMITS.cells;

/** A fill written on an element, as `#rrggbb` (only when it is opaque). */
function fillOf(attributes: ReadonlyMap<string, string>): string | undefined {
  const style = styleDeclarations(attributes.get('style') ?? '');
  const color = parseRgbaColor(style.get('background-color') ?? style.get('background') ?? attributes.get('bgcolor') ?? '');
  if (color?.a !== 1) return undefined;
  const byte = (channel: number): number => Math.round(channel * 255);
  const packed = (byte(color.r) << 16) | (byte(color.g) << 8) | byte(color.b);
  return `#${(0x1000000 + packed).toString(16).slice(1)}`;
}

/** The alignment written on an element. */
function alignOf(attributes: ReadonlyMap<string, string>): string | undefined {
  return styleDeclarations(attributes.get('style') ?? '').get('text-align') ?? attributes.get('align')?.toLowerCase();
}

/** An element open inside a cell. */
interface OpenInCell {
  name: string;
  look: PastedLook;
  apart: boolean;
  parts: boolean;
}

/** The cell being read. */
interface CellInProgress {
  column: number;
  chars: string[];
  looks: PastedLook[];
  /** Where a list mark's space stands: the line it ends runs on into the next. */
  markSpaces: Set<number>;
  open: OpenInCell[];
  fill?: string;
  align?: string;
}

/** What a row gives its cells: how their words look, their fill and alignment. */
interface RowLook {
  look: PastedLook;
  fill?: string;
  align?: string;
}

const PLAIN_ROW: RowLook = { look: {} };

/** A cell's characters as its words and marks: lines trimmed, blank lines dropped, spaces not doubled. */
function cellWords(cell: CellInProgress): { text: string; marks: PastedMark[] } {
  const chars: string[] = [];
  const looks: PastedLook[] = [];
  const blank = (at: number): boolean => /\s/.test(cell.chars[at]!) && !cell.markSpaces.has(at);
  let runOn = false;
  let lineStart = 0;
  for (let at = 0; at <= cell.chars.length; at++) {
    if (at < cell.chars.length && cell.chars[at] !== '\n') continue;
    let from = lineStart;
    let to = at;
    lineStart = at + 1;
    while (from < to && blank(from)) from++;
    while (to > from && blank(to - 1)) to--;
    if (from === to) continue;
    if (chars.length > 0 && !runOn) {
      chars.push('\n');
      looks.push({});
    }
    for (let index = from; index < to; index++) {
      const char = cell.markSpaces.has(index) ? ' ' : cell.chars[index]!;
      if (char === ' ' && chars[chars.length - 1] === ' ') continue;
      chars.push(char);
      looks.push(cell.looks[index]!);
    }
    runOn = cell.markSpaces.has(to - 1);
  }
  return { text: chars.join(''), marks: marksOfLooks(looks) };
}

/**
 * Reads the one table of clipboard HTML. Words outside its cells must be
 * blank, and every word in its cells must stand, in order, in the plain
 * text (spaces and case aside).
 */
class HtmlTableReader {
  private stage: 'before' | 'inside' | 'after' = 'before';
  private readonly rows: (string | undefined)[][] = [];
  private readonly cells: (ReadCell | undefined)[][] = [];
  /** For each column, the last row a cell spanning down from above takes. */
  private takenUntil: number[] = [];
  private columns = 0;
  private column = 0;
  private rowLook: RowLook = PLAIN_ROW;
  private cell: CellInProgress | undefined;
  /** Each open list's next number (0 for bullets). */
  private lists: number[] = [];
  private preDepth = 0;
  private headerCells = 0;
  private readonly firstRowDataColumns: number[] = [];
  private spent = 0;
  private words = '';
  private numbersInText: Set<string> | undefined;
  private readonly text: string;
  private readonly plain: string;
  private readonly narrowest: number;

  constructor(text: string, narrowest: number) {
    this.text = text;
    this.plain = compacted(text);
    this.narrowest = narrowest;
  }

  /** A number written on a list, kept only when the plain text has it followed by a dot. */
  private listNumber(written: string | undefined, fallback: number): number {
    if (written === undefined) return fallback;
    this.numbersInText ??= new Set(this.text.match(/(?<![0-9])[0-9]{1,9}(?=\.)/g) ?? []);
    const n = Math.max(1, Number.parseInt(written, 10) || 1);
    return this.numbersInText.has(String(n)) ? n : fallback;
  }

  private write(chars: string, look: PastedLook = {}): void {
    if (this.cell === undefined) return;
    for (const char of chars) {
      this.cell.chars.push(char);
      this.cell.looks.push(look);
    }
  }

  /** Reads words; `false` when they cannot be part of the table. */
  addWords(raw: string): boolean {
    if (raw === '') return true;
    const words = readHtmlText(raw);
    if (words === undefined || this.cell === undefined) return words !== undefined && words.trim() === '';
    const shown = this.preDepth > 0 ? words.replace(/\r\n?/g, '\n') : words.replace(/\s+/g, ' ');
    this.write(shown, this.cell.open[this.cell.open.length - 1]?.look);
    this.words += compacted(words);
    return this.words.length <= this.plain.length;
  }

  private endCell(): void {
    const cell = this.cell;
    if (cell === undefined) return;
    const { text, marks } = cellWords(cell);
    this.rows[this.rows.length - 1]![cell.column] = text;
    this.cells[this.cells.length - 1]![cell.column] = { marks, ...(cell.fill !== undefined && { fill: cell.fill }), ...(cell.align !== undefined && { align: cell.align }) };
    this.cell = undefined;
  }

  private row(tag: HtmlTag): boolean {
    this.endCell();
    const last = this.rows[this.rows.length - 1];
    if (last?.length === 0 && !this.takenUntil.some((row) => row >= this.rows.length)) {
      this.rows.pop();
      this.cells.pop();
    }
    if (!tag.closing) {
      this.rows.push([]);
      this.cells.push([]);
      this.column = 0;
      this.rowLook = { look: lookInside(tag.name, tag.attributes, {}), fill: fillOf(tag.attributes), align: alignOf(tag.attributes) };
    }
    this.spent += 1 + this.takenUntil.length;
    return this.spent <= TABLE_READ_BUDGET;
  }

  private startCell(tag: HtmlTag): boolean {
    this.endCell();
    if (tag.closing) return true;
    if (this.rows.length === 0) return false;
    const rowIndex = this.rows.length - 1;
    const from = this.column;
    while ((this.takenUntil[this.column] ?? 0) > rowIndex) this.column++;
    if (rowIndex > 0 && this.column >= this.columns) return false;
    const rowSpanWritten = tag.attributes.get('rowspan');
    if (rowSpanWritten !== undefined && Number.parseInt(rowSpanWritten, 10) === 0) return false;
    const spanOf = (value: string | undefined): number => Math.max(1, Number.parseInt(value ?? '', 10) || 1);
    const across = Math.min(spanOf(tag.attributes.get('colspan')), rowIndex > 0 ? this.columns - this.column : Number.POSITIVE_INFINITY);
    const down = spanOf(rowSpanWritten);
    this.spent += this.column + across - from;
    if (this.spent > TABLE_READ_BUDGET) return false;
    if (rowIndex === 0) {
      this.columns = this.column + across;
      if (tag.name === 'th') this.headerCells++;
      else this.firstRowDataColumns.push(this.column);
    }
    const look = lookInside(tag.name, tag.attributes, this.rowLook.look);
    const fill = fillOf(tag.attributes) ?? this.rowLook.fill;
    const align = alignOf(tag.attributes) ?? this.rowLook.align;
    this.cell = {
      column: this.column,
      chars: [],
      looks: [],
      markSpaces: new Set(),
      open: [{ name: tag.name, look, ...layoutOf(tag.attributes, undefined) }],
      ...(fill !== undefined && { fill }),
      ...(align !== undefined && { align }),
    };
    for (const end = this.column + across; this.column < end; this.column++) {
      this.takenUntil[this.column] = rowIndex + down;
      this.rows[rowIndex]![this.column] = '';
    }
    this.lists = [];
    this.preDepth = 0;
    return true;
  }

  /** A tag inside a cell: formatting, lines, lists. */
  private tagInCell(cell: CellInProgress, tag: HtmlTag): void {
    const { name, closing, attributes } = tag;
    const innermost = cell.open[cell.open.length - 1];
    let standsApart = false;
    if (closing) {
      const at = cell.open.map((element) => element.name).lastIndexOf(name);
      if (at > 0) {
        standsApart = cell.open[at]!.apart;
        cell.open.length = at;
      }
    } else if (!VOID_TAGS.has(name)) {
      const layout = layoutOf(attributes, innermost);
      standsApart = layout.apart;
      if (cell.open.length < MAX_CELL_DEPTH) {
        cell.open.push({ name, look: lookInside(name, attributes, innermost?.look ?? {}), ...layout });
        cell.align ??= alignOf(attributes);
      }
    }
    if (!CELL_LINE_TAGS.has(name) && !standsApart) return;
    this.write('\n');
    if (name === 'pre') this.preDepth = Math.max(0, this.preDepth + (closing ? -1 : 1));
    else if (name === 'ul' || name === 'ol') {
      if (closing) this.lists.pop();
      else this.lists.push(name === 'ol' ? this.listNumber(attributes.get('start'), 1) : 0);
    } else if (name === 'li' && !closing) {
      const next = this.lists[this.lists.length - 1] ?? 0;
      const n = next > 0 ? this.listNumber(attributes.get('value'), next) : 0;
      if (n > 0) this.lists[this.lists.length - 1] = n + 1;
      const checked = attributes.get('data-checked');
      this.write(checked !== undefined ? (checked === 'true' ? '[x]' : '[ ]') : n > 0 ? `${n}.` : '\u2022');
      cell.markSpaces.add(cell.chars.length);
      this.write(' ');
    }
  }

  /** Reads a tag; `false` when the HTML is not one table this reader takes. */
  addTag(tag: HtmlTag, altAsWords: boolean): boolean {
    const { name, closing } = tag;
    if (name === 'table') {
      if (this.stage !== (closing ? 'inside' : 'before')) return false;
      this.endCell();
      this.stage = closing ? 'after' : 'inside';
      return true;
    }
    if (name === 'img') return !altAsWords || this.addWords(` ${tag.attributes.get('alt') ?? ''} `);
    const inside = this.stage === 'inside';
    if (inside && name === 'tr') return this.row(tag);
    if (inside && (name === 'thead' || name === 'tbody' || name === 'tfoot')) {
      this.endCell();
      this.takenUntil = [];
      return true;
    }
    if (inside && (name === 'td' || name === 'th')) return this.startCell(tag);
    if (this.cell !== undefined) this.tagInCell(this.cell, tag);
    return true;
  }

  finish(): ReadGrid | undefined {
    if (this.stage !== 'after' || this.words === '') return undefined;
    let found = 0;
    for (let at = 0; at < this.plain.length && found < this.words.length; at++) if (this.plain[at] === this.words[found]) found++;
    const rows = found === this.words.length ? paddedRows(this.rows, this.narrowest) : undefined;
    if (rows === undefined) return undefined;
    const header = this.headerCells > 0 && this.firstRowDataColumns.every((column) => column === 0 && rows[0]?.[column] === '');
    return { rows, header, cells: rows.map((row, r) => row.map((_, c) => this.cells[r]?.[c] ?? NO_CELL)) };
  }
}

/** One table of clipboard HTML read once, picture descriptions read as words or not. */
function readHtmlTable(html: string, text: string, altAsWords: boolean, narrowest = 2): ReadGrid | undefined {
  if (html.length > PASTED_GRID_LIMITS.chars || !/<table[\s>]/i.test(html)) return undefined;
  const reader = new HtmlTableReader(text, narrowest);
  for (const piece of withRaisedNumbers(htmlPieces(html), html)) {
    if (piece === undefined) return undefined;
    if ('comment' in piece) continue;
    const read = 'text' in piece ? reader.addWords(piece.text) : reader.addTag(piece.tag, altAsWords);
    if (!read) return undefined;
  }
  return reader.finish();
}

/** The one table of clipboard HTML, read against the plain text; picture descriptions are left out when reading them in does not fit. */
function htmlTableGrid(html: string, text: string): ReadGrid | undefined {
  return readHtmlTable(html, text, true) ?? (/<img[\s>]/i.test(html) ? readHtmlTable(html, text, false) : undefined);
}

/* ------------------------------------------------------------------------ */
/* Markdown tables                                                          */
/* ------------------------------------------------------------------------ */

const isMarkdownRow = (line: string): boolean => line.length >= 2 && line.startsWith('|') && line.endsWith('|');

/** Whether a line is a Markdown table's separator row (`|---|:--:|`). */
function isSeparatorLine(line: string): boolean {
  if (!isMarkdownRow(line)) return false;
  return line
    .slice(1, -1)
    .split('|')
    .every((cell) => /^ *:?-+:? *$/.test(cell));
}

/** Text with Markdown links to web addresses blanked out, same length. */
function linksBlanked(text: string): string {
  let written = '';
  let from = 0;
  for (let open = text.indexOf('['); open >= 0; open = text.indexOf('[', open + 1)) {
    if (open < from) continue;
    const close = text.indexOf(']', open + 1);
    if (close < 0) break;
    if (text.slice(open + 1, close).includes('[') || !text.startsWith('](http', close) || !/^https?:/.test(text.slice(close + 2))) continue;
    let end = close + 2;
    while (end < text.length && !/[()\s`]/.test(text[end]!)) end++;
    if (text[end] !== ')') continue;
    written += text.slice(from, open) + ' '.repeat(end + 1 - open);
    from = end + 1;
  }
  return written + text.slice(from);
}

/**
 * A Markdown row's cells. Pipes split cells unless escaped; when that gives
 * more cells than the table has columns, pipes inside code and links stay
 * in their cell too.
 */
function markdownRowCells(inner: string, columns: number): string[] {
  const cells = inner.split(/(?<!\\)\|/);
  if (cells.length <= columns) return cells;
  const blanked = linksBlanked(blankedCodeAndEscapes(inner));
  const kept: string[] = [];
  let from = 0;
  for (let pipe = blanked.indexOf('|'); ; pipe = blanked.indexOf('|', pipe + 1)) {
    const end = pipe < 0 ? inner.length : pipe;
    kept.push(inner.slice(from, end));
    from = end + 1;
    if (pipe < 0) break;
  }
  return kept.length < columns ? cells : kept;
}

/** A Markdown cell's words and their formatting (`<br>` breaks a line). */
function markdownCell(cell: string): { text: string; marks: PastedMark[] } {
  const tokens = tokenizeInlineMarkdown(starsEscapedWhereLoose(cell.trim().replaceAll('\\|', '|')), { escapes: true });
  const looks: PastedLook[] = [];
  let text = '';
  for (const token of tokens) {
    const words = token.kind === 'code' ? token.text : token.text.replace(/<br ?\/?>/gi, '\n');
    const href = token.kind === 'link' ? pastedHref(token.href) : undefined;
    const look: PastedLook = {
      ...(token.kind.startsWith('bold') && { bold: true }),
      ...(token.kind.endsWith('italic') && { italic: true }),
      ...(href !== undefined ? { href } : token.under === true && { underline: true }),
      ...(token.struck === true && { strike: true }),
    };
    for (const char of words) looks.push(char === '\n' ? {} : look);
    text += words;
  }
  return { text, marks: marksOfLooks(looks) };
}

/** A Markdown table (`| a | b |`, then a separator row), or `undefined`. */
function markdownTableGrid(text: string): ReadGrid | undefined {
  const lines = text
    .trim()
    .split(/\r\n?|\n/, PASTED_GRID_LIMITS.cells + 1)
    .map((line) => line.trim());
  const [head = '', separator = '', ...body] = lines;
  if (lines.length > PASTED_GRID_LIMITS.cells || !isSeparatorLine(separator) || !lines.every(isMarkdownRow)) return undefined;
  const aligns = separator
    .slice(1, -1)
    .split('|')
    .map((cell): string | undefined => {
      const marks = cell.trim();
      return !marks.endsWith(':') ? undefined : marks.startsWith(':') ? 'center' : 'right';
    });
  const headCells = markdownRowCells(head.slice(1, -1), aligns.length).map(markdownCell);
  if (headCells.length !== aligns.length) return undefined;
  const read = [headCells, ...body.map((line) => markdownRowCells(line.slice(1, -1), headCells.length).map(markdownCell))];
  const rows = paddedRows(read.map((row) => row.map((cell) => cell.text)));
  if (rows === undefined) return undefined;
  return {
    rows,
    header: true,
    cells: rows.map((row, r) => row.map((_, c) => ({ marks: read[r]?.[c]?.marks ?? [], ...(aligns[c] !== undefined && { align: aligns[c] }) }))),
  };
}

/* ------------------------------------------------------------------------ */
/* Choosing the grid                                                        */
/* ------------------------------------------------------------------------ */

/** Characters a copied list item may start with, on their own in the first cell. */
const LIST_MARK_CHARS = '\u2022\u25e6\u25aa\u00b7o\u00a7*\u2013\u27a2\u2610\uf0b7-';

/** Whether a row's first cell is a list mark (a bullet, or a short label like `1.`, `a)`, `(iv)`): the shape a copied list has as text. */
function isListMarkCell(cell: string): boolean {
  const mark = cell.trimStart();
  if ([...mark].length === 1 && LIST_MARK_CHARS.includes(mark)) return true;
  const label = mark.startsWith('(') ? mark.slice(1) : mark;
  const end = label[label.length - 1];
  const body = label.slice(0, -1);
  return (end === '.' || end === ')') && body.length >= 1 && body.length <= 4 && /^[\w.]+$/.test(body);
}

/**
 * A grid with its empty edge rows and columns taken off, when at least two
 * rows and two columns are left; else the grid when a row starts with
 * words, else nothing.
 */
function withoutEmptyEdges(grid: ReadGrid): ReadGrid | undefined {
  const span = (filled: readonly boolean[]): [number, number] => [filled.indexOf(true), filled.lastIndexOf(true) + 1];
  const [top, bottom] = span(grid.rows.map((row) => row.some((cell) => cell !== '')));
  const [left, right] = span(grid.rows[0]!.map((_, column) => grid.rows.some((row) => row[column] !== '')));
  if (bottom - top >= 2 && right - left >= 2) {
    const cut = <T>(rows: readonly (readonly T[])[]): T[][] => rows.slice(top, bottom).map((row) => row.slice(left, right));
    return { ...grid, rows: cut(grid.rows), cells: cut(grid.cells) };
  }
  return grid.rows.some((row) => row[0] !== '') ? grid : undefined;
}

/** Whether a formatting run's words show anything (not only spaces, control or invisible characters, or a blank braille cell). */
const showsWords = (words: string): boolean => [...words].some((char) => char !== BRAILLE_BLANK && !/\s|\p{C}|\p{Default_Ignorable_Code_Point}/u.test(char));

const BRAILLE_BLANK = '\u2800';

/** Whether a fill is a near-white or near-black grey (an app's default cell colors). */
function isNeutralFill(fill: string | undefined): boolean {
  const color = parseRgbaColor(fill ?? '');
  if (color === undefined) return false;
  const spread = Math.max(color.r, color.g, color.b) - Math.min(color.r, color.g, color.b);
  return (color.g > 0.94 && spread < 0.04) || (color.g < 0.25 && spread < 0.12);
}

/**
 * The looks a grid keeps: no bold in the header row, links only over words
 * that show, formatting and link addresses within the paste's limits, and
 * no fill in the header row, no white and, from another app, no neutral
 * grey.
 */
function gridWithLooks(grid: ReadGrid, fromThisApp: boolean): PastedGrid {
  let marksLeft: number = PASTED_GRID_LIMITS.marksInPaste;
  let addressLeft: number = PASTED_GRID_LIMITS.addressChars;
  const looks: Record<string, PastedCellLook> = {};
  grid.rows.forEach((row, r) =>
    row.forEach((words, c) => {
      const headerCell = grid.header && r === 0;
      const { marks: read = [], fill } = grid.cells[r]?.[c] ?? NO_CELL;
      let kept: readonly PastedMark[] = [];
      if (read.length <= PASTED_GRID_LIMITS.marksInCell) {
        marksLeft -= read.length;
        if (marksLeft >= 0) kept = read;
      }
      const marks: PastedMark[] = [];
      let linkRun: PastedMark[] = [];
      const flush = (): void => {
        const shows = linkRun.length > 0 && showsWords(words.slice(linkRun[0]!.start, linkRun[linkRun.length - 1]!.end));
        for (const { bold, href, ...rest } of linkRun) {
          const mark: PastedMark = { ...rest, ...(bold === true && !headerCell && { bold }) };
          if (href !== undefined && shows) {
            addressLeft -= href.length;
            if (addressLeft >= 0) mark.href = href;
          }
          if (mark.bold || mark.italic || mark.underline || mark.strike || mark.href !== undefined) marks.push(mark);
        }
        linkRun = [];
      };
      for (const mark of kept) {
        const last = linkRun[linkRun.length - 1];
        if (!(mark.href !== undefined && last?.href === mark.href && last.end === mark.start)) flush();
        linkRun.push(mark);
      }
      flush();
      const keptFill = headerCell || fill === '#ffffff' || (!fromThisApp && isNeutralFill(fill)) ? undefined : fill;
      if (marks.length > 0 || keptFill !== undefined) looks[`${r}.${c}`] = { ...(marks.length > 0 && { marks }), ...(keptFill !== undefined && { fill: keptFill }) };
    }),
  );
  const aligns = (grid.rows[0] ?? []).map((_, c): PastedColumnAlign => {
    const seen = new Set(grid.rows.flatMap((row, r) => ((grid.header && r === 0) || row[c] === '' ? [] : [grid.cells[r]?.[c]?.align])));
    const align = seen.size === 0 ? grid.cells[0]?.[c]?.align : seen.size === 1 ? [...seen][0] : undefined;
    return align === 'center' ? 'center' : align === 'right' || align === 'end' ? 'right' : undefined;
  });
  return { rows: grid.rows, header: grid.header, ...(Object.keys(looks).length > 0 && { looks }), ...(aligns.some(Boolean) && { aligns }) };
}

/** Whether a cell starts with the `'` that keeps a spreadsheet from reading it as a formula (`'=SUM(…)`, `' -3`). */
function hasFormulaGuard(cell: string): boolean {
  if (!cell.startsWith("'")) return false;
  const rest = cell.slice(1).replace(/^[\s"]*/, '');
  return rest !== '' && '=+@-'.includes(rest[0]!);
}

/** A grid from this app's own clipboard with the formula guards taken off its cells (and their formatting moved to match). */
function withoutFormulaGuards(grid: ReadGrid): ReadGrid {
  return {
    ...grid,
    rows: grid.rows.map((row) => row.map((cell) => (hasFormulaGuard(cell) ? cell.slice(1) : cell))),
    cells: grid.cells.map((row, r) =>
      row.map((cell, c) => {
        if (!hasFormulaGuard(grid.rows[r]?.[c] ?? '')) return cell;
        const marks = cell.marks.map((mark) => ({ ...mark, start: Math.max(0, mark.start - 1), end: mark.end - 1 })).filter((mark) => mark.end > mark.start);
        return { ...cell, marks };
      }),
    ),
  };
}

/** One table of clipboard HTML (and nothing around it) as a grid with its looks, read against the plain text. */
export function pastedHtmlTable(html: string, text: string): PastedGrid | undefined {
  const grid = htmlTableGrid(html, text);
  return grid && gridWithLooks(grid, false);
}

/**
 * The grid a paste holds, with each cell's look, or `undefined`.
 *
 * From this app's own clipboard (`fromThisApp`, a copy from another kind of
 * artifact) the HTML table is read first, then the tab-separated text.
 * From other apps the tab-separated text comes first (its empty edges cut
 * off), then the HTML table, then a Markdown table in the text. When the
 * text and the HTML hold the same shape, the words are the text's and only
 * cells whose words agree keep the HTML's formatting.
 */
export function pastedGrid(text: string, html: string, fromThisApp: boolean): PastedGrid | undefined {
  if (text.length > PASTED_GRID_LIMITS.chars) return undefined;
  const htmlHasTable = /<table[\s>]/i.test(html);
  const textRows = fromThisApp || html === '' || htmlHasTable ? parseTsvGrid(text, htmlHasTable && text.trim() !== '') : undefined;
  const copiedList = html === '' && textRows !== undefined && textRows.every((row) => row.length === 2 && isListMarkCell(row[0]!));
  const fromHtml = htmlTableGrid(html, text);
  const plainRows = textRows !== undefined && textRows.length >= 2 && !copiedList ? textRows : undefined;
  const sameShape = plainRows !== undefined && fromHtml !== undefined && fromHtml.rows.length === plainRows.length && fromHtml.rows[0]?.length === plainRows[0]?.length;
  // Numbers the HTML raised (m², footnotes) are kept over the plain text's flat digits.
  const rows = plainRows !== undefined && sameShape ? plainRows.map((row, r) => row.map((cell, c) => (prefersRaised(fromHtml.rows[r]?.[c] ?? '', cell) ? fromHtml.rows[r]![c]! : cell))) : plainRows;
  const fromText: ReadGrid | undefined =
    rows === undefined
      ? undefined
      : {
          rows,
          header: true,
          cells: !sameShape ? [] : fromHtml.cells.map((row, r) => row.map((cell, c) => (fromHtml.rows[r]?.[c] === rows[r]?.[c] ? cell : { ...cell, marks: [] }))),
        };
  if (fromThisApp) {
    const grid = fromHtml ?? fromText;
    return grid && gridWithLooks(withoutFormulaGuards(grid), true);
  }
  const grid = (fromText && withoutEmptyEdges(fromText)) ?? fromHtml ?? markdownTableGrid(text);
  return grid && gridWithLooks(grid, false);
}

/** What Apple's apps put at the edge of a copy; a table this app wrote has {@link OWN_TABLE_ATTRIBUTES} instead. */
const APPLE_EDGE = 'Apple-interchange-newline';
/** The attributes of the tables this app copies. */
export const OWN_TABLE_ATTRIBUTES = 'border="1" cellpadding="4"';

/**
 * A copy from one of Apple's apps that is a single row or column, without
 * the empty cells its edge marker made at either end (at the start only
 * when the marker comes before the table ends). Fewer than two cells left
 * is no table.
 */
function withoutAppleEdges(grid: ReadGrid, html: string): ReadGrid | undefined {
  const wide = grid.rows[0]?.length ?? 0;
  if (!html.includes(APPLE_EDGE) || html.includes(OWN_TABLE_ATTRIBUTES) || (grid.rows.length > 1 && wide !== 1)) return grid;
  const words = grid.rows.flat();
  const cells = grid.cells.flat();
  const filled = words.map((word) => word !== '');
  const from = html.split('</table')[0]!.includes(APPLE_EDGE) ? filled.indexOf(true) : 0;
  const to = filled.lastIndexOf(true) + 1;
  if (to - from < 2) return undefined;
  const keptWords = words.slice(from, to);
  const keptCells = cells.slice(from, to);
  return grid.rows.length === 1
    ? { ...grid, rows: [keptWords], cells: [keptCells] }
    : { ...grid, rows: keptWords.map((word) => [word]), cells: keptCells.map((cell) => [cell]) };
}

/**
 * The words a paste into a table cell spreads over the cells from there, or
 * `undefined` when it goes into the cell as text. Without an HTML table the
 * tab-separated text must have two rows or more (and not be a copied list);
 * with one the text is read against it, keeping the numbers it raised, and a
 * table of one column counts too. From this app's own clipboard only the
 * text is read, with the formula guards taken off.
 */
export function pastedCellRows(text: string, html: string, fromThisApp: boolean): string[][] | undefined {
  if (text.length > PASTED_GRID_LIMITS.chars) return undefined;
  if (!/<table[\s>]/i.test(html)) {
    const rows = parseTsvGrid(text);
    return rows !== undefined && rows.length >= 2 && !rows.every((row) => row.length === 2 && isListMarkCell(row[0]!)) ? rows : undefined;
  }
  if (fromThisApp) return parseTsvGrid(text, true)?.map((row) => row.map((cell) => (hasFormulaGuard(cell) ? cell.slice(1) : cell)));
  const fromHtml = htmlTableGrid(html, text);
  const plain = parseTsvGrid(text, true);
  const raised =
    plain && fromHtml && fromHtml.rows.length === plain.length && fromHtml.rows[0]?.length === plain[0]?.length
      ? plain.map((row, r) => row.map((cell, c) => (prefersRaised(fromHtml.rows[r]?.[c] ?? '', cell) ? fromHtml.rows[r]![c]! : cell)))
      : plain;
  const column = raised === undefined ? readHtmlTable(html, text, true, 1) : undefined;
  const rows = raised ?? (column?.rows[0]?.length === 1 ? column.rows : undefined);
  if (rows === undefined) return undefined;
  return withoutAppleEdges({ rows, header: false, cells: rows.map((row) => row.map(() => NO_CELL)) }, html)?.rows;
}
