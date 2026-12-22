import type { ColumnId, Edit, SheetId } from '@openartifactsai/sheets-core';
import type { CellId, WorkbookReads } from '../model/workbook.ts';
import type { PageState } from '../state/initial-state.ts';
import type { SelectAfterEdit } from '../state/event-reducer.ts';
import type { PageEffect, PageTransition, QueueEditEffect } from '../state/transitions.ts';
import type { ColumnToAdd } from '../tables/formula-column-preview.ts';
import { readsAsStored } from '../model/workbook.ts';
import { isPendingFormulaColumn, PENDING_FORMULA_COLUMN_ID } from '../tables/formula-column-preview.ts';
import { sheetNameForFormula } from '../formulas/references.ts';
import {
  uniqueFormulaColumnName,
  formulaColumnNameFromExpression,
  cleanFormulaColumnName,
} from '../formulas/column-name.ts';
import { plainTextOfEntry } from './unanswered-entries.ts';
import { areaOfPosition } from '../selection/model.ts';
import { clearPassingNotice, NAVIGATING_MODE, withNoEffects } from '../state/transitions.ts';
import { queueEdit, IF_QUEUED_DEFAULTS } from '../model/edit-effects.ts';
/** What the entry of a cell of a connected table's formula column starts with: the column's formula, or its name in the heading. */
export function connectedEntryText(reads: WorkbookReads, cell: CellId): string | null {
  let { sheetId, columnId } = cell;
  let formula = connectedColumnFormula(reads, sheetId, columnId);
  if (formula === null || !isConnectedColumnHeading(reads, cell)) return formula;
  return reads.connectedTableIn(sheetId)?.columns.find(({ c }) => c === columnId)?.column.name ?? null;
}
/** The cell whose formula stands for a hidden cell of a formula column: the first record's, as stored. */
export function firstEditableFormulaCell(reads: WorkbookReads, cell: CellId): CellId {
  if (reads.cellOnShowIn(cell) !== null || !isConnectedFormulaCell(reads, cell)) return cell;
  let rowId = readsAsStored(reads).cellIdAt(cell.sheetId, 1, 0)?.rowId;
  return rowId === undefined ? cell : { ...cell, rowId };
}
/** Keeps a formula being typed in a formula column whose cell is out of view, by moving the active cell to the heading row. */
export function keepVirtualFormulaEntry(state: PageState, reads: WorkbookReads): PageState {
  let { mode, activeCell: cellTyped } = state;
  if (mode.kind !== 'editing' || !mode.text.startsWith('=')) return state;
  if (mode.text === mode.textAtStart && !isPendingFormulaColumn(cellTyped)) return state;
  if (reads.positionOfCell(cellTyped) !== null || !isConnectedFormulaCell(reads, cellTyped)) return state;
  let rowId = reads.cellIdAt(cellTyped.sheetId, 0, 0)?.rowId;
  if (rowId === undefined) return state;
  let activeCell: CellId = { ...cellTyped, rowId };
  return { ...state, activeCell, selectionCorner: activeCell, rangeWalked: null };
}
/** A reference to a column of a table, as the same row's cell of that column (`[@Column]`). */
export function thisRowColumnReference(sheetName: string, reference: string): string {
  let columnPart = reference.slice(sheetNameForFormula(sheetName).length);
  return SIMPLE_COLUMN_REFERENCE.test(columnPart) ? `[@${columnPart.slice(1)}` : `[@${columnPart}]`;
}
/** The edit that adds the column being added, named after its formula when it can be. */
export function editAddingFormulaColumn(
  reads: WorkbookReads,
  { sheetId, name, wordsOfName }: Pick<ColumnToAdd, 'sheetId' | 'name' | 'wordsOfName'>,
  text: string,
): Extract<Edit, { kind: 'addFormulaColumnToConnectedTable' }> {
  let columns = (reads.connectedTableIn(sheetId)?.columns ?? []).filter(({ c }) => c !== PENDING_FORMULA_COLUMN_ID);
  return {
    kind: 'addFormulaColumnToConnectedTable',
    sheetId,
    after: columns.at(-1)?.c ?? null,
    name: uniqueFormulaColumnName(
      formulaColumnNameFromExpression(text, sheetId, reads, wordsOfName) ?? name,
      columns.map(({ column }) => column.name),
    ),
    text,
  };
}
/** What an entry in a connected table's formula column changes: the column's formula, or its name when typed in the heading. */
export function connectedColumnEntryEdit(
  reads: WorkbookReads,
  { sheetId, cell, entry }: Extract<Edit, { kind: 'enter' }>,
  { mode, columnToAdd }: Pick<PageState, 'mode' | 'columnToAdd'>,
): Edit | null {
  let cellId: CellId = { sheetId, rowId: cell.r, columnId: cell.c };
  if (!isConnectedFormulaCell(reads, cellId)) return null;
  let typed = plainTextOfEntry(entry);
  let text = typed.replace(/^=\s*=/u, '=');
  if (columnToAdd !== null && isPendingFormulaColumn(cellId)) return editAddingFormulaColumn(reads, columnToAdd, text);
  if (!isConnectedColumnHeading(reads, cellId) || typed.startsWith('='))
    return { kind: 'setFormulaOfColumnOfConnectedTable', sheetId, c: cell.c, text };
  let column = reads.connectedTableIn(sheetId)?.columns.find(({ c }) => c === cell.c)?.column;
  if (column === undefined) return null;
  let cleaned = cleanFormulaColumnName(mode.kind === 'editing' ? mode.text : typed);
  let name = cleaned === '' ? column.name : cleaned;
  return { kind: 'changeColumnOfConnectedTable', sheetId, c: cell.c, column: { ...column, name } };
}
/** The selection after an edit, with a cell of the column being added put back where that column now stands. */
export function restoreQueuedCellSelection(select: SelectAfterEdit, reads: WorkbookReads): SelectAfterEdit {
  let position =
    select !== null && select !== 'placeChanged' && 'activeCell' in select && isPendingFormulaColumn(select.activeCell)
      ? reads.positionOfCell(select.activeCell)
      : null;
  return position === null ? select : areaOfPosition(position);
}
/** Turns entries in a connected table's formula columns into edits of the columns; an empty formula for the column being added ends the entry. */
export function rewriteFormulaColumnEdits(result: PageTransition, reads: WorkbookReads): PageTransition {
  let effects = result.effects.map((effect): PageEffect => {
    if (effect.kind !== 'queueEdit' || effect.edit.kind !== 'enter') return effect;
    let edit = connectedColumnEntryEdit(reads, effect.edit, result.state);
    if (edit === null) return effect;
    let ifQueued = { ...effect.ifQueued };
    delete ifQueued.thenLine;
    return {
      kind: 'queueEdit',
      edit,
      ifQueued: { ...ifQueued, select: restoreQueuedCellSelection(ifQueued.select, reads), done: null },
    };
  });
  return effects.some(isEmptyFormulaColumnEdit)
    ? {
        state: { ...clearPassingNotice(result.state), mode: NAVIGATING_MODE },
        effects: effects.filter((effect) => !isEmptyFormulaColumnEdit(effect)),
      }
    : { ...result, effects };
}
/** Deletes a formula column of the connected table on this sheet, selecting the column that takes its place. */
export function removeConnectedFormulaColumn(state: PageState, reads: WorkbookReads, oneColumn: ColumnId): PageTransition {
  let { sheetId } = state;
  let columns = reads.connectedTableIn(sheetId)?.columns ?? [];
  let index = columns.findIndex(({ c }) => c === oneColumn);
  let first = columns[index]?.column.name;
  if (first === undefined || connectedColumnFormula(reads, sheetId, oneColumn) === null) return withNoEffects(state);
  let leftColumnIndex = Math.max(0, Math.min(index, columns.length - 2));
  return queueEdit(
    state,
    { kind: 'deleteColumns', sheetId, oneColumn, otherColumn: oneColumn },
    {
      ...IF_QUEUED_DEFAULTS,
      select: { topRowIndex: 0, leftColumnIndex, rowCount: 1, columnCount: 1 },
      done: null,
      undoOffer: { kind: 'columnsDeleted', first, last: first, isSaved: false },
    },
  );
}
export const connectedColumnFormula = (reads: Pick<WorkbookReads, 'connectedTableIn'>, sheetId: SheetId, columnId: ColumnId): string | null =>
  reads.connectedTableIn(sheetId)?.references.find(({ c }) => c === columnId)?.formulaText ?? null;
