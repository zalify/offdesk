/**
 * Single-key shortcuts (a letter, a digit or a mark with no ⌘, Ctrl or Alt)
 * can be turned off from the keyboard shortcuts sheet, so speech input and
 * stray presses do not switch tools. On unless turned off; this browser
 * remembers the choice. The sheet itself (⌘/) opens and shuts here too.
 */

import { create } from 'zustand';

const KEY = 'open-artifacts:design:single-keys';

function read(): boolean {
  try {
    return globalThis.localStorage?.getItem(KEY) !== '0';
  } catch {
    return true;
  }
}

export const useSingleKeys = create<{ on: boolean }>()(() => ({ on: read() }));

export function setSingleKeys(on: boolean): void {
  useSingleKeys.setState({ on });
  try {
    globalThis.localStorage?.setItem(KEY, on ? '1' : '0');
  } catch {
    // Not remembered; it still holds while the page is open.
  }
}

// With single keys disabled, + and - are local controls of the picture being cropped.
export function cropShortcuts(target?: Element | null): 'all' | 'zoom' | 'navigation' {
  if (useSingleKeys.getState().on) return 'all';
  return target?.closest('[data-canvas-surface], [data-keeps-crop], [data-crop-control]') ? 'zoom' : 'navigation';
}

export const useShortcutSheet = create<{ open: boolean }>()(() => ({ open: false }));
export const setShortcutSheet = (open: boolean): void => useShortcutSheet.setState({ open });
export const toggleShortcutSheet = (): void => useShortcutSheet.setState((state) => ({ open: !state.open }));
