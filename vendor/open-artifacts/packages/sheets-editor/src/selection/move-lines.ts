import type { Edit } from '@openartifactsai/sheets-core';
import type { CellId, WorkbookReads } from '../model/workbook.ts';
import type { PageState } from '../state/initial-state.ts';
import type { IfQueued, PageContext, SheetChange } from '../state/event-reducer.ts';
import type { PageTransition } from '../state/transitions.ts';
import type { GridLayout } from '../grid/layout.ts';
import type { LineSizes } from '../model/line-sizes.ts';
import type { GridHit, GridPoint, LinesAxisName } from '../grid/geometry.ts';
import type { CellArea } from './model.ts';
import { selectedArea, selectionKindOf, scrollToShowPosition, isSameCell, selectionBetweenPositions, selectionAreaAndKind } from './model.ts';
import { layoutOfView, rowsHiddenByOwnFilters } from '../grid/layout.ts';
import { shownRowRunsOfSpan } from '../model/cell-blocks.ts';
import { cellsHeightAboveFloats, frozenRowsHeight, cellsAreaWidth, frozenColumnsWidth, isInSpan, dropIndexAtPointer } from '../grid/geometry.ts';
import { heightCoveredByStuckHeaders, bottomOfStuckHeadersInSheet, dragPositionClearOfStuckHeaders } from '../grid/sticky-headers.ts';
import { withNoEffects } from '../state/transitions.ts';
import { isLineShown, shownLineAtOrBefore, shownLineAtOrAfter, createLineSizes } from '../model/line-sizes.ts';
import { ownFiltersOfSheet } from '../tables/own-filters.ts';
import { ownFilterRecordsArea } from '../tables/own-filter-actions.ts';
import { joinAsUnitList } from '../tables/sort-filter-labels.ts';
import { walkthroughControlLabels } from '../links/walkthrough-card-values.ts';
import { shownRowEdgesOfSheet } from '../tables/finding.ts';
import { queueEdit, IF_QUEUED_DEFAULTS, holdUntilAnswered } from '../model/edit-effects.ts';
import { mergedSpans } from '../model/line-ids.ts';
import { spanOfIndexes } from '../model/a1-references.ts';
import { clipIndexRuns } from '../grid/line-runs.ts';
import type { ReadsWithTextMeasurer } from '../state/controller.ts';
/** The whole rows or columns selected: which, the first of them, how many, and how many the sheet has. */
export interface SelectedLines {
  what: LinesAxisName;
  first: number;
  count: number;
  lineCount: number;
}
/** An edit that moves whole rows or columns. */
export type MoveLinesEdit = Extract<Edit, { kind: 'moveRows' | 'moveColumns' }>;
/** A command that moves the selected lines one along. */
export type MoveLinesCommand = Extract<SheetChange, 'moveRowsUp' | 'moveRowsDown' | 'moveColumnsLeft' | 'moveColumnsRight'>;
/** The edit that moves whole rows. */
type MoveRowsEdit = Extract<Edit, { kind: 'moveRows' }>;
/** The edit that moves whole columns. */
type MoveColumnsEdit = Extract<Edit, { kind: 'moveColumns' }>;
/** Where lines being dragged would land: after a cell's line, or first. */
export interface LinesLanding {
  after: CellId | null;
}
/** Selected lines dragged by their header to move them. */
export interface MovingLinesDrag {
  kind: 'movingLines';
  what: LinesAxisName;
  pressed: CellId;
  pressedAt: GridPoint;
  landing: LinesLanding | null;
}
export function selectedLines(state: PageState, reads: ReadsWithTextMeasurer): SelectedLines | null {
  let area = selectedArea(state, reads);
  if (area === null) return null;
  let layout = layoutOfView(state, reads);
  let kind = selectionKindOf(area, layout);
  if (kind === 'cells') return null;
  return kind === 'rows'
    ? {
        what: kind,
        first: area.topRowIndex,
        count: area.rowCount,
        lineCount: layout.rowCount,
      }
    : {
        what: kind,
        first: area.leftColumnIndex,
        count: area.columnCount,
        lineCount: layout.columnCount,
      };
}
export function lineIndexOfCell(reads: WorkbookReads, what: LinesAxisName, cellId: CellId): number | null {
  let position = reads.positionOfCell(cellId);
  if (position === null) return null;
  return what === 'rows' ? position.rowIndex : position.columnIndex;
}
export function moveLinesEdit(
  state: PageState,
  reads: WorkbookReads,
  { what, first, count }: Pick<SelectedLines, 'what' | 'first' | 'count'>,
  afterCell: CellId | null,
): MoveLinesEdit | null {
  let { sheetId: sheetId } = state;
  if (what === 'rows') {
    let rows = shownRowRunsOfSpan(state, reads, sheetId, {
      firstIndex: first,
      count,
    });
    return rows === null
      ? null
      : {
          kind: 'moveRows',
          sheetId: sheetId,
          rows,
          afterRow: afterCell?.rowId ?? null,
        };
  }
  let firstCell = cellOfLine(state, reads, what, first);
  let lastCell = cellOfLine(state, reads, what, first + count - 1);
  if (firstCell === null || lastCell === null) return null;
  return {
    kind: 'moveColumns',
    sheetId: sheetId,
    oneColumn: firstCell.columnId,
    otherColumn: lastCell.columnId,
    afterColumn: afterCell?.columnId ?? null,
  };
}
export function scrollToShowSelectedLines(state: PageState, reads: ReadsWithTextMeasurer): PageState {
  let lines = selectedLines(state, reads);
  if (lines === null) return state;
  let isRows = lines.what === 'rows';
  let layout = layoutOfView(state, reads);
  let [edges, roomInSight] = isRows
    ? [layout.rowEdges, cellsHeightAboveFloats(state) - frozenRowsHeight(layout)]
    : [layout.columnEdges, cellsAreaWidth(state) - frozenColumnsWidth(layout)];
  let linesSize = edges.startOf(lines.first + lines.count) - edges.startOf(lines.first);
  if (linesSize > roomInSight) return state;
  let scrollToLine = (view: PageState, lineIndex: number): PageState =>
    scrollToShowPosition(
      view,
      reads,
      isRows
        ? {
            rowIndex: lineIndex,
            columnIndex: 0,
            isToComeClearOf: 'rowNumbers',
          }
        : {
            rowIndex: 0,
            columnIndex: lineIndex,
          },
      {
        rows: isRows,
        columns: !isRows,
      },
      'key',
    );
  let scrolled = scrollToLine(state, lines.first + lines.count - 1);
  let stuckHeadersHeight = isRows ? heightCoveredByStuckHeaders(scrolled, reads, lines.first, 'rowNumbers', layout) : 0;
  return linesSize > roomInSight - stuckHeadersHeight ? scrolled : scrollToLine(scrolled, lines.first);
}
export function moveLinesByKey(state: PageState, reads: ReadsWithTextMeasurer, command: MoveLinesCommand): PageTransition {
  let lines = selectedLines(state, reads),
    isRows = command === 'moveRowsUp' || command === 'moveRowsDown';
  if (lines === null || (lines.what === 'rows') !== isRows) return withNoEffects(state);
  let target = moveTargetOfLines(state, reads, lines, command === 'moveRowsUp' || command === 'moveColumnsLeft' ? 'back' : 'on');
  if (target === null) return withNoEffects(state);
  let edit = moveLinesEdit(state, reads, lines, cellOfLine(state, reads, lines.what, target));
  return edit === null ? withNoEffects(state) : queueEdit(state, edit, MOVED_IF_QUEUED);
}

