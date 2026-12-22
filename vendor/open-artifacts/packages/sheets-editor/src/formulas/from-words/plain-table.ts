import type { ColumnId, RowId, SheetId } from '@openartifactsai/sheets-core';
import type { CellArea } from '../../selection/model.ts';
import type { AreaHolds } from './area-holds.ts';
/** A column under a heading in the first row, and the cells of it under the heading, in A1 terms. */
export interface HeadedColumn {
  columnId: ColumnId;
  heading: string;
  cells: string;
}
/** The rows of a table read as plain records, with what each of its columns holds. */
interface RecordsTable {
  sheetId: SheetId;
  rowIds: RowId[];
  rows: CellArea;
  columnIndexes: number[];
  held: AreaHolds[];
}
