/**
 * Rows and columns of the table a selected cell is in: the commands of
 * the selection bar's Table menu and the canvas menu's Table submenu.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { elementPath, resolveElement } from '@openartifactsai/dc';
import { toast } from '@openartifactsai/ui';
import { TABLE_SAYS, cellOf, editTable, hasHeaderRow, tableCommands, tableGrid, type TableCommand, type TableGrid } from '../lib/table-edit.ts';
import { elementGroupsOf } from '../lib/selection.ts';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { templateOf } from './agent.ts';
import { announce } from './announce.ts';
import { edit, startTextEdit } from './commands.ts';
import { commitTextEdit } from './text-commit.ts';

/** The one selected cell (or the one element selected inside a cell) and its table, or null. */
export function selectedTable(): { board: string; grid: TableGrid; commands: TableCommand[]; header: boolean } | null {
  const groups = elementGroupsOf(useView.getState().selection);
  const only = groups.length === 1 && groups[0]!.items.length === 1 ? groups[0]! : null;
  if (!only) return null;
  const source = useDocument.getState().boards[only.board]?.source;
  if (!source) return null;
  const model = templateOf(source);
  const item = only.items[0]!;
  const cell = cellOf(resolveElement(model, item.tid, item.path));
  const grid = cell ? tableGrid(cell) : null;
  return grid ? { board: only.board, grid, commands: tableCommands(grid), header: hasHeaderRow(grid) } : null;
}

/**
 * Tab ends a text edit. In a table, continue at the neighboring cell in reading order.
 * Re-read the tree after writing as markup added in the first cell can renumber all later elements.
 */
export function tabFromText(backward: boolean): void {
  const active = useView.getState().textEdit;
  const table = selectedTable();
  if (!commitTextEdit() || !table || table.board !== active?.board) return;
  const { board, grid } = table;
  const ordinal = grid.row * grid.rows[0]!.cells.length + grid.col + (backward ? -1 : 1);
  const { selection } = useView.getState();
  requestAnimationFrame(() => {
    const view = useView.getState();
    if (view.textEdit || view.selection !== selection) return;
    const current = selectedTable();
    if (!current || current.board !== board) return;
    const cell = current.grid.rows.flatMap((row) => row.cells)[ordinal];
    if (!cell) return;
    const model = templateOf(useDocument.getState().boards[board]!.source!);
    startTextEdit(board, { tid: model.tidOf.get(cell)!, path: elementPath(model, cell), instance: 0 });
  });
}

/** Runs a row or column command on the selected cell's table; the cell where the change is gets selected. Edits sharing `coalesce` are one undo step; `quiet` says nothing. */
export function runTableCommand(command: TableCommand, options: { coalesce?: string; quiet?: boolean } = {}): boolean {
  const found = selectedTable();
  const doc = useDocument.getState();
  if (!found || doc.readOnly) return false;
  const { board, grid } = found;
  const model = templateOf(doc.boards[board]!.source!);
  const result = editTable(model, grid, command);
  if ('refused' in result) {
    toast.add({ title: result.refused });
    return false;
  }
  const target = { tid: model.tidOf.get(grid.table)!, path: elementPath(model, grid.table) };
  if (!edit(board, { kind: 'replace', edits: [{ target, html: result.html }] }, options.coalesce ? { coalesce: options.coalesce } : {})) return false;
  // The table is where it was: find the cell to select in the new source.
  const after = useDocument.getState().boards[board]?.source;
  const next = after ? templateOf(after) : null;
  const table = next?.elements.find((element) => element.tag === 'table' && elementPath(next, element).join('/') === target.path.join('/'));
  const firstCell = table ? next!.elements.find((element) => (element.tag === 'td' || element.tag === 'th') && tableGrid(element)?.table === table) : undefined;
  const grown = firstCell ? tableGrid(firstCell) : null;
  const cell = grown?.rows[result.focus.row]?.cells[result.focus.col];
  if (next && cell) useView.getState().select({ kind: 'elements', board, items: [{ tid: next.tidOf.get(cell)!, path: elementPath(next, cell), instance: 0 }] });
  if (!options.quiet) announce(result.says);
  return true;
}

export type TableAxis = 'row' | 'col';

