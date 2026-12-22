/**
 * Whether the board is its owner's alone: nobody else has it, so what the
 * board shares with everyone (the timer, snapping to the grid) is spoken of
 * as one person's. Taken as shared until the host says otherwise
 * (`services/alone.ts`).
 */

import { create } from 'zustand';

export const useAlone = create<{ alone: boolean }>()(() => ({ alone: false }));

/** The board is one person's alone (as far as the host has said). */
export function isBoardAlone(): boolean {
  return useAlone.getState().alone;
}
