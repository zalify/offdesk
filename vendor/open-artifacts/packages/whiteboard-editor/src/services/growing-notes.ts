/**
 * A note typed taller rises over what it grows to cover, by the height the
 * page draws it at: while it is being typed into it is drawn over those
 * items, and when typing ends it is put above them, in the same undo step
 * as the typing.
 */

import { uiText } from '../i18n/locale.ts';
import { elementBounds, type Box, type NoteElement } from '@openartifactsai/whiteboard-core';
import { editCoalesceKey } from '../elements/TextEditor.tsx';
import { setRisingElements } from '../elements/view-state.ts';
import { growingNoteRise, withGrowingNoteRisen } from '../lib/rising-notes.ts';
import { changeBoard, useBoard } from '../state/board.ts';
import { currentMeasures, useMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';

/** The note being typed into, as it was when typing began, with its bounds then. */
let typing: { note: NoteElement; box: Box } | undefined;
/** Whether this module drew items as rising (so it only clears what it set). */
let showing = false;

function show(ids: readonly string[]): void {
  if (ids.length === 0 && !showing) return;
  showing = ids.length > 0;
  setRisingElements(ids);
}

function typedNote(): NoteElement | undefined {
  const editing = useSelection.getState().editing;
  if (editing?.kind !== 'element') return undefined;
  const element = useBoard.getState().byId.get(editing.id);
  return element?.type === 'note' ? element : undefined;
}

function finish(): void {
  const start = typing;
  typing = undefined;
  show([]);
  if (start === undefined) return;
  const measures = currentMeasures();
  changeBoard(
    (board) => {
      const content = withGrowingNoteRisen(board.content, start.note, start.box, measures);
      return content === board.content ? board : { ...board, content };
    },
    { label: uiText('Edit text'), coalesce: editCoalesceKey(start.note.id) },
  );
}

function update(): void {
  const note = typedNote();
  if (note === undefined || (typing !== undefined && typing.note.id !== note.id)) finish();
  if (note === undefined) return;
  if (typing === undefined) {
    const box = elementBounds(note, currentMeasures());
    if (box === undefined) return;
    typing = { note, box };
  }
  const rise = growingNoteRise(useBoard.getState().board.content, typing.note, typing.box, currentMeasures());
  show(rise?.all ?? []);
}

/** Starts following notes as they are typed into; returns the function that stops it. */
export function installGrowingNotes(): () => void {
  const stops = [useSelection.subscribe(update), useMeasures.subscribe(update), useBoard.subscribe(update)];
  return () => {
    for (const stop of stops) stop();
    typing = undefined;
    show([]);
  };
}
