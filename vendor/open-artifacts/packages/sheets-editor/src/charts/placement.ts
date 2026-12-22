import { wholeAreaToA1AsStored, columnLetters } from '../model/a1-references.ts';
import type { SheetId } from '@openartifactsai/sheets-core';
import type { SheetSummary, WorkbookReads } from '../model/workbook.ts';
import type { LineSizes } from '../model/line-sizes.ts';
import type { GridLayout } from '../grid/layout.ts';
import type { CellArea } from '../selection/model.ts';
import { toSheetPixels } from '../view/device-pixels.ts';

/** A box of cells by its top row and left column, and how many rows and columns it takes. */
export interface CellsBox {
  top: number;
  left: number;
  rows: number;
  columns: number;
}
/** A chart's source made of an area: the A1 range it draws, and the area as selected. */
export interface ChartSourceOfArea {
  range: string;
  selected: CellArea;
}
/** Where a new chart goes: the A1 range of the cells it draws, and the A1 address of the cell at its top left. */
export interface ChartPlace {
  range: string;
  topLeft: string;
}
export function filledRowSpanOfArea(workbook: WorkbookReads, sheetId: SheetId, area: CellArea): number {
  let onShow = workbook.areaOnShowIn(sheetId, area);
  return onShow === null ? 0 : onShow.topRowIndex + onShow.rowCount - area.topRowIndex;
}
/** What the room for a chart on a sheet looks like: what shows in a box of cells, how many columns some pixels take, and whether a box is free. */
export interface ChartRoomOfSheet {
  onShowIn: (box: CellsBox) => CellArea | null;
  columnsUnder: (column: number, pixels: number) => number;
  isFree: (box: CellsBox) => boolean;
}
export function chartRoomOfSheet(
  workbook: WorkbookReads,
  sheet: SheetSummary,
  rowsUnder: (row: number, pixels: number) => number,
  columnEdges: LineSizes = sheet.columnEdges,
): ChartRoomOfSheet {
  let { sheetId } = sheet;
  let onShowIn = (box: CellsBox) => areaOfPlacementBox(workbook, sheet, box);
  let columnsUnder = (column: number, pixels: number) => columnEdges.indexAt(columnEdges.startOf(column) + pixels - 1) - column + 1;
  let placedCharts = workbook.placementsIn(sheetId).map((placement) => ({
    top: placement.rowIndex,
    left: placement.columnIndex,
    rows: rowsUnder(placement.rowIndex, placement.heightInPixels + placement.offsetFromAnchorCell.yInPixels),
    columns: columnsUnder(placement.columnIndex, placement.widthInPixels + placement.offsetFromAnchorCell.xInPixels),
  }));
  return {
    onShowIn,
    columnsUnder,
    isFree: (box: CellsBox) => onShowIn(box) === null && !placedCharts.some((placed) => gridBoxesOverlap(placed, box)),
  };
}
/** Where a chart can go on a sheet as it is laid out on the page: the first row and column it may start at, and whether a default-sized chart fits at a cell. */
export interface RoomForChart {
  firstRow: number;
  firstColumn: number;
  isRoomAt(row: number, column: number, withMargin: boolean): boolean;
}
export function roomForChartIn(
  workbook: WorkbookReads,
  sheetId: SheetId,
  { rowEdges, columnEdges }: Pick<GridLayout, 'rowEdges' | 'columnEdges'>,
): RoomForChart | null {
  let sheet = workbook.listSheets().find((summary) => summary.sheetId === sheetId);
  if (sheet === undefined) return null;
  let rowsUnder = (row: number, pixels: number) => rowEdges.indexAt(rowEdges.startOf(row) + toSheetPixels(pixels) - 1) - row + 1;
  let { columnsUnder, isFree } = chartRoomOfSheet(workbook, sheet, rowsUnder, columnEdges);
  let { top: firstRow, left: firstColumn } = firstChartSpotOfSheet(sheet);
  return {
    firstRow,
    firstColumn,
    isRoomAt(row, column, withMargin) {
      let [rows, margin] = [rowsUnder(row, DEFAULT_CHART_SIZE.heightInPixels), withMargin ? 1 : 0];
      return (
        row >= firstRow &&
        column >= firstColumn &&
        row + rows <= sheet.rowCount &&
        columnEdges.startOf(column) + DEFAULT_CHART_SIZE.widthInPixels <= columnEdges.totalSize &&
        isFree({
          top: row - margin,
          left: Math.max(0, column - margin),
          rows: rows + 2 * margin,
          columns: columnsUnder(column, DEFAULT_CHART_SIZE.widthInPixels) + margin + Math.min(margin, column),
        })
      );
    },
  };
}
/** The A1 address of the cell a new chart of the area goes at: beside the data where it fits, or else below it. */
export function placeChartForArea(workbook: WorkbookReads, sheetId: SheetId, sourceArea: CellArea): string | null {
  let sheet = workbook.listSheets().find((summary) => summary.sheetId === sheetId);
  if (sheet === undefined) return null;
  let {
    onShowIn: filledIn,
    columnsUnder: columnsForPixels,
    isFree: isSpotFree,
  } = chartRoomOfSheet(workbook, sheet, (_row: number, pixels: number) => rowsForChartPixels(pixels));
  let rowBelow = sourceArea.topRowIndex + sourceArea.rowCount;
  let chartRows = rowsForChartPixels(DEFAULT_CHART_SIZE.heightInPixels);
  let findSpotFrom = (topRow: number, leftColumn: number): CellsBox | null => {
    let firstSpot = firstChartSpotOfSheet(sheet);
    let [firstTop, topBelowFrozen, left] = [
      Math.max(topRow, firstSpot.flush),
      Math.max(topRow, firstSpot.top),
      Math.max(leftColumn, firstSpot.left),
    ];
    let columns = columnsForPixels(left, DEFAULT_CHART_SIZE.widthInPixels);
    let tops = Array.from(
      {
        length: CHART_SPOT_TRIES,
      },
      (_slot, index: number) => topBelowFrozen + index * (chartRows + 1),
    );
    let spots = [...tops.slice(0, 1), firstTop, ...tops.slice(1)]
      .filter((top) => top < sheet.rowCount)
      .map((top) => ({
        top,
        left,
        rows: chartRows,
        columns,
      }));
    return spots.find(isSpotFree) ?? spots.at(-1) ?? null;
  };
  let filledInRows = filledIn({
    top: sourceArea.topRowIndex,
    left: sourceArea.leftColumnIndex,
    rows: sourceArea.rowCount,
    columns: sheet.columnCount,
  });
  let lastFilledColumn =
    filledInRows === null
      ? sourceArea.leftColumnIndex + sourceArea.columnCount - 1
      : filledInRows.leftColumnIndex + filledInRows.columnCount - 1;
  let besideColumn = lastFilledColumn + 2;
  let spotBelowData = () => {
    let filled = filledIn({
      top: 0,
      left: 0,
      rows: sheet.rowCount,
      columns: sheet.columnCount,
    });
    let rowBelowData = filled === null ? rowBelow : filled.topRowIndex + filled.rowCount;
    return findSpotFrom(rowBelowData + CHART_GAP_ROWS_BELOW_DATA, 0);
  };
  let spotBeside = findSpotFrom(sourceArea.topRowIndex, Math.min(besideColumn, sheet.columnCount - 1));
  let canGoBeside =
    lastFilledColumn <= MAX_LAST_COLUMN_FOR_CHART_BESIDE &&
    besideColumn < sheet.columnCount &&
    spotBeside !== null &&
    isSpotFree(spotBeside);
  let fitsBeside =
    canGoBeside &&
    // canGoBeside holds only with a spot beside.
    sheet.columnEdges.startOf((spotBeside as CellsBox).left) + DEFAULT_CHART_SIZE.widthInPixels <= sheet.columnEdges.totalSize;
  let spotBelow = fitsBeside ? null : spotBelowData();
  let isBelowOffSheet = canGoBeside && (spotBelow === null || spotBelow.top + spotBelow.rows > sheet.rowCount);
  let spot = fitsBeside || isBelowOffSheet ? spotBeside : (spotBelow ?? spotBeside);
  return spot === null ? null : `${columnLetters(spot.left)}${spot.top + 1}`;
}

