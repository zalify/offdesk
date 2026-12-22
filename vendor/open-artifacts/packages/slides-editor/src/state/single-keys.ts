/**
 * Whether keys without a modifier (T, R, K, C, ], 1–9…) run commands. Kept
 * for this device; on until it is switched off in Keyboard shortcuts.
 */

import { create } from 'zustand';

const STORE_KEY = 'open-artifacts.slides.single-keys';

function stored(): boolean {
  try {
    return globalThis.localStorage?.getItem(STORE_KEY) !== '0';
  } catch {
    return true;
  }
}

interface SingleKeysState {
  on: boolean;
  set(on: boolean): void;
}

export const useSingleKeys = create<SingleKeysState>()((set) => ({
  on: stored(),
  set(on) {
    try {
      globalThis.localStorage?.setItem(STORE_KEY, on ? '1' : '0');
    } catch {
      // A device that keeps nothing still switches for this visit.
    }
    set({ on });
  },
}));

/** A key that, with no modifier, is one character (Shift allowed): what the switch turns off. */
export function isSingleKey(event: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean }): boolean {
  return !event.metaKey && !event.ctrlKey && !event.altKey && [...event.key].length === 1 && event.key !== ' ';
}
