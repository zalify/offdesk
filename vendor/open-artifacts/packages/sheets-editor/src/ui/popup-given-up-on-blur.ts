import * as React from 'react';
import { listenToPlaceholderPopup } from '../charts/chart-placeholders-values.ts';
import type { PlaceholderPopupHandler } from '../charts/chart-placeholders-values.ts';
/** What a popup that gives up when the caret is taken from it gets: whether it gave up, where to hold it, and how to note it took the caret. */
export interface PopupGivenUpOnBlur {
  isGivenUp: boolean;
  holdPopup: (popup: HTMLElement | null) => void;
  noteFocus: () => void;
}
export function usePopupGivenUpOnBlur(isOpen: boolean, giveUp: () => void): PopupGivenUpOnBlur {
  let [isGivenUp, setIsGivenUp] = React.useState(false);
  if (!isOpen && isGivenUp) setIsGivenUp(false);
  let wasFocusedRef = React.useRef(false);
  let popupRef = React.useRef<HTMLElement | null>(null);
  let giveUpUnlessFocused = React.useEffectEvent(() => {
    if (!isOpen || wasFocusedRef.current) return;
    setIsGivenUp(true);
    giveUp();
  });
  React.useLayoutEffect(() => listenToPlaceholderPopup(popupRef, () => giveUpUnlessFocused()), []);
  React.useLayoutEffect(() => {
    if (!isOpen) return;
    wasFocusedRef.current = false;
    let takeBack = () => setIsGivenUp(false);
    window.addEventListener('focus', takeBack);
    return () => window.removeEventListener('focus', takeBack);
  }, [isOpen]);
  let [handlers] = React.useState(
    () => ({
      holdPopup: (popup: HTMLElement | null) => {
        popupRef.current = popup;
      },
      noteFocus: () => {
        wasFocusedRef.current = true;
      },
    }),
  );
  return {
    isGivenUp,
    ...handlers,
  };
}
/** Whether a value has a parent element to walk up from (the `this` of a call to `focus` may be the window). */
export const isElementLike = (input: unknown): input is Node => typeof input === 'object' && input !== null && 'parentElement' in input;
/** The popups listening for the caret being taken from a placeholder in them. */
export const popupGiveUpHandlers = new Set<PlaceholderPopupHandler>();
