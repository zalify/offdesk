import { tablesInSightOf, isTableCertain } from '../tables/finding.ts';
import { canOutlineTable } from '../tables/tables-in-view.ts';
import { mergedAreaOrCellOf } from '../selection/model.ts';
import { isInSpan, isRangeInSight } from './geometry.ts';
import { rowNumberAsStored } from '../model/a1-references.ts';
import type { PlacedTable } from '../tables/finding.ts';
import type { ReadsWithTextMeasurer } from '../state/controller.ts';
import type { PageState } from '../state/initial-state.ts';
import type { WorkbookReads } from '../model/workbook.ts';
import type { CellArea } from '../selection/model.ts';
import type { OwnRowOrder } from '../model/line-ids.ts';
import type { GridLayout } from './layout.ts';
import type { ColumnHeaderDrawn } from './grid-drawing.tsx';
import type { RowForReader } from '../view/accessible-grid-rows.ts';

/** The tables in sight whose headings screen readers are given, and the one the active cell is in the body of. */
export interface TableHeadings {
  tables: PlacedTable[];
  overActiveCell: PlacedTable | null;
  columnOfActiveCell: string;
  isActiveCellInView: boolean;
}
/** The column heading over the active cell, if any. */
export interface HeadingOverActiveCell {
  words: string | null;
  keyOfColumn: string;
}
/** What of the tables' headings screen readers are given: the heading over the active cell, and every last heading row. */
export interface HeadingsForReaders {
  overActiveCell: HeadingOverActiveCell | null;
  lastRowsOfHeaders: RowForReader[];
}
/** The cell a screen reader was last on, the column heading it was under, and whether that column is new to it. */
export interface ReaderColumn {
  cell: string | null;
  keyOfColumn: string | null;
  isInNewColumn: boolean;
}
export function tableHeadingsAtActiveCell(state: PageState, reads: ReadsWithTextMeasurer, layout: GridLayout): TableHeadings {
  let { activeCell, sheetId, sheetPointedIn } = state;
  let tables =
    sheetPointedIn !== null
      ? []
      : tablesInSightOf(state, reads).filter((placed) => isTableCertain(placed.table) && canOutlineTable(placed, state, reads));
  let position = activeCell.sheetId === sheetId ? reads.positionOfCell(activeCell) : null;
  let areaOfActiveCell = position === null ? null : mergedAreaOrCellOf(reads, activeCell);
  let overActiveCell =
    position === null
      ? undefined
      : tables.find(
          ({ header, area }) =>
            position.rowIndex > header.last &&
            isInSpan(position.rowIndex, area.topRowIndex, area.rowCount) &&
            isInSpan(position.columnIndex, area.leftColumnIndex, area.columnCount),
        );
  return {
    tables: tables.filter((placed) => canReadUnmergedHeaders(placed, reads)),
    overActiveCell: overActiveCell ?? null,
    columnOfActiveCell: activeCell.columnId,
    isActiveCellInView: areaOfActiveCell !== null && isRangeInSight(areaOfActiveCell, state, layout, state),
  };
}
/** A table column's name, or `null` when it has none worth reading. */
export function tableColumnTitle({ table }: Pick<PlacedTable, 'table'>, columnId: string): string | null {
  let name = table.columns.find(({ c }) => c === columnId)?.name ?? null;
  return name === null || name.trim() === '' ? null : name;
}
export function tableHeadersForReader(
  { tables, overActiveCell, columnOfActiveCell, isActiveCellInView }: TableHeadings,
  columnHeaders: readonly Pick<ColumnHeaderDrawn, 'key' | 'columnNumber' | 'left' | 'width'>[],
  ownRowOrder: OwnRowOrder | null,
): HeadingsForReaders {
  let lastHeadingRows = [...new Set(tables.map(({ header }) => header.last))];
  lastHeadingRows.sort((first, second) => first - second);
  return {
    overActiveCell:
      overActiveCell === null
        ? null
        : {
            words: tableColumnTitle(overActiveCell, columnOfActiveCell),
            keyOfColumn: `${overActiveCell.key} ${columnOfActiveCell}`,
          },
    lastRowsOfHeaders: lastHeadingRows.map((rowIndex) => {
      let tablesHeadedThere = tables.filter(({ header }) => header.last === rowIndex);
      return {
        rowNumber: rowIndex + 1,
        headerText: String(rowNumberAsStored(rowIndex, ownRowOrder)),
        cells: columnHeaders.map(({ key, columnNumber, left, width }) => {
          let titled = tablesHeadedThere.find((placed) => tableColumnTitle(placed, key) !== null);
          return {
            key,
            columnNumber,
            left,
            width,
            words: titled === undefined ? null : tableColumnTitle(titled, key),
            headsItsColumn: isActiveCellInView && titled !== undefined && titled === overActiveCell,
          };
        }),
      };
    }),
  };
}
/** Whether no merged cells cross a table's rows, from the first column to its last, so its headings read one to a column. */
export const canReadUnmergedHeaders = (
  { sheetId, area, columns }: Pick<PlacedTable, 'sheetId' | 'area' | 'columns'>,
  reads: Pick<WorkbookReads, 'mergedAreasIn'>,
): boolean => reads.mergedAreasIn(sheetId, { ...area, leftColumnIndex: 0, columnCount: columns.last + 1 }).length === 0;
/** Whether a cell is a heading of the table the active cell is in, while the active cell is in view. */
export const isCellInActiveTable = (
  { topRowIndex, leftColumnIndex }: Pick<CellArea, 'topRowIndex' | 'leftColumnIndex'>,
  { tables, overActiveCell, isActiveCellInView }: TableHeadings,
): boolean =>
  isActiveCellInView &&
  overActiveCell !== null &&
  tables.includes(overActiveCell) &&
  topRowIndex >= overActiveCell.header.first &&
  topRowIndex <= overActiveCell.header.last &&
  leftColumnIndex >= overActiveCell.columns.first &&
  leftColumnIndex <= overActiveCell.columns.last;
export const updateReaderColumn = (previous: ReaderColumn, cell: string | null, keyOfColumn: string | null): ReaderColumn =>
  previous.cell === cell
    ? previous
    : { cell, keyOfColumn, isInNewColumn: keyOfColumn !== null && keyOfColumn !== previous.keyOfColumn };
/** The column heading to announce when the reader moved into a new column, if any. */
export const announceColumnChange = (
  { isInNewColumn }: ReaderColumn,
  { overActiveCell }: Pick<HeadingsForReaders, 'overActiveCell'>,
): string | null => (isInNewColumn ? (overActiveCell?.words ?? null) : null);
