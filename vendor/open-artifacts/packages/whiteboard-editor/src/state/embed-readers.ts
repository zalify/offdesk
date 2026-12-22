/**
 * Which embeds on the open page may change the board now, as their last
 * copy told them (an embed that can is described so on the board).
 */

import { uiText } from '../i18n/locale.ts';
import type { ElementId } from '@openartifactsai/whiteboard-core';
import { create } from 'zustand';

interface EmbedReadersState {
  changing: ReadonlySet<ElementId>;
  /** Records whether embed `id` may change the board. */
  mark(id: ElementId, canChange: boolean): void;
}

export const useEmbedReaders = create<EmbedReadersState>()((set, get) => ({
  changing: new Set(),
  mark(id, canChange) {
    const { changing } = get();
    if (changing.has(id) === canChange) return;
    const next = new Set(changing);
    if (canChange) next.add(id);
    else next.delete(id);
    set({ changing: next });
  },
}));

/** The id of the words that say an embed can change the board. */
export function embedCanChangeId(id: ElementId): string {
  return `wbcan:${id}`;
}

/** What describes an embed that can change the board. */
export const EMBED_CAN_CHANGE_WORDS = uiText('It can change the board.');
