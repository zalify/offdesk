/**
 * ⌘B, ⌘I, ⌘U and ⇧⌘X on the selection (not while typing): bold, italic,
 * underline or strikethrough on the whole text of the selected notes,
 * shapes and texts, as one "Edit text" undo
 * step (see `elements/mark-across.ts` for which way it goes). Notes and
 * shapes grow to fit the marked text where there is room, as after typing.
 * A table selected on its own gets bold or italic on every cell with
 * words, as one cell step.
 */

import { uiText } from '../i18n/locale.ts';
import {
  autoFitPatchWithRoom,
  isElementLocked,
  tableCellValue,
  tableColumnIds,
  tableRowIds,
  TEXT_CUT_NOTICE,
  type ElementId,
  type ShapeElement,
  type TableElement,
} from '@openartifactsai/whiteboard-core';
import { isLineTextMark, markDisabledReason, richTextTargets, toggleMarkAcross, type RichTextItem, type TextMark } from '../elements/mark-across.ts';
import { tableCellShape } from '../export/look.ts';
import { useSelection } from '../state/selection.ts';
import { pickedTableLines } from '../state/table-lines.ts';
import { tableEditor } from './table-edits.ts';
import { updateElements } from '../state/board.ts';
import { currentMeasures } from '../state/measures.ts';
import { useTool } from '../state/tool.ts';
import { boardElements, canEditBoard, selectedElements } from './actions.ts';
import { LOCKED_MESSAGE, announce, notify, refuse } from './announce.ts';

/** Said once marked text is written. */
export const TEXT_UPDATED_MESSAGE = uiText('Text updated');

/**
 * Toggles a mark over the selection. Returns `true` when the selection is
 * one the shortcut belongs to (the key is then taken, even when nothing
 * changes); `false` leaves the key alone.
 */
export function toggleSelectionMark(mark: TextMark, repeat = false): boolean {
  if (!canEditBoard() || useTool.getState().commentMode) return false;
  const selected = selectedElements();
  const [table] = selected;
  // A table selected alone takes bold and italic on its cells; lines are for notes, shapes and texts.
  if (!isLineTextMark(mark) && selected.length === 1 && table?.type === 'table' && useSelection.getState().editing === null) {
    if (!repeat) toggleTableMark(table.id, mark);
    return true;
  }
  const targets = richTextTargets(selected);
  if (targets.length === 0) return false;
  if (selected.some(isElementLocked)) {
    if (!repeat) refuse(LOCKED_MESSAGE);
    return true;
  }
  if (repeat) return true;
  const [only] = targets;
  if (targets.length === 1 && only !== undefined) {
    const reason = markDisabledReason(mark, only);
    if (reason !== '') {
      announce(reason);
      return true;
    }
  }
  markItems(targets, mark);
  return true;
}

/**
 * Toggles a mark over the selected items' texts (the selection bar's
 * buttons with several items selected): its notes, shapes and texts,
 * whatever else is selected with them.
 */
export function toggleSelectedItemsMark(mark: TextMark): void {
  if (!canEditBoard()) return;
  const selected = selectedElements();
  if (selected.some(isElementLocked)) {
    refuse(LOCKED_MESSAGE);
    return;
  }
  markItems(
    selected.filter((element): element is RichTextItem => element.type === 'note' || element.type === 'shape' || element.type === 'text'),
    mark,
  );
}

/** A table cell with words, as an item a mark is toggled over. */
export interface TableCellItem extends ShapeElement {
  row: string;
  col: string;
}

/** A table's cells that have words, styled as the shapes they look like. */
export function tableCellItems(table: TableElement): TableCellItem[] {
  return tableRowIds(table).flatMap((row) =>
    tableColumnIds(table).flatMap((col) => (tableCellValue(table, row, col) === '' ? [] : [{ ...tableCellShape(table, row, col), id: `${row}\u0000${col}`, row, col }])),
  );
}

/** Toggles a mark over every table cell that has words (in the lines picked with the handles, when some are), as one cell step. */
export function toggleTableMark(id: ElementId, mark: TextMark): void {
  const table = boardElements().find((element) => element.id === id);
  if (table?.type !== 'table' || !canEditBoard()) return;
  if (isElementLocked(table)) {
    refuse(LOCKED_MESSAGE);
    return;
  }
  const picked = pickedTableLines(id);
  const cells = tableCellItems(table).filter((cell) => picked === null || picked.keys.includes(picked.axis === 'rows' ? cell.row : cell.col));
  const { texts, cut } = toggleMarkAcross(cells, mark);
  const edits = cells.flatMap((cell) => {
    const next = texts.get(cell.id);
    return next === undefined ? [] : [[cell.row, cell.col, cell.text, next] as const];
  });
  if (edits.length === 0 || tableEditor()?.setCells(id, edits) !== true) return;
  announce(TEXT_UPDATED_MESSAGE);
  if (cut) notify(TEXT_CUT_NOTICE);
}

/** Writes a mark over items' texts as one "Edit text" step. */
function markItems(targets: readonly RichTextItem[], mark: TextMark): void {
  const { texts, cut } = toggleMarkAcross(targets, mark);
  if (texts.size === 0) return;
  const elements = boardElements();
  const measures = currentMeasures();
  const changed = updateElements(
    texts.keys(),
    (element) => {
      const text = texts.get(element.id);
      if (text === undefined) return element;
      if (element.type === 'note' || element.type === 'shape') {
        const next = { ...element, text };
        return { ...next, ...autoFitPatchWithRoom(next, elements, measures) };
      }
      return element.type === 'text' ? { ...element, text } : element;
    },
    { label: uiText('Edit text') },
  );
  if (changed) announce(TEXT_UPDATED_MESSAGE);
  if (cut) notify(TEXT_CUT_NOTICE);
}
