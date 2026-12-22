/**
 * The tray of bars a host page may lay along the foot of the frame, marked by `data-bar-tray` on the
 * document element; its middle bar carries `data-tb-foot` and `data-bar`. With no tray both helpers
 * leave a popup where it is.
 */

/** Where a popup stands across the page, in pixels from the left. */
export interface PopupAcross {
  left: number;
  right: number;
}

const BAR_TRAY_ATTRIBUTE = 'data-bar-tray';

/** How far the tray reaches up the frame; taller where it is under the middle bar. */
export function barTrayHeight(popup?: PopupAcross): number {
  const root = document.documentElement;
  if (!root.hasAttribute(BAR_TRAY_ATTRIBUTE)) return 0;
  const middleBar = document.querySelector('[data-tb-foot][data-bar]')?.getBoundingClientRect();
  const middle = middleBar === undefined ? 0 : middleBar.left + middleBar.width / 2;
  const isOverMiddle = popup !== undefined && popup.left < middle + 40 && popup.right > middle - 40;
  return (isOverMiddle ? 5.125 : 3.875) * (parseFloat(getComputedStyle(root).fontSize) || 16) + 4;
}

/** Where a popup of the given width stands across the page once aligned to its button, when a tray is laid. */
export function alignPopupToBarTray(button: Element | null, align: 'start' | 'center' | 'end', width: number): PopupAcross | undefined {
  const box = document.documentElement.hasAttribute(BAR_TRAY_ATTRIBUTE) ? button?.getBoundingClientRect() : undefined;
  if (box === undefined) return;
  const left = align === 'start' ? box.left : align === 'end' ? box.right - width : box.left + (box.width - width) / 2;
  return {
    left,
    right: left + width,
  };
}
