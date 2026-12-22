/**
 * When the looks show over the stage. They show while nothing of the film is made, and again when the agent writes
 * new ones; making the film, closing them, or the agent starting on the film puts them away.
 */

export interface LooksShown {
  /** The looks as read, or `null` when there are none. */
  text: string | null;
  /** The film has a cut or a version. */
  made: boolean;
  /** The agent is working on the film. */
  turn: boolean;
  shown: boolean;
  /** Out of the way while the agent works, back once it stops. */
  aside: boolean;
  /** Closed during this turn of the agent's: new looks written in it stay closed. */
  closedInTurn: boolean;
}

export type LooksInput = Pick<LooksShown, 'text' | 'made' | 'turn'>;

export const firstShown = (input: LooksInput): LooksShown => ({ ...input, shown: !input.made, aside: false, closedInTurn: false });

export function nextShown(was: LooksShown, now: LooksInput): LooksShown {
  if (now.text === was.text && now.made === was.made && now.turn === was.turn) return was;
  const rewritten = now.text !== was.text;
  const turnBegan = now.turn && !was.turn;
  const justMade = now.made && !was.made;
  const shown = was.closedInTurn || justMade ? false : rewritten ? !now.made || was.text !== null : was.shown && !(now.made && turnBegan);
  return {
    ...now,
    shown,
    aside: now.turn && !rewritten && (turnBegan || was.aside),
    closedInTurn: was.closedInTurn && now.turn,
  };
}

export const closeShown = (was: LooksShown): LooksShown => ({ ...was, shown: false, closedInTurn: was.turn });

export const looksVisible = (state: LooksShown): boolean => state.text !== null && state.shown && !state.aside;
