import type { ColumnId, Edit, RowId, SheetId } from '@openartifactsai/sheets-core';
import { shownRowRunsBetween } from '../model/cell-blocks.ts';
import { selectedArea, selectionOfArea, selectionAreaAndKind } from '../selection/model.ts';
import { withNoEffects } from '../state/transitions.ts';
import { queueEdit, IF_QUEUED_DEFAULTS, holdUntilAnswered, queueEdits } from '../model/edit-effects.ts';
import { layoutOfView, lineBeingResized, clampScrollOfView, type LineResize } from './layout.ts';
import {
  rangeSpansOnScreen,
  isSpanEndInSight,
  rowResizeLineAt,
  columnResizeLineAt,
  clampColumnWidth,
  clampRowHeight,
  isInSpan,
} from './geometry.ts';
import { ROW_HEADER_WIDTH } from './cell-metrics-values.ts';
import { COLUMN_HEADER_HEIGHT, heightAfterShrinkingFont } from './cell-metrics.ts';
import { isRowUnderStuckHeader } from './sticky-headers.ts';
import { hasOtherRanges, allRangesOf } from '../selection/several-ranges.ts';
import type { PageState } from '../state/initial-state.ts';
import type { WorkbookReads } from '../model/workbook.ts';
import type { ReadsWithTextMeasurer } from '../state/controller.ts';
import type { CellSelection } from '../selection/model.ts';
import type { LineToResize, ResizingDrag } from '../selection/pointer.ts';
import type { PagePoint } from '../comments/page-comments.ts';
import type { DoneWithDetail, PageContext, PointerPressed } from '../state/event-reducer.ts';
import type { PageTransition } from '../state/transitions.ts';
import { DEFAULT_CELL_FORMAT } from '../model/cell-format.ts';
export type SetRowHeightsEdit = Extract<Edit, { kind: 'setRowHeights' }>;
export type SetColumnWidthsEdit = Extract<Edit, { kind: 'setColumnWidths' }>;
/** An edit that sizes rows or columns, or fits columns to their text. */
export type LineSizeEdit = Extract<Edit, { kind: 'setRowHeights' | 'setColumnWidths' | 'fitColumns' }>;
export type RowToResize = Extract<LineToResize, { isA: 'row' }>;
export type ColumnToResize = Extract<LineToResize, { isA: 'column' }>;
/** A pointer over the grid, and whether it is a finger and was told of late. */
export type PointerOverLines = PagePoint & Pick<PointerPressed, 'isByFinger' | 'isToldOfLate'>;
/** The last shown column of a selection of columns, and where its right edge is on screen. */
export interface ColumnEdgeInSight {
  columnIndex: number;
  edge: number;
  showFrom: number;
}
/** The row or column edge under the pointer, and its size now. */
export interface LineUnderPointer {
  line: LineToResize;
  sizeInPixels: number;
}
export function setRowHeightsEdit(
  view: PageState,
  reads: WorkbookReads,
  oneRowId: RowId,
  otherRowId: RowId,
  heightInPixels: number | null,
): SetRowHeightsEdit | null {
  let { sheetId } = view;
  let rows = shownRowRunsBetween(view, reads, sheetId, oneRowId, otherRowId);
  return rows === null
    ? null
    : {
        kind: 'setRowHeights',
        sheetId,
        rows,
        heightInPixels,
      };
}
export function resizeSelectedLines(
  state: PageState,
  reads: WorkbookReads,
  editForSelection: (selection: CellSelection) => SetRowHeightsEdit | SetColumnWidthsEdit | null,
): PageTransition {
  let area = selectedArea(state, reads);
  let selection = area === null ? null : selectionOfArea(state, reads, area);
  let edit = selection === null ? null : editForSelection(selection);
  if (edit === null) return withNoEffects(state);
  let done: DoneWithDetail =
    edit.kind === 'setRowHeights'
      ? {
          what: 'rowsSized',
          heightInPixels: edit.heightInPixels,
        }
      : {
          what: 'columnsSized',
          widthInPixels: edit.widthInPixels,
        };
  return queueEdit(state, edit, {
    ...IF_QUEUED_DEFAULTS,
    select: state,
    done,
  });
}
export function lastShownColumnEdge(state: PageState, reads: ReadsWithTextMeasurer, isSuppressed: boolean): ColumnEdgeInSight | null {
  if (isSuppressed || state.mode.kind === 'editing') return null;
  let selectionArea = selectionAreaAndKind(state, reads);
  if (selectionArea?.kind !== 'columns') return null;
  let layout = layoutOfView(state, reads);
  let { across } = rangeSpansOnScreen(selectionArea.area, state, layout, state);
  if (!isSpanEndInSight(across)) return null;
  let columnIndex = selectionArea.area.leftColumnIndex + selectionArea.area.columnCount - 1;
  while (columnIndex >= selectionArea.area.leftColumnIndex && layout.columnEdges.sizeOf(columnIndex) === 0) columnIndex -= 1;
  if (columnIndex < selectionArea.area.leftColumnIndex) return null;
  return {
    columnIndex,
    edge: across.end,
    showFrom: across.showFrom,
  };
}
export function columnResizeUnderFinger(state: PageState, pointer: PagePoint, reads: ReadsWithTextMeasurer): number | null {
  let columnEdge = lastShownColumnEdge(state, reads, false);
  if (columnEdge === null) return null;
  let grab = FINGER_RESIZE_GRAB / state.zoom;
  let { columnEdges, columnCount } = layoutOfView(state, reads);
  let nextColumnIndex = columnEdge.columnIndex + 1;
  while (nextColumnIndex < columnCount && columnEdges.sizeOf(nextColumnIndex) === 0) nextColumnIndex += 1;
  let grabBefore = Math.min(grab, columnEdges.sizeOf(columnEdge.columnIndex) / 3);
  let grabAfter = nextColumnIndex < columnCount ? Math.min(grab, columnEdges.sizeOf(nextColumnIndex) / 3) : 0;
  let x = pointer.x - ROW_HEADER_WIDTH;
  return x >= Math.max(columnEdge.showFrom, columnEdge.edge - grabBefore) &&
    x <= columnEdge.edge + grabAfter &&
    pointer.y < Math.max(COLUMN_HEADER_HEIGHT, 2 * grab)
    ? columnEdge.columnIndex
    : null;
}
export function resizeLineUnderPointer(
  state: PageState,
  pointer: PointerOverLines,
  { reads, refusalOfEveryEdit }: Pick<PageContext, 'reads' | 'refusalOfEveryEdit'>,
): LineUnderPointer | null {
  if (refusalOfEveryEdit !== null || state.mode.kind === 'editing') return null;
  if (pointer.isByFinger && pointer.isToldOfLate === true) return null;
  let layout = layoutOfView(state, reads);
  let rowLineIndex = pointer.isByFinger ? null : rowResizeLineAt(pointer, state, layout);
  let rowIndex = rowLineIndex !== null && isRowUnderStuckHeader(rowLineIndex, state, reads, layout) ? null : rowLineIndex;
  let columnIndex = pointer.isByFinger ? columnResizeUnderFinger(state, pointer, reads) : columnResizeLineAt(pointer, state, layout);
  let cellId = reads.cellIdAt(state.sheetId, rowIndex ?? 0, columnIndex ?? 0);
  if (cellId === null) return null;
  if (rowIndex !== null)
    return {
      line: {
        isA: 'row',
        rowId: cellId.rowId,
      },
      sizeInPixels: layout.rowEdges.sizeOf(rowIndex),
    };
  if (columnIndex === null) return null;
  return {
    line: {
      isA: 'column',
      columnId: cellId.columnId,
    },
    sizeInPixels: layout.columnEdges.sizeOf(columnIndex),
  };
}
export function selectionCoveringLine(state: PageState, reads: ReadsWithTextMeasurer, line: LineToResize): CellSelection | null {
  let selectionArea = selectionAreaAndKind(state, reads);
  if (selectionArea === null) return null;
  let { area, kind } = selectionArea;
  let layout = layoutOfView(state, reads);
  if (!(area.rowCount === layout.rowCount && area.columnCount === layout.columnCount) && kind !== (line.isA === 'row' ? 'rows' : 'columns'))
    return null;
  let [lineIndex, firstIndex, count] =
    line.isA === 'row'
      ? [reads.rowIndexOf(state.sheetId, line.rowId), area.topRowIndex, area.rowCount]
      : [reads.columnIndexOf(state.sheetId, line.columnId), area.leftColumnIndex, area.columnCount];
  return lineIndex !== null && lineIndex >= firstIndex && lineIndex < firstIndex + count ? selectionOfArea(state, reads, area) : null;
}
export function finishResizeDrag(
  state: PageState,
  drag: ResizingDrag,
  context: Pick<PageContext, 'reads' | 'refusalOfEveryEdit' | 'isPolishOn'>,
): PageTransition {
  let { reads, refusalOfEveryEdit } = context;
  let { line, sizeAtPress } = drag;
  let view = endDragKeepingScroll(state, reads);
  let sizeInPixels = lineBeingResized(state, reads);
  let isUnchanged = sizeInPixels?.sizeInPixels === sizeAtPress || drag.sizeInPixels === sizeAtPress;
  if (sizeInPixels === null || isUnchanged) return withNoEffects(view);
  if (refusalOfEveryEdit !== null)
    return withNoEffects({
      ...view,
      notice: {
        kind: 'editRefused',
        why: refusalOfEveryEdit,
        asked: 'otherEdit',
      },
    });
  let edits: LineSizeEdit[] =
    line.isA === 'row'
      ? rowHeightEditsOfResize(state, context, line, nextResizedRowFontSize(state, reads, sizeInPixels))
      : columnRunsOfResize(state, context, line).map((columns: [ColumnId, ColumnId]) =>
          setColumnWidthsEdit(state.sheetId, ...columns, sizeInPixels.sizeInPixels),
        );
  return holdUntilAnswered(queueResizeEdit(view, edits), drag);
}
export function resetRowHeightOnDoublePress(
  state: PageState,
  pointer: PointerOverLines,
  context: Pick<PageContext, 'reads' | 'refusalOfEveryEdit' | 'isPolishOn'>,
): PageTransition | null {
  let line = resizeLineUnderPointer(state, pointer, context)?.line;
  if (line?.isA !== 'row') return null;
  return queueResizeEdit(state, rowHeightEditsOfResize(state, context, line, null));
}
export function selectionsCoveringLine(
  state: PageState,
  { reads, isPolishOn }: Pick<PageContext, 'reads' | 'isPolishOn'>,
  line: LineToResize,
): CellSelection[] {
  if (!isPolishOn || !hasOtherRanges(state)) {
    let selection = selectionCoveringLine(state, reads, line);
    return selection === null ? [] : [selection];
  }
  let ranges = allRangesOf(state);
  if (
    !ranges.some(
      (range: Omit<CellSelection, 'rangeWalked'>) =>
        selectionCoveringLine(
          {
            ...state,
            rangeWalked: null,
            ...range,
          },
          reads,
          line,
        ) !== null,
    )
  )
    return [];
  let { rowCount, columnCount } = layoutOfView(state, reads);
  return ranges.flatMap((range: CellSelection) => {
    let area = selectionAreaAndKind(range, reads)?.area,
      isWholeLines = line.isA === 'row' ? area?.columnCount === columnCount : area?.rowCount === rowCount;
    return area === void 0 || !isWholeLines ? [] : (selectionOfArea(state, reads, area) ?? []);
  });
}
export function rowHeightEditsOfResize(
  state: PageState,
  context: Pick<PageContext, 'reads' | 'isPolishOn'>,
  line: RowToResize,
  heightInPixels: number | null,
): SetRowHeightsEdit[] {
  let selections = selectionsCoveringLine(state, context, line);
  return (
    selections.length === 0
      ? [[line.rowId, line.rowId] as [RowId, RowId]]
      : selections.map(({ activeCell, selectionCorner }: CellSelection): [RowId, RowId] => [activeCell.rowId, selectionCorner.rowId])
  ).flatMap(([oneRowId, otherRowId]) => setRowHeightsEdit(state, context.reads, oneRowId, otherRowId, heightInPixels) ?? []);
}
export function columnRunsOfResize(
  state: PageState,
  context: Pick<PageContext, 'reads' | 'isPolishOn'>,
  line: ColumnToResize,
): [ColumnId, ColumnId][] {
  let selections = selectionsCoveringLine(state, context, line);
  return selections.length === 0
    ? [[line.columnId, line.columnId]]
    : selections.map(({ activeCell, selectionCorner }: CellSelection): [ColumnId, ColumnId] => [activeCell.columnId, selectionCorner.columnId]);
}
export const setColumnWidthsEdit = (sheetId: SheetId, oneColumn: ColumnId, otherColumn: ColumnId, widthInPixels: number): SetColumnWidthsEdit => ({
  kind: 'setColumnWidths',
  sheetId,
  oneColumn,
  otherColumn,
  widthInPixels,
});
export const chooseColumnWidth = (state: PageState, reads: WorkbookReads, widthInPixels: number): PageTransition =>
  resizeSelectedLines(
    state,
    reads,
    ({ activeCell, selectionCorner }) =>
      setColumnWidthsEdit(state.sheetId, activeCell.columnId, selectionCorner.columnId, clampColumnWidth(widthInPixels)),
  );
