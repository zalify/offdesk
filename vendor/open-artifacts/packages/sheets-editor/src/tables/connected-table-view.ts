import { cleanTextForAgent } from '../agent/prompt-text.ts';
import { findSheetById } from '../grid/layout.ts';
import { splitSeenAndUnseen } from '../clipboard/paste-that-waits.ts';
import type { PieceOfPastedText } from '../clipboard/paste-that-waits.ts';
import { escapeClipboardCellText } from '../clipboard/text-escaping.ts';
import { isNonNullObject } from '../utils/objects.ts';
import { sqlCodePieces, sqlSafeForCopy } from './sql-code.ts';
import { refreshOfTableIn, sheetWithRefusedRefresh } from '../export/xlsx-saved-notice.ts';
import { interactiveInputsOfSheet } from '../formulas/fix/answer-checks.ts';
import type { PieceOfCode } from './sql-code.ts';
import { doesTableNeedRows } from './connected-table-refresh.ts';
import type { CallToConfirm } from './connected-table-refresh.ts';
import type { ConnectedTableRefusalWhy } from './connected-table-host.ts';
import type { PageState, ReferenceInEntry } from '../state/initial-state.ts';
import type { CallOfAConnectedTable, CellId, ConnectedTableRead, WorkbookReads } from '../model/workbook.ts';
import type { ColumnId, SheetId } from '@openartifactsai/sheets-core';
import type { RecordsOfTable } from './sort.ts';
import type { RecordRowSpan } from './connected-table-messages.ts';

/** How a connected table stands, as its bar says it. */
export type ConnectedTableStands =
  | { kind: 'refreshing' }
  /** Another table's refresh comes first; `table` is that table's sheet name. */
  | { kind: 'waiting'; table: string }
  | { kind: 'refused'; why: ConnectedTableRefusalWhy; toolSaid: string | null }
  | { kind: 'notFetched' }
  | { kind: 'loadingRows' }
  | { kind: 'rowsNotKept' }
  | { kind: 'stale' }
  | { kind: 'current'; rowCount: number; isCutOff: boolean; fetchedAtMs: number };
/** What the bar offers after a refusal: open the connectors, or ask the agent to fix the call. */
export type WayOutOfRefusal = 'openConnectors' | 'askAgent';
export interface ConnectedTableBarShown {
  /** The sheet of the connected table the bar is about: the active sheet's, or a table the active sheet reads from. */
  sheetId: SheetId;
  /** The names of the tables the active sheet reads from, while it holds none itself. */
  tablesAwaited: string[] | null;
  connector: string | null;
  stands: ConnectedTableStands;
  isLoading: boolean;
  isAmiss: boolean;
  hasBeenFetched: boolean;
  /** Whether the table was fetched with no records in it. */
  hasNoRecords: boolean;
  isRefreshUnderWay: boolean;
  isPaneOpen: boolean;
  wayOut: WayOutOfRefusal | null;
}
/** A piece of code as shown: its pieces, and its text to copy. */
export interface CodeShown {
  written: PieceOfCode[];
  toCopy: string;
}
export interface ArgumentShown {
  /** `null` when the arguments are shown as one code. */
  name: { written: PieceOfPastedText[]; said: string | null } | null;
  value: CodeShown;
}
export interface CallShown {
  title: PieceOfPastedText[];
  connector: PieceOfPastedText[];
  requests: { tool: PieceOfPastedText[]; argumentsOfTool: ArgumentShown[] }[];
  transform: CodeShown;
}
export interface CallToConfirmShown {
  nth: number;
  isMarkedReadOnly: boolean;
  isAskedByAgent: boolean;
  call: CallShown;
  hasFollowUp: boolean;
}

