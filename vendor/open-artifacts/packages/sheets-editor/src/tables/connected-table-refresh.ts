import type { FormulaColumnAct } from './records-view.tsx';
import { withNoEffects } from '../state/transitions.ts';
import type { PageTransition } from '../state/transitions.ts';
import { isTooBusyForNotice, withRefreshOfSheet, refreshOfTableIn, sheetWithRefusedRefresh, isAnyTableRefreshAsked, refusedRefreshNear, withoutRefreshOfSheet } from '../export/xlsx-saved-notice.ts';
import { closeDropdownList } from '../chips/dropdowns.ts';
import type { PageState } from '../state/initial-state.ts';
import type { CallOfAConnectedTable, WorkbookReads } from '../model/workbook.ts';
import type { ColumnId, SheetId } from '@openartifactsai/sheets-core';
import type { TableRefreshAnswer, TableRefreshRefusal } from './connected-table-host.ts';
import { isConnectedFormulaCell, isConnectedColumnHeading, removeConnectedFormulaColumn } from '../editor/connected-formula-edit.ts';
import { isFormulaText } from '../chips/dropdown-pane-edits.ts';
import { startEntryEditing, editTextOfCell } from '../editor/start-entry.ts';
import { recordsOfConnectedTable, type ViewOfRecords } from './sort.ts';
import { moveActiveCellTo } from '../selection/model.ts';
import { interactiveInputsOfSheet } from '../formulas/fix/answer-checks.ts';
import { showSheet } from '../state/sheet-tabs.ts';
import { PENDING_FORMULA_COLUMN_ID } from './formula-column-preview.ts';
import type { ReadsWithTextMeasurer } from '../state/controller.ts';
import type { PageContext } from '../state/event-reducer.ts';

/** The call of a connected table to refresh, with its digest. */
export interface CallToRefresh {
  call: CallOfAConnectedTable;
  callDigest: string;
}
/** Who asked for a refresh: the Refresh / Load data press, the Run press of the confirm dialog, or the agent. */
export type RefreshAskedBy = 'pressOfRefresh' | 'pressOfRun' | 'agent';
/** A refresh under way, or the last one that was refused, of one sheet's table. */
export type RefreshOfTable =
  | { kind: 'asked'; sheetId: SheetId; askId: number; shown: CallToRefresh; askedBy: RefreshAskedBy; snapshotIdBefore: string | null }
  | { kind: 'refused'; sheetId: SheetId; snapshotIdBefore: string | null; refusal: TableRefreshRefusal; callDigest: string | null };
/** A call that waits for the person to confirm it runs with their access. */
export interface CallToConfirm extends CallToRefresh {
  sheetId: SheetId;
  isMarkedReadOnly: boolean;
  isAskedByAgent: boolean;
  snapshotIdBefore: string | null;
  nth: number;
}
/** Tables of a sheet loaded one after another: the sheet they are loaded from, the one under way, and the ones left. */
export interface LoadOfTables {
  from: SheetId;
  now: SheetId;
  left: SheetId[];
}
/** A refresh the agent asked for, once the workbook holds `revision`; `snapshotIdAsAsked` is the table's snapshot then. */
export interface RefreshAskedByAgent {
  sheetId: SheetId;
  revision: number;
  snapshotIdAsAsked?: string | null;
}
/** Columns of a connected table, from the left one. */
export interface ColumnsOfTable {
  leftColumnIndex: number;
  columnCount: number;
}
/** The answer of a refresh, for the refresh asked as `askId`. */
export interface TableRefreshAnswered {
  askId: number;
  answer: TableRefreshAnswer;
}
/** The answer to the dialog that confirms a call: whether to run it. */
export interface CallConfirmAnswered {
  nth?: number;
  isToRun?: boolean;
}
/** What the reducers know of the workbook when an agent's refresh comes due. */
type ReadsHeld = Pick<PageContext, 'reads' | 'revisionHeld'>;

