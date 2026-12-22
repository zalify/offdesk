import { uiFormat, uiText } from '../i18n/locale.ts';

/** What undo and redo say beyond Undone and Redone. */

/** What an undo or redo says about the slides it left alone because they were edited elsewhere. */
export function sparedSlidesWords(direction: 'undo' | 'redo', numbers: readonly number[]): string {
  if (numbers.length === 1) {
    return direction === 'undo'
      ? uiFormat`Slide ${numbers[0]} was edited elsewhere, so your earlier changes to it can\u2019t be undone.`
      : uiFormat`Slide ${numbers[0]} was edited elsewhere, so changes you undid in it can\u2019t be redone.`;
  }
  return direction === 'undo'
    ? uiFormat`${numbers.length} slides were edited elsewhere, so your earlier changes to them can\u2019t be undone.`
    : uiFormat`${numbers.length} slides were edited elsewhere, so changes you undid in them can\u2019t be redone.`;
}

/** While typing: what undo or redo says when the text has nothing left to undo but the deck has. */
export function escapeFirstWords(direction: 'undo' | 'redo', deckCan: boolean): string {
  if (!deckCan) return direction === 'undo' ? uiText('Nothing to undo') : uiText('Nothing to redo');
  return direction === 'undo' ? uiText('To undo earlier changes, press Escape first') : uiText('To redo, press Escape first');
}
