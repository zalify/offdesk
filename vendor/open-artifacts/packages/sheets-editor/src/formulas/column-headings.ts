import type { SheetId, ColumnId } from '@openartifactsai/sheets-core';
import type { CellArea } from '../selection/model.ts';
import type { CellId, SheetRead, SheetSummary } from '../model/workbook.ts';
import type { HeadedColumn } from './from-words/plain-table.ts';
import { areaOfReference } from '../model/reference-areas.ts';
import { lowerBoundIndex } from '../model/line-ids.ts';
import { cellValueOf, cellPlainText } from '../model/cell-values.ts';
import { headingsInFirstRow } from '../chips/dropdown-editor.ts';
import { readsAsStored } from '../model/workbook.ts';
import { findFormulaReferences, referencesWithNamedRangesExpanded, sheetNameForFormula } from './references.ts';
import type { TableColumnTyped } from './function-help.ts';
import { areaToA1AsStored } from './from-words/where.ts';
import type { WorkbookReads } from '../model/workbook.ts';
import { thisRowColumnReference } from '../editor/connected-formula-edit.ts';
/** A column with a heading in row 1, and where it is. */
export interface ColumnWithHeading {
  columnId: ColumnId;
  heading: string;
  columnIndex: number;
}
/**
 * The columns of a sheet headed in its first rows: the columns filled in row 1, those of them with a heading,
 * the index of the first row under the headings, and the index of the row after the last one formulas of the
 * heading rows read.
 */
/** A column of a connected table (or a part of one, as `#Data`) offered as a formula is typed, with the table's name. */
export type PartOfTableOffered = 'byName' | 'byWord';
export interface TableColumnOffered extends HeadedColumn {
  table: string;
  partOfTable?: PartOfTableOffered;
}
export interface HeadedColumnsOfSheet {
  inRow1: number[];
  headed: ColumnWithHeading[];
  top: number;
  end: number;
}
/**
 * The last row of its own column a cell's formula reads, `null` where it reads no other rows there (or
 * reads only its own), and `Infinity` where that cannot be told.
 */
