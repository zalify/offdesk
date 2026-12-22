/**
 * Where typing goes back to after a row or column command chosen from the
 * menu of the cell being typed in: the same text, wherever the command moved
 * it, or the nearest cell left when its row or column went away.
 */

export type TableChange = 'addRow' | 'addColumn' | 'removeRow' | 'removeColumn';

/** A table's size, in rows and columns. */
export interface TableSize {
  rows: number;
  columns: number;
}

/** Keeps a cell inside a table of `size`. */
export function clampCell(cell: readonly [number, number], size: TableSize): [number, number] {
  return [Math.max(0, Math.min(cell[0], size.rows - 1)), Math.max(0, Math.min(cell[1], size.columns - 1))];
}

/**
 * The cell that holds what `cell` held once `change` happened at `at` (before
 * the change; inserting goes before it, the end when omitted; removing takes
 * the last when omitted), inside a table now of `size`.
 */
export function cellAfterChange(cell: readonly [number, number], change: TableChange, at: number | undefined, size: TableSize): [number, number] {
  let [row, column] = cell;
  if (at !== undefined) {
    if (change === 'addRow' && at <= row) row += 1;
    if (change === 'addColumn' && at <= column) column += 1;
    if (change === 'removeRow' && at < row) row -= 1;
    if (change === 'removeColumn' && at < column) column -= 1;
  }
  return clampCell([row, column], size);
}
