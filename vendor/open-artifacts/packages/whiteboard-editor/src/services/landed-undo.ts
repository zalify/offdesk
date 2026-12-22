/**
 * Hands ⌘Z in a text being typed in to the board for a picture that just
 * landed (see `lib/landed-undo.ts`): until something is typed there, or the
 * text is gone.
 */

import { afterBoardHistory, boardTakesKey, LANDED_UNDO_START } from '../lib/landed-undo.ts';
import { useHistory } from '../state/history.ts';
import { redo, undo } from './commands.ts';
import { undoKeyCommand } from './keyboard.ts';

/** Lets ⌘Z and ⇧⌘Z in `field` take back (and bring again) the board change just made. */
export function handLandedUndo(field: HTMLElement): void {
  let state = LANDED_UNDO_START;
  let { redoDepth: depth, changes } = useHistory.getState();
  let redoing = false;
  const done = new AbortController();
  const stopHistory = useHistory.subscribe((history) => {
    if (history.changes === changes) return;
    changes = history.changes;
    const undone = history.redoDepth > depth;
    depth = history.redoDepth;
    state = afterBoardHistory(state, undone, redoing);
    if (state.over || !field.isConnected) done.abort();
  });
  done.signal.addEventListener('abort', stopHistory, { once: true });
  field.addEventListener('input', () => done.abort(), { signal: done.signal });
  field.addEventListener(
    'keydown',
    (event) => {
      const command = undoKeyCommand(event);
      if (command === undefined || event.defaultPrevented || !boardTakesKey(state, command)) return;
      event.preventDefault();
      event.stopPropagation();
      redoing = command === 'redo';
      try {
        if (command === 'undo') undo();
        else redo();
      } finally {
        redoing = false;
      }
    },
    { signal: done.signal },
  );
}