export function lastRowReadInOwnColumn(reads: WorkbookReads, cellId: CellId): number | null {
  let { sheetId, columnId } = cellId;
  let input = reads.cellOf(cellId)?.input;
  let position = reads.positionOfCell(cellId);
  if (input?.kind !== 'formula' || position === null) return null;
  let sameSheetReferences = referencesWithNamedRangesExpanded(reads, input.formula).filter((reference) => reference.sheetId === sheetId);
  let rowsInOwnColumn = sameSheetReferences.flatMap(
    (reference) => (reference.kind === 'cell' && reference.cell.c === columnId ? [reference.cell.r] : []),
  );
  if (new Set(rowsInOwnColumn).size > 1) return Number.POSITIVE_INFINITY;
  let rangeAreas = sameSheetReferences.flatMap(
    (reference) => (reference.kind === 'cell' ? [] : [areaOfReference(reads, reference)]),
  );
  let areas = rangeAreas.flatMap((area) => area ?? []);
  if (areas.length < rangeAreas.length) return Number.POSITIVE_INFINITY;
  let areasOverColumn = areas.filter(
    ({ leftColumnIndex, columnCount }) =>
      leftColumnIndex <= position.columnIndex && position.columnIndex < leftColumnIndex + columnCount,
  );
  if (areasOverColumn.length > 0) return Math.max(...areasOverColumn.map(lastRowIndexOfArea));
  return areas.every((area) => area.topRowIndex <= position.rowIndex && position.rowIndex <= lastRowIndexOfArea(area))
    ? null
    : Number.POSITIVE_INFINITY;
}
export function findHeadedColumns(reads: WorkbookReads, sheetId: SheetId): HeadedColumnsOfSheet {
  let columnsInRow1 = reads.columnIndexesOnShowIn(sheetId, 0),
    filledCellsInRow = (rowIndex: number) => {
      let columnsInRow = reads.columnIndexesOnShowIn(sheetId, rowIndex);
      return columnsInRow1
        .filter((columnIndex) => columnsInRow[lowerBoundIndex(columnsInRow, columnIndex)] === columnIndex)
        .flatMap((columnIndex) => reads.cellIdAt(sheetId, rowIndex, columnIndex) ?? []);
    },
    cellsByRow = reads.cellsHeldByRow(sheetId),
    rowsReadByFormulas = (rowIndex: number) => {
      let cellIds = filledCellsInRow(rowIndex);
      if (cellIds.length === 0) return null;
      let formulaColumns = new Set(cellsByRow.get(cellIds[0]?.rowId ?? '')?.columnsWithAFormula());
      return cellIds.filter(({ columnId }) => formulaColumns.has(columnId)).flatMap((cellId) => lastRowReadInOwnColumn(reads, cellId) ?? []);
    },
    holdsNonText = (rowIndex: number) =>
      filledCellsInRow(rowIndex).some((cellId) => {
        let kind = reads.cellOf(cellId)?.input.kind;
        return kind !== 'text' && kind !== 'richText' && kind !== 'formula';
      }),
    mergedRowCounts = columnsInRow1.map(
      (columnIndex) =>
        reads.mergedAreaAt(sheetId, {
          rowIndex: 0,
          columnIndex: columnIndex,
        })?.rowCount ?? 1,
    ),
    headingRowCount = Math.max(1, ...mergedRowCounts),
    [firstColumn = 0, lastColumn = firstColumn] = [columnsInRow1[0], columnsInRow1.at(-1)],
    isBesideRow1 = (columnIndex: number) =>
      columnIndex >= firstColumn - 1 && columnIndex <= lastColumn + 1 && !columnsInRow1.includes(columnIndex),
    holdsNumberFormula = (columnIndex: number) => {
      let cellId = reads.cellIdAt(sheetId, headingRowCount, columnIndex);
      return (
        cellId !== null &&
        reads.cellOf(cellId)?.input.kind === 'formula' &&
        cellValueOf(reads.cellOnShowIn(cellId))?.kind !== 'text'
      );
    };
  if (reads.columnIndexesOnShowIn(sheetId, headingRowCount).some((columnIndex) => isBesideRow1(columnIndex) && !holdsNumberFormula(columnIndex)))
    return NO_HEADED_COLUMNS;
  let end = headingRowCount;
  while (rowsReadByFormulas(end)?.length === 0) end += 1;
  for (let row = end, rowsRead = rowsReadByFormulas(end); rowsRead !== null; rowsRead = rowsReadByFormulas(++row))
    if (rowsRead.length === 0 || rowsRead.some((lastRowRead) => lastRowRead >= end) || holdsNonText(row)) return NO_HEADED_COLUMNS;
  let { rowCount = 0, columnCount = 0 } = reads.listSheets().find((sheet) => sheet.sheetId === sheetId) ?? {},
    headed = Array.from(
      headingsInFirstRow(reads, sheetId, {
        topRowIndex: 0,
        leftColumnIndex: 0,
        rowCount,
        columnCount,
      }),
      ([columnIndex, { text }]): ColumnWithHeading[] => {
        let columnId = reads.cellIdAt(sheetId, 0, columnIndex)?.columnId,
          mergedColumns =
            reads.mergedAreaAt(sheetId, {
              rowIndex: 0,
              columnIndex: columnIndex,
            })?.columnCount ?? 1;
        if (columnId === void 0 || mergedColumns > 1) return [];
        return [
          {
            columnId,
            heading: text.trim(),
            columnIndex: columnIndex,
          },
        ];
      },
    ).flat();
  return {
    inRow1: columnsInRow1,
    headed,
    top: headingRowCount,
    end,
  };
}
export function headedColumnsOfSheet(reads: WorkbookReads, sheetId: SheetId): HeadedColumnsOfSheet {
  let sheet = reads.sheetAsItStands(sheetId);
  let cached = sheet === null ? undefined : headedColumnsCache.get(sheet);
  if (sheet === null || cached !== undefined) return cached ?? NO_HEADED_COLUMNS;
  let headed = findHeadedColumns(reads, sheetId);
  headedColumnsCache.set(sheet, headed);
  return headed;
}
/** Whether the word reads as a cell's address (`b2`) and is written in a text of the sheet's first cells. */
export function isAddressWordInSheet(word: string, sheetId: SheetId, reads: WorkbookReads): boolean {
  let sheet = reads.sheetAsItStands(sheetId);
  if (sheet === null) return false;
  let addressWords = addressWordsCache.get(sheet);
  if (addressWords === undefined) {
    let { rowCount = 0, columnCount = 0 } = reads.listSheets().find((summary) => summary.sheetId === sheetId) ?? {};
    let scanned = {
      topRowIndex: 0,
      leftColumnIndex: 0,
      rowCount: Math.min(rowCount, Math.ceil(MAX_CELLS_SCANNED_FOR_ADDRESS_WORDS / Math.max(columnCount, 1))),
      columnCount,
    };
    addressWords = new Set(
      reads.cellsOnShowIn(sheetId, scanned).flatMap((cellId) => {
        let value = cellValueOf(reads.cellOnShowIn(cellId));
        if (value?.kind !== 'text') return [];
        return value.value
          .toLowerCase()
          .split(NON_WORD_CHARACTERS_PATTERN)
          .filter((textWord) => ADDRESS_WORD_PATTERN.test(textWord));
      }),
    );
    addressWordsCache.set(sheet, addressWords);
  }
  return addressWords.has(word.replaceAll('$', '').toLowerCase());
}
/** The headed columns above the cell whose heading has a word starting with what is typed, and their cells under the heading. */
export function headedColumnsMatchingWord(typed: string, cellId: CellId, readsSeen: WorkbookReads): HeadedColumn[] {
  let reads = readsAsStored(readsSeen);
  let position = reads.positionOfCell(cellId);
  if (position === null || isTrueFalseOrReference(typed, reads)) return [];
  if (reads.connectedTableIn(cellId.sheetId) !== null)
    return tableColumnOffersForSheet(reads, cellId, (heading) => hasWordStartingWith(heading, typed.toLowerCase()));
  let { inRow1, headed, top: headingTop, end } = headedColumnsOfSheet(reads, cellId.sheetId);
  let ownArea: CellArea = reads.spillOver(cellId)?.area ??
    reads.mergedAreaAt(cellId.sheetId, position) ?? {
      topRowIndex: position.rowIndex,
      leftColumnIndex: position.columnIndex,
      rowCount: 1,
      columnCount: 1,
    };
  let isOwnColumn = (columnIndex: number) =>
    columnIndex >= ownArea.leftColumnIndex && columnIndex < ownArea.leftColumnIndex + ownArea.columnCount;
  let isRowFreeBeside = inRow1.every((columnIndex) => {
    let rowCellId = reads.cellIdAt(cellId.sheetId, ownArea.topRowIndex, columnIndex);
    let rowCell = rowCellId === null || isOwnColumn(columnIndex) ? null : reads.cellOnShowIn(rowCellId);
    return rowCell === null || ('input' in rowCell && cellPlainText(rowCell) !== null);
  });
  let isOwnRowEnd = inRow1.some(isOwnColumn) && ownArea.topRowIndex + ownArea.rowCount === end && isRowFreeBeside;
  let bottom = isOwnRowEnd ? ownArea.topRowIndex : end;
  let isInsideColumn = ownArea.topRowIndex < bottom && ownArea.topRowIndex + ownArea.rowCount > headingTop;
  let typedLower = typed.toLowerCase();
  return headed
    .filter(
      ({ heading, columnIndex }) =>
        headingTop < bottom &&
        (isOwnColumn(columnIndex) ? !isInsideColumn : !isOwnRowEnd) &&
        heading
          .toLowerCase()
          .split(NON_WORD_CHARACTERS_PATTERN)
          .some((word) => word.startsWith(typedLower)),
    )
    .map(({ columnId, heading, columnIndex }) => {
      let area = {
        topRowIndex: headingTop,
        leftColumnIndex: columnIndex,
        rowCount: bottom - headingTop,
        columnCount: 1,
      };
      return {
        columnId,
        heading,
        cells: areaToA1AsStored(area, null),
      };
    });
}
/** Connected tables, and their columns, a word typed in a formula may mean: by a word of the table's name or the column's heading. */
export function tableColumnsMatchingWord(typed: string, cellId: CellId, reads: WorkbookReads): TableColumnOffered[] {
  let typedLower = typed.toLowerCase();
  return typed.length < 2 || isTrueFalseOrReference(typed, reads)
    ? []
    : [
        ...sheetsWithConnectedTable(reads, (name) => hasWordStartingWith(name, typedLower))
          .filter(({ sheetId }) => sheetId !== cellId.sheetId)
          .map((sheet) => tableColumnOffer(sheet, '#Data', 'byName')),
        ...listConnectedColumnHeadings(
          reads,
          cellId,
          (table, heading) => hasWordStartingWith(table, typedLower) || hasWordStartingWith(heading, typedLower),
        ),
      ];
}
/** The columns (and parts, after `#`) of the connected table being typed between its brackets. */
export function columnsOfTableTyped(
  { table, typed, mayBeAWord, isOfThisRecord }: TableColumnTyped,
  cellId: CellId,
  reads: WorkbookReads,
): HeadedColumn[] {
  let ownTableLower = lowerCaseSheetNameOf(reads, cellId);
  let [tableLower, typedLower] = [table === '' ? ownTableLower : table.toLowerCase(), typed.toLowerCase()];
  if (isOfThisRecord && tableLower !== ownTableLower) return [];
  let columnsWhere = (isHeadingMatching: (heading: string) => boolean): HeadedColumn[] =>
    isOfThisRecord
      ? tableColumnOffersForSheet(reads, cellId, isHeadingMatching)
      : listConnectedColumnHeadings(reads, cellId, (name, heading) => name === tableLower && isHeadingMatching(heading));
  let specialItems = TABLE_SPECIAL_ITEMS.filter(
    (item) => mayBeAWord && item.toLowerCase().startsWith(typedLower) && (tableLower !== ownTableLower || item === '#Headers'),
  );
  return [
    ...sheetsWithConnectedTable(reads, (name) => name === tableLower).flatMap((sheet) =>
      specialItems.map((item) => tableColumnOffer(sheet, item, 'byWord')),
    ),
    ...columnsWhere((heading) => heading.startsWith(typedLower)),
    ...columnsWhere((heading) => !heading.startsWith(typedLower) && hasWordStartingWith(heading, typedLower)),
  ];
}
/** The columns of the connected table the cell is in, offered as references to their cell in the same record (`[@Heading]`). */
export function tableColumnOffersForSheet(
  reads: WorkbookReads,
  cellId: CellId,
  isHeadingMatching: (heading: string) => boolean,
): HeadedColumn[] {
  let ownTableLower = lowerCaseSheetNameOf(reads, cellId);
  return listConnectedColumnHeadings(reads, cellId, (name, heading) => name === ownTableLower && isHeadingMatching(heading)).map(
    ({ table, columnId, heading, cells }) => ({
      columnId: `${columnId}@`,
      heading,
      cells: thisRowColumnReference(table, cells),
    }),
  );
}
export const NO_HEADED_COLUMNS: HeadedColumnsOfSheet = {
  inRow1: [],
  headed: [],
  top: 0,
  end: 0,
};
export const lastRowIndexOfArea = ({ topRowIndex, rowCount }: CellArea): number => topRowIndex + rowCount - 1;
export const headedColumnsCache = new WeakMap<SheetRead, HeadedColumnsOfSheet>();
export const NON_WORD_CHARACTERS_PATTERN = /[^\p{L}\p{N}]+/u;
export const ADDRESS_WORD_PATTERN = /^[a-z]{1,3}[1-9]\d*$/;
export const MAX_CELLS_SCANNED_FOR_ADDRESS_WORDS = 5000;
export const addressWordsCache = new WeakMap<SheetRead, Set<string>>();
export const TRUE_OR_FALSE_PATTERN = /^(?:true|false)$/i;
export const isTrueFalseOrReference = (typed: string, reads: Pick<WorkbookReads, 'decimalSign'>): boolean =>
  TRUE_OR_FALSE_PATTERN.test(typed) || findFormulaReferences(typed, reads.decimalSign).references.length > 0;
