import { hasUnsavedSidePaneTyping } from '../chips/dropdown-pane-edits.ts';
import { isModalOpen } from '../ui/find.ts';
import { isNothingOpenButPane } from '../state/edit-refusals.ts';
import { interactiveInputsOfSheet } from '../formulas/fix/answer-checks.ts';
import type { SheetId } from '@openartifactsai/sheets-core';
import type { PageState, XlsxFileSaved } from '../state/initial-state.ts';
import type { WorkbookReads } from '../model/workbook.ts';
import type { RefreshOfTable } from '../tables/connected-table-refresh.ts';
export function withXlsxFileSaved(state: PageState, saved: XlsxFileSaved): PageState {
  let isToBeToldOf = saved.went === 'sentToGoogleSheets' || saved.notCarriedOver.length > 0;
  return {
    ...state,
    xlsxFileReady: null,
    xlsxFileYetToBeToldOf: isToBeToldOf ? saved : null,
  };
}
export function withXlsxFileToldWhenFree(state: PageState): PageState {
  let { xlsxFileYetToBeToldOf } = state;
  return xlsxFileYetToBeToldOf === null || isTooBusyForNotice(state)
    ? state
    : {
        ...state,
        xlsxFileReady: xlsxFileYetToBeToldOf,
        xlsxFileYetToBeToldOf: null,
      };
}
export const isTooBusyForNotice = (state: PageState): boolean =>
  state.mode.kind === 'editing' ||
  state.dragging !== null ||
  hasUnsavedSidePaneTyping(state) ||
  isModalOpen(state) ||
  !isNothingOpenButPane(state);
export const withXlsxFileToldLater = (state: PageState): PageState =>

  state.xlsxFileReady === null
    ? state
    : {
        ...state,
        xlsxFileReady: null,
        xlsxFileYetToBeToldOf: state.xlsxFileReady,
      };

/** The refreshes of connected tables the page holds. */
type RefreshesHeld = Pick<PageState, 'refreshesOfTables'>;

export const isAnyTableRefreshAsked = ({ refreshesOfTables }: RefreshesHeld): boolean =>
  refreshesOfTables.some(({ kind }) => kind === 'asked');

export const refreshOfTableIn = ({ refreshesOfTables }: RefreshesHeld, sheetId: SheetId): RefreshOfTable | undefined =>
  refreshesOfTables.find((refresh) => refresh.sheetId === sheetId);

/** The first of the sheets whose table was refused a refresh. */
export const sheetWithRefusedRefresh = (state: RefreshesHeld, sheetIds: readonly SheetId[]): SheetId | undefined =>
  sheetIds.find((sheetId) => refreshOfTableIn(state, sheetId)?.kind === 'refused');

/** A refused refresh of the sheet on show, or of a table its interactive view reads. */
export const refusedRefreshNear = (state: RefreshesHeld & Pick<PageState, 'sheetId'>, reads: WorkbookReads): SheetId | undefined =>
  sheetWithRefusedRefresh(state, [state.sheetId, ...interactiveInputsOfSheet(reads, state.sheetId).tables]);

export const withoutRefreshOfSheet = <State extends RefreshesHeld>(state: State, sheetId: SheetId): State => ({
  ...state,
  refreshesOfTables: state.refreshesOfTables.filter((refresh) => refresh.sheetId !== sheetId),
});

/** Holds the refresh of a sheet's table in place of the one held before. */
export const withRefreshOfSheet = <State extends RefreshesHeld>(state: State, refresh: RefreshOfTable): State => ({
  ...state,
  refreshesOfTables: [...withoutRefreshOfSheet(state, refresh.sheetId).refreshesOfTables, refresh],
});
