/**
 * ⌘S / Ctrl+S writes the board's waiting edits now instead of letting the
 * browser save the page. It is taken while capturing, so it also works
 * while text is being typed; the write waits a turn so a field committing
 * its draft on the same key is written too.
 */

import { isComposingKey } from '@openartifactsai/ui/keys';
import { isSaveShortcut } from './keyboard.ts';
import { flushSync } from './sync.ts';

/** Installs the key; returns a function that removes it. */
export function installSaveKey(): () => void {
  if (typeof document === 'undefined') return () => {};
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || isComposingKey(event) || !isSaveShortcut(event)) return;
    event.preventDefault();
    setTimeout(flushSync, 0);
  };
  document.addEventListener('keydown', onKeyDown, true);
  return () => document.removeEventListener('keydown', onKeyDown, true);
}