/** Where rows moved within the records of a table the page filters land, once dropped at an edge of its records: past the rows filtered out at that edge. */
export function ownFiltersAfterMove(
  dropIndex: number,
  { first, count }: Pick<SelectedLines, 'first' | 'count'>,
  state: PageState,
  reads: ReadsWithTextMeasurer,
): number {
  let { sheetId } = state,
    { rowEdges } = layoutOfView(state, reads);
  for (let ownFilter of ownFiltersOfSheet(state, sheetId)) {
    let records = ownFilterRecordsArea(reads, ownFilter);
    if (records === null) continue;
    let top = records.topRowIndex,
      rowUnder = ownFilter.table.rowUnderTheBody,
      bottom = (rowUnder === null ? null : reads.rowIndexOf(sheetId, rowUnder)) ?? top + records.rowCount;
    if (first < top || first + count > bottom) continue;
    if (dropIndex !== top && dropIndex !== bottom) continue;
    let shownIndex = dropIndex === top ? shownLineAtOrAfter(rowEdges, dropIndex) : shownLineAtOrBefore(rowEdges, dropIndex - 1) + 1,
      spanPassed = {
        firstIndex: Math.min(dropIndex, shownIndex),
        count: Math.abs(dropIndex - shownIndex),
      },
      hiddenPassed = clipIndexRuns(rowsHiddenByOwnFilters(state, reads, sheetId), spanPassed),
      isWithinMoved = shownIndex >= first && shownIndex <= first + count;
    return hiddenPassed.length === 0 || isWithinMoved ? dropIndex : shownIndex;
  }
  return dropIndex;
}

