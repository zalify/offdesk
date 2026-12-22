/**
 * Which picture's alt text field is open. The selection bar shows the field;
 * the context menu opens it here, which does nothing while the bar does not
 * show that picture's Alt text button (a layer is picked, crop mode).
 */

import { create } from 'zustand';
import type { ElementId } from '@openartifactsai/whiteboard-core';

/** The alt text field's state. */
export interface AltTextFieldState {
  /** The picture whose field is open. */
  id: ElementId | null;
  /** The picture whose Alt text button the selection bar shows. */
  shown: ElementId | null;
  open(id: ElementId): void;
  close(): void;
  /** Marks a picture's button as shown; the returned function marks it gone (closing its field). */
  show(id: ElementId): () => void;
}

/** The alt text field store. */
export const useAltTextField = create<AltTextFieldState>()((set, get) => ({
  id: null,
  shown: null,
  open(id) {
    if (get().shown === id) set({ id });
  },
  close() {
    set({ id: null });
  },
  show(id) {
    set({ shown: id });
    return () => {
      const state = get();
      if (state.shown === id) set({ shown: null });
      if (state.id === id) set({ id: null });
    };
  },
}));
