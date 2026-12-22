/**
 * The picture a dragged file can replace, while one is dragged over it
 * (see `lib/replace-drop.ts`): where to put the hint, and whether the key
 * that replaces is held. Set by `services/drop.ts`, drawn by
 * `ui/ReplaceHint.tsx`.
 */

import { create } from 'zustand';
import type { ReplaceSpot } from '../lib/replace-drop.ts';

export const useReplaceHint = create<{ spot: ReplaceSpot | null }>()(() => ({ spot: null }));
