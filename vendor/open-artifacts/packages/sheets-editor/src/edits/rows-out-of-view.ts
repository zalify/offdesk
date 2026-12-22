import type { Edit, EditKind, SheetId, RowId, ColumnId } from '@openartifactsai/sheets-core';
import { selectedArea, mergedAreaOrCellOf } from '../selection/model.ts';
import { withNoEffects } from '../state/transitions.ts';
import { shownRowRunsOfSpan, spansLeftByOwnFilters } from '../model/cell-blocks.ts';
import { layoutOfView, rowsHiddenByOwnFilters } from '../grid/layout.ts';
import { shownLineAtOrAfter, shownLineAtOrBefore } from '../model/line-sizes.ts';
import { ownRowOrderOfSheet, rowStretchesIn, rowSpansIn, mergedIndexSpans, mergedSpans } from '../model/line-ids.ts';
import { queueEdit, IF_QUEUED_DEFAULTS, queueEdits } from '../model/edit-effects.ts';
import { rowLabelEnds, wholeAreaToA1AsStored, columnLabelEnds, spanOfIndexes } from '../model/a1-references.ts';
import { areasOfAllRanges, allRangesOf, hasOtherRanges, rangesOfOtherKindsDropped } from '../selection/several-ranges.ts';
import { filteredRowRunsIn, shownRowCountIn } from '../tables/filtered-rows.ts';
import { editsOfQueued } from '../engine/cause-of-error-cache.ts';
import { clipIndexRuns } from '../grid/line-runs.ts';
import { ownFiltersOfSheet } from '../tables/own-filters.ts';
import { isSelectionOneCell } from '../selection/keyboard.ts';
import type { WorkbookReads } from '../model/workbook.ts';
import type { LinesDeletedOffer, PageState } from '../state/initial-state.ts';
import type { ReadsWithTextMeasurer } from '../state/controller.ts';
import type { PageTransition } from '../state/transitions.ts';
import type { LineSizes } from '../model/line-sizes.ts';
import type { ActStoppedByHiddenRows } from '../messages/filter-refusals.ts';
import type { IfQueued, PageContext, SheetChange } from '../state/event-reducer.ts';
import type { LinesAxisName } from '../grid/geometry.ts';
import type { MenuPointedAt } from '../grid/outline-groups.ts';
import type { LineSpan } from '../model/line-ids.ts';
export function deleteSelectedLines(state: PageState, reads: ReadsWithTextMeasurer, kind: 'deleteRows' | 'deleteColumns'): PageTransition {
  let area = selectedArea(state, reads);
  if (area === null) return withNoEffects(state);
  let { sheetId } = state;
  let { topRowIndex, leftColumnIndex, rowCount, columnCount } = area;
  let firstCellId = reads.cellIdAt(sheetId, topRowIndex, leftColumnIndex);
  let lastCellId = reads.cellIdAt(sheetId, topRowIndex + rowCount - 1, leftColumnIndex + columnCount - 1);
  let rows = shownRowRunsOfSpan(state, reads, sheetId, {
    firstIndex: topRowIndex,
    count: rowCount,
  });
  if (firstCellId === null || lastCellId === null || rows === null) return withNoEffects(state);
  let layout = layoutOfView(state, reads);
  let isRows = kind === 'deleteRows';
  let [firstIndex, count, lineCount, lineEdges]: [number, number, number, LineSizes] = isRows
    ? [topRowIndex, rowCount, layout.rowCount, layout.rowEdges]
    : [leftColumnIndex, columnCount, layout.columnCount, layout.columnEdges];
  let countLeft = lineCount - count;
  let nextShownLine = shownLineAtOrAfter(lineEdges, firstIndex + count);
  let newFirstIndex = nextShownLine < lineCount ? nextShownLine - count : Math.max(0, shownLineAtOrBefore(lineEdges, firstIndex - 1));
  let newCount = Math.min(count, countLeft - newFirstIndex);
  let ownRowOrder = ownRowOrderOfSheet(reads, state.sheetId);
  return isRows
    ? queueEdit(
        state,
        {
          kind: 'deleteRows',
          sheetId,
          rows,
        },
        {
          ...IF_QUEUED_DEFAULTS,
          select: {
            ...area,
            topRowIndex: newFirstIndex,
            rowCount: newCount,
          },
          done: null,
          undoOffer: {
            kind: 'rowsDeleted',
            ...rowLabelEnds(area, ownRowOrder),
            ...(wholeAreaToA1AsStored(area, ownRowOrder) === null && {
              countInView: count,
            }),
            isSaved: false,
          },
        },
      )
    : queueEdit(
        state,
        {
          kind: 'deleteColumns',
          sheetId,
          oneColumn: firstCellId.columnId,
          otherColumn: lastCellId.columnId,
        },
        {
          ...IF_QUEUED_DEFAULTS,
          select: {
            ...area,
            leftColumnIndex: newFirstIndex,
            columnCount: newCount,
          },
          done: null,
          undoOffer: {
            kind: 'columnsDeleted',
            ...columnLabelEnds(area),
            isSaved: false,
          },
        },
      );
}
export function isOwnSortInTheWay(state: PageState, reads: WorkbookReads, act: ActStoppedByHiddenRows): boolean {
  let ownRowOrder = ownRowOrderOfSheet(reads, state.sheetId);
  let runsIn = act === 'cut' ? rowStretchesIn : rowSpansIn;
  return (
    ownRowOrder !== null &&
    areasOfAllRanges(state, reads).some(
      ({ topRowIndex, rowCount }) =>
        runsIn('stored', ownRowOrder, {
          firstIndex: topRowIndex,
          count: rowCount,
        }).length > 1,
    )
  );
}
export function deleteSelectedRows(state: PageState, reads: ReadsWithTextMeasurer): PageTransition {
  let transition = deleteSelectedLines(state, reads, 'deleteRows');
  let area = selectedArea(state, reads);
  if (area === null || filteredRowRunsIn(state, reads, area).length === 0) return transition;
  let undoOffer: LinesDeletedOffer = {
    kind: 'rowsDeleted',
    ...rowLabelEnds(area, ownRowOrderOfSheet(reads, state.sheetId)),
    countInView: shownRowCountIn(state, reads, area),
    isSaved: false,
  };
  let [queueEffect] = transition.effects;
  return queueEffect?.kind !== 'queueEdit'
    ? transition
    : {
        ...transition,
        effects: [
          {
            ...queueEffect,
            ifQueued: {
              ...queueEffect.ifQueued,
              select: null,
              undoOffer,
            },
          },
        ],
      };
}
export function editTouchesRowsOutOfView(edit: Edit, state: PageState, reads: WorkbookReads): boolean {
  let rowsHiddenOn = (sheetId: SheetId) => rowsHiddenByOwnFilters(state, reads, sheetId);
  let isCellOutOfView = (sheetId: SheetId, rowId: RowId, columnId: ColumnId) => {
    let area = mergedAreaOrCellOf(reads, {
      sheetId,
      rowId,
      columnId,
    });
    return (
      area !== null &&
      spansLeftByOwnFilters(state, reads, sheetId, {
        firstIndex: area.topRowIndex,
        count: area.rowCount,
      }).length === 0
    );
  };
  if (edit.kind === 'pasteTexts')
    return rowsHiddenOn(edit.sheetId).length > 0 && edit.cells.some(({ r: rowId, c: columnId }) => isCellOutOfView(edit.sheetId, rowId, columnId));
  return (
    (edit.kind === 'enter' ||
      edit.kind === 'addUserToCell' ||
      edit.kind === 'removeUserFromCell' ||
      edit.kind === 'addOptionToCell' ||
      edit.kind === 'removeOptionFromCell' ||
      edit.kind === 'addDropdownOption' ||
      edit.kind === 'setListLineChecked') &&
    isCellOutOfView(edit.sheetId, edit.cell.r, edit.cell.c)
  );
}
export function guardEditsAgainstRowsOutOfView(
  state: PageState,
  transition: PageTransition,
  reads: WorkbookReads,
  isRefusedQuietly: boolean,
): PageTransition {
  if (transition.state.rowsOutOfViewByOwnFilters.size === 0) return transition;
  let [edit] = transition.effects.flatMap(
    (effect) =>
      effect.kind === 'queueEdit' && effect.ifQueued.reachesRowsOutOfView !== true
        ? editsOfQueued(effect).flatMap((queuedEdit) => actOfEditOutOfView(queuedEdit, transition.state, reads) ?? [])
        : [],
  );
  if (edit === undefined) return transition;
  return isRefusedQuietly
    ? {
        ...noticeRowsOutOfViewInTheWay(transition.state, edit),
        effects: transition.effects.filter(({ kind }) => kind !== 'queueEdit'),
      }
    : noticeRowsOutOfViewInTheWay(
        {
          ...state,
          dragging: null,
          menu: null,
        },
        edit,
      );
}

