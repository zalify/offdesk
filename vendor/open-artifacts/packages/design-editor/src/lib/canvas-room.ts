import { uiFormat, uiText } from '../i18n/locale.ts';
import type { Canvas } from '@openartifactsai/design-core';

/** Applies to new objects across all pages. Existing larger documents can still open, move and delete objects. */
export const CANVAS_NOTE_LIMIT = 200;
export const roomForNotes = (canvas: Canvas) => Math.max(0, CANVAS_NOTE_LIMIT - Object.keys(canvas.notes).length);

export type Adding = 'copy' | 'paste' | 'add' | 'undo' | 'redo';

export function roomRefusal(canvas: Canvas, count: number, action: Adding): string | null {
  const room = roomForNotes(canvas);
  if (count <= room) return null;
  const extra = Object.keys(canvas.notes).length + count - CANVAS_NOTE_LIMIT;
  const intro = room
    ? room === 1 ? uiText('Only 1 more object fits on this canvas.') : uiFormat`Only ${room} more objects fit on this canvas.`
    : uiFormat`This canvas is at its limit of ${CANVAS_NOTE_LIMIT} notes, shapes, drawings and images.`;
  if (action === 'undo' || action === 'redo') {
    const verb = action === 'undo' ? uiText('Undo') : uiText('Redo');
    const notice = count === 1 ? uiFormat`${verb} would bring back 1 object.` : uiFormat`${verb} would bring back ${count} objects.`;
    return `${notice} ${intro} ${uiFormat`Try ${verb} again when there\u2019s room.`}`;
  }
  const ask = !room ? uiFormat`Delete ${extra} first.`
    : action === 'paste' ? uiFormat`Delete ${extra} first or paste fewer.`
    : action === 'copy' ? uiFormat`Delete ${extra} first or copy fewer.`
    : uiFormat`Delete ${extra} first or add fewer.`;
  return `${intro} ${ask}`;
}
