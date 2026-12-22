/**
 * Merged table cells (`colspan`, `rowspan`) and grid navigation for `<table data-cells>`.
 *
 * A slide table keeps cells stored by logical row/column index (with covered cells
 * remaining in the row array or omitted when sparse); this module builds the visual
 * occupancy grid, answers whether a row/column operation would split a merge, moves
 * focus cleanly around spans on Tab / Arrow keys, and unmerges cells without losing text.
 */

import type { TableCell, TableNode, TableRow } from './model.ts';

export interface CellCoord {
  row: number;
  col: number;
}

export interface GridSlot {
  /** Logical coordinate of the cell that owns this grid slot. */
  ownerRow: number;
  ownerCol: number;
  /** True when this slot is the top-left origin of the owning cell. */
  origin: boolean;
  rowspan: number;
  colspan: number;
}

export interface TableSpanGrid {
  rows: number;
  cols: number;
  slots: Array<Array<GridSlot | undefined>>;
}

/** Builds a dense 2D occupancy grid accounting for `colspan` and `rowspan`. */
export function buildTableSpanGrid(table: Pick<TableNode, 'rows'>): TableSpanGrid {
  const rowCount = table.rows.length;
  const slots: Array<Array<GridSlot | undefined>> = Array.from({ length: rowCount }, () => []);
  let maxCols = 0;

  for (let r = 0; r < rowCount; r++) {
    const row = table.rows[r]!;
    let visualCol = 0;
    for (let c = 0; c < row.cells.length; c++) {
      const cell = row.cells[c]!;
      if (cell.covered) continue;
      while (slots[r]![visualCol] !== undefined) visualCol++;
      const rowspan = Math.max(1, Math.min(rowCount - r, cell.rowspan ?? 1));
      const colspan = Math.max(1, cell.colspan ?? 1);
      for (let dr = 0; dr < rowspan; dr++) {
        for (let dc = 0; dc < colspan; dc++) {
          slots[r + dr]![visualCol + dc] = {
            ownerRow: r,
            ownerCol: c,
            origin: dr === 0 && dc === 0,
            rowspan,
            colspan,
          };
        }
      }
      visualCol += colspan;
      if (visualCol > maxCols) maxCols = visualCol;
    }
  }

  return { rows: rowCount, cols: maxCols, slots };
}

/** Returns true if a cell spans more than one row or column. */
export function isMergedCell(cell: TableCell | undefined): boolean {
  return Boolean(cell && ((cell.colspan ?? 1) > 1 || (cell.rowspan ?? 1) > 1));
}

/** Finds the visual bounding box of a logical cell inside the occupancy grid. */
export function visualBoxOfCell(
  grid: TableSpanGrid,
  ownerRow: number,
  ownerCol: number,
): { row: number; col: number; rowspan: number; colspan: number } | undefined {
  for (let r = 0; r < grid.rows; r++) {
    for (let c = 0; c < grid.cols; c++) {
      const slot = grid.slots[r]?.[c];
      if (slot && slot.origin && slot.ownerRow === ownerRow && slot.ownerCol === ownerCol) {
        return { row: r, col: c, rowspan: slot.rowspan, colspan: slot.colspan };
      }
    }
  }
  return undefined;
}

/** Returns the next editable cell coordinate when pressing Tab / Shift+Tab / Arrows across merged cells. */
export function stepMergedTableCell(
  table: Pick<TableNode, 'rows'>,
  from: CellCoord,
  direction: 'next' | 'prev' | 'up' | 'down' | 'left' | 'right',
): CellCoord | null {
  const grid = buildTableSpanGrid(table);
  const box = visualBoxOfCell(grid, from.row, from.col);
  if (!box) return null;

  if (direction === 'next' || direction === 'prev') {
    const origins: CellCoord[] = [];
    for (let r = 0; r < grid.rows; r++) {
      for (let c = 0; c < grid.cols; c++) {
        const slot = grid.slots[r]?.[c];
        if (slot?.origin) origins.push({ row: slot.ownerRow, col: slot.ownerCol });
      }
    }
    const idx = origins.findIndex((o) => o.row === from.row && o.col === from.col);
    if (idx < 0) return null;
    const target = direction === 'next' ? origins[idx + 1] : origins[idx - 1];
    return target ?? null;
  }

  let targetRow = box.row;
  let targetCol = box.col;
  if (direction === 'up') targetRow = box.row - 1;
  else if (direction === 'down') targetRow = box.row + box.rowspan;
  else if (direction === 'left') targetCol = box.col - 1;
  else if (direction === 'right') targetCol = box.col + box.colspan;

  if (targetRow < 0 || targetRow >= grid.rows || targetCol < 0 || targetCol >= grid.cols) return null;
  const slot = grid.slots[targetRow]?.[targetCol];
  return slot ? { row: slot.ownerRow, col: slot.ownerCol } : null;
}

/** True when inserting or removing a row/column at `index` would cut through an existing merged cell. */
export function operationSplitsMerge(
  table: Pick<TableNode, 'rows'>,
  axis: 'row' | 'col',
  action: 'insert-before' | 'insert-after' | 'delete' | 'move',
  index: number,
): boolean {
  const grid = buildTableSpanGrid(table);
  for (let r = 0; r < grid.rows; r++) {
    for (let c = 0; c < grid.cols; c++) {
      const slot = grid.slots[r]?.[c];
      if (!slot?.origin) continue;
      if (axis === 'row' && slot.rowspan > 1) {
        const end = r + slot.rowspan - 1;
        if (action === 'insert-before' && index > r && index <= end) return true;
        if (action === 'insert-after' && index >= r && index < end) return true;
        if ((action === 'delete' || action === 'move') && index >= r && index <= end) return true;
      }
      if (axis === 'col' && slot.colspan > 1) {
        const end = c + slot.colspan - 1;
        if (action === 'insert-before' && index > c && index <= end) return true;
        if (action === 'insert-after' && index >= c && index < end) return true;
        if ((action === 'delete' || action === 'move') && index >= c && index <= end) return true;
      }
    }
  }
  return false;
}

/**
 * Unmerges the cell at `(row, col)`, keeping its text in the top-left cell and
 * restoring blank ordinary cells in every previously covered slot.
 */
export function unmergeTableCell(table: TableNode, rowIndex: number, colIndex: number): TableNode {
  const cell = table.rows[rowIndex]?.cells[colIndex];
  if (!isMergedCell(cell)) return table;

  const grid = buildTableSpanGrid(table);
  const box = visualBoxOfCell(grid, rowIndex, colIndex);
  if (!box) return table;

  const nextRows: TableRow[] = [];
  for (let r = 0; r < grid.rows; r++) {
    const prevRow = table.rows[r]!;
    const cells: TableCell[] = [];
    for (let c = 0; c < grid.cols; c++) {
      const slot = grid.slots[r]?.[c];
      if (!slot) continue;
      if (slot.ownerRow === rowIndex && slot.ownerCol === colIndex) {
        if (slot.origin) {
          const { colspan: _c, rowspan: _r, covered: _v, ...rest } = prevRow.cells[colIndex]!;
          cells.push(rest);
        } else {
          cells.push({ tag: prevRow.cells[0]?.tag ?? 'td', runs: [], style: {} });
        }
      } else if (slot.origin) {
        cells.push(table.rows[slot.ownerRow]!.cells[slot.ownerCol]!);
      }
    }
    nextRows.push({ ...prevRow, cells });
  }

  return { ...table, rows: nextRows };
}
