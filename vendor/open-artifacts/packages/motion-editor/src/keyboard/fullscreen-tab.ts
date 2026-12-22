/**
 * In full screen, Tab from the page's last control goes back to its first, and Shift+Tab from the first to the last,
 * so focus never leaves for the browser's own chrome, which full screen hides. With nothing focused, Shift+Tab goes to
 * the control before the one focus last left (or the last one).
 */

import { tabbableElements } from '@openartifactsai/ui';
import { MODAL_DIALOG } from '../layers/press-away.ts';
import { useUi } from '../stores/ui.ts';
import { wrappedTabTarget } from './tab-wrap.ts';

const OVERLAY = `${MODAL_DIALOG}, [role="menu"], [role="listbox"]`;

function stopsOf(doc: Document): HTMLElement[] {
  return tabbableElements(doc.body).filter((element) => element.closest('[inert]') === null && !element.hasAttribute('data-base-ui-focus-guard'));
}

export function watchFullscreenTab(doc: Document = document): () => void {
  let left: HTMLElement | null = null;
  const focusLeft = (event: FocusEvent): void => {
    if (event.relatedTarget === null && event.target instanceof HTMLElement) left = event.target;
  };
  const key = (event: KeyboardEvent): void => {
    if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
    if (!useUi.getState().fullscreen || doc.querySelector(OVERLAY) !== null) return;
    const focused = doc.activeElement;
    const active = focused instanceof HTMLElement && focused !== doc.body ? focused : null;
    if (active?.closest(MODAL_DIALOG) != null) return;
    const target = wrappedTabTarget(stopsOf(doc), active, event.shiftKey, left);
    if (target === null) return;
    event.preventDefault();
    target.focus();
  };
  doc.addEventListener('focusout', focusLeft, true);
  doc.addEventListener('keydown', key);
  return () => {
    doc.removeEventListener('focusout', focusLeft, true);
    doc.removeEventListener('keydown', key);
  };
}
