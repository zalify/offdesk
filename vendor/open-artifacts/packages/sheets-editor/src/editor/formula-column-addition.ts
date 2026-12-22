import type { ColumnId, SheetId } from '@openartifactsai/sheets-core';
import { isPendingFormulaColumn } from '../tables/formula-column-preview.ts';
import type { AggregateColumnWordOrder } from '../tables/connected-table-messages.ts';
import { selectionAtCell } from '../selection/model.ts';
import { withNoEffects, type PageEffect, type PageTransition } from '../state/transitions.ts';
import { connectedColumnFormula } from './connected-formula-edit.ts';
import { withReferencePointing } from '../formulas/reference-pointing.ts';
import {
  makeFormulaColumnNameRequest,
  checkedFormulaColumnName,
  isFormulaColumnNameTaken,
} from '../formulas/column-name.ts';
import { IF_QUEUED_DEFAULTS } from '../model/edit-effects.ts';
import { isEffectAnEdit } from '../state/edit-refusals.ts';
import { doesCommentModePick } from '../comments/comment-state.ts';
import type { CellId, WorkbookReads } from '../model/workbook.ts';
import type { PageState } from '../state/initial-state.ts';
import type { PageContext, PageEvent } from '../state/event-reducer.ts';
import type { NumberFormatReply } from '../format/custom-number-format.ts';
import type { AskNotYetAllowed } from '../agent/sampling.ts';

