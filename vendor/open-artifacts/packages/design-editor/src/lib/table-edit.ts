/**
 * Rows and columns of a `<table>` in an artboard: insert a row above or
 * below the selected cell, a column left or right of it, delete its row or
 * column, add a row at the end of the body or a column at the right. Each
 * edit rewrites the table's markup from its source, copying the row or
 * cell it is next to with the words left out.
 */

import { uiText } from '../i18n/locale.ts';
import { attributeValue, elementChildren, isColumnTag, parseTemplate, styleMap, type HtmlElement, type HtmlNode, type TemplateModel } from '@openartifactsai/dc';

export type TableCommand =
  | 'row-above' | 'row-below' | 'row-delete' | 'col-left' | 'col-right' | 'col-delete' | 'add-row' | 'add-col'
  | 'move-up' | 'move-down' | 'move-left' | 'move-right' | 'header';

export const TABLE_COMMANDS: Record<TableCommand, string> = {
  'row-above': uiText('Insert row above'),
  'row-below': uiText('Insert row below'),
  'row-delete': uiText('Delete row'),
  'col-left': uiText('Insert column left'),
  'col-right': uiText('Insert column right'),
  'col-delete': uiText('Delete column'),
  'add-row': uiText('Add a row'),
  'add-col': uiText('Add a column'),
  'move-up': uiText('Row up'),
  'move-down': uiText('Row down'),
  'move-left': uiText('Column left'),
  'move-right': uiText('Column right'),
  header: uiText('Header row'),
};

export const TABLE_SAYS = {
  lastRow: uiText('A table keeps at least one row'),
  lastColumn: uiText('A table keeps at least one column'),
  rowAdded: uiText('Row added'),
  columnAdded: uiText('Column added'),
  rowDeleted: uiText('Row deleted'),
  columnDeleted: uiText('Column deleted'),
  rowMoved: uiText('Row moved'),
  columnMoved: uiText('Column moved'),
  headerOn: uiText('Header row on'),
  headerOff: uiText('Header row off'),
  notEditable: uiText('This table\u2019s rows can\u2019t be changed here: it merges cells, or code makes its rows. Ask the agent.'),
} as const;

interface Row {
  row: HtmlElement;
  cells: HtmlElement[];
  head: boolean;
}

/** A table as rows of cells, with where a cell sits in it. */
export interface TableGrid {
  table: HtmlElement;
  rows: Row[];
  row: number;
  col: number;
}

const isCell = (element: HtmlElement): boolean => element.tag === 'td' || element.tag === 'th';

/** The cell an element is, or is inside of (in the nearest table). */
export function cellOf(element: HtmlElement | null): HtmlElement | null {
  for (let node = element; node; node = node.parent) {
    if (isCell(node)) return node;
    if (node.tag === 'table') return null;
  }
  return null;
}

/**
 * The table of a cell as rows of cells, or null when its rows can't be
 * edited as a grid: merged cells, rows that are not all the same length,
 * or rows made by a template (`sc-for`, `sc-if`).
 */
export function tableGrid(cell: HtmlElement): TableGrid | null {
  const row = cell.parent;
  let table = row?.parent ?? null;
  if (table && table.tag !== 'table') table = table.parent;
  if (!row || row.tag !== 'tr' || !table || table.tag !== 'table') return null;
  const rows: Row[] = [];
  for (const child of elementChildren(table)) {
    const section = child.tag === 'thead' || child.tag === 'tbody' || child.tag === 'tfoot';
    if (!section && child.tag !== 'tr') {
      if (child.tag === 'caption' || isColumnTag(child)) continue;
      return null;
    }
    for (const each of section ? elementChildren(child) : [child]) {
      if (each.tag !== 'tr') return null;
      const cells = elementChildren(each);
      if (!cells.length || !cells.every(isCell) || cells.some((c) => c.attrs.some((a) => a.name === 'colspan' || a.name === 'rowspan'))) return null;
      rows.push({ row: each, cells, head: child.tag === 'thead' });
    }
  }
  const width = rows[0]?.cells.length ?? 0;
  if (!rows.every((each) => each.cells.length === width)) return null;
  const at = rows.findIndex((each) => each.row === row);
  return at < 0 ? null : { table, rows, row: at, col: rows[at]!.cells.indexOf(cell) };
}

/** What an edit gives: the table's new markup and the cell to select after it. */
export type TableEdit = { html: string; focus: { row: number; col: number }; says: string } | { refused: string };

/**
 * Which commands apply to a cell: no row goes above the header row, the
 * header row does not move, a row moves only within its own section, and
 * the header row switches on only over a body row.
 */