/** What shows in a box of cells on a sheet, cut to the sheet's edges. */
export function areaOfPlacementBox(
  workbook: WorkbookReads,
  sheet: Pick<SheetSummary, 'sheetId' | 'rowCount' | 'columnCount'>,
  box: CellsBox,
): CellArea | null {
  let [rows, columns] = [Math.min(box.rows, sheet.rowCount - box.top), Math.min(box.columns, sheet.columnCount - box.left)];
  return rows <= 0 || columns <= 0
    ? null
    : workbook.areaOnShowIn(sheet.sheetId, {
        topRowIndex: box.top,
        leftColumnIndex: box.left,
        rowCount: rows,
        columnCount: columns,
      });
}

/** A chart's source made of an area: its A1 range, taking in the rows filled below it, and the area as selected (cut to its filled rows when too tall). */
export function chartSourceOfArea(workbook: WorkbookReads, sheetId: SheetId, area: CellArea): ChartSourceOfArea | null {
  let sheet = workbook.listSheets().find((summary) => summary.sheetId === sheetId);
  if (sheet === void 0 || isChartSourceTooTall(workbook, sheetId, area)) return null;
  let selected =
      area.rowCount > MAX_CHART_SOURCE_ROWS
        ? {
            ...area,
            rowCount: Math.max(1, filledRowSpanOfArea(workbook, sheetId, area)),
          }
        : area,
    onShowIn = (box: CellsBox) => areaOfPlacementBox(workbook, sheet, box),
    rowBelow = selected.topRowIndex + selected.rowCount,
    lastRow = {
      top: rowBelow - 1,
      left: selected.leftColumnIndex,
      rows: 1,
      columns: selected.columnCount,
    },
    mostRowsAdded = Math.min(MAX_ROWS_ADDED_TO_CHART_SOURCE, sheet.rowCount - rowBelow, MAX_CHART_SOURCE_ROWS - selected.rowCount),
    filledBelow = onShowIn({
      ...lastRow,
      top: rowBelow,
      rows: mostRowsAdded,
    }),
    rowsAdded =
      onShowIn(lastRow) === null ? 0 : filledBelow === null ? Math.max(0, mostRowsAdded) : Math.max(0, filledBelow.topRowIndex - rowBelow - 1),
    range = wholeAreaToA1AsStored(
      {
        ...selected,
        rowCount: selected.rowCount + rowsAdded,
      },
      sheet.ownRowOrder,
    );
  return range === null
    ? null
    : {
        range,
        selected,
      };
}

