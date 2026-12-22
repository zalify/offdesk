import { create } from 'zustand';

export interface PinChoice {
  hidden: boolean;
}

/** The host controls the menu. The page owns the per-artifact choice, including when storage is unavailable. */
export function createPinChoice(key: () => string) {
  const usePinsChoice = create<PinChoice>()(() => ({ hidden: false }));
  function loadPinsChoice(): void {
    let hidden = false;
    try {
      hidden = globalThis.localStorage?.getItem(key()) === '1';
    } catch { /* use the default for this view */ }
    usePinsChoice.setState({ hidden });
  }
  function setPinsHidden(hidden: boolean): void {
    usePinsChoice.setState({ hidden });
    try {
      const storage = globalThis.localStorage;
      if (hidden) storage?.setItem(key(), '1');
      else storage?.removeItem(key());
    } catch { /* the live choice still applies */ }
  }
  function pinsChoiceWord(): 'shown' | 'hidden' {
    return usePinsChoice.getState().hidden ? 'hidden' : 'shown';
  }
  return { usePinsChoice, loadPinsChoice, setPinsHidden, pinsChoiceWord };
}