/** Words of the row and column handles. */
export const TABLE_HANDLE_WORDS = {
  name: (axis: TableAxis) => (axis === 'row' ? uiText('Row options') : uiText('Column options')),
  tip: (axis: TableAxis, moves: boolean) => (axis === 'row' ? (moves ? uiText('Click for row options \u00b7 drag to move') : uiText('Click for row options')) : moves ? uiText('Click for column options \u00b7 drag to move') : uiText('Click for column options')),
  remove: (axis: TableAxis, count: number) => axis === 'row'
    ? count === 1 ? uiText('Delete 1 row') : uiFormat`Delete ${count} rows`
    : count === 1 ? uiText('Delete 1 column') : uiFormat`Delete ${count} columns`,
  chosen: (axis: TableAxis, count: number) => axis === 'row'
    ? count === 1 ? uiText('1 row selected') : uiFormat`${count} rows selected`
    : count === 1 ? uiText('1 column selected') : uiFormat`${count} columns selected`,
  removed: (axis: TableAxis, count: number) => axis === 'row'
    ? count === 1 ? uiText('1 row deleted') : uiFormat`${count} rows deleted`
    : count === 1 ? uiText('1 column deleted') : uiFormat`${count} columns deleted`,
  moved: (axis: TableAxis) => (axis === 'row' ? uiText('Row moved') : uiText('Column moved')),
};

/** The commands a row's or a column's options offer, in menu order. */
export const LINE_COMMANDS: Record<TableAxis, TableCommand[]> = {
  row: ['row-above', 'row-below', 'move-up', 'move-down', 'header', 'row-delete'],
  col: ['col-left', 'col-right', 'move-left', 'move-right', 'col-delete'],
};

/** Selects a cell of the selected cell's table (the first cell of a row, the top cell of a column). */
export function selectTableLine(axis: TableAxis, index: number): boolean {
  const found = selectedTable();
  if (!found) return false;
  const { board, grid } = found;
  const row = axis === 'row' ? index : grid.row;
  const col = axis === 'col' ? index : grid.col;
  const cell = grid.rows[row]?.cells[col];
  const source = useDocument.getState().boards[board]?.source;
  if (!cell || !source) return false;
  const model = templateOf(source);
  const tid = model.tidOf.get(cell);
  if (tid === undefined) return false;
  useView.getState().select({ kind: 'elements', board, items: [{ tid, path: elementPath(model, cell), instance: 0 }] });
  return true;
}

let lineSerial = 0;

/** Deletes several rows or columns of the selected cell's table in one undo step; a table keeps at least one of each. */
export function deleteTableLines(axis: TableAxis, lines: readonly number[]): boolean {
  const found = selectedTable();
  if (!found) return false;
  const total = axis === 'row' ? found.grid.rows.length : found.grid.rows[0]!.cells.length;
  const sorted = [...new Set(lines)].filter((line) => line >= 0 && line < total).sort((a, b) => b - a);
  if (sorted.length === 0) return false;
  if (sorted.length >= total) {
    toast.add({ title: axis === 'row' ? TABLE_SAYS.lastRow : TABLE_SAYS.lastColumn });
    return false;
  }
  const coalesce = `table-lines-${++lineSerial}`;
  let done = 0;
  for (const line of sorted) {
    if (!selectTableLine(axis, line)) break;
    if (!runTableCommand(axis === 'row' ? 'row-delete' : 'col-delete', { coalesce, quiet: true })) break;
    done++;
  }
  if (done) announce(TABLE_HANDLE_WORDS.removed(axis, done));
  return done > 0;
}

/** Moves a row or column of the selected cell's table from one place to another, one step at a time, in one undo step. */
export function moveTableLine(axis: TableAxis, from: number, to: number): boolean {
  if (from === to || !selectTableLine(axis, from)) return false;
  const step: TableCommand = axis === 'row' ? (to < from ? 'move-up' : 'move-down') : to < from ? 'move-left' : 'move-right';
  const coalesce = `table-move-${++lineSerial}`;
  let moved = 0;
  for (let at = from; at !== to; at += to < from ? -1 : 1) {
    const found = selectedTable();
    if (!found || !found.commands.includes(step)) break;
    if (!runTableCommand(step, { coalesce, quiet: true })) break;
    moved++;
  }
  if (moved) announce(TABLE_HANDLE_WORDS.moved(axis));
  return moved > 0;
}
