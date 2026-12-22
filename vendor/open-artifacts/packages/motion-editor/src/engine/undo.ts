/**
 * Undo for changes made by hand (a retyped line, a color, a typeface, a layer moved, a scene recut). Each feature
 * pushes an entry whose `undo` and `redo` write its record back; Mod+Z and Mod+Shift+Z run them and a toast says what.
 */

import { create } from 'zustand';
import { toast } from '@openartifactsai/ui';
import { isInlineDisplay } from '../host/display-mode.ts';
import { TEXT_ENTRY_SELECTOR } from '../keyboard/install.ts';
import { shortcuts, type KeyRegistry } from '../keyboard/registry.ts';
import { registerUndoKeys } from './undo-keys.ts';
import { UndoStack, type UndoEntry } from './undo-stack.ts';
import { NOTHING_TO_REDO, NOTHING_TO_UNDO, redid, undid } from './words.ts';

export type { UndoDeclined, UndoEntry } from './undo-stack.ts';
export { UNDO_QUIET } from './undo-stack.ts';

const stack = new UndoStack();

/** Whether there is anything to undo or redo, for buttons. */
export const useUndo = create<{ canUndo: boolean; canRedo: boolean }>()(() => ({ canUndo: false, canRedo: false }));

const publish = (): void => useUndo.setState({ canUndo: stack.canUndo, canRedo: stack.canRedo });

/** Entries pushed while {@link joinUndo} runs, gathered into one. */
let joining: UndoEntry[] | null = null;

/** Records a change made by hand, after it was written. */
export function pushUndo(entry: UndoEntry): void {
  if (joining !== null) return void joining.push(entry);
  stack.push(entry);
  publish();
}

/**
 * Runs `change`, whose writes (by any feature) become one undo step named `label`. A change that returns false has
 * failed: what it already wrote is taken back.
 */
export function joinUndo(label: string, change: () => boolean | void): boolean {
  if (joining !== null) return change() !== false;
  const gathered: UndoEntry[] = [];
  joining = gathered;
  let ok = false;
  try {
    ok = change() !== false;
  } finally {
    joining = null;
  }
  if (!ok) {
    for (const entry of [...gathered].reverse()) entry.undo();
    return false;
  }
  if (gathered.length === 0) return true;
  pushUndo(
    gathered.length === 1
      ? { ...gathered[0]!, label, undid: undefined, redid: undefined }
      : {
          label,
          undo: () => {
            for (const entry of [...gathered].reverse()) entry.undo();
          },
          redo: () => {
            for (const entry of gathered) entry.redo();
          },
        },
  );
  return true;
}

/** The entry an undo would take back, or `null`. */
export const topUndo = (): UndoEntry | null => stack.top;

/** The entry a redo would bring back, or `null`. */
export const nextRedo = (): UndoEntry | null => stack.next;

/** The entry waits to be redone. */
export const undoneEntry = (entry: UndoEntry): boolean => stack.undone(entry);

/** The entry is still in the history. */
export const heldEntry = (entry: UndoEntry): boolean => stack.holds(entry);

/** Takes an entry out of what can be undone. */
export function dropUndo(entry: UndoEntry): boolean {
  const dropped = stack.drop(entry);
  if (dropped) publish();
  return dropped;
}

function run(step: () => UndoEntry | null, said: (entry: UndoEntry) => string, none: string): void {
  let entry: UndoEntry | null;
  try {
    entry = step();
  } catch (error) {
    console.warn('video: undo failed', error);
    entry = null;
  }
  publish();
  if (entry === null) return void toast.add({ title: none });
  if (stack.quiet) return;
  const declined = stack.declined;
  if (declined === null) toast.add({ title: said(entry) });
  else if (declined.said !== null) toast.add({ title: declined.said });
}

export function undo(): void {
  run(() => stack.undo(), (entry) => entry.undid ?? undid(entry.label), NOTHING_TO_UNDO);
}

export function redo(): void {
  run(() => stack.redo(), (entry) => entry.redid ?? redid(entry.label), NOTHING_TO_REDO);
}

/** Forgets every entry (the film was replaced). */
export function clearUndo(): void {
  stack.clear();
  publish();
}

/** The focus is in a field that has its own undo. */
const inTextField = (): boolean => typeof document !== 'undefined' && document.activeElement?.closest(TEXT_ENTRY_SELECTOR) != null;

/** The undo keys (`undo-keys.ts`); none when the page is shown inline. */
export function registerUndoShortcuts(registry: KeyRegistry = shortcuts): () => void {
  return registerUndoKeys(registry, { undo, redo, inTextField }, isInlineDisplay());
}