/** Where a new chart of an area goes: the range it draws and the cell at its top left. */
export function chartSourceWithTopLeft(workbook: WorkbookReads, sheetId: SheetId, area: CellArea): ChartPlace | null {
  let source = chartSourceOfArea(workbook, sheetId, area),
    topLeft = source === null ? null : placeChartForArea(workbook, sheetId, source.selected);
  return source === null || topLeft === null
    ? null
    : {
        range: source.range,
        topLeft,
      };
}
export const DEFAULT_CHART_SIZE = {
  widthInPixels: 480,
  heightInPixels: 280,
};
export const CHART_ROW_HEIGHT_PX = 21;
export const rowsForChartPixels = (pixels: number): number => Math.ceil(pixels / CHART_ROW_HEIGHT_PX);
export const MAX_LAST_COLUMN_FOR_CHART_BESIDE = 7;
export const CHART_GAP_ROWS_BELOW_DATA = 3;
export const CHART_ROWS_BELOW_FROZEN = 1;
export const MAX_ROWS_ADDED_TO_CHART_SOURCE = 40;
export const MAX_CHART_SOURCE_ROWS = 2000;
export const CHART_SPOT_TRIES = 12;
export const gridBoxesOverlap = (box: CellsBox, other: CellsBox): boolean =>
  box.top < other.top + other.rows && other.top < box.top + box.rows && box.left < other.left + other.columns && other.left < box.left + box.columns;
export const isChartSourceTooTall = (workbook: WorkbookReads, sheetId: SheetId, area: CellArea): boolean =>
  area.rowCount > MAX_CHART_SOURCE_ROWS && filledRowSpanOfArea(workbook, sheetId, area) > MAX_CHART_SOURCE_ROWS;
/** Where charts may start on a sheet: the first row past the frozen ones (flush), the row a chart is put at below them, and the first column past the frozen ones. */
export const firstChartSpotOfSheet = ({
  frozenRowCount,
  frozenColumnCount,
  rowCount,
  columnCount,
}: Pick<SheetSummary, 'frozenRowCount' | 'frozenColumnCount' | 'rowCount' | 'columnCount'>): { flush: number; top: number; left: number } => {
  let flush = frozenRowCount < rowCount ? frozenRowCount : 0;
  return {
    flush,
    top: flush + CHART_ROWS_BELOW_FROZEN,
    left: frozenColumnCount < columnCount ? frozenColumnCount : 0,
  };
};
