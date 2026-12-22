/**
 * The side panel and the floating comments list share the right of the page. The list opened over an open panel
 * puts the panel away until the list closes; the panel opened by a press while the list shows takes the list away.
 * On a narrow window the panel is a sheet, and keeps showing.
 */

/** A panel that opens this soon after a press or a key was opened by it. */
export const PRESS_GRACE_MS = 1000;

let lastPress = Number.NEGATIVE_INFINITY;
let timing = false;

/** Times the presses and keys on the page from now on. */
export function timePresses(view: Window = window): void {
  if (timing) return;
  timing = true;
  const heard = (): void => void (lastPress = performance.now());
  for (const type of ['pointerdown', 'keydown']) view.addEventListener(type, heard, true);
}

/** Whether a press or a key came within {@link PRESS_GRACE_MS} of `now`. */
export const pressedJustNow = (now: number = performance.now()): boolean => now - lastPress < PRESS_GRACE_MS;

/** Whether the panel gives way to the comments list. */
export const panelYields = (panelOpen: boolean, listOpen: boolean, narrow: boolean): boolean => panelOpen && listOpen && !narrow;