/** What a walkthrough says of the cells a stop shows: the first few ranges, and the sheet when it is another. */
export function cellsSaidLabel({ ranges, isOneCell, sheetName }: { ranges: string[]; isOneCell: boolean; sheetName: string | null }): string {
  let rangesSaid = joinAsUnitList(ranges.slice(0, MOST_RANGES_SAID)),
    howMany: 'firstFew' | 'all' = ranges.length > MOST_RANGES_SAID ? 'firstFew' : 'all';
  return walkthroughControlLabels.cellsSaid(rangesSaid, isOneCell ? 'oneCell' : howMany, sheetName);
}

/** What a walkthrough says of the stop it steps to: which of how many, then its words, said in turn with `before` when that is not null. */
export function guideStepSaid(stops: readonly { words: string }[], at: number, saidLast: string, before: string | null): string {
  if (at < 0) return walkthroughControlLabels.firstStepSaid(stops.length);
  let stop = stops[at];
  if (stop === void 0) return walkthroughControlLabels.stepSaid(stops.length, stops.length);
  let stepSaid = stops.length === 1 ? null : walkthroughControlLabels.stepSaid(at + 1, stops.length),
    leadSaid = before === null ? stepSaid : saidInTurnLabel(stepSaid, before);
  return [stepSaid, leadSaid].some((lead) => saidLast === saidInTurnLabel(lead, stop.words)) && leadSaid !== null
    ? leadSaid
    : saidInTurnLabel(leadSaid, stop.words);
}

