/**
 * The words (or table cell) picked while typing in an item, for a comment
 * on them: selecting a stretch of an item's text remembers it, and so does
 * a caret in a table cell (the cell). A comment then started on that item
 * is about those words or that cell (`comment-places.ts`), and the view
 * context names them.
 *
 * The pick is forgotten on Return, Tab or Escape in the text, when the
 * selection is no longer that one item, and, outside comment mode, on a
 * press or key anywhere but the text and the board's chrome.
 */

import { create } from 'zustand';
import { resolveWordPick, wordPickOf, type BoardElement, type PickedWords, type WordPick } from '@openartifactsai/whiteboard-core';
import { useBoard } from '../state/board.ts';
import { useSelection } from '../state/selection.ts';
import { useTool } from '../state/tool.ts';

/** The text box being typed in (every in-place editor). */
const EDITOR_SELECTOR = '.wb-edit';

/** Where a press or key leaves the pick alone (outside comment mode). */
const KEEPS_PICK_SELECTOR = '.wb-edit, [data-wb-chrome], [data-comment-button]';

/** Keys that leave the pick alone wherever they are pressed. */
const PASSING_KEYS = new Set(['Tab', 'F6', 'Shift']);

export const useWordPick = create<{ pick: WordPick | undefined }>()(() => ({ pick: undefined }));

function setPick(pick: WordPick | undefined): void {
  if (JSON.stringify(pick ?? null) === JSON.stringify(useWordPick.getState().pick ?? null)) return;
  useWordPick.setState({ pick });
}

/** Forgets the pick. */
export function clearWordPick(): void {
  setPick(undefined);
}

/** The pick as it stands now (the one item selected, its words still there). */
export function currentPickedWords(): PickedWords | undefined {
  const { pick } = useWordPick.getState();
  if (pick === undefined) return undefined;
  const byId = useBoard.getState().byId;
  const selected = useSelection.getState().ids.flatMap((id): BoardElement[] => {
    const element = byId.get(id);
    return element ? [element] : [];
  });
  return resolveWordPick(pick, selected);
}

/** The pick for `element`, when it is the item picked in. */
export function pickedWordsOn(element: BoardElement | undefined): PickedWords | undefined {
  const picked = currentPickedWords();
  return picked && element && picked.id === element.id ? picked : undefined;
}

/** Reads the selection in the text box being typed in. */
function noteSelection(): void {
  const editing = useSelection.getState().editing;
  const selection = document.getSelection();
  if (!editing || !selection || selection.rangeCount === 0 || !selection.anchorNode || !selection.focusNode) return;
  const anchor = selection.anchorNode instanceof Element ? selection.anchorNode : selection.anchorNode.parentElement;
  const root = anchor?.closest<HTMLElement>(EDITOR_SELECTOR);
  if (!root || !root.contains(selection.focusNode)) return;
  const range = selection.getRangeAt(0);
  const ahead = document.createRange();
  ahead.selectNodeContents(root);
  ahead.setEnd(range.startContainer, range.startOffset);
  const cell = editing.kind === 'cell' ? { row: editing.row, col: editing.col } : undefined;
  setPick(wordPickOf(editing.id, cell, root.textContent ?? '', ahead.toString(), range.toString()));
}

/** Starts following the pick; returns a function that stops. */
export function startWordPick(): () => void {
  const onKey = (event: KeyboardEvent): void => {
    if (useWordPick.getState().pick === undefined) return;
    const inText = event.target instanceof Element && event.target.closest(EDITOR_SELECTOR) !== null;
    if (inText) {
      if (event.isComposing || event.keyCode === 229) return;
      const blocked = event.key === 'Escape' && document.querySelector('[role="menu"], [aria-modal="true"]') !== null;
      if ((event.key === 'Enter' || event.key === 'Tab' || event.key === 'Escape') && !blocked) clearWordPick();
      return;
    }
    if (!PASSING_KEYS.has(event.key)) awayFromText(event);
  };
  const awayFromText = (event: Event): void => {
    if (useWordPick.getState().pick === undefined || useTool.getState().commentMode) return;
    if (event.target instanceof Element && event.target.closest(KEEPS_PICK_SELECTOR) !== null) return;
    clearWordPick();
  };
  document.addEventListener('selectionchange', noteSelection);
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('pointerdown', awayFromText, true);
  // Only while that one item is the selection.
  const checkSelection = (): void => {
    const { pick } = useWordPick.getState();
    const { ids } = useSelection.getState();
    if (pick !== undefined && (ids.length !== 1 || ids[0] !== pick.id)) clearWordPick();
  };
  const stops = [useSelection.subscribe(checkSelection), useWordPick.subscribe(checkSelection)];
  return () => {
    for (const stop of stops) stop();
    document.removeEventListener('selectionchange', noteSelection);
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('pointerdown', awayFromText, true);
    clearWordPick();
  };
}
