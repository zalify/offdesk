/**
 * Transient UI state: which dialog or popover is open. Kept apart from the
 * view store so opening a dialog never re-renders the stage.
 */

import { create } from 'zustand';
import type { Tool } from './view.ts';

/** The dialogs of the editor. */
export type DialogId = 'newSlide' | 'videoLink' | 'shortcuts' | 'table' | 'layoutCheck' | 'regenerate';

interface UiState {
  dialog: DialogId | null;
  /** Counts link requests (⌘K while typing); the format bar's link button opens on a change it sees while shown. */
  linkRequests: number;
  /** The shape tool picked last from the Shapes menu: the Shapes button's own part draws it again. */
  lastShape: Tool | null;
  open(dialog: DialogId): void;
  setLastShape(tool: Tool): void;
  close(): void;
  requestLink(): void;
}

/** The UI store. */
export const useUi = create<UiState>()((set) => ({
  dialog: null,
  linkRequests: 0,
  lastShape: null,
  setLastShape(tool) {
    set({ lastShape: tool });
  },
  open(dialog) {
    set({ dialog });
  },
  close() {
    set({ dialog: null });
  },
  requestLink() {
    set((state) => ({ linkRequests: state.linkRequests + 1 }));
  },
}));