export function tableCommands(grid: TableGrid): TableCommand[] {
  const { rows, row, col } = grid;
  const here = rows[row]!;
  const sameSection = (other: Row | undefined) => other !== undefined && !other.head && other.row.parent === here.row.parent;
  const width = rows[0]!.cells.length;
  const offered: Record<TableCommand, boolean> = {
    'row-above': !here.head,
    'row-below': true,
    'row-delete': true,
    'col-left': true,
    'col-right': true,
    'col-delete': true,
    'add-row': true,
    'add-col': true,
    'move-up': !here.head && sameSection(rows[row - 1]),
    'move-down': !here.head && sameSection(rows[row + 1]),
    'move-left': col > 0,
    'move-right': col < width - 1,
    header: rows[0]!.head || rows.length > 1,
  };
  return (Object.keys(offered) as TableCommand[]).filter((command) => offered[command]);
}

/** The cell at a row and column of a table's grid. */
function cellAt(table: HtmlElement, row: number, col: number): HtmlElement | null {
  const rows: HtmlElement[] = [];
  for (const child of elementChildren(table)) {
    if (child.tag === 'tr') rows.push(child);
    else if (child.tag === 'thead' || child.tag === 'tbody' || child.tag === 'tfoot') rows.push(...elementChildren(child).filter((each) => each.tag === 'tr'));
  }
  return elementChildren(rows[row] ?? { children: [] })[col] ?? null;
}

/** Whether the table has a header row now (for the Header row switch). */
export const hasHeaderRow = (grid: TableGrid): boolean => grid.rows[0]!.head;

const RESHAPES_COLUMNS = new Set<TableCommand>(['col-left', 'col-right', 'col-delete', 'add-col', 'move-left', 'move-right']);

/** The width a `<col>` sets, from its style or its `width` attribute, as CSS. */
function columnWidth(column: HtmlElement): string | null {
  const styled = styleMap(attributeValue(column, 'style') ?? '')['width'];
  if (styled) return styled;
  const attr = attributeValue(column, 'width')?.trim();
  if (!attr) return null;
  return /^\d+(\.\d+)?$/.test(attr) ? `${attr}px` : attr;
}

/**
 * The table's markup with its `<colgroup>` and `<col>` tags taken out and the
 * widths they set written on the first row's cells instead, or null when the
 * table has no column tags.
 */
export function columnTagsToCells(model: TemplateModel, grid: TableGrid): string | null {
  const tags = elementChildren(grid.table).filter(isColumnTag);
  if (!tags.length) return null;
  const widths: (string | null)[] = [];
  for (const tag of tags) {
    for (const column of tag.tag === 'col' ? [tag] : elementChildren(tag).filter((child) => child.tag === 'col')) {
      const span = Math.max(1, Math.min(1000, Number.parseInt(attributeValue(column, 'span') ?? '1', 10) || 1));
      for (let i = 0; i < span; i++) widths.push(columnWidth(column));
    }
  }
  const text = model.text;
  const outer = (node: HtmlNode): string => text.slice(node.start, node.end);
  const replace = new Map<HtmlNode, string>();
  for (const tag of tags) {
    replace.set(tag, '');
    const siblings = tag.parent?.children ?? [];
    const before = siblings[siblings.indexOf(tag) - 1];
    if (before?.type === 'text' && /^\s*$/.test(before.value)) replace.set(before, '');
  }
  grid.rows[0]!.cells.forEach((cell, index) => {
    const width = widths[index];
    if (!width) return;
    const open = text.slice(cell.start, cell.openEnd);
    const style = attributeValue(cell, 'style');
    const next = style === undefined
      ? open.replace(/^<(\w+)/, `<$1 style="width: ${width}"`)
      : open.replace(/(\sstyle\s*=\s*)("([^"]*)"|'([^']*)')/i, (_all, lead: string, _quoted, double?: string, single?: string) => {
        const kept = (double ?? single ?? '').replace(/(^|;)\s*width\s*:[^;]*/gi, '$1').replace(/^[;\s]+|[;\s]+$/g, '');
        return `${lead}"${kept ? `${kept}; ` : ''}width: ${width}"`;
      });
    replace.set(cell, next + text.slice(cell.openEnd, cell.end));
  });
  const touched = new Set<HtmlNode>();
  for (const node of replace.keys()) for (let up = node.parent; up; up = up.parent) touched.add(up);
  const write = (node: HtmlNode): string => {
    const swapped = replace.get(node);
    if (swapped !== undefined) return swapped;
    if (node.type !== 'element' || !touched.has(node)) return outer(node);
    return text.slice(node.start, node.openEnd) + node.children.map(write).join('') + (node.closeStart < 0 ? '' : text.slice(node.closeStart, node.end));
  };
  return write(grid.table);
}

