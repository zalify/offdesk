/**
 * ⌥⌘L copies the link to the selection wherever focus is, text fields
 * included; with nothing selected on a board of several pages, the link to
 * the open page. Holding it down copies once; while a dialog holds the page
 * it does nothing.
 */

import { isComposingKey } from '@openartifactsai/ui/keys';
import { useBoard } from '../state/board.ts';
import { useSelection } from '../state/selection.ts';
import { isCopyLinkShortcut } from './keyboard.ts';
import { copyPageLink, copySelectionLink } from './link-card.ts';
import { listedPages } from './pages.ts';

/** True while a dialog that holds the page is open. */
function dialogHoldsPage(): boolean {
  return document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]') !== null;
}

/** Installs the key; returns a function that removes it. */
export function installCopyLinkKey(): () => void {
  if (typeof document === 'undefined') return () => {};
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || isComposingKey(event) || !isCopyLinkShortcut(event)) return;
    event.preventDefault();
    if (event.repeat || dialogHoldsPage()) return;
    if (useSelection.getState().ids.length === 0 && listedPages().length > 1) void copyPageLink(useBoard.getState().page);
    else void copySelectionLink();
  };
  document.addEventListener('keydown', onKeyDown, true);
  return () => document.removeEventListener('keydown', onKeyDown, true);
}
