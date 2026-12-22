/** Which scene card on the strip has keyboard focus, for keys that act on a scene (a card is a `[data-scene-button]`). */

import { create } from 'zustand';

export interface FocusedSceneCard {
  /** The card's place on the strip. */
  index: number;
  /** Its scene's id; `null` for a chapter. */
  key: string | null;
}

export const useSceneStripFocus = create<{ card: FocusedSceneCard | null }>()(() => ({ card: null }));

/** The scene card with keyboard focus now, or `null`. */
export const focusedSceneCard = (): FocusedSceneCard | null => useSceneStripFocus.getState().card;

export function setFocusedSceneCard(card: FocusedSceneCard | null): void {
  const was = useSceneStripFocus.getState().card;
  if (was?.index === card?.index && was?.key === card?.key) return;
  useSceneStripFocus.setState({ card });
}