/** The edit a command makes to the cell's table. */
export function editTable(model: TemplateModel, grid: TableGrid, command: TableCommand): TableEdit {
  // Adding, moving or deleting a column drops the column tags and keeps only their widths, on the first row.
  if (RESHAPES_COLUMNS.has(command)) {
    const flattened = columnTagsToCells(model, grid);
    if (flattened !== null) {
      const alone = parseTemplate(flattened);
      const table = alone.elements[0];
      const cell = table && cellAt(table, grid.row, grid.col);
      const again = cell && tableGrid(cell);
      if (again) return editTable(alone, again, command);
    }
  }
  const text = model.text;
  const outer = (node: HtmlNode): string => text.slice(node.start, node.end);
  const startTag = (element: HtmlElement): string => text.slice(element.start, element.openEnd);
  const endTag = (element: HtmlElement): string => (element.closeStart < 0 ? '' : text.slice(element.closeStart, element.end));
  /** The white space before a node among its siblings, to keep the layout of the markup. */
  const indent = (node: HtmlNode): string => {
    const siblings = node.parent?.children ?? [];
    const before = siblings[siblings.indexOf(node) - 1];
    return before?.type === 'text' && /^\s*$/.test(before.value) ? outer(before) : '';
  };
  /** A cell with its words left out; a header cell copied into the body becomes a plain cell. */
  const empty = (cell: HtmlElement, body = false): string => {
    let open = startTag(cell);
    let close = endTag(cell);
    if (body && cell.tag === 'th') {
      open = open.replace(/^<th\b/i, '<td').replace(/\s+scope\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i, '');
      close = close ? '</td>' : '';
    }
    return `${open}<br>${close}`;
  };

  /** A cell with its words, as a heading cell or a plain one. */
  const asKind = (cell: HtmlElement, kind: 'th' | 'td'): string => {
    let open = startTag(cell);
    if (cell.tag === 'td' && kind === 'th') open = open.replace(/^<td\b/i, '<th scope="col"');
    if (cell.tag === 'th' && kind === 'td') open = open.replace(/^<th\b/i, '<td').replace(/\s+scope\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i, '');
    const inner = cell.closeStart < 0 ? '' : text.slice(cell.openEnd, cell.closeStart);
    return `${open}${inner}${cell.closeStart < 0 ? '' : `</${kind}>`}`;
  };
  const rowAs = (each: Row, kind: 'th' | 'td'): string => startTag(each.row) + each.cells.map((cell) => indent(cell) + asKind(cell, kind)).join('') + closingIndent(each.row) + endTag(each.row);
  /** Takes a node out, with the white space before it. */
  const takeOut = (node: HtmlNode): void => {
    replace.set(node, '');
    const siblings = node.parent?.children ?? [];
    const before = siblings[siblings.indexOf(node) - 1];
    if (before?.type === 'text' && /^\s*$/.test(before.value)) replace.set(before, '');
  };

  const { rows, row, col } = grid;
  const width = rows[0]!.cells.length;
  const body = rows.filter((each) => !each.head);
  const replace = new Map<HtmlNode, string>();
  let focus = { row, col };
  let says: string;

  const insertRow = (at: Row, after: boolean, copy: Row, asBody: boolean): void => {
    const added = indent(at.row) + emptyRowOf(copy, asBody);
    const current = replace.get(at.row) ?? outer(at.row);
    replace.set(at.row, after ? current + added : added.replace(/^\s*/, '') + indent(at.row) + current);
  };
  const emptyRowOf = (copy: Row, asBody: boolean): string => startTag(copy.row) + copy.cells.map((cell) => indent(cell) + empty(cell, asBody)).join('') + closingIndent(copy.row) + endTag(copy.row);
  const closingIndent = (element: HtmlElement): string => {
    const last = element.children.at(-1);
    return last?.type === 'text' && /^\s*$/.test(last.value) ? outer(last) : '';
  };

  switch (command) {
    case 'row-above':
    case 'row-below': {
      const current = rows[row]!;
      const after = command === 'row-below';
      if (current.head) {
        // A new row next to the header row goes first in the body.
        const first = body[0];
        if (first) insertRow(first, false, first, true);
        else insertRow(current, true, current, true);
        focus = { row: rows.indexOf(first ?? current) + (first ? 0 : 1), col };
      } else {
        insertRow(current, after, current, false);
        focus = { row: after ? row + 1 : row, col };
      }
      says = TABLE_SAYS.rowAdded;
      break;
    }
    case 'add-row': {
      const last = body.at(-1) ?? rows.at(-1)!;
      insertRow(last, true, last, true);
      focus = { row: rows.indexOf(last) + 1, col };
      says = TABLE_SAYS.rowAdded;
      break;
    }
    case 'row-delete': {
      if (rows.length === 1) return { refused: TABLE_SAYS.lastRow };
      const current = rows[row]!;
      // The only row of a <thead> or <tbody> takes its section with it.
      const section = current.row.parent!;
      const alone = section !== grid.table && rows.filter((each) => each.row.parent === section).length === 1;
      takeOut(alone ? section : current.row);
      focus = { row: Math.min(row, rows.length - 2), col };
      says = TABLE_SAYS.rowDeleted;
      break;
    }
    case 'col-left':
    case 'col-right':
    case 'add-col': {
      const at = command === 'add-col' ? width - 1 : col;
      const after = command !== 'col-left';
      for (const each of rows) {
        const cell = each.cells[at]!;
        const added = indent(cell) + empty(cell);
        replace.set(cell, after ? outer(cell) + added : added.replace(/^\s*/, '') + indent(cell) + outer(cell));
      }
      focus = { row, col: command === 'add-col' ? width : after ? col + 1 : col };
      says = TABLE_SAYS.columnAdded;
      break;
    }
    case 'move-up':
    case 'move-down': {
      const other = command === 'move-up' ? row - 1 : row + 1;
      const a = rows[row]!;
      const b = rows[other]!;
      replace.set(a.row, outer(b.row));
      replace.set(b.row, outer(a.row));
      focus = { row: other, col };
      says = TABLE_SAYS.rowMoved;
      break;
    }
    case 'move-left':
    case 'move-right': {
      const other = command === 'move-left' ? col - 1 : col + 1;
      for (const each of rows) {
        replace.set(each.cells[col]!, outer(each.cells[other]!));
        replace.set(each.cells[other]!, outer(each.cells[col]!));
      }
      focus = { row, col: other };
      says = TABLE_SAYS.columnMoved;
      break;
    }
    case 'header': {
      const first = rows[0]!;
      const next = rows[1];
      if (first.head) {
        // The header row joins the body as plain cells.
        const head = first.row.parent as HtmlElement;
        const plain = rowAs(first, 'td');
        if (!next) replace.set(head, `<tbody>${indent(first.row)}${plain}${closingIndent(head)}</tbody>`);
        else if (next.row.parent === grid.table) replace.set(head, plain);
        else {
          takeOut(head);
          replace.set(next.row, plain + indent(next.row) + outer(next.row));
        }
        says = TABLE_SAYS.headerOff;
      } else {
        // The first body row becomes the header row, in a <thead> before its section.
        const section = first.row.parent as HtmlElement;
        const headed = `<thead>${rowAs(first, 'th')}</thead>`;
        if (section === grid.table) replace.set(first.row, headed);
        else {
          const siblings = section.children;
          const before = siblings[siblings.indexOf(first.row) - 1];
          const cut = before?.type === 'text' && /^\s*$/.test(before.value) ? before.start : first.row.start;
          replace.set(section, headed + indent(section) + text.slice(section.start, cut) + text.slice(first.row.end, section.end));
        }
        says = TABLE_SAYS.headerOn;
      }
      focus = { row: 0, col };
      break;
    }
    case 'col-delete': {
      if (width === 1) return { refused: TABLE_SAYS.lastColumn };
      for (const each of rows) {
        const cell = each.cells[col]!;
        replace.set(cell, '');
        const siblings = each.row.children;
        const before = siblings[siblings.indexOf(cell) - 1];
        if (before?.type === 'text' && /^\s*$/.test(before.value)) replace.set(before, '');
      }
      focus = { row, col: Math.min(col, width - 2) };
      says = TABLE_SAYS.columnDeleted;
      break;
    }
  }

  // A column added or deleted: the first row's widths in % are shared out again.
  const columns = command === 'col-delete' ? width - 1 : command === 'col-left' || command === 'col-right' || command === 'add-col' ? width + 1 : width;
  if (columns !== width) {
    const share = `${Math.round(1000 / columns) / 10}%`;
    const first = rows[0]!;
    if (first.cells.some((cell) => /(^|[;\s"'])width\s*:\s*[\d.]+%/i.test(startTag(cell)))) {
      for (const cell of first.cells) {
        const written = replace.get(cell) ?? outer(cell);
        replace.set(cell, written.replace(/((?:^|[;\s"'])width\s*:\s*)[\d.]+%/gi, `$1${share}`));
      }
    }
  }

  // The table written out again: what changed in place, everything else as it was.
  const touched = new Set<HtmlNode>();
  for (const node of replace.keys()) for (let up = node.parent; up; up = up.parent) touched.add(up);
  const write = (node: HtmlNode): string => {
    const swapped = replace.get(node);
    if (swapped !== undefined) return swapped;
    if (node.type !== 'element' || !touched.has(node)) return outer(node);
    return startTag(node) + node.children.map(write).join('') + endTag(node);
  };
  return { html: write(grid.table), focus, says: says! };
}
