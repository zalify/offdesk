import type { InputOfAWidget, SheetId } from '@openartifactsai/sheets-core';
import type { InputRow, ViewWithInputs, WorkbookReads } from '../model/workbook.ts';
import type { PlacedTable } from '../tables/finding.ts';
import { cachedChartOfView } from './placed-views.ts';
import { isInSpan } from '../grid/geometry.ts';

/** The most cells an input may read for the page to mark the tables in it. */
export const MAX_CHART_INPUT_CELLS = 1000;

/** The inputs of a chart's code that read between 2 and `MAX_CHART_INPUT_CELLS` cells. */
export function chartRangesUsedByCode(view: ViewWithInputs | null): InputOfAWidget[] {
  let chart = cachedChartOfView(view);
  if (view === null || chart.kind !== 'code') return [];
  return view.view.elements
    .flatMap(({ inputs }) => inputs)
    .filter(({ name }) => {
      let rows = chart.inputs[name] ?? [];
      let cellCount = rows.length * (rows[0]?.length ?? 0);
      return cellCount >= 2 && cellCount <= MAX_CHART_INPUT_CELLS;
    });
}

/** The sheets the inputs of a chart's code read. */
export const referencedSheetsOfChart = (view: ViewWithInputs | null): SheetId[] => [
  ...new Set(chartRangesUsedByCode(view).map(({ range }) => range.sheetId)),
];

/** The rows an input read, with the cells in the heading rows of a table marked, and the first row's cells named after their table column. */
export function chartInputRangeRows(
  rows: InputRow[],
  { range: { sheetId, topLeft, bottomRight } }: Pick<InputOfAWidget, 'range'>,
  tables: readonly PlacedTable[],
  reads: Pick<WorkbookReads, 'rowIndexOf' | 'columnIndexOf' | 'cellIdAt'>,
): InputRow[] {
  let corners = [topLeft, bottomRight];
  let rowIndexes = corners.map(({ r }) => reads.rowIndexOf(sheetId, r));
  let columnIndexes = corners.map(({ c }) => reads.columnIndexOf(sheetId, c));
  if (!rowIndexes.every((index) => index !== null) || !columnIndexes.every((index) => index !== null)) return rows;
  let [topRow, leftColumn] = [Math.min(...rowIndexes), Math.min(...columnIndexes)];
  return rows.map((row, rowOffset) =>
    row.map((cell, columnOffset) => {
      let [rowIndex, columnIndex] = [topRow + rowOffset, leftColumn + columnOffset];
      let placed = tables.find(
        ({ area }) => isInSpan(rowIndex, area.topRowIndex, area.rowCount) && isInSpan(columnIndex, area.leftColumnIndex, area.columnCount),
      );
      if (placed === undefined) return cell;
      if (rowIndex <= placed.header.last) return { ...cell, look: { ...cell.look, isHeading: true } };
      if (rowOffset > 0) return cell;
      let columnId = reads.cellIdAt(sheetId, rowIndex, columnIndex)?.columnId;
      let heading = placed.table.columns.find(({ c }) => c === columnId)?.name ?? null;
      return heading === null ? cell : { ...cell, look: { ...cell.look, heading } };
    }),
  );
}