export function askToRefreshConnectedTable(
  state: PageState,
  reads: WorkbookReads,
  sheetId: SheetId,
  shown: CallToRefresh,
  askedBy: RefreshAskedBy,
): PageTransition {
  let askId = state.refreshAskCount + 1;
  let snapshotIdBefore = connectedTableSnapshotId(reads, sheetId);
  return {
    state: withRefreshOfSheet(
      {
        ...state,
        refreshAskCount: askId,
      },
      {
        kind: 'asked',
        sheetId,
        askId,
        shown,
        askedBy,
        snapshotIdBefore,
      },
    ),
    effects: [
      {
        kind: 'refreshConnectedTable',
        askId,
        asked: {
          ...shown,
          sheetId,
          viewerId: state.viewerId,
          askedBy,
        },
      },
    ],
  };
}
export function connectedTableCallConfirmed(
  state: PageState,
  reads: WorkbookReads,
  { nth, isToRun }: CallConfirmAnswered = {},
): PageTransition {
  let toConfirm = state.callToConfirm;
  if (toConfirm?.nth !== nth) return withNoEffects(state);
  let { sheetId, call, callDigest } = toConfirm!;
  let withoutCall = {
    ...state,
    callToConfirm: null,
  };
  return isToRun
    ? askToRefreshConnectedTable(
        withoutCall,
        reads,
        sheetId,
        {
          call,
          callDigest,
        },
        'pressOfRun',
      )
    : withNoEffects(withoutCall);
}
export function connectedTableColumnsName(
  reads: WorkbookReads,
  sheetId: SheetId,
  { leftColumnIndex, columnCount }: ColumnsOfTable = {} as ColumnsOfTable,
): string | null {
  let columns = reads.connectedTableIn(sheetId)?.columns;
  if (columns === void 0) return null;
  let [firstName = '', lastName = ''] = [leftColumnIndex, leftColumnIndex + columnCount - 1].map((index) => columns[index]?.column.name);
  return columnCount === 1 ? firstName : `${firstName}:${lastName}`;
}
/** An edit started in a connected table goes on only in its formula cells; typing over a formula cell's value starts from its formula. */
export function guardConnectedTableEditing(before: PageState, after: PageTransition, reads: ReadsWithTextMeasurer): PageTransition {
  let { state } = after;
  let { mode, activeCell } = state;
  if (!(mode.kind === 'editing' && before.mode.kind !== 'editing') || reads.connectedTableIn(state.sheetId) === null) return after;
  if (!isConnectedFormulaCell(reads, activeCell))
    return withNoEffects({
      ...refuseConnectedTableEdit(before),
      heldUntilAnswered: state.heldUntilAnswered === null ? null : before.heldUntilAnswered,
    });
  return mode.typingIn === 'cell' && !isConnectedColumnHeading(reads, activeCell) && !isFormulaText(mode.text)
    ? withNoEffects(startEntryEditing(before, reads, mode.textAtStart, 'cell'))
    : after;
}
/** Starts editing the cell of a column on a line of the records, when it is a formula cell. */
export function editRecordColumnAt(state: PageState, reads: ReadsWithTextMeasurer, columnId: ColumnId, line: number): PageState {
  let records = recordsOfConnectedTable(state, reads);
  let columnIndex = records?.columns.findIndex((column) => column.columnId === columnId) ?? -1;
  let cellId = records !== null && columnIndex >= 0 && line <= records.recordCount ? records.cellAt(line, columnIndex) : null;
  if (cellId === null || !isConnectedFormulaCell(reads, cellId)) return state;
  return startEntryEditing(moveActiveCellTo(state, reads, cellId), reads, editTextOfCell(reads, cellId), 'cell');
}

/** Refreshes the first of these sheets' tables that has no rows or was refused, and keeps the rest to load after it. */
export function refreshNextTable(state: PageState, reads: WorkbookReads, sheetIds: readonly SheetId[]): PageTransition {
  let [next, ...left] = sheetIds.filter(
      (sheetId) =>
        (doesTableNeedRows(reads, sheetId) || refreshOfTableIn(state, sheetId)?.kind === 'refused') &&
        connectedTableCallDigest(reads, sheetId) !== null,
    ),
    { call = null, callDigest = null } = (next === void 0 ? null : reads.connectedTableIn(next)) ?? {};
  if (next === void 0 || call === null || callDigest === null) return withNoEffects(state);
  let loading = {
    ...state,
    loadOfTables: {
      from: state.sheetId,
      now: next,
      left,
    },
  };
  return askToRefreshConnectedTable(
    loading,
    reads,
    next,
    {
      call,
      callDigest,
    },
    'pressOfRefresh',
  );
}

