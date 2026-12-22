import type { PageState } from '../state/initial-state.ts';
import type { ReadsWithTextMeasurer } from '../state/controller.ts';
import type { LineSizes } from '../model/line-sizes.ts';
import type { CellArea } from '../selection/model.ts';
import type { CellsHeld } from '../charts/cells-held.ts';
import type { TableForChart, SheetOfTablesForChart } from '../charts/chart-code-ask.ts';
import type { SheetSummary } from '../model/workbook.ts';
import type { GridLayout, LayoutView } from '../grid/layout.ts';
import type { PageEvent } from '../state/event-reducer.ts';
import type { HeldItem } from '../state/controller.ts';
import { selectedArea, isSameArea } from '../selection/model.ts';
import { layoutOfView } from '../grid/layout.ts';
import { isRangeInSight, cellsAreaHeight, cellsAreaWidth } from '../grid/geometry.ts';
import { roomForChartIn, DEFAULT_CHART_SIZE, chartSourceOfArea } from '../charts/placement.ts';
import { heightOfAddedChartCard, scrollToPlacedView } from '../charts/placed-views.ts';
import { areaToChart, selectableTablesInSight, fullAreaOfTable, isTinyArea, areasByNearness } from '../selection/table-select.ts';
import { placedTablesOfSheet, tablesReadState } from '../tables/finding.ts';
import { filteredRowRunsIn } from '../tables/filtered-rows.ts';
import { heldAreaOf, sampleOfAreaForChart } from '../charts/cells-held.ts';
import { CHART_ASK_FIRST_ROWS, CHART_ASK_MAX_COLUMNS } from '../charts/chart-code-ask.ts';
import { areaToA1AsStored } from '../formulas/from-words/where.ts';
import { clampPixelsPast } from '../model/line-sizes.ts';
import { turnRuleOfEvent } from '../state/drag-events.ts';
import { isKeyWritingInEntry } from '../keys/key-acts.ts';
import { isCopyOrCutChosen, isRunEvent } from '../state/controller.ts';

// Where a chart the agent adds goes, near where the person is, and the tables told to the agent for it.

