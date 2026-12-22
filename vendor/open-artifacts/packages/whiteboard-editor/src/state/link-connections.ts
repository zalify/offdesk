/**
 * Pages shown in place of their link card that can be connected to the
 * board (their link's `preview.page`): which asked to read it since they
 * loaded, and which the person turned down or disconnected this session.
 * Neither is saved with the board.
 */

import type { ElementId } from '@openartifactsai/whiteboard-core';
import { create } from 'zustand';

interface LinkConnectionsState {
  /** Links whose page asked to read the board. */
  asked: ReadonlySet<ElementId>;
  /** Links the person said "Not now" to, or disconnected, this session. */
  declined: ReadonlySet<ElementId>;
  /** Records whether the page of link `id` asks to read the board. */
  setAsked(id: ElementId, asks: boolean): void;
  /** Records whether link `id` was turned down. */
  setDeclined(id: ElementId, declined: boolean): void;
}

function toggled(set: ReadonlySet<ElementId>, id: ElementId, on: boolean): ReadonlySet<ElementId> {
  if (set.has(id) === on) return set;
  const next = new Set(set);
  if (on) next.add(id);
  else next.delete(id);
  return next;
}

export const useLinkConnections = create<LinkConnectionsState>()((set, get) => ({
  asked: new Set(),
  declined: new Set(),
  setAsked(id, asks) {
    const asked = toggled(get().asked, id, asks);
    if (asked !== get().asked) set({ asked });
  },
  setDeclined(id, declined) {
    const next = toggled(get().declined, id, declined);
    if (next !== get().declined) set({ declined: next });
  },
}));