/** Goes on to the next table to load once the one under way is done. */
export function continueLoadOfTables(state: PageState, reads: WorkbookReads): PageTransition {
  let load = state.loadOfTables;
  return load === null || isTableRefreshUnderWay(state, load.now) ? withNoEffects(state) : refreshNextTable(state, reads, load.left);
}

/** Refresh / Load data: loads the tables a sheet's inputs read, the refused one first, or refreshes the sheet's own table. */
export function loadTablesOfSheet(state: PageState, reads: WorkbookReads): PageTransition {
  let { tables }: { tables: SheetId[] } = interactiveInputsOfSheet(reads, state.sheetId);
  if (tables.length > 0) {
    if (state.loadOfTables !== null) return withNoEffects(state);
    let refused = sheetWithRefusedRefresh(state, tables),
      refusedFirst = [...tables.filter((sheetId) => sheetId === refused), ...tables.filter((sheetId) => sheetId !== refused)],
      isNotAsked = (sheetId: SheetId) => refreshOfTableIn(state, sheetId)?.kind !== 'asked';
    return refreshNextTable(state, reads, refusedFirst.filter(isNotAsked));
  }
  let { call = null, callDigest = null } = reads.connectedTableIn(state.sheetId) ?? {};
  return refreshOfTableIn(state, state.sheetId)?.kind === 'asked' || call === null || callDigest === null
    ? withNoEffects(state)
    : askToRefreshConnectedTable(
        state,
        reads,
        state.sheetId,
        {
          call,
          callDigest,
        },
        'pressOfRefresh',
      );
}

/** Whether the side pane open shows something drawn from tables, which a refresh would change under it. */
export function doesSidePaneHoldTables({ sidePane }: Pick<PageState, 'sidePane'>): boolean {
  switch (sidePane?.kind) {
    case 'dropdown':
    case 'conditionalFormats':
    case 'sort':
    case 'pivotTable':
      return true;
    case 'namedRanges':
    case 'versionHistory':
    case 'changedCells':
    case 'sourceOfTable':
    case void 0:
      return false;
  }
}

/** Starts the first refresh the agent asked for, once the workbook holds it and nothing else is in the way. */
export function refreshTableAskedByAgent(state: PageState, { reads, revisionHeld }: ReadsHeld, canChange: boolean): PageTransition {
  let [asked] = state.refreshesAskedByAgent;
  if (
    asked === void 0 ||
    (revisionHeld ?? -1) < asked.revision ||
    !canChange ||
    isAnyTableRefreshAsked(state) ||
    refusedRefreshNear(state, reads) !== void 0 ||
    isTooBusyForTableRefresh(state)
  )
    return withNoEffects(state);
  let { call = null, callDigest = null } = reads.connectedTableIn(asked.sheetId) ?? {};
  return call === null || callDigest === null
    ? withNoEffects(withoutRefreshAskedForSheet(state, asked.sheetId))
    : askToRefreshConnectedTable(
        state,
        reads,
        asked.sheetId,
        {
          call,
          callDigest,
        },
        'agent',
      );
}

