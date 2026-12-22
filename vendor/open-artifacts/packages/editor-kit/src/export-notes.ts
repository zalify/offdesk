/**
 * The Export notes dialog: every note an export left (what it could not do as asked), opened from the Details of
 * the notice that shows the first one.
 */

import { create } from 'zustand';

/** The Export notes dialog. */
export interface ExportNotesState {
  open: boolean;
  /** The notes listed, kept while the dialog closes. */
  notes: readonly string[];
  show(notes: readonly string[]): void;
  close(): void;
}

export const useExportNotes = create<ExportNotesState>()((set) => ({
  open: false,
  notes: [],
  show: (notes) => set({ open: true, notes: [...new Set(notes)] }),
  close: () => set({ open: false }),
}));