/** Tells each step of a walkthrough once to `tell`: shown, started, at the last stop, shut early. */
export function guideEventsCounter(tell: (step: string, place?: 'page') => void): GuideEvents {
  let told = new Set<string>(),
    tellOnce = (step: string, place?: 'page') => {
      if (!told.has(step)) tell(step, place);
      told.add(step);
    };
  return {
    came(stopCount: number) {
      if (((told = new Set()), tellOnce('walkthrough_shown', 'page'), stopCount === 1)) tellOnce('walkthrough_last_stop', 'page');
    },
    stepped(isAtLastStop: boolean) {
      if ((tellOnce('walkthrough_started'), isAtLastStop)) tellOnce('walkthrough_last_stop');
    },
    shut() {
      if (!told.has('walkthrough_last_stop')) tellOnce('walkthrough_closed_early');
    },
  };
}
/** The steps of a walkthrough, each told once. */
export interface GuideEvents {
  came(stopCount: number): void;
  stepped(isAtLastStop: boolean): void;
  shut(): void;
}
export function startMovingLines(
  state: PageState,
  reads: ReadsWithTextMeasurer,
  header: Extract<GridHit, { kind: 'rowHeader' | 'columnHeader' }>,
  pressedAt: GridPoint,
) {
  let lines = selectedWholeLines(state, reads);
  let what: LinesAxisName = header.kind === 'rowHeader' ? 'rows' : 'columns';
  let lineIndex = header.kind === 'rowHeader' ? header.rowIndex : header.columnIndex;
  if (lines?.what !== what || !isInSpan(lineIndex, lines.first, lines.count)) return null;
  let pressedCell = cellOfLine(state, reads, what, lineIndex);
  if (pressedCell === null) return null;
  return {
    ...state,
    menu: null,
    dragging: {
      kind: 'movingLines',
      what,
      pressed: pressedCell,
      pressedAt,
      landing: null,
    } satisfies MovingLinesDrag,
  };
}
export function dropRowClearOfStuckHeaders(
  dropIndex: number,
  { first, count }: Pick<SelectedLines, 'first' | 'count'>,
  view: PageState,
  reads: ReadsWithTextMeasurer,
  layout: GridLayout,
): number {
  if (dropIndex <= layout.frozenRowCount || (dropIndex >= first && dropIndex <= first + count)) return dropIndex;
  let headersBottom = bottomOfStuckHeadersInSheet(view, reads, 'rowNumbers', layout);
  if (headersBottom === null) return dropIndex;
  let rowIndexAtBottom = layout.rowEdges.indexAt(headersBottom);
  let firstRowClear = layout.rowEdges.startOf(rowIndexAtBottom) < headersBottom ? rowIndexAtBottom + 1 : rowIndexAtBottom;
  return Math.max(dropIndex, dropIndex < first ? Math.min(firstRowClear, first) : firstRowClear);
}
export function dragMovingLines(state: PageState, drag: MovingLinesDrag, pointer: GridPoint, reads: ReadsWithTextMeasurer) {
  let { what, pressedAt } = drag;
  if (drag.landing === null && Math.hypot(pointer.x - pressedAt.x, pointer.y - pressedAt.y) < MOVE_LINES_DRAG_THRESHOLD) return state;
  let isRows = what === 'rows';
  let layout = layoutOfView(state, reads);
  let lines: Pick<SelectedLines, 'first' | 'count'> = selectedLines(state, reads) ?? {
    first: 0,
    count: 0,
  };
  let position = dragPositionClearOfStuckHeaders(pointer, state, reads, layout, {
    of: what,
    fromRow: lines.first,
  });
  let scrolled = scrollToShowPosition(
    state,
    reads,
    position,
    {
      rows: isRows,
      columns: !isRows,
    },
    'pointer',
  );
  let dropAtPointer = dropIndexAtPointer(pointer, scrolled, layout, scrolled, what);
  let dropIndex = isRows ? dropRowClearOfStuckHeaders(dropAtPointer, lines, scrolled, reads, layout) : dropAtPointer;
  let afterCell = dropIndex === 0 ? null : cellOfLine(scrolled, reads, what, dropIndex - 1);
  let landing = drag.landing;
  if (
    landing !== null &&
    (afterCell === null || landing.after === null ? afterCell === landing.after : isSameCell(afterCell, landing.after)) &&
    scrolled.scrollTop === state.scrollTop &&
    scrolled.scrollLeft === state.scrollLeft
  )
    return state;
  return {
    ...scrolled,
    dragging: {
      ...drag,
      landing: {
        after: afterCell,
      },
    } satisfies MovingLinesDrag,
  };
}
export function movingLinesDropIndex(state: PageState, reads: ReadsWithTextMeasurer): number | null {
  let { dragging: drag } = state;
  if (drag?.kind !== 'movingLines' || drag.landing === null) return null;
  let lines = selectedLines(state, reads);
  let { after: afterCell } = drag.landing;
  let afterIndex = afterCell === null ? -1 : lineIndexOfCell(reads, drag.what, afterCell);
  if (afterIndex === null || lines?.what !== drag.what) return null;
  let dropIndex = afterIndex + 1;
  let sizes = lineSizesOfMove(state, reads, lines);
  let dropStart = sizes.startOf(dropIndex);
  return dropStart >= sizes.startOf(lines.first) && dropStart <= sizes.startOf(lines.first + lines.count) ? null : dropIndex;
}
export function selectPressedLine(state: PageState, reads: ReadsWithTextMeasurer, { what, pressed }: Pick<MovingLinesDrag, 'what' | 'pressed'>): PageState {
  let lineIndex = lineIndexOfCell(reads, what, pressed);
  if (lineIndex === null) return state;
  let { rowCount, columnCount } = layoutOfView(state, reads);
  let selection =
    what === 'rows'
      ? selectionBetweenPositions(
          state,
          reads,
          {
            rowIndex: lineIndex,
            columnIndex: 0,
          },
          {
            rowIndex: lineIndex,
            columnIndex: columnCount - 1,
          },
        )
      : selectionBetweenPositions(
          state,
          reads,
          {
            rowIndex: 0,
            columnIndex: lineIndex,
          },
          {
            rowIndex: rowCount - 1,
            columnIndex: lineIndex,
          },
        );
  return {
    ...state,
    ...selection,
  };
}
export function finishMovingLines(
  state: PageState,
  drag: MovingLinesDrag,
  { reads, refusalOfEveryEdit }: Pick<PageContext, 'reads' | 'refusalOfEveryEdit'>,
): PageTransition {
  let view = endLinesDrag(state);
  if (drag.landing === null) return withNoEffects(selectPressedLine(view, reads, drag));
  let lines = selectedLines(state, reads);
  let dropIndex = movingLinesDropIndex(state, reads);
  if (lines === null || dropIndex === null) return withNoEffects(view);
  if (refusalOfEveryEdit !== null)
    return withNoEffects({
      ...view,
      notice: {
        kind: 'editRefused',
        why: refusalOfEveryEdit,
        asked: 'otherEdit',
      },
    });
  let landingIndex = lines.what === 'rows' ? ownFiltersAfterMove(dropIndex, lines, view, reads) : dropIndex;
  let afterCell = landingIndex === 0 ? null : cellOfLine(view, reads, lines.what, landingIndex - 1);
  let edit = moveLinesEdit(view, reads, lines, afterCell);
  return edit === null ? withNoEffects(view) : holdUntilAnswered(queueEdit(view, edit, MOVED_IF_QUEUED), drag);
}

