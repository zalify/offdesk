/**
 * "Zoom shortcuts enlarge everything": while on, the zoom keys and pinching
 * (Ctrl+wheel, Safari's trackpad pinch) are left to the browser, which
 * zooms the whole page, toolbars included. The zoom menu still zooms the
 * board. Small screens are not offered the setting.
 */

import { uiText } from '../i18n/locale.ts';
import { announce } from './announce.ts';
import { usePreferences } from '../state/preferences.ts';

export const PAGE_ZOOM_LABEL = uiText('Zoom shortcuts enlarge everything');
export const PAGE_ZOOM_HINT = uiText('The zoom keys and pinching use your browser\u2019s zoom, so toolbars grow too. This menu still zooms the board.');

/** Whether this screen is offered the setting. */
export function pageZoomOffered(): boolean {
  return Math.min(window.screen.width, window.screen.height) >= 600;
}

/** Whether the zoom keys and pinching go to the browser right now. */
export function pageZooms(): boolean {
  return usePreferences.getState().pageZoom && pageZoomOffered();
}

/** Turns the setting over and says so. */
export function togglePageZoom(): void {
  const on = !usePreferences.getState().pageZoom;
  usePreferences.getState().setPageZoom(on);
  announce(`${PAGE_ZOOM_LABEL}: ${on ? 'on' : 'off'}`);
}

/** Fingers on the screen: a Safari pinch with fingers down is a touch pinch, which stays the board's. */
let fingers = 0;

function toBrowser(event: Event): void {
  if (!event.isTrusted) return;
  const pinch = event instanceof WheelEvent ? event.ctrlKey : fingers === 0;
  // Stopped before it reaches the board, and not prevented: the browser zooms.
  if (pinch) event.stopPropagation();
}

function countFingers(event: TouchEvent): void {
  fingers = event.touches.length;
}

function mouseMoved(event: PointerEvent): void {
  if (event.pointerType === 'mouse') fingers = 0;
}

const LISTENERS: ReadonlyArray<readonly [string, (event: never) => void]> = [
  ['wheel', toBrowser],
  ['gesturestart', toBrowser],
  ['gesturechange', toBrowser],
  ['gestureend', toBrowser],
  ['touchstart', countFingers],
  ['touchend', countFingers],
  ['touchcancel', countFingers],
  ['pointermove', mouseMoved],
];

/** Hands pinches to the browser while the setting is on. Returns a stop function. */
export function installPageZoom(): () => void {
  let on = false;
  const set = (next: boolean): void => {
    if (next === on) return;
    on = next;
    fingers = 0;
    for (const [type, listener] of LISTENERS) {
      if (next) window.addEventListener(type, listener as EventListener, { capture: true, passive: true });
      else window.removeEventListener(type, listener as EventListener, { capture: true });
    }
  };
  set(pageZooms());
  const stop = usePreferences.subscribe(() => set(pageZooms()));
  return () => {
    stop();
    set(false);
  };
}
