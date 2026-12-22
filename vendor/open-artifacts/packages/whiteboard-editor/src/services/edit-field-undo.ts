/**
 * ⌘Z and ⇧⌘Z (and the Edit menu's Undo and Redo) while an item is typed
 * in: the changes made to it from the format bar keep a stack of their
 * own. When the words are as the latest change left them (and so are its
 * fields), the keys take it back (or bring it again) and say so; otherwise
 * the browser undoes the typing, until the words are back to where the
 * change left them. Typing drops what could be redone.
 */

import { uiText } from '../i18n/locale.ts';
import type { ElementId } from '@openartifactsai/whiteboard-core';
import { fieldStepFits, fieldStepOf, withFields, type FieldStep } from '../lib/edit-field-steps.ts';
import { onLocalChange, updateElements, useBoard } from '../state/board.ts';
import { useSelection } from '../state/selection.ts';
import { announce } from './announce.ts';

/** Said when a change made while typing is taken back or brought again. */
export const EDIT_FIELD_MESSAGES = { undo: uiText('Undone'), redo: uiText('Redone') } as const;

let editing: ElementId | null = null;
let steps: { undo: FieldStep[]; redo: FieldStep[] } = { undo: [], redo: [] };
let replaying = false;
/** Whether the last change to the item being typed in was one of its fields (so a follow-up joins it). */
let lastWasField = false;

/**
 * Follows the changes made to the item being typed in. `typingKey` names
 * the undo key typing in an item is recorded under. Returns a function
 * that stops.
 */
export function installEditFieldUndo(typingKey: (id: ElementId) => string): () => void {
  const follow = (): void => {
    const edit = useSelection.getState().editing;
    const id = edit?.kind === 'element' ? edit.id : null;
    if (id === editing) return;
    editing = id;
    steps = { undo: [], redo: [] };
    lastWasField = false;
  };
  follow();
  const stopSelection = useSelection.subscribe(follow);
  const stopChanges = onLocalChange((next, previous, options) => {
    if (replaying || editing === null || options.history === false) return;
    const id = editing;
    const after = next.content.elements.find((element) => element.id === id);
    const before = previous.content.elements.find((element) => element.id === id);
    if (after === undefined || before === undefined || after === before) return;
    const step = options.coalesce === typingKey(id) ? undefined : fieldStepOf(before, after);
    // A follow-up (a correction once the page measured a change) joins the change it follows.
    const joins = options.follows === true && lastWasField;
    lastWasField = step !== undefined || joins;
    if (step === undefined) return;
    steps.redo = [];
    const last = joins ? steps.undo.pop() : undefined;
    if (last === undefined) steps.undo.push(step);
    else {
      const fields = [...new Set([...last.fields, ...step.fields])];
      steps.undo.push({ ...last, words: step.words, fields, was: { ...step.was, ...last.was }, now: { ...last.now, ...step.now } });
    }
  });
  // Typing drops what could be redone; the browser's own undo and redo keep it.
  const onInput = (event: Event): void => {
    if (!(event instanceof InputEvent && event.inputType.startsWith('history'))) steps.redo = [];
  };
  document.addEventListener('input', onInput);
  return () => {
    stopSelection();
    stopChanges();
    document.removeEventListener('input', onInput);
    editing = null;
    steps = { undo: [], redo: [] };
  };
}

/** Takes back (or brings again) the last change made while typing, when it still fits; `false` leaves the key to the browser. */
export function stepEditField(direction: 'undo' | 'redo'): boolean {
  if (editing === null) return false;
  const step = steps[direction].at(-1);
  const element = useBoard.getState().byId.get(editing);
  if (step === undefined || element === undefined || !fieldStepFits(step, element, direction)) return false;
  const values = direction === 'undo' ? step.was : step.now;
  // Outside the board's undo history: once the typing is over, undoing the board must not bring back what was taken back here.
  replaying = true;
  try {
    updateElements([element.id], (item) => withFields(item, values), { history: false });
  } finally {
    replaying = false;
    lastWasField = false;
  }
  steps[direction].pop();
  steps[direction === 'undo' ? 'redo' : 'undo'].push(step);
  announce(EDIT_FIELD_MESSAGES[direction]);
  return true;
}