/** The cell a new chart is anchored at. */
export interface PlaceForChart {
  rowIndex: number;
  columnIndex: number;
}
/** The tables told to the agent for a new chart, and the cells held for each one a chart can be drawn from here. */
export interface TablesForChartNearPerson {
  sheets: SheetOfTablesForChart[];
  heldOf(id: string): CellsHeld | null;
}
/** A table in sight: its whole area and its headings. */
interface TableInSight {
  area: CellArea;
  headings: (string | null)[];
}
export function shownLinesWithin(edges: LineSizes, offset: number, length: number, lineCount: number): number[] {
  let [first, last] = [edges.indexAt(offset), Math.min(edges.indexAt(offset + length), lineCount - 1)];
  return Array.from(
    {
      length: Math.max(0, last - first + 1),
    },
    (_value, index) => first + index,
  ).filter((line) => edges.sizeOf(line) > 0);
}
export function placeForChartNearPerson(state: PageState, reads: ReadsWithTextMeasurer): PlaceForChart | null {
  let [selected, layout] = [selectedArea(state, reads), layoutOfView(state, reads)];
  let room = roomForChartIn(reads, state.sheetId, layout);
  if (selected === null || room === null) return null;
  let { topRowIndex, leftColumnIndex } = selected;
  if (
    !isRangeInSight(
      {
        topRowIndex,
        leftColumnIndex,
        rowCount: 1,
        columnCount: 1,
      },
      state,
      layout,
      state,
    )
  )
    return null;
  let { rowEdges, columnEdges } = layout;
  let activeRow = reads.positionOfCell(state.activeCell)?.rowIndex ?? topRowIndex;
  let [activeRowTop, heightAboveFloats] = [rowEdges.startOf(activeRow) - state.scrollTop, cellsAreaHeight(state) - state.heightUnderWhatFloats];
  let viewKeepingActiveRow =
    activeRowTop < heightAboveFloats && activeRowTop + rowEdges.sizeOf(activeRow) > heightAboveFloats - heightOfAddedChartCard(state)
      ? {
          ...state,
          heightUnderWhatFloats: cellsAreaHeight(state) - activeRowTop,
        }
      : state;
  let isPlaceInSightAsIs = (rowIndex: number, columnIndex: number): boolean => {
    let scrolled = scrollToPlacedView(
      viewKeepingActiveRow,
      reads,
      {
        rowIndex,
        columnIndex,
        offsetFromAnchorCell: {
          xInPixels: 0,
          yInPixels: 0,
        },
        ...DEFAULT_CHART_SIZE,
      },
      heightOfAddedChartCard(state),
    );
    return scrolled.scrollTop === state.scrollTop && scrolled.scrollLeft === state.scrollLeft;
  };
  let rowsShown = shownLinesWithin(rowEdges, state.scrollTop, cellsAreaHeight(state) - DEFAULT_CHART_SIZE.heightInPixels, layout.rowCount);
  let columnsShown = shownLinesWithin(columnEdges, state.scrollLeft, cellsAreaWidth(state) - DEFAULT_CHART_SIZE.widthInPixels, layout.columnCount);
  let isSelectionBlank = reads.areaOnShowIn(state.sheetId, selected) === null;
  let charted = isSelectionBlank ? selected : (areaToChart(state, reads) ?? selected);
  let [firstRow, firstColumn] = [Math.max(charted.topRowIndex, room.firstRow), Math.max(charted.leftColumnIndex, room.firstColumn)];
  let startingPlaces: [number, number][] = isSelectionBlank
    ? [[firstRow, firstColumn]]
    : [
        [firstRow, charted.leftColumnIndex + charted.columnCount + 1],
        [charted.topRowIndex + charted.rowCount + 1, firstColumn],
      ];
  let farFromStart = (rowIndex: number, columnIndex: number): number =>
    Math.min(
      ...startingPlaces.map(
        ([startRow, startColumn]) =>
          Math.abs(rowEdges.startOf(startRow) - rowEdges.startOf(rowIndex)) +
          Math.abs(columnEdges.startOf(startColumn) - columnEdges.startOf(columnIndex)),
      ),
    );
  let place = rowsShown
    .flatMap((rowIndex) =>
      columnsShown.map((columnIndex) => ({
        rowIndex,
        columnIndex,
        far: farFromStart(rowIndex, columnIndex),
      })),
    )
    .toSorted((a, b) => a.far - b.far)
    .slice(0, MAX_CHART_PLACES_TRIED)
    .find(({ rowIndex, columnIndex, far }) => isPlaceInSightAsIs(rowIndex, columnIndex) && room.isRoomAt(rowIndex, columnIndex, !(isSelectionBlank && far === 0)));
  return place === void 0
    ? null
    : {
        rowIndex: place.rowIndex,
        columnIndex: place.columnIndex,
      };
}