/** Takes the answer of a refresh: drops it when done, keeps a refusal, or asks to confirm the call where it can be asked. */
export function takeTableRefreshAnswer(
  state: PageState,
  reads: ReadsWithTextMeasurer,
  { askId, answer }: TableRefreshAnswered,
  canConfirm: boolean,
): PageState {
  let refresh = state.refreshesOfTables.find((refreshOfTable) => refreshOfTable.kind === 'asked' && refreshOfTable.askId === askId);
  if (refresh?.kind !== 'asked') return state;
  let { sheetId, shown, askedBy, snapshotIdBefore } = refresh,
    isCallTheSame = connectedTableCallDigest(reads, sheetId) === shown.callDigest,
    withoutAgentsAsk = isCallTheSame ? withoutRefreshAskedForSheet(state, sheetId) : state;
  switch (answer.kind) {
    case 'refreshed':
      return withoutRefreshOfSheet(withoutAgentsAsk, sheetId);
    case 'refused':
      return withRefreshOfSheet(withoutAgentsAsk, {
        kind: 'refused',
        sheetId,
        snapshotIdBefore,
        refusal: answer,
        callDigest: connectedTableCallDigest(reads, sheetId),
      });
    case 'toBeConfirmed': {
      let isAskedByAgent = askedBy === 'agent',
        isOfLoad = !isAskedByAgent && state.loadOfTables?.now === sheetId;
      if (
        !(
          canConfirm &&
          (isAskedByAgent
            ? isCallTheSame && !isTooBusyForTableRefresh(state)
            : (isOfLoad || sheetId === state.sheetId) && !isTooBusyForNotice(state))
        )
      )
        return withoutRefreshOfSheet(state, sheetId);
      let { isMarkedReadOnly } = answer,
        withoutRefresh = withoutRefreshOfSheet(withoutAgentsAsk, sheetId);
      return {
        ...(isOfLoad ? withoutRefresh : showSheet(withoutRefresh, reads, sheetId)),
        callToConfirm: {
          ...shown,
          sheetId,
          isMarkedReadOnly,
          isAskedByAgent,
          snapshotIdBefore,
          nth: askId,
        },
      };
    }
  }
}

/** Drops the refusal of a refresh on this sheet or the tables it reads, once the person has seen it. */
export function clearRefusedRefreshNear(state: PageState, reads: WorkbookReads): PageState {
  let refused = refusedRefreshNear(state, reads);
  return refused === void 0 ? state : withoutRefreshOfSheet(state, refused);
}

/** Drops refusals whose table has since changed its call or its rows. */
export function dropStaleRefusedRefreshes(state: PageState, reads: WorkbookReads): PageState {
  let isKept = (refresh: RefreshOfTable) =>
    refresh.kind !== 'refused' ||
    (connectedTableCallDigest(reads, refresh.sheetId) === refresh.callDigest &&
      connectedTableSnapshotId(reads, refresh.sheetId) === refresh.snapshotIdBefore);
  return state.refreshesOfTables.every(isKept)
    ? state
    : {
        ...state,
        refreshesOfTables: state.refreshesOfTables.filter(isKept),
      };
}

/** Drops the agent's asks, and the confirm dialog of one, once the table's rows have changed since it asked. */
export function confirmCallsOfRefreshes(state: PageState, { reads, revisionHeld }: ReadsHeld): PageState {
  let { callToConfirm, refreshesAskedByAgent } = state,
    isConfirmStale = callToConfirm?.isAskedByAgent === true && connectedTableSnapshotId(reads, callToConfirm.sheetId) !== callToConfirm.snapshotIdBefore,
    asksKept = refreshesAskedByAgent.flatMap((asked) => {
      if ((revisionHeld ?? -1) < asked.revision) return [asked];
      let snapshotId = connectedTableSnapshotId(reads, asked.sheetId);
      if (asked.snapshotIdAsAsked === void 0)
        return [
          {
            ...asked,
            snapshotIdAsAsked: snapshotId,
          },
        ];
      return asked.snapshotIdAsAsked === snapshotId ? [asked] : [];
    }),
    areAsksTheSame = asksKept.length === refreshesAskedByAgent.length && asksKept.every((asked, index) => asked === refreshesAskedByAgent[index]);
  return !isConfirmStale && areAsksTheSame
    ? state
    : {
        ...state,
        callToConfirm: isConfirmStale ? null : callToConfirm,
        refreshesAskedByAgent: asksKept,
      };
}
export const connectedTableSnapshotId = (reads: WorkbookReads, sheetId: SheetId): string | null => reads.connectedTableIn(sheetId)?.snapshot?.snapshotId ?? null;
export const connectedTableCallDigest = (reads: WorkbookReads, sheetId: SheetId): string | null => reads.connectedTableIn(sheetId)?.callDigest ?? null;

