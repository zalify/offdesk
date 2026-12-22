/** The first slide the start screen made, while "Change layout" may still swap it. */

import { create } from 'zustand';
import type { StartedSlide } from '../lib/start-layouts.ts';

export const useStarted = create<{ started: StartedSlide | null; changedElsewhere: boolean }>(() => ({ started: null, changedElsewhere: false }));

/** The table rows or columns picked on the stage, for the view context. */
export const usePickedLines = create<{ picked: { path: string; axis: 'row' | 'col'; lines: number[] } | null }>(() => ({ picked: null }));