/** The columns of connected tables whose (lower-cased) table name and heading match, leaving out the column the cell is in. */
export const listConnectedColumnHeadings = (
  reads: WorkbookReads,
  cellId: Pick<CellId, 'sheetId' | 'columnId'>,
  isMatching: (table: string, heading: string) => boolean,
): TableColumnOffered[] =>
  reads.listSheets().flatMap(({ sheetId, name: table, isHidden }) => {
    let connectedTable = isHidden ? null : reads.connectedTableIn(sheetId);
    return (connectedTable?.columns ?? []).flatMap(({ c: columnId, column }): TableColumnOffered[] => {
      let cells = connectedTable?.references.find((reference) => reference.c === columnId)?.text;
      let isOwnColumn = sheetId === cellId.sheetId && columnId === cellId.columnId;
      return cells !== undefined && !isOwnColumn && isMatching(table.toLowerCase(), column.name.toLowerCase())
        ? [
            {
              columnId,
              heading: column.name,
              cells,
              table,
            },
          ]
        : [];
    });
  });
/** The lower-cased name of the sheet the cell is in. */
export const lowerCaseSheetNameOf = (reads: WorkbookReads, { sheetId }: Pick<CellId, 'sheetId'>): string | undefined =>
  reads.listSheets().find((sheet) => sheet.sheetId === sheetId)?.name.toLowerCase();
export const hasWordStartingWith = (text: string, start: string): boolean =>
  text.split(NON_WORD_CHARACTERS_PATTERN).some((word) => word.startsWith(start));
export const tableColumnOffer = (
  { sheetId, name }: Pick<SheetSummary, 'sheetId' | 'name'>,
  item: string,
  heading: PartOfTableOffered,
): TableColumnOffered => ({
  columnId: `${sheetId}${item}`,
  heading: heading === 'byName' ? name : item,
  cells: `${sheetNameForFormula(name)}[${item}]`,
  table: name,
  partOfTable: heading,
});
export const sheetsWithConnectedTable = (reads: WorkbookReads, isMatching: (name: string) => boolean): SheetSummary[] =>
  reads.listSheets().filter(({ sheetId, name, isHidden }) => !isHidden && reads.connectedTableIn(sheetId) !== null && isMatching(name.toLowerCase()));
export const TABLE_SPECIAL_ITEMS = ['#All', '#Data', '#Headers'];