/** The tables of every tab told to the agent for a new chart, the tab on show first, nearest the selection first in it. */
export function chartPlaceNearSelection(state: PageState, reads: ReadsWithTextMeasurer): TablesForChartNearPerson | null {
  let [selected, charted] = [selectedArea(state, reads), areaToChart(state, reads)];
  if (selected === null) return null;
  let heldById = new Map<string, CellsHeld>(),
    toldCount = 0,
    tablesOfSheet = (sheet: SheetSummary): SheetOfTablesForChart => {
      let { sheetId, name, rowCount, columnCount, ownRowOrder } = sheet,
        [isOnShow, stateOfSheet] = [sheetId === state.sheetId, { ...state, sheetId }],
        isConnected = reads.connectedTableIn(sheetId) !== null,
        { all, lost } = placedTablesOfSheet(stateOfSheet, reads, sheetId),
        tablesInSight: TableInSight[] = selectableTablesInSight(stateOfSheet, reads, all)
          .map((table) => ({
            area: fullAreaOfTable(table),
            headings: table.table.columns.map((column) => column.name),
          }))
          .filter(({ area }) => !isTinyArea(area)),
        ofSelection: TableInSight | null =
          !isOnShow || charted === null
            ? null
            : (tablesInSight.find(({ area }) => isSameArea(area, charted)) ?? {
                area: charted,
                headings: [],
              }),
        others = isOnShow
          ? areasByNearness(selected, tablesInSight, ({ area }) => area).filter((table) => table !== ofSelection)
          : tablesInSight.toSorted((left, right) => areaSizeOf(right) - areaSizeOf(left)),
        hasTablesLeftOut =
          tablesReadState(stateOfSheet, sheetId) === 'behind' ||
          (all.length === 0 &&
            reads.areaOnShowIn(sheetId, {
              topRowIndex: 0,
              leftColumnIndex: 0,
              rowCount,
              columnCount,
            }) !== null) ||
          lost.length > 0,
        tables: TableForChart[] = [];
      for (let candidate of ofSelection === null ? others : [ofSelection, ...others]) {
        let { area, headings } = candidate;
        if (filteredRowRunsIn(stateOfSheet, reads, area).length > 0) {
          hasTablesLeftOut = !0;
          continue;
        }
        let held = !isConnected && chartSourceOfArea(reads, sheetId, area) !== null ? heldAreaOf(reads, sheetId, area) : null,
          told =
            held === null
              ? {
                  rowCount: area.rowCount,
                  headings,
                }
              : sampleOfAreaForChart(reads, sheetId, area, [CHART_ASK_FIRST_ROWS, CHART_ASK_MAX_COLUMNS]);
        if (told === null) continue;
        toldCount += 1;
        let id = `T${toldCount}`;
        if (held !== null) heldById.set(id, held);
        let range = isConnected ? null : areaToA1AsStored(area, ownRowOrder);
        tables.push({
          id,
          range,
          isOfSelection: candidate === ofSelection,
          told,
        });
      }
      return {
        name,
        isOnShow,
        tables,
        hasTablesLeftOut,
      };
    },
    sheets = reads
      .listSheets()
      .toSorted((left, right) => Number(right.sheetId === state.sheetId) - Number(left.sheetId === state.sheetId))
      .map(tablesOfSheet);
  return heldById.size === 0
    ? null
    : {
        sheets,
        heldOf: (id) => heldById.get(id) ?? null,
      };
}

/** The end of the columns the sheet fills with values or merged cells. */
export function sheetFilledArea(
  { sheetId }: Pick<PageState, 'sheetId'>,
  reads: ReadsWithTextMeasurer,
  { rowCount, columnCount }: Pick<GridLayout, 'rowCount' | 'columnCount'>,
): number {
  let wholeSheet = {
      topRowIndex: 0,
      leftColumnIndex: 0,
      rowCount,
      columnCount,
    },
    onShow = reads.areaOnShowIn(sheetId, wholeSheet);
  return (onShow === null ? [] : [onShow, ...reads.mergedAreasIn(sheetId, onShow)]).reduce(
    (end, area) => Math.max(end, area.leftColumnIndex + area.columnCount),
    0,
  );
}

/** How far right the sheet is in use, in pixels: to the end of its filled columns, or of the views placed on it. */
export function placedViewEdgesOf(view: LayoutView, reads: ReadsWithTextMeasurer): number {
  let layout = layoutOfView(view, reads),
    { columnEdges } = layout,
    ends = reads.placementsIn(view.sheetId).map(
      ({ columnIndex, offsetFromAnchorCell: { xInPixels }, widthInPixels }) =>
        columnEdges.startOf(columnIndex) +
        clampPixelsPast(columnEdges, {
          index: columnIndex,
          pixelsPast: xInPixels,
        }) +
        widthInPixels,
    );
  return Math.max(columnEdges.startOf(sheetFilledArea(view, reads, layout)), ...ends);
}
export const MAX_CHART_PLACES_TRIED = 600;

export const areaSizeOf = ({ area }: Pick<TableInSight, 'area'>): number => area.rowCount * area.columnCount;

/** Whether the event must be applied at once rather than wait behind unanswered work: typing, and copy or cut. */
export const cannotEventWait = (event: PageEvent, { mode }: Pick<PageState, 'mode'>): boolean =>
  turnRuleOfEvent(event).turn === 'cannotWait' ||
  (event.kind === 'editTextChanged' && mode.kind === 'editing') ||
  (event.kind === 'keyPressed' && isKeyWritingInEntry(mode, event)) ||
  isCopyOrCutChosen(event);

/** Whether a held item is an event that acts again once what it left first is left. */
export const hasLeaveStep = (held: HeldItem | undefined): boolean =>
  held !== void 0 && !isRunEvent(held) && held.onceLeft !== void 0;
