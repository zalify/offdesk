/**
 * The board's entry stop (`canvas/BoardStop.tsx`): its element, whether
 * Return on it has gone onto the board since the page loaded, after which
 * its "go onto the board" sentence is no longer said, and the item the
 * keyboard was last on, which Return there goes back to.
 */

import { create } from 'zustand';
import { orderElementsForReading, type BoardElement, type ElementId } from '@openartifactsai/whiteboard-core';
import { itemAfterRemoval } from '../lib/board-entry.ts';
import { useBoard } from './board.ts';
import { currentMeasures } from './measures.ts';
import { useSelection } from './selection.ts';

/** The id of the entry stop. */
export const BOARD_STOP_ID = 'wb-board-stop';

interface BoardEntryState {
  entered: boolean;
  /** The item the keyboard was last on (see {@link followLastBoardItem}). */
  last: ElementId | null;
}

/** Whether Return on the entry stop went onto the board this time, and the item the keyboard was last on. */
export const useBoardEntry = create<BoardEntryState>()(() => ({ entered: false, last: null }));

function readingIds(elements: readonly BoardElement[]): ElementId[] {
  return orderElementsForReading(elements, currentMeasures()).map((element) => element.id);
}

/**
 * Keeps the item the keyboard was last on: the item selected alone; once
 * it is gone, the one after it in the reading order it had (else the last
 * one); none after another page opens. Returns a function that stops.
 */
export function followLastBoardItem(): () => void {
  const keepSelected = (): boolean => {
    const ids = useSelection.getState().ids;
    const only = ids.length === 1 ? ids[0] : undefined;
    if (only === undefined || !useBoard.getState().byId.has(only)) return false;
    if (only !== useBoardEntry.getState().last) useBoardEntry.setState({ last: only });
    return true;
  };
  const offSelection = useSelection.subscribe(() => {
    keepSelected();
  });
  const offBoard = useBoard.subscribe((state, before) => {
    if (keepSelected()) return;
    const last = useBoardEntry.getState().last;
    if (last === null || state.byId.has(last)) return;
    const next = state.page === before.page ? itemAfterRemoval(last, readingIds(before.board.content.elements), readingIds(state.board.content.elements)) : undefined;
    useBoardEntry.setState({ last: next ?? null });
  });
  return () => {
    offSelection();
    offBoard();
  };
}

/** Notes that Return on the entry stop went onto the board. */
export function noteBoardEntered(): void {
  if (!useBoardEntry.getState().entered) useBoardEntry.setState({ entered: true });
}

/** Whether `target` is the entry stop. */
export function isBoardStop(target: EventTarget | null): boolean {
  return typeof Element !== 'undefined' && target instanceof Element && target.id === BOARD_STOP_ID;
}

/** The entry stop, when it is on the page. */
export function boardStopElement(): HTMLElement | null {
  return typeof document === 'undefined' ? null : document.getElementById(BOARD_STOP_ID);
}
