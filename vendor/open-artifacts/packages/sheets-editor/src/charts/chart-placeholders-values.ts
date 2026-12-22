import { popupGiveUpHandlers } from '../ui/popup-given-up-on-blur.ts';
import * as React from 'react';
/** A popup of a placeholder that is given up when the caret is taken from it, and how it is told. */
export interface PlaceholderPopupHandler {
  popup: React.RefObject<HTMLElement | null>;
  tell: () => void;
}
/** Listens for the caret being taken from a popup; returns how to stop. */
export function listenToPlaceholderPopup(popup: React.RefObject<HTMLElement | null>, tell: () => void): () => void {
  let handler: PlaceholderPopupHandler = {
    popup,
    tell,
  };
  return (popupGiveUpHandlers.add(handler), () => void popupGiveUpHandlers.delete(handler));
}
