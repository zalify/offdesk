/**
 * Showing or hiding other people's cursors (a preference of this viewer):
 * hidden, only the person followed still shows, and a cursor chat line
 * shows without its cursor.
 */

import { uiText } from '../i18n/locale.ts';
import { usePreferences } from '../state/preferences.ts';
import { announce } from './announce.ts';

export const CURSOR_WORDS = {
  show: uiText('Show others\u2019 cursors'),
  shown: uiText('Others\u2019 cursors shown'),
  hidden: uiText('Others\u2019 cursors hidden'),
} as const;

/** Shows or hides others' cursors, saying which. */
export function toggleOthersCursors(): void {
  const on = !usePreferences.getState().othersCursors;
  usePreferences.getState().setOthersCursors(on);
  announce(on ? CURSOR_WORDS.shown : CURSOR_WORDS.hidden);
}
