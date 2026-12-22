/**
 * Whether other viewers' cursors are drawn on the canvas: a choice of this
 * browser, kept between visits, switched from the canvas menu.
 */

import { uiText } from '../i18n/locale.ts';
import { create } from 'zustand';
import { announce } from './announce.ts';

const KEY = 'open-artifacts:design:others-cursors';

export const OTHERS_CURSORS = {
  item: uiText('Show others\u2019 cursors'),
  shown: uiText('Others\u2019 cursors shown'),
  hidden: uiText('Others\u2019 cursors hidden'),
} as const;

const stored = (): boolean => {
  try {
    return globalThis.localStorage?.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
};

export const useOthersCursors = create<{ shown: boolean }>(() => ({ shown: stored() }));

/** Shows or hides the other viewers' cursors, and says which. */
export function toggleOthersCursors(): void {
  const shown = !useOthersCursors.getState().shown;
  useOthersCursors.setState({ shown });
  try {
    if (shown) globalThis.localStorage?.removeItem(KEY);
    else globalThis.localStorage?.setItem(KEY, 'off');
  } catch {
    // Not kept: private browsing.
  }
  announce(shown ? OTHERS_CURSORS.shown : OTHERS_CURSORS.hidden);
}
