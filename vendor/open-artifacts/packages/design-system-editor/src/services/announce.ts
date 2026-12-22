/** Announce changes and offer Undo for reversible removals on every device. */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { announce } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { useFiles } from '../state/files.ts';
import { keepFocusThroughStep } from '../lib/history-focus.ts';
import { fileNames } from '../lib/file-names.ts';

/** `Added {name}`, read out to screen readers. */
export function announceAdded(name: string): void {
  announce(uiFormat`Added ${name}`);
}

export function stepHistory(redo: boolean): void {
  const state = useFiles.getState();
  const refocus = keepFocusThroughStep();
  const result = redo ? state.redoStep() : state.undoStep();
  refocus();
  if (typeof result === 'object') {
    const what = fileNames(result.skipped);
    toast.add({
      title: redo ? uiText('Nothing to redo there any more: {what} changed since.', { what })
        : uiText('Nothing to undo there any more: {what} changed since.', { what }),
      type: 'warning',
    });
  }
}

/** The viewer took another version of a file: the edits to it before then leave the undo history, and the toast says so. */
export function forgetEditsTo(path: string): void {
  if (!useFiles.getState().forgetEdits(path)) return;
  toast.add({ title: uiText('{names} has changed since, so your earlier edits to it can no longer be undone from here.', { names: fileNames([path]) }) });
}

/** Reports a change the files store can undo; the toast goes once the undo history moves. */
export function announceUndoable(message: string): void {
  const steps = useFiles.getState().undo;
  let stop = (): void => {};
  const id = toast.add({
    // Replace even a fading notice so its button cannot move the next one under the pointer.
    id: 'design-system-undo',
    title: message,
    onClose: () => stop(),
    actionProps: {
      children: uiText('Undo'),
      onClick: () => {
        // An unrelated edit can also dismiss the notice while a press is in progress.
        if (useFiles.getState().undo !== steps) return;
        stop();
        toast.close(id);
        stepHistory(false);
      },
    },
  });
  stop = useFiles.subscribe((state) => {
    if (state.undo === steps) return;
    stop();
    toast.close(id);
  });
}

/** Reports a removal: `Removed {name}`. One the files store cannot undo (a file moved away) is only read out. */
export function announceRemoved(name: string, undoable = true): void {
  if (undoable) announceUndoable(uiFormat`Removed ${name}`);
  else announce(uiFormat`Removed ${name}`);
}

/** Reports files deleted for good (the version history keeps them): by name when one, else how many. */
export function announceDeletedFiles(paths: readonly string[]): void {
  announce(paths.length === 1 ? uiFormat`Deleted ${paths[0]!.split('/').pop()}` : uiFormat`Deleted ${paths.length} files`);
}

/** Reports a deletion: `Deleted {name}`. */
export function announceDeleted(name: string): void {
  announceUndoable(uiFormat`Deleted ${name}`);
}