export function cleanTextToSay(text: string, maxLength?: number): string | null {
  let cleaned = cleanTextForAgent(text, maxLength)
    .replaceAll(/["\p{Pi}\p{Pf}″‶＂ʺ〝〞〟]/gu, "'")
    .replaceAll(/\p{M}{5,}/gu, '')
    .trim();
  return cleaned === '' ? null : cleaned;
}
export function connectedTableBarOf(state: PageState, reads: WorkbookReads): ConnectedTableBarShown | null {
  let tablesOfSheet = connectedTableOfSheet(state, reads);
  let [sheetId = state.sheetId] = tablesOfSheet;
  let table = reads.connectedTableIn(sheetId);
  if (table === null) return null;
  let readsOtherTables = tablesOfSheet.length > 0;
  let stands = connectedTableStandingOf(state, reads, sheetId, table);
  let isRefreshUnderWay = stands.kind === 'refreshing' || stands.kind === 'waiting';
  let isLoading = isRefreshUnderWay || stands.kind === 'loadingRows';
  let bar: ConnectedTableBarShown = {
    sheetId,
    tablesAwaited: readsOtherTables ? tablesOfSheet.map((tableSheetId) => cleanTextForAgent(findSheetById(reads, tableSheetId)?.name ?? '')) : null,
    connector: table.call === null ? null : cleanTextForAgent(table.call.connector),
    stands,
    isLoading,
    isAmiss: stands.kind === 'current' ? stands.isCutOff : !isLoading && stands.kind !== 'notFetched',
    hasBeenFetched: table.snapshot !== null,
    hasNoRecords: !readsOtherTables && connectedTableHasNoRows(table),
    isRefreshUnderWay,
    isPaneOpen: state.sidePane?.kind === 'sourceOfTable',
    wayOut: stands.kind === 'refused' ? (WAY_OUT_OF_REFUSAL[stands.why] ?? null) : null,
  };
  // The same bar object while nothing in it changes, so the bar is not drawn again.
  let asText = JSON.stringify(bar);
  if (lastConnectedTableView?.asText !== asText) lastConnectedTableView = { asText, shown: bar };
  return lastConnectedTableView.shown;
}
export function parseJsonOrNothing(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return;
  }
}
export function argumentsAsOneCode(argumentsAsJson: string): ArgumentShown[] {
  let parsed = parseJsonOrNothing(argumentsAsJson);
  return [
    {
      name: null,
      value: codeToShow(parsed === void 0 ? argumentsAsJson : JSON.stringify(parsed, null, 2)),
    },
  ];
}
export function argumentsByName(argumentsAsJson: string): ArgumentShown[] {
  let parsed = parseJsonOrNothing(argumentsAsJson);
  if (!isNonNullObject(parsed)) return argumentsAsOneCode(argumentsAsJson);
  return Object.entries(parsed).map(([name, value]) => ({
    name: {
      written: splitSeenAndUnseen(name),
      said: cleanTextToSay(name, MAX_ARGUMENT_NAME_LENGTH),
    },
    value: typeof value === 'string' ? codeToShow(value, sqlCodePieces(value)) : codeToShow(JSON.stringify(value, null, 2)),
  }));
}
export function sourceOfTableShown(state: PageState, reads: WorkbookReads): CallShown | null {
  if (state.sidePane?.kind !== 'sourceOfTable') return null;
  let call = reads.connectedTableIn(state.sheetId)?.call ?? null;
  if (call === null) return null;
  let shown = CALLS_SHOWN.get(call) ?? callToShow(call, argumentsByName);
  return (CALLS_SHOWN.set(call, shown), shown);
}
export function callToConfirmShown({ callToConfirm }: Pick<PageState, 'callToConfirm'>): CallToConfirmShown | null {
  if (callToConfirm === null) return null;
  let { nth, isMarkedReadOnly, isAskedByAgent, call } = callToConfirm;
  let shown = CALLS_TO_CONFIRM_SHOWN.get(callToConfirm) ?? {
    nth,
    isMarkedReadOnly,
    isAskedByAgent,
    call: callToShow(call, argumentsAsOneCode),
    hasFollowUp: call.followUp !== null,
  };
  CALLS_TO_CONFIRM_SHOWN.set(callToConfirm, shown);
  return shown;
}

/** How the connected table of a sheet stands: its refresh asked, waiting for another's, refused, or its rows as read. */
export function connectedTableStandingOf(
  state: Pick<PageState, 'refreshesOfTables'>,
  reads: Pick<WorkbookReads, 'listSheets'>,
  sheetId: SheetId,
  { snapshot, rows, freshness }: Pick<ConnectedTableRead, 'snapshot' | 'rows' | 'freshness'>,
): ConnectedTableStands {
  let refresh = refreshOfTableIn(state, sheetId);
  if (refresh?.kind === 'asked') {
    let refreshUnderWay = state.refreshesOfTables.find(({ kind }) => kind === 'asked'),
      nameOfSheet = reads.listSheets().find((sheet) => sheet.sheetId === refreshUnderWay?.sheetId)?.name,
      tableName = cleanTextToSay(nameOfSheet ?? '', MAX_ARGUMENT_NAME_LENGTH);
    return refreshUnderWay === refresh || tableName === null
      ? {
          kind: 'refreshing',
        }
      : {
          kind: 'waiting',
          table: tableName,
        };
  }
  if (refresh !== void 0) {
    let { why, toolSaid = '' } = refresh.refusal;
    return {
      kind: 'refused',
      why,
      toolSaid: cleanTextToSay(toolSaid, MAX_TOOL_SAID_LENGTH),
    };
  }
  if (snapshot === null)
    return {
      kind: 'notFetched',
    };
  if (rows.kind === 'notHeld')
    return {
      kind: 'loadingRows',
    };
  if (rows.kind !== 'held')
    return {
      kind: 'rowsNotKept',
    };
  if (freshness === 'stale')
    return {
      kind: 'stale',
    };
  let [{ rowCount }, fetchedAtMs] = [rows, snapshot.fetchedAtInSecondsSince1970 * 1000],
    isCutOff = snapshot.isCutOff || rowCount < snapshot.rowCount;
  return {
    kind: 'current',
    rowCount,
    isCutOff,
    fetchedAtMs,
  };
}

/**
 * The sheets of the connected tables the active sheet stands on: its own when it has one; else the tables it reads from,
 * the one being refreshed, refused or still to be read first.
 */
export function connectedTableOfSheet(state: Pick<PageState, 'sheetId' | 'refreshesOfTables'>, reads: WorkbookReads): SheetId[] {
  let { tables }: { tables: SheetId[] } = interactiveInputsOfSheet(reads, state.sheetId),
    refreshedSheetId = state.refreshesOfTables.find(({ kind, sheetId }) => kind === 'asked' && tables.includes(sheetId))?.sheetId,
    refusedSheetId = sheetWithRefusedRefresh(state, tables);
  if (refreshedSheetId === void 0 && refusedSheetId !== void 0) return [refusedSheetId];
  let first = refreshedSheetId ?? tables.find((tableSheetId) => doesTableNeedRows(reads, tableSheetId));
  return first === void 0 ? tables : [first, ...tables.filter((tableSheetId) => tableSheetId !== first)];
}
export const WAY_OUT_OF_REFUSAL: Partial<Record<ConnectedTableRefusalWhy, WayOutOfRefusal>> = {
  notConnected: 'openConnectors',
  reconnect: 'openConnectors',
  severalConnectorsHaveTheName: 'openConnectors',
  callNotWellFormed: 'askAgent',
  answerNotRead: 'askAgent',
  answerTooLarge: 'askAgent',
  toolError: 'askAgent',
  noRowInTime: 'askAgent',
};
export const MAX_TOOL_SAID_LENGTH = 601;
export let connectedTableBarShown: { asText: string; shown: ConnectedTableBarShown } | null = null;
/** Whether a connected table has no rows: none held, or none in the snapshot while they are not held yet. */
export const connectedTableHasNoRows = ({ rows, snapshot }: Pick<ConnectedTableRead, 'rows' | 'snapshot'>): boolean =>
  rows.kind === 'notHeld' ? (snapshot?.rowCount ?? 0) === 0 : rows.kind !== 'held' || rows.rowCount === 0;
let lastConnectedTableView: { asText: string; shown: ConnectedTableBarShown } | null = null;
let markedInRecordsShown: { asText: string; marked: MarkedInRecords } | null = null;
export const codeToShow = (text: string, written: PieceOfCode[] | null = null): CodeShown => ({
  written: written ?? splitSeenAndUnseen(text),
  toCopy: written === null ? escapeClipboardCellText(text) : sqlSafeForCopy(text),
});
export const MAX_ARGUMENT_NAME_LENGTH = 60;
export const callToShow = (call: CallOfAConnectedTable, argumentsOf: (argumentsAsJson: string) => ArgumentShown[]): CallShown => ({
  title: splitSeenAndUnseen(call.title),
  connector: splitSeenAndUnseen(call.connector),
  requests: [call, ...(call.followUp === null ? [] : [call.followUp])].map((request) => ({
    tool: splitSeenAndUnseen(request.tool),
    argumentsOfTool: argumentsOf(request.argumentsAsJson),
  })),
  transform: codeToShow(call.transform.source),
});
export const CALLS_SHOWN = new WeakMap<CallOfAConnectedTable, CallShown>();
export const CALLS_TO_CONFIRM_SHOWN = new WeakMap<CallToConfirm, CallToConfirmShown>();

/** Whether the bar of a connected table shows: there is one, and no call waits to be confirmed in its place. */
export const isConnectedTableBarShown = ({
  connectedTableBar,
  callToConfirm,
}: {
  connectedTableBar: ConnectedTableBarShown | null;
  callToConfirm: CallToConfirmShown | null;
}): boolean =>
  connectedTableBar !== null && callToConfirm === null;
/** What the records view marks: the columns the entry refers to, the columns being named, and the cell whose line is measured. */
export interface MarkedInRecords {
  references: { columnId: ColumnId; line: number | null; hue: ReferenceInEntry['hue'] }[];
  columnsBeingNamed: ColumnId[];
  toMeasure: { cellId: CellId; line: number; columnId: ColumnId } | null;
}
/** The marks of the records view, kept the same object while they stay the same. */
export function markedInRecordsOf(state: PageState, records: RecordsOfTable, explainedCellId: CellId | null): MarkedInRecords {
  let activeLine = records.lineOf(state.activeCell);
  let cellId = state.mode.kind === 'editing' ? state.activeCell : explainedCellId;
  let line = cellId === null ? null : records.lineOf(cellId);
  let marked: MarkedInRecords = {
    references: state.referencesInEntry.flatMap(({ sheetId, ofTable, hue }) =>
      sheetId !== records.sheetId || ofTable === undefined
        ? []
        : [
            {
              columnId: ofTable.columnId,
              line: ofTable.isOfThisRecord ? (activeLine ?? 0) : null,
              hue,
            },
          ],
    ),
    columnsBeingNamed: state.columnsBeingNamed.map(({ c }) => c),
    toMeasure:
      cellId === null || line === null
        ? null
        : {
            cellId,
            line,
            columnId: cellId.columnId,
          },
  };
  let asText = JSON.stringify(marked);
  if (markedInRecordsShown?.asText !== asText)
    markedInRecordsShown = {
      asText,
      marked,
    };
  return markedInRecordsShown.marked;
}
/** The records the rows on show hold, numbered from 1; null when no record is on show or every one is. */
export function recordsShownInViewport(records: RecordsOfTable, rows: { topRowIndex: number; rowCount: number }): RecordRowSpan | null {
  let { first, end } = records.linesOf(rows);
  let last = Math.min(end, records.recordCount + 1);
  let isAllOnShow = first === 0 && last > records.recordCount;
  return last <= first || isAllOnShow
    ? null
    : {
        first: first + 1,
        last,
      };
}
