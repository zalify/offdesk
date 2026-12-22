import type { ColumnId, IdRun, SheetId } from '@openartifactsai/sheets-core';
import { createLineIndex } from '../model/line-ids.ts';
import { sheetNameForFormula } from '../formulas/references.ts';
import type { LineSizes } from '../model/line-sizes.ts';
import type { CellId, ConnectedTableRead, SheetRead, SheetSummary, WorkbookReads } from '../model/workbook.ts';
import type { AggregateColumnWordOrder } from './connected-table-messages.ts';

/** A formula column being added to a connected table: shown at the table's end while its formula is typed. */
export interface ColumnToAdd {
  sheetId: SheetId;
  name: string;
  wordsOfName: AggregateColumnWordOrder;
  /** Where the active cell was before the column was asked for, to go back to if it is given up. */
  activeBefore: CellId;
}
type LinesOfReads = Pick<
  WorkbookReads,
  'listSheets' | 'sheetAsItStands' | 'linesOf' | 'columnIndexOf' | 'positionOfCell' | 'cellIdAt'
>;
/** The lines of the reads with one more column at the end of the sheet the column is added to. */
export function withPendingFormulaColumnLines<Reads extends LinesOfReads>(
  reads: Reads,
  { sheetId: sheetWithColumn }: Pick<ColumnToAdd, 'sheetId'>,
  widthOfColumn: number,
): Reads {
  let lines = reads.linesOf(sheetWithColumn);
  if (lines === null) return reads;
  let { count } = lines.columns;
  let runs: IdRun[] = [...lines.columns.runsIn({ firstIndex: 0, count }), PENDING_FORMULA_COLUMN_RUN];
  let linesWithColumn: SheetRead = { ...lines, columns: createLineIndex(runs) };
  let withColumn = (summary: SheetSummary): SheetSummary => ({
    ...summary,
    columnCount: count + 1,
    columnEdges: edgesWithPendingColumn(summary.columnEdges, count, widthOfColumn),
  });
  let sheets = reads.listSheets().map((summary) => (summary.sheetId === sheetWithColumn ? withColumn(summary) : summary));
  let sheetNow = reads.sheetAsItStands(sheetWithColumn);
  let sheetWithPendingColumn: SheetRead | null = sheetNow === null ? null : { ...sheetNow };
  let { rows } = lines;
  return {
    ...reads,
    listSheets: () => sheets,
    sheetAsItStands: (sheetId: SheetId) => (sheetId === sheetWithColumn ? sheetWithPendingColumn : reads.sheetAsItStands(sheetId)),
    linesOf: (sheetId: SheetId) => (sheetId === sheetWithColumn ? linesWithColumn : reads.linesOf(sheetId)),
    columnIndexOf: (sheetId: SheetId, columnId: ColumnId) =>
      sheetId === sheetWithColumn && columnId === PENDING_FORMULA_COLUMN_ID ? count : reads.columnIndexOf(sheetId, columnId),
    positionOfCell(cell: CellId) {
      if (cell.sheetId !== sheetWithColumn || !isPendingFormulaColumn(cell)) return reads.positionOfCell(cell);
      let rowIndex = rows.indexOf(cell.rowId);
      return rowIndex === null ? null : { rowIndex, columnIndex: count };
    },
    cellIdAt(sheetId: SheetId, rowIndex: number, columnIndex: number) {
      if (sheetId !== sheetWithColumn || columnIndex !== count) return reads.cellIdAt(sheetId, rowIndex, columnIndex);
      let rowId = rows.idAt(rowIndex);
      return rowId === null ? null : { sheetId, rowId, columnId: PENDING_FORMULA_COLUMN_ID };
    },
  };
}
/** The reads with the column being added in its table, as an empty formula column. */
export function readsWithPendingFormulaColumn<Reads extends WorkbookReads>(
  reads: Reads,
  { columnToAdd: toAdd }: { columnToAdd: ColumnToAdd | null },
): Reads {
  let connectedTable = toAdd === null ? null : reads.connectedTableIn(toAdd.sheetId);
  if (toAdd === null || connectedTable === null) return reads;
  let cached = pendingFormulaColumnCache.get(reads);
  if (cached?.toAdd === toAdd) return cached.shown as Reads;
  let { sheetId: sheetWithColumn, name } = toAdd;
  let nameOfSheet = reads.listSheets().find(({ sheetId }) => sheetId === sheetWithColumn)?.name ?? '';
  let tableWithColumn: ConnectedTableRead = {
    ...connectedTable,
    columns: [
      ...connectedTable.columns,
      {
        c: PENDING_FORMULA_COLUMN_ID,
        column: { name, from: { kind: 'formula', formula: { textBetweenReferences: ['='], references: [] } } },
      },
    ],
    references: [
      ...connectedTable.references,
      { c: PENDING_FORMULA_COLUMN_ID, text: `${sheetNameForFormula(nameOfSheet)}[${name}]`, formulaText: '=' },
    ],
  };
  let connectedTableIn = (sheetId: SheetId) =>
    sheetId === sheetWithColumn ? tableWithColumn : reads.connectedTableIn(sheetId);
  let { widthOfUnsizedColumn } = connectedTable;
  let stored = reads.asStored();
  let storedWithColumn: WorkbookReads | null =
    stored === null ? null : { ...withPendingFormulaColumnLines(stored, toAdd, widthOfUnsizedColumn), connectedTableIn };
  let shown: Reads = {
    ...withPendingFormulaColumnLines(reads, toAdd, widthOfUnsizedColumn),
    connectedTableIn,
    asStored: () => storedWithColumn,
  };
  pendingFormulaColumnCache.set(reads, { toAdd, shown });
  return shown;
}
/** The sizes read before an event, with the column being added at its table's end like the reads after it. */
export function sizesWithPendingFormulaColumn<Reads extends LinesOfReads>(
  sizes: Reads,
  { columnToAdd: toAdd }: { columnToAdd: ColumnToAdd | null },
  reads: Pick<WorkbookReads, 'connectedTableIn'>,
): Reads {
  let columnWidth = toAdd === null ? undefined : reads.connectedTableIn(toAdd.sheetId)?.widthOfUnsizedColumn;
  return toAdd === null || columnWidth === undefined ? sizes : withPendingFormulaColumnLines(sizes, toAdd, columnWidth);
}
export const PENDING_FORMULA_COLUMN_RUN: IdRun = {
  base: 'col_tobeadded',
  first: 0,
  count: 1,
};
export const PENDING_FORMULA_COLUMN_ID: ColumnId = 'col_tobeadded.0';
export const isPendingFormulaColumn = ({ columnId }: Pick<CellId, 'columnId'>): boolean =>
  columnId === PENDING_FORMULA_COLUMN_ID;
export const edgesWithPendingColumn = (edges: LineSizes, index: number, width: number): LineSizes => ({
  totalSize: edges.totalSize + width,
  startOf: (at) => (at > index ? edges.totalSize + width : edges.startOf(at)),
  sizeOf: (at) => (at === index ? width : edges.sizeOf(at)),
  indexAt: (pixel) => (pixel >= edges.totalSize + width ? index + 1 : edges.indexAt(pixel)),
});
const pendingFormulaColumnCache = new WeakMap<WorkbookReads, { toAdd: ColumnToAdd; shown: WorkbookReads }>();
