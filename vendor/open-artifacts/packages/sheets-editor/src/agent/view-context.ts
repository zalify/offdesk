import { hasOtherRanges, areasOfAllRanges } from '../selection/several-ranges.ts';
import { selectedArea, activeAnchorCell, areaOfPosition, isSameCell } from '../selection/model.ts';
import { hasFilteredRowsIn, shownPiecesOfArea } from '../tables/filtered-rows.ts';
import { ownRowOrderOfSheet, wholeRowSpanIn } from '../model/line-ids.ts';
import { wholeAreaToA1AsStored, columnLetters, rowRunsOfAreas } from '../model/a1-references.ts';
import { areaToA1AsStored } from '../formulas/from-words/where.ts';
import { selectedPlacedViewId } from '../charts/placed-views.ts';
import { wordsLeftSelectedInCell } from '../state/drag-events.ts';
import { ownFiltersOfSheet } from '../tables/own-filters.ts';
import type {
  OwnSortToldToAgent,
  PageState,
  PiecesSelectedForAgent,
  SelectedToldToAgent,
  SelectionForAgent,
  TableSelectedForAgent,
} from '../state/initial-state.ts';
import type { PageContext } from '../state/event-reducer.ts';
import type { PageTransition } from '../state/transitions.ts';
/** What telling the agent the selection reads: the workbook, and the revision held. */
export type SelectionContext = Pick<PageContext, 'reads' | 'revisionHeld'>;
export function selectionForAgent(state: PageState, context: SelectionContext): SelectionForAgent | null {
  const { reads, revisionHeld } = context;
  if (revisionHeld === null || !canTellAgentSelection(state, context) || hasOtherRanges(state)) return null;
  let { sheetId } = state.activeCell;
  if (reads.connectedTableIn(sheetId) !== null) return null;
  let sheetIndex = reads.listSheets().findIndex((sheet) => sheet.sheetId === sheetId);
  let selected = selectedArea(state, reads);
  let entryPosition = reads.positionOfCell(activeAnchorCell(state, reads));
  if (sheetIndex < 0 || selected === null || entryPosition === null) return null;
  if (hasFilteredRowsIn(state, reads, selected)) return null;
  let ownRowOrder = ownRowOrderOfSheet(reads, sheetId);
  let range = wholeAreaToA1AsStored(selected, ownRowOrder);
  if (range === null) return null;
  return {
    sheetNumber: sheetIndex + 1,
    range,
    activeCell: areaToA1AsStored(areaOfPosition(entryPosition), ownRowOrder),
    revision: revisionHeld,
  };
}
export function ownSortOfViewForAgent(
  state: PageState,
  { reads }: Pick<SelectionContext, 'reads'> = {} as Pick<SelectionContext, 'reads'>,
): OwnSortToldToAgent | null {
  let { sheetId } = state;
  if (!state.ownRowOrders.has(sheetId) || reads.connectedTableIn(sheetId) !== null) return null;
  let by = (ownFiltersOfSheet(state, sheetId).find((filter) => filter.sort !== null)?.sort?.by ?? []).flatMap(({ c: columnId, direction }) => {
    let index = reads.columnIndexOf(sheetId, columnId);
    return index === null ? [] : [`${columnLetters(index)} ${direction}`];
  });
  return {
    sheetNumber: reads.listSheets().findIndex((sheet) => sheet.sheetId === sheetId) + 1,
    by: by.slice(0, MAX_SORT_KEYS_TOLD_TO_AGENT).join(', '),
  };
}
export function withSelectionToldToAgent(
  previousState: PageState,
  { state, effects }: PageTransition,
  context: SelectionContext & Pick<PageContext, 'isPolishOn'>,
): PageTransition {
  let { selectedToldToAgent: told } = state;
  if (
    told !== null &&
    isSameCell(state.activeCell, previousState.activeCell) &&
    isSameCell(state.selectionCorner, previousState.selectionCorner) &&
    state.rangeWalked === previousState.rangeWalked &&
    state.otherRanges === previousState.otherRanges &&
    state.placementSelected === previousState.placementSelected &&
    state.rowsOutOfViewByOwnFilters === previousState.rowsOutOfViewByOwnFilters &&
    state.ownFilters === previousState.ownFilters &&
    state.ownRowOrders === previousState.ownRowOrders &&
    state.entriesUnanswered === previousState.entriesUnanswered &&
    state.workbookChangeCount === previousState.workbookChangeCount &&
    state.wordsLeftSelected === previousState.wordsLeftSelected &&
    state.mode.kind === previousState.mode.kind &&
    ((told.byAddress ?? told.inTable ?? told.inPieces)?.revision ?? null) === context.revisionHeld
  )
    return {
      state,
      effects,
    };
  let byAddress = selectionForAgent(state, context);
  let chartId = context.revisionHeld === null ? null : selectedPlacedViewId(state, context.reads);
  let ownSort = ownSortOfViewForAgent(state, context);
  let inTable = connectedTableSelectionForAgent(state, context);
  let inPieces = byAddress === null && context.isPolishOn ? sheetSelectionForAgent(state, context) : null;
  let words =
    (byAddress ?? inPieces) !== null && state.mode.kind === 'navigating'
      ? wordsLeftSelectedInCell(state, context.reads)
      : null;
  if (
    told !== null &&
    told.chartId === chartId &&
    told.ownSort?.sheetNumber === ownSort?.sheetNumber &&
    told.ownSort?.by === ownSort?.by &&
    told.byAddress?.sheetNumber === byAddress?.sheetNumber &&
    told.byAddress?.range === byAddress?.range &&
    told.byAddress?.activeCell === byAddress?.activeCell &&
    told.byAddress?.revision === byAddress?.revision &&
    JSON.stringify(told.inTable ?? null) === JSON.stringify(inTable) &&
    told.inPieces?.sheetNumber === inPieces?.sheetNumber &&
    told.inPieces?.ranges === inPieces?.ranges &&
    told.inPieces?.activeCell === inPieces?.activeCell &&
    told.inPieces?.revision === inPieces?.revision &&
    told.words?.start === words?.start &&
    told.words?.end === words?.end
  )
    return {
      state,
      effects,
    };
  let selected: SelectedToldToAgent = {
    byAddress,
    chartId,
    ownSort,
    ...(inTable !== null && {
      inTable,
    }),
    ...(inPieces !== null && {
      inPieces,
    }),
    ...(words !== null && {
      words,
    }),
  };
  return {
    state: {
      ...state,
      selectedToldToAgent: selected,
    },
    effects: [
      ...effects,
      {
        kind: 'tellAgentWhatIsSelected',
        selected,
      },
    ],
  };
}

