/**
 * Rows and columns picked with a table's line handles: the handles' sizes,
 * which line the pointer is on, where a dragged line lands, the moves a
 * drop makes, how a click picks lines, the handle menu's rows, the cells
 * the bar colors and the room the bar leaves the handles. Pure, so the
 * handles, the bar and their tests share it.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { tableCellFill, tableColumnIds, tableRowIds, type FillColor, type TableAxis, type TableElement } from '@openartifactsai/whiteboard-core';
import { SIDE_DOT_OFFSET_PX } from './side-dots.ts';

/** Sizes of the line handles and the add buttons, screen pixels. */
export const TABLE_LINE_HANDLE = {
  fine: { thick: 16, long: 26, out: 2, slop: 5, across: 11, along: 22, into: 5, line: 5, weight: 2, pitch: 4 },
  coarse: { thick: 28, long: 36, out: 5, slop: 9, across: 20, along: 30, into: 6, line: 10, weight: 2.5, pitch: 6 },
  /** A first or last row's handle with a fine pointer, kept clear of the rounded corner. */
  besideCorner: 18,
  /** Lines thinner than this get no handle. */
  least: 12,
} as const;

/** The add-row and add-column buttons: their size, and their gap to the table. */
export const TABLE_PLUS = { fine: 24, coarse: 32, pastCorner: 13, far: 20 } as const;

/** A row or column command of the handle menu. */
export type TableLineCommand = 'row-above' | 'row-below' | 'row-delete' | 'col-left' | 'col-right' | 'col-delete';

/** What the handles and their menu say. */
export const TABLE_LINE_WORDS = {
  name: (axis: TableAxis): string => (axis === 'rows' ? uiText('Row options') : uiText('Column options')),
  tip: (axis: TableAxis, draggable: boolean): string =>
    !draggable ? uiText('Click for row options') : axis === 'rows' ? uiText('Click for row options \u00b7 drag to move') : uiText('Click for column options \u00b7 drag to move'),
  command: {
    'row-above': uiText('Insert row above'),
    'row-below': uiText('Insert row below'),
    'row-delete': uiText('Delete row'),
    'col-left': uiText('Insert column left'),
    'col-right': uiText('Insert column right'),
    'col-delete': uiText('Delete column'),
  } satisfies Record<TableLineCommand, string>,
  header: uiText('Header row'),
  headerNow: (on: boolean): string => (on ? uiText('Header row on') : uiText('Header row off')),
  remove: (axis: TableAxis, count: number): string => uiFormat`Delete ${count} ${lineNoun(axis, count)}`,
  picked: (axis: TableAxis, count: number): string => uiFormat`${count} ${lineNoun(axis, count)} selected`,
  removed: (axis: TableAxis, count: number): string => uiFormat`${count} ${lineNoun(axis, count)} deleted`,
  moved: (axis: TableAxis, count: number): string => (count === 1 ? (axis === 'rows' ? uiText('Row moved') : uiText('Column moved')) : uiFormat`${count} ${lineNoun(axis, count)} moved`),
} as const;

function lineNoun(axis: TableAxis, count: number): string {
  return (axis === 'rows' ? 'row' : 'column') + (count === 1 ? '' : 's');
}

/** The commands of each axis's menu, in order. */
export const TABLE_LINE_COMMANDS: Readonly<Record<TableAxis, readonly TableLineCommand[]>> = {
  rows: ['row-above', 'row-below', 'row-delete'],
  cols: ['col-left', 'col-right', 'col-delete'],
};

/** The line whose span holds `at` (spans run between `edges`, first to last), held to the first and last line. */
export function lineAt(edges: readonly number[], at: number): number {
  const count = edges.length - 1;
  let index = 0;
  while (index < count - 1 && at >= (edges[index + 1] ?? Number.POSITIVE_INFINITY)) index += 1;
  return Math.max(0, Math.min(index, count - 1));
}

/** The edge nearest to `at` that a dragged line may land on (`least` and after). */
export function nearestLineEdge(edges: readonly number[], at: number, least = 0): number {
  let best = least;
  for (let index = least; index < edges.length; index += 1) {
    if (Math.abs((edges[index] ?? 0) - at) < Math.abs((edges[best] ?? 0) - at)) best = index;
  }
  return best;
}

/**
 * The moves that bring the lines `lines` (indices) together at the edge
 * `edge`, as `[from, to]` index pairs, each `to` counted without the moved
 * line: lines before the edge go last first to just before it, lines after
 * it go first first to just after. Moves that leave a line where it is are
 * left out.
 */
export function lineMoves(lines: readonly number[], edge: number): [from: number, to: number][] {
  const sorted = [...lines].sort((a, b) => a - b);
  const before = sorted.filter((line) => line < edge).reverse();
  const after = sorted.filter((line) => line >= edge);
  return [...before.map((line, index): [number, number] => [line, edge - 1 - index]), ...after.map((line, index): [number, number] => [line, edge + index])].filter(
    ([from, to]) => from !== to,
  );
}

