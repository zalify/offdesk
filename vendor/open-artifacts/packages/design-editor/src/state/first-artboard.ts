/** The starter artboard this viewer added from the start card, and whether they changed it first (`editedFirst`). */

import { create } from 'zustand';
import type { StarterSize } from '../lib/starter.ts';

export interface StartedArtboard {
  path: string;
  size: StarterSize;
  source: string;
  /** Changed since it was added (it stays so). */
  touched: boolean;
  /** Someone else (the agent) wrote to the project since. */
  othersSince: boolean;
}

export const useFirstArtboard = create<{ started: StartedArtboard | null; editedFirst: boolean }>()(() => ({ started: null, editedFirst: false }));
