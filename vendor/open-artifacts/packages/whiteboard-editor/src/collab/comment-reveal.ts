/**
 * Showing a comment's place from the comments list while the keyboard is on
 * a board item: the keyboard moves to the item the comment is on, and that
 * is said. When the keyboard is in the list (or outside this page), the move
 * waits until it comes back to the board; a press on the page meanwhile
 * drops it.
 */

import { uiFormat } from '../i18n/locale.ts';
import { describeElement } from '../elements/describe.ts';
import { zoomPercent } from '../lib/camera.ts';
import { announce, announceItem, commentItemMessage, NOW_ON_COMMENT_ITEM } from '../services/announce.ts';
import { hintsForCurrentItem } from '../services/item-hints.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { useCurrentItemHints } from '../state/item-hints.ts';
import { currentMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';

/** The item a comment shown while the keyboard was off the board is on, until the keyboard comes back. */
let waiting: string | undefined;

/** Whether the keyboard is on the board (the page and the board have focus). */
function keyboardOnBoard(): boolean {
  if (typeof document === 'undefined' || !document.hasFocus()) return false;
  const active = document.activeElement;
  return active instanceof HTMLElement && active.classList.contains('wb-surface');
}

/** Moves the keyboard to item `id` and says it with `message`; `false` when it is gone or already there. */
function moveKeyboardTo(id: string, message: string): boolean {
  const { byId } = useBoard.getState();
  const element = byId.get(id);
  if (element === undefined || useCurrentItemHints.getState().id === id) return false;
  useSelection.getState().select([id]);
  const hints = hintsForCurrentItem(id);
  announceItem(describeElement(element, byId, currentMeasures()), [hints, message].filter((words) => words !== '').join(' '));
  return true;
}

/** After a comment's place came into view (`id`: the item it is on; `zoomBefore`: the zoom before), moves the keyboard there or says the new zoom. */
export function sayCommentShown(id: string | undefined, zoomBefore: number): void {
  const zoom = useCamera.getState().camera.zoom;
  const zoomed = Math.round(zoom * 100) !== Math.round(zoomBefore * 100);
  const onBoard = keyboardOnBoard();
  waiting = onBoard ? undefined : id;
  if (onBoard && useCurrentItemHints.getState().id !== null && id !== undefined && moveKeyboardTo(id, commentItemMessage(zoomed, zoom))) return;
  if (zoomed) announce(uiFormat`Zoom ${zoomPercent(zoom)}`);
}

/** The comments list's open state, as its store gives it. */
interface CommentList {
  subscribe(listener: (state: { listOpen: boolean }, previous: { listOpen: boolean }) => void): () => void;
}

/**
 * Moves the keyboard to a comment's item shown while it was off the board,
 * once it comes back: to the board, or to the page as the list closes.
 * Returns a function that stops.
 */
export function startCommentShownReturn(list: CommentList): () => void {
  if (typeof document === 'undefined') return () => {};
  const back = (): void => {
    if (waiting === undefined || !document.hasFocus()) return;
    const active = document.activeElement;
    if (active !== document.body && !(active instanceof HTMLElement && active.classList.contains('wb-surface'))) return;
    const id = waiting;
    waiting = undefined;
    moveKeyboardTo(id, NOW_ON_COMMENT_ITEM);
  };
  const onFocus = (event: FocusEvent): void => {
    if (event.target instanceof HTMLElement && event.target.classList.contains('wb-surface')) back();
  };
  const onPress = (): void => {
    waiting = undefined;
  };
  let later: ReturnType<typeof setTimeout> | undefined;
  const stopList = list.subscribe((state, previous) => {
    if (previous.listOpen && !state.listOpen && waiting !== undefined) later = setTimeout(back, 0);
  });
  document.addEventListener('focusin', onFocus);
  document.addEventListener('pointerdown', onPress, true);
  return () => {
    stopList();
    if (later !== undefined) clearTimeout(later);
    document.removeEventListener('focusin', onFocus);
    document.removeEventListener('pointerdown', onPress, true);
    waiting = undefined;
  };
}