export const chooseRowHeight = (state: PageState, reads: WorkbookReads, heightInPixels: number | null): PageTransition =>
  resizeSelectedLines(
    state,
    reads,
    ({ activeCell, selectionCorner }) =>
      setRowHeightsEdit(state, reads, activeCell.rowId, selectionCorner.rowId, heightInPixels === null ? null : clampRowHeight(heightInPixels)),
  );
export const FINGER_RESIZE_GRAB = 20;
export const queueResizeEdit = (state: PageState, edits: readonly LineSizeEdit[]): PageTransition =>
  edits.length === 0
    ? withNoEffects(state)
    : queueEdits(
        {
          ...state,
          lastDone: null,
        },
        edits,
        {
          ...IF_QUEUED_DEFAULTS,
          select: null,
          done: null,
        },
        {
          isEachPointedAt: true,
        },
      );
export const endDragKeepingScroll = (state: PageState, reads: ReadsWithTextMeasurer): PageState =>
  clampScrollOfView(
    {
      ...state,
      dragging: null,
    },
    reads,
  );
/** The height a resized row takes, shrunk to fit the largest font in it. */
export const nextResizedRowFontSize = (
  { sheetId }: Pick<PageState, 'sheetId'>,
  reads: Pick<WorkbookReads, 'rowSizingOf'>,
  { index, sizeInPixels }: Pick<LineResize, 'index' | 'sizeInPixels'>,
): number =>
  heightAfterShrinkingFont(
    sizeInPixels,
    reads.rowSizingOf(sheetId).find((run) => isInSpan(index, run.firstIndex, run.count))?.largestFontSizeInPoints ??
      DEFAULT_CELL_FORMAT.font.size,
  );
