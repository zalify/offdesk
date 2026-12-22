/**
 * Tables in clipboard HTML, for the README editor: pasted along with other words (or with another table), a table
 * arrives as one paragraph a row, its cells apart by tabs; on its own it is left to paste as plain text.
 */
import { raised, raisedNumber } from './markdown-clipboard.ts';

/** A cell as the HTML has it: what it says, on one line, and its span attributes as written. */
export interface CopiedCell {
  words: string;
  colspan?: string | null;
  rowspan?: string | null;
}
/** A row's cells; spans reach down only within one group of rows (a `thead`, `tbody` or `tfoot`). */
export type CopiedRow = readonly CopiedCell[];
export type CopiedGroup = readonly CopiedRow[];

/** More tables than this, and the paste stays plain text. */
export const MOST_TABLES = 10;
const MOST_CELLS = 20000;
/** Longer clipboards paste as plain text. */
export const MOST_TEXT = 50000;
export const MOST_HTML = 1000000;

function span(value: string | null | undefined): number {
  return Math.max(1, Number.parseInt(value ?? '', 10) || 1);
}

/**
 * The table as rows of equal length, a spanned cell's words in its first place and empty text in the rest; null when it
 * is no grid to paste: fewer than two rows or columns, a row wider than the first, a `rowspan` of 0, or too many cells.
 */
export function tableGrid(groups: readonly CopiedGroup[]): string[][] | null {
  const rows: string[][] = [];
  let width = 0;
  for (const group of groups) {
    /** The last row index each column is still covered to from a row above. */
    const coveredTo: number[] = [];
    for (const cells of group) {
      const index = rows.length;
      if (cells.length === 0 && !coveredTo.some((last) => last >= index)) continue;
      const row: string[] = [];
      rows.push(row);
      let column = 0;
      for (const cell of cells) {
        while ((coveredTo[column] ?? -1) >= index) row[column++] ??= '';
        if (index > 0 && column >= width) return null;
        if (cell.rowspan?.trim() === '0') return null;
        const across = index > 0 ? Math.min(span(cell.colspan), width - column) : span(cell.colspan);
        const down = span(cell.rowspan);
        if (index === 0) width = column + across;
        for (let at = column; at < column + across; at++) {
          coveredTo[at] = index + down - 1;
          row[at] = '';
        }
        row[column] = cell.words;
        column += across;
      }
    }
  }
  const widest = Math.max(0, ...rows.map((row) => row.length));
  if (rows.length < 2 || widest < 2 || rows.length * widest > MOST_CELLS) return null;
  return rows.map((row) => Array.from({ length: widest }, (_, at) => row[at] ?? ''));
}

function squashed(text: string): string {
  return raised(text.replace(/\s+/g, '').toUpperCase());
}

/** Whether the table's words all appear in the plain text, in their order (spaces, case and raised digits aside). */
export function readsInOrder(grid: readonly (readonly string[])[], text: string): boolean {
  const words = squashed(grid.flat().join(''));
  const plain = squashed(text);
  let at = 0;
  for (const char of words) {
    at = plain.indexOf(char, at);
    if (at < 0) return false;
    at += char.length;
  }
  return true;
}

/** A row as the paragraph it pastes as: cells apart by tabs, every line break a space, nothing blank at either end. */
export function rowLine(row: readonly string[]): string {
  return row.join('\t').replace(/\n/g, ' ').trim();
}

const hidden = '[hidden], [aria-hidden="true"], script, style, noscript, template, head, iframe, object, embed, svg, math';
const breaks = /^(?:P|DIV|BR|LI|UL|OL|PRE|BLOCKQUOTE|H[1-6]|HR)$/;