/** The lines of `axis` the ranges selected take, apart from those of other kinds dropped; null with one range, or when they take every line or too many runs. */
export function linesOutOfViewIn(state: PageState, reads: ReadsWithTextMeasurer, axis: LinesAxisName, menu: MenuPointedAt): LineSpan[] | null {
  if (!hasOtherRanges(state)) return null;
  let layout = layoutOfView(state, reads),
    areas = rangesOfOtherKindsDropped(allRangesOf(state), reads, axis, menu).flatMap((range) => selectedArea(range, reads) ?? []),
    spans = mergedIndexSpans(
      areas.map((area) =>
        axis === 'rows'
          ? {
              firstIndex: area.topRowIndex,
              count: area.rowCount,
            }
          : {
              firstIndex: area.leftColumnIndex,
              count: area.columnCount,
            },
      ),
    );
  return spans[0]?.count === (axis === 'rows' ? layout.rowCount : layout.columnCount) || spans.length > reads.limits.mostEditsInAStep ? null : spans;
}

/** How many of those lines are in view; null when there are none such, or they are every row. */
export function countOfLinesOutOfView(state: PageState, reads: ReadsWithTextMeasurer, axis: LinesAxisName, menu: MenuPointedAt): number | null {
  let countInView = ({ firstIndex, count }: LineSpan): number =>
      axis === 'rows'
        ? shownRowCountIn(state, reads, {
            topRowIndex: firstIndex,
            rowCount: count,
          })
        : count,
    count = linesOutOfViewIn(state, reads, axis, menu)?.reduce((total, span) => total + countInView(span), 0),
    { rowCount } = layoutOfView(state, reads),
    isEveryRow =
      axis === 'rows' &&
      count ===
        countInView({
          firstIndex: 0,
          count: rowCount,
        });
  return count === void 0 || isEveryRow ? null : count;
}

