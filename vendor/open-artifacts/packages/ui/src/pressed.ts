/**
 * The `aria-pressed` a button writes. A button that opens a popup and is not pressed writes none: `aria-pressed="false"`
 * would make it a toggle to screen readers, which then read "not pressed" on a plain menu or dialog button.
 */
export function ariaPressed(pressed: boolean | undefined, hasPopup: boolean | string | undefined): boolean | undefined {
  if (pressed !== false) return pressed;
  const opensPopup = hasPopup !== undefined && hasPopup !== false && hasPopup !== 'false';
  return opensPopup ? undefined : false;
}
