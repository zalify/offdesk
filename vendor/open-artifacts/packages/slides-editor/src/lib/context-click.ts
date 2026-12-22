/** Presses that open a context menu without a right click. */

/** The fields of a key press {@link isContextMenuKey} reads. */
export interface MenuKeyPress {
  key: string;
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
}

/** The menu key, or Shift+F10. */
export function isContextMenuKey(event: MenuKeyPress): boolean {
  if (event.key === 'ContextMenu') return true;
  return event.key === 'F10' && event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey;
}

/** The fields of a pointer press {@link isMacControlClick} reads. */
export interface ClickPress {
  pointerType: string;
  button: number;
  ctrlKey: boolean;
}

/**
 * A Control-click on a Mac: a mouse, or a pen on a device without touch
 * points, pressed with Control. The system turns it into a context click, so
 * it neither drags nor changes the selection.
 */
export function isMacControlClick(event: ClickPress, apple: boolean, maxTouchPoints: number): boolean {
  if (!apple || !event.ctrlKey || event.button !== 0) return false;
  return event.pointerType === 'mouse' || (event.pointerType === 'pen' && maxTouchPoints === 0);
}
