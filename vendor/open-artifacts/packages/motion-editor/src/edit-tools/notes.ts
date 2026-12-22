/**
 * A short note over the editing tools about what was just done, with a way to take it back ("Scene deleted", Undo).
 * It stays while the person works elsewhere on the page. It goes when another note takes its place, when what can
 * be undone changes (anything done or undone since), or when the person presses or moves keyboard focus onto what
 * it covers. Its Undo takes back only the step the note is about.
 */

import { create } from 'zustand';
import { toast } from '@openartifactsai/ui';
import { topUndo, undo, undoneEntry, useUndo, type UndoEntry } from '../engine/undo.ts';
import { agentName, useWorking } from '../stores/working.ts';
import { UNDO_WHILE_WORKING } from '../clips/words.ts';
import { whenReady } from './when-ready.ts';
import { filmBehind } from './film-behind.ts';

export interface ToolbarNote {
  /** What the note is about; a later note with the same key takes its place. */
  key: string;
  text: string;
  /** The button's text; pressing it undoes the step the note is about. */
  action?: string;
  /** Where focus goes when the note closes while it held focus (its Undo was pressed, say). */
  back?: () => HTMLElement | null;
}

interface ShownNote extends ToolbarNote {
  /** The undo step the note's button takes back: the last one when the note came. */
  step: UndoEntry | null;
}

/** `placed` counts the editing tools on the page; while there are none, a note shows as a toast instead. */
export const useToolbarNotes = create<{ note: ShownNote | null; placed: number }>()(() => ({ note: null, placed: 0 }));

/** Undoes the note's step, if it is still the last one; `false` (after saying why) when it did not. */
export function undoNoteStep(note: ShownNote): boolean {
  if (note.step === null || topUndo() !== note.step || undoneEntry(note.step)) return false;
  if (useWorking.getState().activity === 'working') {
    toast.add({ title: UNDO_WHILE_WORKING(agentName()) });
    return false;
  }
  undo();
  return true;
}

let stopWatching: (() => void) | null = null;

/** Closes the note once anything is done or undone after it. */
function watchUndo(key: string): void {
  stopWatching?.();
  const stop = useUndo.subscribe(() => closeToolbarNote(key, true));
  stopWatching = () => {
    stop();
    stopWatching = null;
  };
}

export function showToolbarNote(note: ToolbarNote): void {
  const shown: ShownNote = { ...note, step: note.action === undefined ? null : topUndo() };
  if (useToolbarNotes.getState().placed > 0) {
    useToolbarNotes.setState({ note: shown });
    watchUndo(note.key);
    return;
  }
  const action = note.action;
  const ready = (): boolean => !filmBehind() && useWorking.getState().activity !== 'working';
  toast.add({ title: note.text, ...(action === undefined ? {} : { actionProps: { children: action, onClick: () => void whenReady(ready, () => void undoNoteStep(shown)) } }) });
}

/** The editing tools are on the page until the returned function runs. */
export function placeToolbarNotes(): () => void {
  useToolbarNotes.setState((state) => ({ placed: state.placed + 1 }));
  return () => {
    if (useToolbarNotes.getState().placed <= 1) stopWatching?.();
    useToolbarNotes.setState((state) => ({ placed: state.placed - 1, note: state.placed <= 1 ? null : state.note }));
  };
}

/** Where the note is on the page, while it shows. */
let noteBox: HTMLElement | null = null;

/** The note's element on the page (`null` once it goes). */
export function placeNoteBox(element: HTMLElement | null): void {
  noteBox = element;
}

/** The element lies under the note: within its width, and overlapping it top to bottom. */
export function underNote(element: Element | null): boolean {
  if (noteBox === null || element === null || noteBox.contains(element)) return false;
  const note = noteBox.getBoundingClientRect();
  const box = element.getBoundingClientRect();
  return note.left <= box.left && box.right <= note.right && note.top < box.bottom && box.top < note.bottom;
}

/**
 * Takes the note away; with a key, only that note. `changed`: it goes because something was done or undone since,
 * so focus held in it moves to where the note says.
 */
export function closeToolbarNote(key?: string, changed = false): void {
  const { note } = useToolbarNotes.getState();
  if (note === null || (key !== undefined && note.key !== key)) return;
  const held = noteBox !== null && document.activeElement !== null && noteBox.contains(document.activeElement);
  stopWatching?.();
  useToolbarNotes.setState({ note: null });
  if (changed && held) note.back?.()?.focus({ preventScroll: true });
}