/** The selection inside a connected table as the agent is told it: its columns and records, by number from 1. */
export function connectedTableSelectionForAgent(state: PageState, context: SelectionContext): TableSelectedForAgent | null {
  let { reads, revisionHeld } = context,
    { sheetId } = state.activeCell,
    area = reads.connectedTableIn(sheetId) === null ? null : selectedArea(state, reads);
  if (revisionHeld === null || area === null || !canTellAgentSelection(state, context)) return null;
  if (hasOtherRanges(state) || hasFilteredRowsIn(state, reads, area)) return null;
  // The first row holds the names of the columns, so records are numbered from the second.
  let { topRowIndex, rowCount, leftColumnIndex, columnCount } = area,
    rows = wholeRowSpanIn('stored', ownRowOrderOfSheet(reads, sheetId), {
      firstIndex: topRowIndex,
      count: rowCount,
    }),
    lastRecordNumber = rows === null ? 0 : rows.firstIndex + rows.count - 1;
  if (rows === null || lastRecordNumber === 0) return null;
  return {
    sheetNumber: reads.listSheets().findIndex((sheet) => sheet.sheetId === sheetId) + 1,
    revision: revisionHeld,
    firstColumnNumber: leftColumnIndex + 1,
    lastColumnNumber: leftColumnIndex + columnCount,
    firstRecordNumber: Math.max(1, rows.firstIndex),
    lastRecordNumber,
  };
}

/** A selection of several ranges as the agent is told it: the rows shown of each, and the active cell. */
export function sheetSelectionForAgent(state: PageState, context: SelectionContext): PiecesSelectedForAgent | null {
  let { reads, revisionHeld } = context;
  if (revisionHeld === null || !canTellAgentSelection(state, context)) return null;
  let { sheetId } = state.activeCell;
  if (reads.connectedTableIn(sheetId) !== null) return null;
  let sheetIndex = reads.listSheets().findIndex((sheet) => sheet.sheetId === sheetId),
    entryPosition = reads.positionOfCell(activeAnchorCell(state, reads));
  if (sheetIndex < 0 || entryPosition === null) return null;
  let ownRowOrder = ownRowOrderOfSheet(reads, sheetId),
    pieces = areasOfAllRanges(state, reads).flatMap((area) =>
      shownPiecesOfArea(
        {
          ...state,
          sheetId,
        },
        reads,
        area,
      ),
    ),
    ranges = rowRunsOfAreas(pieces, ownRowOrder, VIEW_CONTEXT_SETTLE_MS).join(', ');
  if (ranges === '' || ranges.length > VIEW_CONTEXT_WAIT_MS) return null;
  return {
    sheetNumber: sheetIndex + 1,
    ranges,
    activeCell: areaToA1AsStored(areaOfPosition(entryPosition), ownRowOrder),
    revision: revisionHeld,
  };
}
export const VIEW_ID_PATTERN = /^viw_[a-z0-9]{8,16}\.\d{1,10}$/;
export const isViewId = (viewId: string): boolean => VIEW_ID_PATTERN.test(viewId);
export const canTellAgentSelection = (
  { entriesUnanswered }: Pick<PageState, 'entriesUnanswered'>,
  { revisionHeld }: Pick<PageContext, 'revisionHeld'>,
): boolean =>
  revisionHeld !== null && entriesUnanswered.length === 0;
export const MAX_SORT_KEYS_TOLD_TO_AGENT = 20;

/** Not a wait: the longest list of ranges, in characters, that a selection of several is told to the agent with. */
export const VIEW_CONTEXT_WAIT_MS = 1000;
/** Not a time: the most pieces a selection of several ranges is told to the agent in. */
export const VIEW_CONTEXT_SETTLE_MS = 250;