export const doesTableNeedRows = (reads: WorkbookReads, sheetId: SheetId): boolean => {
  let rowsKind = reads.connectedTableIn(sheetId)?.rows.kind;
  return rowsKind === 'notFetched' || rowsKind === 'notKept';
};
export const isTableRefreshUnderWay = (state: PageState, sheetId: SheetId): boolean =>
  refreshOfTableIn(state, sheetId)?.kind === 'asked' || state.callToConfirm?.sheetId === sheetId;
export const dropLoadOfTablesElsewhere = (state: PageState): PageState =>
  state.loadOfTables === null || (state.loadOfTables.from === state.sheetId && isTableRefreshUnderWay(state, state.loadOfTables.now))
    ? state
    : {
        ...state,
        loadOfTables: null,
      };
export const withoutRefreshAskedForSheet = (state: PageState, sheetId: SheetId): PageState => ({
  ...state,
  refreshesAskedByAgent: state.refreshesAskedByAgent.filter((asked) => asked.sheetId !== sheetId),
});
export const withRefreshAskedForSheet = (state: PageState, { sheetId, revision }: Pick<RefreshAskedByAgent, 'sheetId' | 'revision'>): PageState => ({
  ...state,
  refreshesAskedByAgent: [
    ...withoutRefreshAskedForSheet(state, sheetId).refreshesAskedByAgent,
    {
      sheetId,
      revision,
    },
  ],
});
export const isTooBusyForTableRefresh = (state: PageState): boolean =>
  isTooBusyForNotice(state) ||
  doesSidePaneHoldTables(state) ||
  state.loadOfTables !== null ||
  state.find !== null ||
  state.followed !== null ||
  state.ownFilterList !== null ||
  state.contextBarMenu !== null ||
  state.caretAtEnd !== null;
export const withSourceOfTableToggled = (state: PageState): PageState =>
  state.sidePane?.kind === 'sourceOfTable'
    ? { ...state, sidePane: null }
    : {
        ...closeDropdownList(state),
        menu: null,
        sidePane: { kind: 'sourceOfTable' },
        timesSidePaneAsked: state.timesSidePaneAsked + 1,
      };
export const withoutSourceOfTablePaneIfNoCall = (state: PageState, reads: WorkbookReads): PageState =>
  state.sidePane?.kind === 'sourceOfTable' && (reads.connectedTableIn(state.sheetId)?.call ?? null) === null ? { ...state, sidePane: null } : state;
export const refuseConnectedTableEdit = (state: PageState): PageState => ({
  ...state,
  notice:
    state.notice?.kind === 'entriesNotKept'
      ? state.notice
      : {
          kind: 'editRefused',
          why: 'sheetIsAConnectedTable',
          asked: 'otherEdit',
        },
});
/** The line of the record the active cell is in, from 1; 1 when it is in none. */
export const activeRecordLineOfTable = (state: ViewOfRecords & Pick<PageState, 'activeCell'>, reads: ReadsWithTextMeasurer): number =>
  Math.max(1, recordsOfConnectedTable(state, reads)?.lineOf(state.activeCell) ?? 1);
/** Starts typing in the column waiting to be added, on the active record's line. */
export const editPendingFormulaColumn = (state: PageState, reads: ReadsWithTextMeasurer): PageState =>
  state.columnToAdd === null || state.mode.kind !== 'navigating'
    ? state
    : editRecordColumnAt(state, reads, PENDING_FORMULA_COLUMN_ID, activeRecordLineOfTable(state, reads));
/** Deletes a formula column of the records, or starts editing it (on its heading to rename it). */
export const applyRecordColumnAction = (
  state: PageState,
  reads: ReadsWithTextMeasurer,
  { c, act }: { c: ColumnId; act: FormulaColumnAct },
): PageTransition =>
  act === 'delete'
    ? removeConnectedFormulaColumn(state, reads, c)
    : withNoEffects(editRecordColumnAt(state, reads, c, act === 'rename' ? 0 : activeRecordLineOfTable(state, reads)));