/** Runs of neighbouring indices, as `[first, last]`. */
export function lineRuns(indices: readonly number[]): [first: number, last: number][] {
  const sorted = [...new Set(indices)].sort((a, b) => a - b);
  const runs: [number, number][] = [];
  for (const index of sorted) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last[1] === index - 1) last[1] = index;
    else runs.push([index, index]);
  }
  return runs;
}

/** How a click on a handle picks: that line alone, a range from the anchor (Shift), or one more or one less (Command or Ctrl). */
export type LinePickMode = 'only' | 'range' | 'toggle';

/** The lines picked after a click on `line` (keys in table order), and the anchor of the next range. */
export function pickLines(order: readonly string[], picked: readonly string[], anchor: string | undefined, line: string, mode: LinePickMode): { keys: string[]; anchor: string } {
  if (mode === 'only' || (mode === 'range' && (anchor === undefined || !order.includes(anchor)))) return { keys: [line], anchor: line };
  if (mode === 'range') {
    const [from, to] = [order.indexOf(anchor ?? line), order.indexOf(line)].sort((a, b) => a - b);
    return { keys: order.slice(from, (to ?? 0) + 1), anchor: anchor ?? line };
  }
  const next = picked.includes(line) ? picked.filter((key) => key !== line) : [...picked, line];
  return { keys: order.filter((key) => next.includes(key)), anchor: line };
}

/** A row of the handle menu: a command, or the header row switch. */
export type TableLineMenuRow = { kind: 'command'; command: TableLineCommand; label: string; refusal?: string; danger: boolean } | { kind: 'header'; checked: boolean };

/** What the handle menu needs to know. */
export interface TableLineMenuFacts {
  axis: TableAxis;
  /** The line the menu is on (index). */
  line: number;
  /** The picked lines (indices), when more than one is picked on this axis. */
  several?: readonly number[];
  rows: number;
  cols: number;
  head: boolean;
  /** Why a row (or a column) cannot be added. */
  fullRow?: string;
  fullCol?: string;
}

/**
 * The rows of a handle's menu: the axis's commands, with the header row
 * switch after Insert row below on the first row (one line picked). With
 * several lines picked, inserting goes above (or left of) the first and
 * below (or right of) the last, and deleting deletes them all. The header
 * row has no Insert row above; the last row or column, or every one of
 * them, has no delete.
 */
export function tableLineMenuRows(facts: TableLineMenuFacts): TableLineMenuRow[] {
  const { axis, several, rows, cols, head } = facts;
  const first = several?.[0] ?? facts.line;
  const count = axis === 'rows' ? rows : cols;
  const hidden = (command: TableLineCommand): boolean => {
    if (command === 'row-above') return head && first === 0;
    if (!command.endsWith('delete')) return false;
    return count <= 1 || (several !== undefined && several.length >= count);
  };
  const refusal = (command: TableLineCommand): string | undefined =>
    command === 'row-above' || command === 'row-below' ? facts.fullRow : command === 'col-left' || command === 'col-right' ? facts.fullCol : undefined;
  const result: TableLineMenuRow[] = [];
  for (const command of TABLE_LINE_COMMANDS[axis]) {
    if (!hidden(command)) {
      const reason = refusal(command);
      const danger = command.endsWith('delete');
      const label = danger && several !== undefined ? TABLE_LINE_WORDS.remove(axis, several.length) : TABLE_LINE_WORDS.command[command];
      result.push({ kind: 'command', command, label, danger, ...(reason !== undefined ? { refusal: reason } : {}) });
    }
    if (command === 'row-below' && several === undefined && facts.line === 0) result.push({ kind: 'header', checked: head });
  }
  return result;
}

/** The index a command works at: with several lines picked, the first for inserting before, the last for inserting after. */
export function lineCommandIndex(command: TableLineCommand, line: number, several?: readonly number[]): number {
  if (several === undefined || several.length === 0) return line;
  return command === 'row-above' || command === 'col-left' ? (several[0] ?? line) : (several[several.length - 1] ?? line);
}

/** The cell move commands of a cell's menu. */
export type TableMoveCommand = 'move-up' | 'move-down' | 'move-left' | 'move-right';

/** Labels of the cell move commands. */
export const TABLE_MOVE_WORDS: Readonly<Record<TableMoveCommand, string>> = {
  'move-up': uiText('Row up'),
  'move-down': uiText('Row down'),
  'move-left': uiText('Column left'),
  'move-right': uiText('Column right'),
};

/** The cell move commands, in menu order. */
export const TABLE_MOVE_COMMANDS: readonly TableMoveCommand[] = ['move-up', 'move-down', 'move-left', 'move-right'];

/** Where a cell move takes the cell's row or column, or `undefined` when it cannot go there (out of the table, or across the header row). */
export function tableMoveTarget(
  command: TableMoveCommand,
  place: { row: number; col: number; rows: number; cols: number; head: boolean },
): { axis: TableAxis; from: number; to: number } | undefined {
  const vertical = command === 'move-up' || command === 'move-down';
  const from = vertical ? place.row : place.col;
  const to = from + (command === 'move-up' || command === 'move-left' ? -1 : 1);
  if (Math.min(from, to) < (vertical && place.head ? 1 : 0) || to >= (vertical ? place.rows : place.cols)) return undefined;
  return { axis: vertical ? 'rows' : 'cols', from, to };
}

