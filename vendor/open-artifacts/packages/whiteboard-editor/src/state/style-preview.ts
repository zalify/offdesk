/**
 * A style shown on the board for a moment: the Style menu previews the
 * style under the pointer or focus on the selected drawings, without
 * changing them.
 */

import { create } from 'zustand';
import type { DrawingStyle, ElementId } from '@openartifactsai/whiteboard-core';

/** The style preview's state. */
export interface StylePreviewState {
  ids: ReadonlySet<ElementId>;
  style: DrawingStyle | undefined;
  show(ids: readonly ElementId[], style: DrawingStyle): void;
  clear(): void;
}

const NONE: ReadonlySet<ElementId> = new Set();

/** The style preview store. */
export const useStylePreview = create<StylePreviewState>()((set, get) => ({
  ids: NONE,
  style: undefined,
  show(ids, style) {
    set({ ids: new Set(ids), style });
  },
  clear() {
    if (get().style !== undefined) set({ ids: NONE, style: undefined });
  },
}));

/** The style an element shows while previewed, if any. */
export function usePreviewedStyle(id: ElementId): DrawingStyle | undefined {
  return useStylePreview((state) => (state.style !== undefined && state.ids.has(id) ? state.style : undefined));
}
