/**
 * A picture that lands while a text is typed in: until something is typed
 * there, ⌘Z in the text takes the picture back off the board and ⇧⌘Z puts
 * it back. Counts the board's undo steps above the picture's: ⌘Z goes to
 * the board while the picture's step is the latest (0), ⇧⌘Z once it was
 * undone (-1). Anything new done on the board after undoing it ends this.
 *
 * Pure: unit-tested. `services/landed-undo.ts` follows the history and the
 * text.
 */

/** Board steps above the landed picture's, and whether the text has its keys back for good. */
export interface LandedUndo {
  above: number;
  over: boolean;
}

export const LANDED_UNDO_START: LandedUndo = { above: 0, over: false };

/** After a change to the board's history: `undone` for an undo, `redoing` while the text's own ⇧⌘Z runs. */
export function afterBoardHistory(state: LandedUndo, undone: boolean, redoing: boolean): LandedUndo {
  if (state.over) return state;
  if (state.above < 0 && !undone && !redoing) return { above: state.above, over: true };
  return { above: state.above + (undone ? -1 : 1), over: false };
}

/** Whether `command` pressed in the text goes to the board now. */
export function boardTakesKey(state: LandedUndo, command: 'undo' | 'redo'): boolean {
  return !state.over && state.above === (command === 'undo' ? 0 : -1);
}