/** What a cell's menu says about the cell's table. */
export const TABLE_CELL_MENU_WORDS = {
  insert: 'Insert',
  move: uiText('Move'),
  remove: 'Delete',
  insertRow: { 'row-above': uiText('Row above'), 'row-below': uiText('Row below'), 'col-left': uiText('Column left'), 'col-right': uiText('Column right') },
  removeLine: { 'row-delete': uiText('Row'), 'col-delete': uiText('Column') },
  table: uiText('Table'),
  deleteTable: uiText('Delete table'),
  moveTable: uiText('Move table\u2026'),
  changed: uiText('The table changed. Open the menu again.'),
} as const;

/** Where a cell sat in its table when its menu opened. */
export interface TableCellPlace {
  row: number;
  col: number;
  rows: number;
  cols: number;
  head: boolean;
  locked: boolean;
}

/** The commands of a cell's Insert submenu. */
export type TableInsertCommand = 'row-above' | 'row-below' | 'col-left' | 'col-right';

/** The commands of a cell's Delete submenu (besides the table itself). */
export type TableRemoveCommand = 'row-delete' | 'col-delete';

/**
 * The table rows of a cell's menu, from where the cell sat when the menu
 * opened: Insert (no row above the header row), the moves its row and
 * column can make, the header row switch on the first row, and Delete with
 * its row and column (unless the last one) and the table (unless locked).
 */
export function tableCellMenuShape(place: TableCellPlace): { insert: TableInsertCommand[]; moves: TableMoveCommand[]; header?: boolean; remove: TableRemoveCommand[]; removeTable: boolean } {
  const insert = (['row-above', 'row-below', 'col-left', 'col-right'] as const).filter((command) => !(command === 'row-above' && place.head && place.row === 0));
  const moves = TABLE_MOVE_COMMANDS.filter((command) => tableMoveTarget(command, place) !== undefined);
  const remove = (['row-delete', 'col-delete'] as const).filter((command) => (command === 'row-delete' ? place.rows : place.cols) > 1);
  return { insert, moves, ...(place.row === 0 ? { header: place.head } : {}), remove, removeTable: !place.locked };
}

/** Marks a bar control that works on the whole table: pressing it lets go of the picked lines. */
export const TABLE_WIDE_ATTRIBUTE = 'data-table-wide';

/** Lines picked in a table, as the bar reads them. */
export interface PickedLines {
  axis: TableAxis;
  keys: readonly string[];
}

/**
 * The cells the bar colors for picked lines: every cell of picked rows, or
 * of picked columns less the header row. None when only the header row is
 * picked.
 */
export function pickedLineCells(table: TableElement, picked: PickedLines): { row: string; col: string }[] {
  const rows = tableRowIds(table);
  const head = table.head ? rows[0] : undefined;
  if (picked.axis === 'rows' && head !== undefined && picked.keys.length === 1 && picked.keys[0] === head) return [];
  const pickedRows = picked.axis === 'rows' ? rows.filter((row) => picked.keys.includes(row)) : rows.filter((row) => row !== head);
  const pickedCols = picked.axis === 'cols' ? tableColumnIds(table).filter((col) => picked.keys.includes(col)) : tableColumnIds(table);
  return pickedRows.flatMap((row) => pickedCols.map((col) => ({ row, col })));
}

/**
 * What the bar's color button shows for picked lines: their cells, the
 * fills among them (`""` for none), and the heat map of a single picked
 * line that has one (then the button colors the heat map instead).
 * `undefined` when there is nothing to color.
 */
export function pickedLinesTint(table: TableElement, picked: PickedLines): { cells: { row: string; col: string }[]; fills: (FillColor | '')[]; heat: FillColor | undefined } | undefined {
  const cells = pickedLineCells(table, picked);
  if (cells.length === 0) return undefined;
  const [only] = picked.keys;
  return {
    cells,
    fills: [...new Set(cells.map(({ row, col }) => tableCellFill(table, row, col)))],
    heat: picked.keys.length === 1 && only !== undefined ? table.heat?.[picked.axis]?.[only] : undefined,
  };
}

/**
 * Room the selection bar leaves around one selected table, screen pixels
 * past its usual gap (which clears the side dots): the column handles
 * above, and with a fine pointer the add-row button below.
 */
export function tableBarRoom(coarse: boolean): { above: number; below: number } {
  const handle = TABLE_LINE_HANDLE[coarse ? 'coarse' : 'fine'];
  return {
    above: Math.max(0, handle.thick / 2 + handle.out - SIDE_DOT_OFFSET_PX),
    below: coarse ? 0 : Math.max(0, TABLE_PLUS.pastCorner + TABLE_PLUS.fine - SIDE_DOT_OFFSET_PX),
  };
}
