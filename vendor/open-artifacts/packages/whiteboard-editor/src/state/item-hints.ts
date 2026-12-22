/**
 * The key hints the viewer has acted on, so they stop being said: the edit
 * key once used, the way off the board once taken, the turn, resize and
 * menu keys once pressed (see `lib/item-hints.ts`). The hint ids the item the viewer is on
 * is described by, kept current by `services/item-hints.ts`.
 */

import { create } from 'zustand';
import type { ElementId } from '@openartifactsai/whiteboard-core';

/** Which hints the viewer has acted on. */
export interface UsedHints {
  edit: boolean;
  leave: boolean;
  turn: boolean;
  /** ⌘/Ctrl with the arrow keys resized the selection. */
  resize: boolean;
  /** The item menu was opened on a selection. */
  menu: boolean;
}

/** The hints acted on in this visit. */
export const useUsedHints = create<UsedHints>()(() => ({ edit: false, leave: false, turn: false, resize: false, menu: false }));

/** Notes that the viewer acted on a hint. */
export function noteHintUsed(which: keyof UsedHints): void {
  if (!useUsedHints.getState()[which]) useUsedHints.setState({ [which]: true });
}

/** The item the viewer is on and the hint ids it is described by. */
export const useCurrentItemHints = create<{ id: ElementId | null; describedBy: string | undefined }>()(() => ({ id: null, describedBy: undefined }));
