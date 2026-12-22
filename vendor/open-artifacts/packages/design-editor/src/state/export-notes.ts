/**
 * The Export notes dialog: every note of the last export, opened from its
 * toast's Details.
 */

import { create } from 'zustand';

export interface ExportNotesState {
  /** The notes shown, or null while the dialog is shut. */
  notes: readonly string[] | null;
  show(notes: readonly string[]): void;
  close(): void;
}

export const useExportNotes = create<ExportNotesState>((set) => ({
  notes: null,
  show: (notes) => set({ notes: [...notes] }),
  close: () => set({ notes: null }),
}));