/** A formula column just added, waiting for the agent to suggest a better name than the one it was given. */
export interface ColumnBeingNamed {
  askId: number;
  sheetId: SheetId;
  c: ColumnId;
  /** The name the column was added with; the suggestion is only applied while it still has it. */
  name: string;
  formula: string;
  fromAgent: string | null;
}
type CellsOfPlace = Pick<PageState, 'activeCell' | 'selectionCorner'>;
/** Moves the active cell off the column being added, in the page and in every place left, and stops adding it. */
export function resolveVirtualColumnSelection(state: PageState, resolveCell: (cell: CellId) => CellId): PageState {
  let replacePendingCell = <Place extends CellsOfPlace>(place: Place): Place =>
    isPendingFormulaColumn(place.activeCell) || isPendingFormulaColumn(place.selectionCorner)
      ? { ...place, ...selectionAtCell(resolveCell(place.activeCell)) }
      : place;
  return {
    ...replacePendingCell(state),
    placesLeft: state.placesLeft.map(replacePendingCell),
    columnToAdd: null,
  };
}
/** Once the column being added is queued, selects it in its table and asks the agent for a name. */
export function afterAddingFormulaColumn(stateBefore: PageState, event: PageEvent, reads: WorkbookReads): PageTransition {
  if (stateBefore.columnToAdd === null || event.kind !== 'editAnswered') return withNoEffects(stateBefore);
  let { edit, outcome } = event;
  if (edit.kind !== 'addFormulaColumnToConnectedTable' || outcome.kind !== 'editQueued')
    return withNoEffects(stateBefore);
  let { sheetId, name } = edit;
  let columns = reads.connectedTableIn(sheetId)?.columns ?? [];
  let columnId = columns.find(({ column }) => column.name === name)?.c;
  let textToEditOfEntryCell = columnId === undefined ? null : connectedColumnFormula(reads, sheetId, columnId);
  if (columnId === undefined || textToEditOfEntryCell === null) return withNoEffects(stateBefore);
  let stateAfter: PageState = withReferencePointing(
    null, {
    ...resolveVirtualColumnSelection(stateBefore, (cell) => ({ ...cell, columnId })),
    textToEditOfEntryCell,
  },
    reads,
  );
  let asked = makeFormulaColumnNameRequest(
    textToEditOfEntryCell,
    reads.listSheets().find((sheet) => sheet.sheetId === sheetId)?.name ?? '',
    columns.filter(({ c }) => c !== columnId).map(({ column }) => column.name),
  );
  if (asked === null) return withNoEffects(stateAfter);
  let askId = stateBefore.namesOfColumnsAskCount + 1;
  let beingNamed: ColumnBeingNamed = { askId, sheetId, c: columnId, name, formula: textToEditOfEntryCell, fromAgent: null };
  return {
    state: {
      ...stateAfter,
      namesOfColumnsAskCount: askId,
      columnsBeingNamed: [...stateBefore.columnsBeingNamed, beingNamed],
    },
    effects: [{ kind: 'askAgentForNameOfColumn', askId, asked }],
  };
}
/** Gives up the column being added and goes back to the cell that was active before, or the sheet's first cell. */
export function cancelFormulaColumnAddition(state: PageState, reads: WorkbookReads): PageState {
  if (state.columnToAdd === null) return state;
  let { activeBefore, sheetId } = state.columnToAdd;
  let hasCellBefore = reads.positionOfCell(activeBefore) !== null;
  let firstCell = reads.cellIdAt(sheetId, 0, 0);
  return resolveVirtualColumnSelection(state, (cell) =>
    !isPendingFormulaColumn(cell) ? cell : hasCellBefore || firstCell === null ? activeBefore : firstCell,
  );
}
/** Keeps the agent's name for the column asked about, or stops waiting for one if it gave none. */
export function receiveFormulaColumnName(
  state: PageState,
  { askId, reply }: { askId: number; reply: NumberFormatReply | AskNotYetAllowed },
): PageState {
  let fromAgent = reply.kind === 'answered' ? checkedFormulaColumnName(reply.answer) : null;
  return {
    ...state,
    columnsBeingNamed: state.columnsBeingNamed.flatMap((beingNamed) =>
      beingNamed.askId !== askId ? [beingNamed] : fromAgent === null ? [] : [{ ...beingNamed, fromAgent }],
    ),
  };
}
/** Whether the column still has the name and formula it was added with, and is not being typed in. */
export function canApplySuggestedColumnName(
  { mode, activeCell }: Pick<PageState, 'mode' | 'activeCell'>,
  reads: Pick<WorkbookReads, 'connectedTableIn'>,
  { sheetId, c, name, formula }: ColumnBeingNamed,
): boolean {
  let column = reads.connectedTableIn(sheetId)?.columns.find((entry) => entry.c === c)?.column;
  let isTypedIn = mode.kind === 'editing' && activeCell.columnId === c;
  return column?.name === name && connectedColumnFormula(reads, sheetId, c) === formula && !isTypedIn;
}
/** The edit renaming the column to the agent's name, unless another column has it. */
export function makeColumnNameProposal(
  reads: Pick<WorkbookReads, 'connectedTableIn'>,
  { sheetId, c }: Pick<ColumnBeingNamed, 'sheetId' | 'c'>,
  name: string,
): PageEffect[] {
  let columns = reads.connectedTableIn(sheetId)?.columns ?? [];
  let column = columns.find((entry) => entry.c === c)?.column;
  let namesTaken = columns.map((entry) => entry.column.name);
  if (column === undefined || isFormulaColumnNameTaken(name, namesTaken)) return [];
  return [
    {
      kind: 'queueEdit',
      edit: { kind: 'changeColumnOfConnectedTable', sheetId, c, column: { ...column, name } },
      ifQueued: {
        ...IF_QUEUED_DEFAULTS,
        select: null,
        done: null,
        leavesEntryOpen: true,
        isNameFromAgent: true,
      },
    },
  ];
}
/** Renames one column the agent has named, when nothing else is going on, and drops the ones that can no longer be renamed. */
export function advancePendingColumnNames(
  transition: PageTransition,
  { reads, refusalOfEveryEdit }: Pick<PageContext, 'reads' | 'refusalOfEveryEdit'>,
): PageTransition {
  let { state, effects } = transition;
  if (state.columnsBeingNamed.length === 0) return transition;
  let isHeldBack =
    refusalOfEveryEdit !== null || state.stepsToRedo > 0 || state.undoOffer !== null || state.ownSortChosenLast !== null;
  let stillApplicable = state.columnsBeingNamed.filter(
    (beingNamed) => !isHeldBack && canApplySuggestedColumnName(state, reads, beingNamed),
  );
  let toRename =
    effects.some(isEffectAnEdit) || state.answerAwaited !== null || doesCommentModePick(state)
      ? undefined
      : stillApplicable.find((beingNamed) => beingNamed.fromAgent !== null && !isEditingWithColumnName(state, beingNamed));
  if (toRename === undefined && stillApplicable.length === state.columnsBeingNamed.length) return transition;
  return {
    state: {
      ...state,
      columnsBeingNamed: stillApplicable.filter((beingNamed) => beingNamed !== toRename),
    },
    effects: [
      ...effects,
      ...(toRename === undefined || toRename.fromAgent === null
        ? []
        : makeColumnNameProposal(reads, toRename, toRename.fromAgent)),
    ],
  };
}
export const beginAddingFormulaColumn = (
  state: PageState,
  reads: Pick<WorkbookReads, 'connectedTableIn'>,
  { name, wordsOfName }: { name: string; wordsOfName: AggregateColumnWordOrder },
): PageState =>
  reads.connectedTableIn(state.sheetId) === null
    ? state
    : { ...state, columnToAdd: { sheetId: state.sheetId, name, wordsOfName, activeBefore: state.activeCell } };
export const isColumnAdditionClosing = ({
  columnToAdd,
  mode,
  activeCell,
}: Pick<PageState, 'columnToAdd' | 'mode' | 'activeCell'>): boolean =>
  columnToAdd !== null && !(mode.kind === 'editing' && isPendingFormulaColumn(activeCell));
export const isEditingWithColumnName = ({ mode }: Pick<PageState, 'mode'>, { name }: Pick<ColumnBeingNamed, 'name'>): boolean =>
  mode.kind === 'editing' && mode.text.toLowerCase().includes(name.toLowerCase());
