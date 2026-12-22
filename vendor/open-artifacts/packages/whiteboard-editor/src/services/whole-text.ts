/**
 * Formatting an item's whole text from outside its editor (the format bar's
 * buttons, or keys pressed with the item selected): typing starts with all
 * of the text selected, and the action runs on the text field once it has
 * focus, just as while typing.
 */

import type { ElementId } from '@openartifactsai/whiteboard-core';
import { editableRootOfRange } from '../elements/rich-dom.ts';
import { useSelection } from '../state/selection.ts';

/** Frames to wait for a started edit's text field before giving up. */
const EDIT_START_FRAMES = 30;

/** The editing surface the document selection is in. */
export function selectionEditable(): HTMLElement | null {
  const selection = document.getSelection();
  return selection && selection.rangeCount > 0 ? editableRootOfRange(selection.getRangeAt(0)) : null;
}

/** Starts typing into item `id` with all of its text selected, then hands the text field to `then` once it has focus. */
export function typeIntoWhole(id: ElementId, then: (root: HTMLElement) => void): void {
  useSelection.getState().edit({ kind: 'element', id, selectAll: true, formatted: true });
  let frames = 0;
  const wait = (): void => {
    const root = selectionEditable();
    if (root !== null && document.activeElement === root) {
      then(root);
      return;
    }
    if (++frames < EDIT_START_FRAMES) requestAnimationFrame(wait);
  };
  requestAnimationFrame(wait);
}