/** What a cell says on one line: blocks and breaks become spaces, list items keep a marker, raised numbers stay raised. */
function cellWords(cell: Element, pictures: boolean): string {
  let words = '';
  const read = (node: Node, list: { next: number } | null): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      words += (node.nodeValue ?? '').replace(/\s+/g, ' ');
      return;
    }
    if (!(node instanceof HTMLElement) || node.matches(hidden)) return;
    if (node.style.display === 'none' || node.style.visibility === 'hidden') return;
    const number = raisedNumber(node, words);
    if (number !== null) {
      words += number;
      return;
    }
    if (node instanceof HTMLImageElement) {
      if (pictures) words += ` ${node.alt} `;
      return;
    }
    const apart = breaks.test(node.tagName);
    if (apart) words += '\n';
    let inner = list;
    if (node.tagName === 'OL') inner = { next: span(node.getAttribute('start')) };
    else if (node.tagName === 'UL') inner = { next: 0 };
    else if (node.tagName === 'LI') {
      const checked = node.getAttribute('data-checked');
      const at = list?.next ?? 0;
      const value = at > 0 && node.hasAttribute('value') ? span(node.getAttribute('value')) : at;
      if (list && value > 0) list.next = value + 1;
      words += (checked !== null ? (checked === 'true' ? '[x]' : '[ ]') : value > 0 ? `${value}.` : '\u2022') + ' ';
    }
    for (const child of node.childNodes) read(child, inner);
    if (apart) words += '\n';
  };
  for (const child of cell.childNodes) read(child, null);
  return words.split('\n').map((line) => line.trim().replace(/ {2,}/g, ' ')).filter(Boolean).join('\n');
}

function groupsOf(table: HTMLTableElement, pictures: boolean): CopiedGroup[] {
  const rowOf = (tr: Element): CopiedRow => Array.from(tr.children)
    .filter((cell) => cell.tagName === 'TD' || cell.tagName === 'TH')
    .map((cell) => ({ words: cellWords(cell, pictures), colspan: cell.getAttribute('colspan'), rowspan: cell.getAttribute('rowspan') }));
  const groups: CopiedRow[][] = [];
  // Rows straight under the table share their spans, like the rows of one group.
  let loose: CopiedRow[] | null = null;
  for (const part of Array.from(table.children)) {
    if (part.tagName === 'TR') {
      if (!loose) groups.push(loose = []);
      loose.push(rowOf(part));
      continue;
    }
    loose = null;
    if (/^T(?:HEAD|BODY|FOOT)$/.test(part.tagName)) groups.push(Array.from(part.children).filter((tr) => tr.tagName === 'TR').map(rowOf));
  }
  return groups;
}

function gridOf(table: HTMLTableElement, text: string): string[][] | null {
  if (table.querySelector('table')) return null;
  for (const pictures of [true, false]) {
    const grid = tableGrid(groupsOf(table, pictures));
    if (grid && readsInOrder(grid, text)) return grid;
    if (!table.querySelector('img')) break;
  }
  return null;
}

/** The clipboard HTML with each table written as its rows, or the HTML as it was when its tables paste as plain text. */
export function tablesAsRows(text: string, html: string): string {
  if (!/<table[\s>]/i.test(html) || text.length > MOST_TEXT || html.length > MOST_HTML) return html;
  const source = document.createElement('template');
  source.innerHTML = html;
  const tables = Array.from(source.content.querySelectorAll('table')).filter((table) => !table.parentElement?.closest('table'));
  if (tables.length === 0 || tables.length > MOST_TABLES) return html;
  const grids = tables.map((table) => gridOf(table, text));
  if (grids.some((grid) => grid === null)) return html;
  if (tables.length === 1) {
    const rest = source.content.cloneNode(true) as DocumentFragment;
    rest.querySelectorAll('table').forEach((table) => table.remove());
    rest.querySelectorAll(hidden).forEach((node) => node.remove());
    if (!/[^\s\u200b-\u200d\ufeff]/u.test(rest.textContent ?? '')) return html;
  }
  tables.forEach((table, at) => {
    table.replaceWith(...grids[at]!.map((row) => {
      const paragraph = document.createElement('p');
      paragraph.textContent = rowLine(row);
      return paragraph;
    }));
  });
  return source.innerHTML;
}