export const isConnectedFormulaCell = (reads: Pick<WorkbookReads, 'connectedTableIn'>, { sheetId, columnId }: Pick<CellId, 'sheetId' | 'columnId'>): boolean =>
  connectedColumnFormula(reads, sheetId, columnId) !== null;
export const isConnectedColumnHeading = (reads: Pick<WorkbookReads, 'positionOfCell'>, cell: CellId): boolean =>
  reads.positionOfCell(cell)?.rowIndex === 0;
/** Whether typing `=` again in an empty formula of a formula column only makes `==`. */
export const isDoubleEqualsInFormulaColumn = (
  { mode, activeCell }: Pick<PageState, 'mode' | 'activeCell'>,
  reads: Pick<WorkbookReads, 'connectedTableIn'>,
  textAfter: string,
): boolean => mode.kind === 'editing' && mode.text === '=' && textAfter === '==' && isConnectedFormulaCell(reads, activeCell);
export const SIMPLE_COLUMN_REFERENCE = /^\[[\p{L}\p{N}_.]+\]$/u;
export const isEmptyFormulaColumnEdit = (effect: PageEffect): effect is QueueEditEffect =>
  effect.kind === 'queueEdit' && effect.edit.kind === 'addFormulaColumnToConnectedTable' && /^[=\s]*$/u.test(effect.edit.text);
