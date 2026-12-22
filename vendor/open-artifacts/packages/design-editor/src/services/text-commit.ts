import { uiText } from '../i18n/locale.ts';
import { announce } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { useView } from '../state/view.ts';
import { boardApi } from './frames.ts';

// A frame reports the end of the edit synchronously, including the case where no words changed.
// Don't let the next command go ahead merely because focus (or the editable element) went away.
let pending: { board: string; written?: boolean } | null = null;

export function textEditFinished(board: string, written: boolean): void {
  if (pending?.board === board) pending.written = written;
}

export function commitTextEdit(): boolean {
  const { textEdit } = useView.getState();
  if (!textEdit) return true;
  if (pending) {
    announce(uiText('Still updating the text. Try again in a moment.'));
    return false;
  }
  const { board } = textEdit;
  pending = { board };
  try {
    boardApi(board)?.endTextEdit(true);
    if (pending.written && !useView.getState().textEdit) return true;
    const message = uiText('Text not updated, so nothing was done. Try again.');
    if (pending.written === undefined) toast.add({ title: message });
    announce(message);
    return false;
  } finally {
    pending = null;
  }
}
