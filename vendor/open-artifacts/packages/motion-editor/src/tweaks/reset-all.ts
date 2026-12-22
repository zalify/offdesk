/**
 * Takes back every change made by hand at once: retyped text, colors, typefaces, layer retouches, scene recuts and titles,
 * in that order, as one step to undo. Undo puts back each record that is still gone; a record written again since is
 * left as it is now.
 */

import { announce } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { HAND_TITLES_MODULE, RECOLORED_MODULE, RECUT_MODULE, REFACED_MODULE, RETOUCHED_MODULE, RETYPED_MODULE, TUNED_MODULE } from '@openartifactsai/motion-core';
import { pushUndo, topUndo, undo } from '../engine/undo.ts';
import { whenReady } from '../edit-tools/when-ready.ts';
import { filmBehind } from '../edit-tools/film-behind.ts';
import * as toolWords from '../edit-tools/words.ts';
import { useExport } from '../export/store.ts';
import { recordText, writeRecord } from './record-documents.ts';
import * as words from './words.ts';

export const RESET_RECORDS = [RETYPED_MODULE, RECOLORED_MODULE, REFACED_MODULE, RETOUCHED_MODULE, RECUT_MODULE, HAND_TITLES_MODULE, TUNED_MODULE] as const;

interface SavedRecord {
  name: string;
  text: string;
}

function deleteAll(saved: readonly SavedRecord[]): SavedRecord[] {
  const deleted: SavedRecord[] = [];
  for (const record of saved) {
    if (recordText(record.name) !== record.text) continue;
    if (!writeRecord(record.name, null)) break;
    deleted.push(record);
  }
  return deleted;
}

function putBack(saved: readonly SavedRecord[]): void {
  let refused = false;
  for (const record of saved) {
    if (recordText(record.name) !== null) continue;
    if (!writeRecord(record.name, record.text)) refused = true;
  }
  if (refused) toast.add({ title: words.UNDO_CANT_RUN });
  else announce(words.ALL_BROUGHT_BACK);
}

/** Resets every record that holds changes; `false` when there was nothing to reset or nothing could be. */
export function resetAllChanges(): boolean {
  const saved = RESET_RECORDS.flatMap((name): SavedRecord[] => {
    const text = recordText(name);
    return text === null ? [] : [{ name, text }];
  });
  const deleted = deleteAll(saved);
  if (deleted.length === 0) return false;
  const step = {
    label: words.RESET_ALL,
    undo: () => putBack(deleted),
    redo: () => void deleteAll(deleted),
  };
  pushUndo(step);
  // Its Undo waits while Export is open or the film is still updating, then takes the reset back if nothing came after.
  const ready = (): boolean => !useExport.getState().open && !filmBehind();
  const id: string = toast.add({
    title: words.ALL_RESET,
    actionProps: {
      children: toolWords.UNDO,
      onClick: () => {
        const busy = (): string => (useExport.getState().open ? toolWords.WAITING_FOR_EXPORT : toolWords.UPDATING_ANIMATION);
        if (!ready()) toast.update(id, { timeout: 0, actionProps: { children: busy(), 'aria-busy': true } });
        whenReady(ready, () => {
          toast.close(id);
          if (topUndo() === step) undo();
        });
      },
    },
  });
  return true;
}
