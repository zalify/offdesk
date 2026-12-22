/** Going from a scene's menu to its properties: the panel opens on the scene, with the focus in its Length field. */

import { unfoldSection } from '../panels/folds.ts';
import { useUi } from '../stores/ui.ts';
import { TWEAKS_PANEL } from './panel-id.ts';

/** How long the field is waited for before the focus is left where it is. */
export const LENGTH_FOCUS_WAIT_MS = 1500;
const LENGTH_FIELD = '[data-fold="scene"] [data-scene-length] input:enabled';

/**
 * Opens Properties with the scene section unfolded and, once the Length field shows, puts the focus in it (`focus`
 * false: only scrolls it into view). A key, press, wheel or leaving the window first gives up on the focus.
 */
export function focusSceneLength(focus = true): void {
  useUi.getState().openPanel(TWEAKS_PANEL);
  unfoldSection('scene');
  if (typeof document === 'undefined') return;
  const stop = new AbortController();
  const giveUp = (event: Event): void => {
    if (event.type !== 'blur' || event.target === window) stop.abort();
  };
  for (const type of ['keydown', 'pointerdown', 'wheel', 'blur']) window.addEventListener(type, giveUp, { capture: true, signal: stop.signal });
  const until = Date.now() + LENGTH_FOCUS_WAIT_MS;
  const look = (): void => {
    if (stop.signal.aborted) return;
    const field = document.querySelector<HTMLInputElement>(LENGTH_FIELD);
    const shown = field !== null && field.getClientRects().length > 0;
    const late = Date.now() >= until;
    if (shown) field.closest('[data-fold]')?.scrollIntoView?.({ block: 'nearest' });
    if (focus && (shown || late) && document.hasFocus()) field?.focus();
    if (shown || late) stop.abort();
    else setTimeout(look, 50);
  };
  setTimeout(look, 0);
}