/** Deletes the lines of several ranges, past those out of view between them, with an offer to undo; null when it is not such a delete. */
export function confirmDeleteOfHiddenLines(
  state: PageState,
  { reads, isPolishOn }: Pick<PageContext, 'reads' | 'isPolishOn'>,
  change: SheetChange,
  menu: MenuPointedAt,
): PageTransition | null {
  if (!isPolishOn || (change !== 'deleteRows' && change !== 'deleteColumns')) return null;
  let axis: LinesAxisName = change === 'deleteRows' ? 'rows' : 'columns',
    spans = linesOutOfViewIn(state, reads, axis, menu),
    countInView = countOfLinesOutOfView(state, reads, axis, menu),
    area = selectedArea(state, reads);
  if (spans === null || countInView === null || area === null) return null;
  let { sheetId } = state,
    ifQueued: IfQueued = {
      ...IF_QUEUED_DEFAULTS,
      select: null,
      done: null,
    };
  if (axis === 'rows') {
    let [firstRun, ...otherRuns] = spans.flatMap((span) => shownRowRunsOfSpan(state, reads, sheetId, span) ?? []);
    if (firstRun === void 0) return withNoEffects(state);
    let labelEnds = rowLabelEnds(area, ownRowOrderOfSheet(reads, sheetId));
    return queueEdit(
      state,
      {
        kind: 'deleteRows',
        sheetId,
        rows: [firstRun, ...otherRuns],
      },
      {
        ...ifQueued,
        undoOffer: {
          kind: 'rowsDeleted',
          ...labelEnds,
          countInView,
          isSaved: !1,
        },
      },
    );
  }
  let edits = spans.flatMap(({ firstIndex, count }): Edit | Edit[] => {
      let firstCell = reads.cellIdAt(sheetId, 0, firstIndex),
        lastCell = reads.cellIdAt(sheetId, 0, firstIndex + count - 1);
      return firstCell === null || lastCell === null
        ? []
        : {
            kind: 'deleteColumns',
            sheetId,
            oneColumn: firstCell.columnId,
            otherColumn: lastCell.columnId,
          };
    }),
    undoOffer: LinesDeletedOffer = {
      kind: 'columnsDeleted',
      ...columnLabelEnds(area),
      countInView,
      isSaved: !1,
    };
  return queueEdits(
    state,
    edits,
    {
      ...ifQueued,
      undoOffer,
    },
    {
      isEachPointedAt: !0,
    },
  );
}

