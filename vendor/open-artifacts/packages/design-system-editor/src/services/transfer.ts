import { uiText } from '../i18n/locale.ts';
import { create } from 'zustand';
import { toast } from '@openartifactsai/ui';
import { isArtifactError } from '@openartifactsai/runtime';
import { useFiles } from '../state/files.ts';

/** Connection and recovery are separate from whether the working copy is dirty. */
interface Transfer {
  disconnected: boolean;
  missingListing: boolean;
  refresh: 'idle' | 'reading' | 'failed';
  draft: 'none' | 'stored' | 'blocked';
  accessLost: boolean;
  paused: boolean;
  waiting: boolean;
  editingFile: string | null;
}

export const useTransfer = create<Transfer>()(() => ({
  disconnected: false, missingListing: false, refresh: 'idle', draft: 'none', accessLost: false, paused: false, waiting: false, editingFile: null,
}));

/** A change to the index must never re-enable writing after the host has refused access. */
export function lostAccess(error: unknown): boolean {
  if (!isArtifactError(error, 'not_writer') && !isArtifactError(error, 'not_granted')) return false;
  useTransfer.setState({ accessLost: true });
  useFiles.setState({ readOnly: true, save: 'readonly' });
  return true;
}

let lastWarning = -Infinity;
/** Explain an attempted edit without interrupting navigation, selection or copying. */
export function explainReadOnly(): boolean {
  const state = useFiles.getState();
  if (state.status !== 'ready' || !state.readOnly) return false;
  const now = performance.now();
  if (now - lastWarning >= 6_000) {
    lastWarning = now;
    const title = state.preview !== null ? uiText('Return to the current version to edit.')
      : state.readOnlyReason === 'code' ? uiText('Make changes in the source code and sync again.')
      : uiText('You can\u2019t edit this artifact.');
    toast.add({ title });
  }
  return true;
}
