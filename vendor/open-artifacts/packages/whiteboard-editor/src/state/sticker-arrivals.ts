/**
 * Drawn stickers that just came onto the board (placed here, by someone
 * else, or by an undo), so their view draws them in and moves them once.
 * Stickers there when the board loaded stay still.
 */

import { create } from 'zustand';
import { stickerDrawingOf, type ElementId } from '@openartifactsai/whiteboard-core';
import { useBoard } from './board.ts';

interface StickerArrivals {
  ids: ReadonlySet<ElementId>;
}

export const useStickerArrivals = create<StickerArrivals>()(() => ({ ids: new Set() }));

// From the start: the first drawn sticker on a board with none has no view yet to start it.
useBoard.subscribe((state, previous) => {
  if (state.byId === previous.byId || previous.status !== 'ready') return;
  const fresh: ElementId[] = [];
  for (const [id, element] of state.byId) {
    if (element.type === 'sticker' && !previous.byId.has(id) && stickerDrawingOf(element) !== undefined) fresh.push(id);
  }
  if (fresh.length === 0) return;
  useStickerArrivals.setState(({ ids }) => ({ ids: new Set([...ids, ...fresh]) }));
});

/** Whether a sticker is still arriving. */
export function useStickerArriving(id: ElementId): boolean {
  return useStickerArrivals((state) => state.ids.has(id));
}

/** A sticker finished arriving. */
export function stickerArrived(id: ElementId): void {
  const { ids } = useStickerArrivals.getState();
  if (!ids.has(id)) return;
  const next = new Set(ids);
  next.delete(id);
  useStickerArrivals.setState({ ids: next });
}
