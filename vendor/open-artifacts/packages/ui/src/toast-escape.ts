/** Escape in a toast that stays until it is closed. */

/** What {@link escapeEndsInToast} reads of the key press and the toast. */
export interface ToastEscape {
  key: string;
  composing: boolean;
  defaultPrevented: boolean;
  /** The toast's timeout: 0 for one that stays until it is closed. */
  timeout: number | undefined;
  /** The focus is in the toast. */
  focusInside: boolean;
}

/**
 * True when Escape closes the toast and goes no further (the page does not
 * also take it to clear its selection), the focus going back where it was:
 * a toast that stays until it is closed, with the focus in it.
 */
export function escapeEndsInToast(press: ToastEscape): boolean {
  return press.key === 'Escape' && !press.composing && !press.defaultPrevented && press.timeout === 0 && press.focusInside;
}
