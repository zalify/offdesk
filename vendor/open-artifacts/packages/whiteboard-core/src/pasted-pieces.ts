/**
 * A paste read as several pieces for the board, in the order they come:
 * words and tables, from Markdown with tables in it or from another
 * app's HTML with tables among its words.
 */

import { pastedHtmlTable, type PastedGrid } from './pasted-grid.ts';
import { linesOfPastedHtmlParts, PASTE_READ_LIMITS } from './pasted-lines.ts';
import { markdownParts, MOST_PASTED_TABLES } from './pasted-markdown.ts';
import { holdsTable, storedLinesOfPastedLines, tidyPastedLines } from './pasted-text.ts';

/** A piece of a paste: words in the board's text, or a table with the rows it is written as (`source`). */
export type PastedPiece = { words: string } | { grid: PastedGrid; source: string };

/** Markdown holding at least one table and something beside it. */
function markdownPieces(text: string): PastedPiece[] | undefined {
  const parts = text.includes('|') ? markdownParts(text) : undefined;
  return parts !== undefined && parts.length > 1 && parts.some((part) => 'grid' in part) ? parts : undefined;
}

/** Whether `html` has `word` at `at`, letters in any case. */
const wordAt = (html: string, at: number, word: string): boolean => html.slice(at, at + word.length).toLowerCase() === word;

/** Where the next `<table` tag opens at or after `from`, or -1. */
function tableOpenAt(html: string, from: number): number {
  for (let at = html.indexOf('<', from); at >= 0; at = html.indexOf('<', at + 1)) {
    const next = html[at + 6];
    if (wordAt(html, at, '<table') && next !== undefined && (next === '>' || /\s/.test(next))) return at;
  }
  return -1;
}

/** Where the first `</table>` at or after `from` ends, or -1. */
function tableCloseEnd(html: string, from: number): number {
  for (let at = html.indexOf('</', from); at >= 0; at = html.indexOf('</', at + 1)) {
    if (!wordAt(html, at, '</table')) continue;
    let end = at + 7;
    while (end < html.length && /\s/.test(html[end]!)) end++;
    if (html[end] === '>') return end + 1;
  }
  return -1;
}

/**
 * Clipboard HTML cut at its tables: the parts around them (one more than
 * the tables), each table's HTML, and how many tables it opens in all.
 */
function cutAtTables(html: string): { parts: string[]; tables: string[]; opened: number } {
  const parts: string[] = [];
  const tables: string[] = [];
  let from = 0;
  for (let open = tableOpenAt(html, 0); open >= 0; open = tableOpenAt(html, from)) {
    const end = tableCloseEnd(html, open + 7);
    if (end < 0) break;
    parts.push(html.slice(from, open));
    tables.push(html.slice(open, end));
    from = end;
  }
  parts.push(html.slice(from));
  let opened = 0;
  for (let at = tableOpenAt(html, 0); at >= 0; at = tableOpenAt(html, at + 7)) opened++;
  return { parts, tables, opened };
}

/** A table piece's rows as Markdown rows. */
const rowsAsSource = (grid: PastedGrid): string => grid.rows.map((row) => `|${row.join('|')}|`).join('\n');

/** The tables of clipboard HTML read against the plain text, with the parts around them; `undefined` when any does not read. */
function htmlTables(text: string, html: string): { parts: string[]; grids: PastedGrid[] } | undefined {
  if (text.length > PASTE_READ_LIMITS.text || html.length > PASTE_READ_LIMITS.html) return undefined;
  const { parts, tables, opened } = cutAtTables(html);
  if (opened > MOST_PASTED_TABLES || tables.length === 0) return undefined;
  const grids: PastedGrid[] = [];
  for (const table of tables) {
    const grid = pastedHtmlTable(table, text);
    if (grid === undefined) return undefined;
    grids.push(grid);
  }
  return { parts, grids };
}

/**
 * Another app's HTML with tables among its words: the words before,
 * between and after the tables (formatting kept, list prefixes written as
 * for one paste) and each table, when the words and the cells together
 * account for the plain text.
 */
function htmlTablePieces(text: string, html: string): PastedPiece[] | undefined {
  const tables = htmlTables(text, html);
  if (tables === undefined || tables.parts.some(holdsTable)) return undefined;
  const { parts, grids } = tables;
  const cells = grids.map((grid) => grid.rows.flat());
  const read = linesOfPastedHtmlParts(parts, cells, text, false) ?? linesOfPastedHtmlParts(parts, cells, text, true);
  if (read === undefined) return undefined;
  // Headings are bold even when they are the only line beside the tables.
  const stored = storedLinesOfPastedLines(tidyPastedLines(read.lines), true);
  const pieces: PastedPiece[] = [];
  parts.forEach((_, part) => {
    const words = stored
      .filter((_, at) => read.partOf[at] === part)
      .join('\n')
      .replace(/^\n/, '');
    if (words !== '') pieces.push({ words });
    const grid = grids[part];
    if (grid !== undefined) pieces.push({ grid, source: rowsAsSource(grid) });
  });
  return pieces.length > 1 ? pieces : undefined;
}

/**
 * A paste as pieces for the board (at least two, one a table), or
 * `undefined`: Markdown with tables first, then, when `readHtml`, another
 * app's HTML with tables among its words.
 */
export function pastedPieces(text: string, html: string, readHtml: boolean): PastedPiece[] | undefined {
  return markdownPieces(text) ?? (readHtml ? htmlTablePieces(text, html) : undefined);
}

/** Characters written as entities in HTML text. */
const escapedHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Clipboard HTML for a text: when its tables and words read as pieces,
 * each table becomes its rows as lines of tab-separated cells (line
 * breaks in a cell as spaces), keeping the words around it; else the
 * HTML as it is.
 */
export function htmlWithTablesAsLines(text: string, html: string): string {
  if (htmlTablePieces(text, html) === undefined) return html;
  const tables = htmlTables(text, html);
  if (tables === undefined) return html;
  return tables.parts
    .map((part, at) => {
      const grid = tables.grids[at];
      const rows = grid === undefined ? '' : grid.rows.map((row) => `<p style="white-space:pre">${escapedHtml(row.join('\t').replaceAll('\n', ' '))}</p>`).join('');
      return part + rows;
    })
    .join('');
}