/** Whether a move of rows takes rows out of view along, or lands them across a table's header or footer rows the page filters. */
export function doesMoveTouchHiddenRows(edit: Extract<Edit, { kind: 'moveRows' }>, state: PageState, reads: WorkbookReads): boolean {
  let { sheetId } = edit,
    rows = reads.linesOf(sheetId)?.rows,
    spansMoved = mergedSpans(edit.rows.flatMap((run) => rows?.stretchesOf(run) ?? [])),
    [firstSpan, lastSpan] = [spansMoved[0], spansMoved.at(-1)],
    afterIndex = edit.afterRow === null ? -1 : reads.rowIndexOf(sheetId, edit.afterRow);
  if (firstSpan === void 0 || lastSpan === void 0 || afterIndex === null) return !1;
  let [first, last] = [firstSpan.firstIndex, lastSpan.firstIndex + lastSpan.count - 1],
    hidden = rowsHiddenByOwnFilters(state, reads, sheetId),
    hidesSome = (...indexes: number[]): boolean => clipIndexRuns(hidden, spanOfIndexes(indexes)).length > 0,
    takesHidden = hidesSome(first, last);
  if (!hidesSome(Math.min(first, afterIndex + 1), Math.max(last, afterIndex))) return !1;
  let isMovedAcross = (ends: { firstRow: RowId; lastRow: RowId } | null): boolean => {
    let indexes = (ends === null ? [] : [ends.firstRow, ends.lastRow]).flatMap((rowId) => reads.rowIndexOf(sheetId, rowId) ?? []);
    return indexes.length > 0 && Math.min(...indexes) <= last && first <= Math.max(...indexes);
  };
  return ownFiltersOfSheet(state, sheetId).some(({ table, liveCellTable }) => {
    let [isAcrossHeader, isAcrossFooter] = [isMovedAcross(table.header), isMovedAcross(liveCellTable!.footerRows)];
    return takesHidden ? isAcrossHeader || isAcrossFooter : isAcrossHeader !== isAcrossFooter;
  });
}

/** The act an edit is refused as, should it touch rows out of view. */
export function actOfEditOutOfView(edit: Edit, state: PageState, reads: WorkbookReads): ActStoppedByHiddenRows | null {
  if (editTouchesRowsOutOfView(edit, state, reads)) return actOfEdit(edit);
  return edit.kind === 'moveRows' && doesMoveTouchHiddenRows(edit, state, reads) ? 'moveRows' : null;
}
export const noticeRowsOutOfViewInTheWay = (state: PageState, act: ActStoppedByHiddenRows): PageTransition =>
  withNoEffects({
    ...state,
    lastDone: null,
    notice: {
      kind: 'rowsOutOfViewInTheWay',
      act,
    },
  });
export const refuseIfRowsOutOfViewInTheWay = (state: PageState, reads: WorkbookReads, act: ActStoppedByHiddenRows): PageTransition | null =>
  isOwnSortInTheWay(state, reads, act)
    ? withNoEffects({
        ...state,
        lastDone: null,
        notice: {
          kind: 'ownSortInTheWay',
          act,
        },
      })
    : allRangesOf(state).some((range) => {
          let area = selectedArea(range, reads);
          return area !== null && !isSelectionOneCell(range, reads) && filteredRowRunsIn(state, reads, area).length > 0;
        })
      ? noticeRowsOutOfViewInTheWay(state, act)
      : null;
export const ACT_OF_EDIT_KIND: Partial<Record<EditKind, ActStoppedByHiddenRows>> = {
  mergeCells: 'mergeCells',
  fillCells: 'fill',
  moveCells: 'moveCells',
  moveRows: 'moveRows',
  pasteRowsOfTexts: 'paste',
  pasteCopiedCells: 'paste',
  pasteValuesOfCopiedCells: 'paste',
  pasteCellsOfAnotherProgram: 'paste',
};
export const actOfEdit = ({ kind }: Pick<Edit, 'kind'>): ActStoppedByHiddenRows =>
 ACT_OF_EDIT_KIND[kind] ?? 'otherEdit';