/** The merged cells a move of lines would split: one the lines moved cut through, or one they would land inside. */
export function moveLinesInSheet(reads: WorkbookReads, edit: MoveLinesEdit): CellArea | null {
  const { sheetId } = edit,
    isOfRows = edit.kind === 'moveRows',
    sheet = reads.listSheets().find((listed) => listed.sheetId === sheetId),
    lines = reads.linesOf(sheetId),
    columnIndexes = (isOfRows ? [] : [edit.oneColumn, edit.otherColumn]).flatMap((columnId) => reads.columnIndexOf(sheetId, columnId) ?? []),
    spansMoved = isOfRows ? mergedSpans(edit.rows.flatMap((run) => lines?.rows.stretchesOf(run) ?? [])) : columnIndexes.length === 2 ? [spanOfIndexes(columnIndexes)] : [],
    afterIndex = isOfRows
      ? edit.afterRow === null
        ? -1
        : reads.rowIndexOf(sheetId, edit.afterRow)
      : edit.afterColumn === null
        ? -1
        : reads.columnIndexOf(sheetId, edit.afterColumn);
  if (sheet === void 0 || spansMoved.length === 0 || afterIndex === null) return null;
  let { rowCount, columnCount } = sheet,
    wholeSheet = {
      topRowIndex: 0,
      leftColumnIndex: 0,
      rowCount,
      columnCount,
    };
  return (
    reads.mergedAreasIn(sheetId, wholeSheet).find((merged) => {
      let first = isOfRows ? merged.topRowIndex : merged.leftColumnIndex,
        count = isOfRows ? merged.rowCount : merged.columnCount,
        movedCount = clipIndexRuns(spansMoved, {
          firstIndex: first,
          count,
        }).reduce((total, span) => total + span.count, 0),
        isLandingInside = first <= afterIndex && afterIndex < first + count - 1;
      return movedCount === 0 ? isLandingInside : movedCount < count;
    }) ?? null
  );
}

/** The line selected lines move past, one step back or on, skipping lines out of view. */
export function moveTargetOfLines(state: PageState, reads: ReadsWithTextMeasurer, lines: SelectedLines, way: 'back' | 'on'): number | null {
  let isBack = way === 'back',
    sizes = lineSizesOfMove(state, reads, lines),
    target = isBack ? shownLineAtOrBefore(sizes, lines.first - 1) : shownLineAtOrAfter(sizes, lines.first + lines.count);
  if (!isInSpan(target, 0, lines.lineCount)) return null;
  let layout = layoutOfView(state, reads),
    edges = lines.what === 'rows' ? layout.rowEdges : layout.columnEdges;
  if (isLineShown(edges, target)) return target - (isBack ? 1 : 0);
  return isBack ? shownLineAtOrBefore(edges, target) : shownLineAtOrAfter(edges, target) - 1;
}
export const selectedWholeLines = (state: PageState, reads: ReadsWithTextMeasurer): SelectedLines | null =>
  selectionAreaAndKind(state, reads)?.kind === 'cells' ? null : selectedLines(state, reads);
export const cellOfLine = ({ sheetId }: Pick<PageState, 'sheetId'>, reads: WorkbookReads, what: LinesAxisName, lineIndex: number): CellId | null =>
  what === 'rows' ? reads.cellIdAt(sheetId, lineIndex, 0) : reads.cellIdAt(sheetId, 0, lineIndex);

export let lineSizesOfMove = (state: PageState, reads: WorkbookReads, { what, lineCount }: Pick<SelectedLines, 'what' | 'lineCount'>): LineSizes =>
  what === 'rows' ? shownRowEdgesOfSheet(state, reads) : createLineSizes(lineCount, [], 1);
export const MOVED_IF_QUEUED = {
  ...IF_QUEUED_DEFAULTS,
  select: null,
  done: 'moved',
} satisfies IfQueued;
export const MOVE_LINES_DRAG_THRESHOLD = 4;
export const endLinesDrag = (state: PageState): PageState => ({
  ...state,
  dragging: null,
});

export let MOST_RANGES_SAID = 4;

export let saidInTurnLabel = (before: string | null, after: string): string => (before === null ? after : walkthroughControlLabels.saidInTurn(before, after));
