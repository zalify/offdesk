/**
 * Puts the keyboard focus back on a scene control after the control that had it went away (an add, a take-out, the
 * empty film's add button once there is a film). It waits for the control to show (up to `waitMs`), and gives up as
 * soon as the person presses anything, focuses something else or uses another scene control.
 */

/** Where the focus goes when the control asked for isn't there: adding first, then playing. */
export const FOCUS_FALLBACKS = ['[data-add-media]', '[data-add-video]', '[data-empty-add]', '[data-video-play]'] as const;
/** Controls on scenes and what is laid over them: focus kept on one of these doesn't stop a hand-back. */
export const SCENE_CONTROLS = '[data-scene-button], [data-laid-id], [data-add-media], [data-add-video], [data-empty-add]';
const QUIET_KEYS = new Set(['Tab', 'Shift', 'Control', 'Alt', 'Meta', 'CapsLock']);
const TRY_EVERY_MS = 100;

let latest = 0;
let until = 0;

/** Whether no hand-back is waiting (other code holds off moving the focus while one is). */
export const handBackOver = (now = Date.now()): boolean => now >= until;

const shown = (element: HTMLElement): boolean => element.getClientRects().length > 0;

function firstShown(selector: string, doc: Document): HTMLElement | null {
  for (const element of doc.querySelectorAll<HTMLElement>(`${selector}:not(:disabled)`)) if (shown(element)) return element;
  return null;
}

export function fallbackControl(doc: Document = document): HTMLElement | null {
  for (const selector of FOCUS_FALLBACKS) {
    const found = firstShown(selector, doc);
    if (found !== null) return found;
  }
  return null;
}

export interface HandBackOptions {
  /** Go straight to the fallbacks (the scene asked for may be the only one left, or none). */
  fallback?: boolean;
  waitMs?: number;
  doc?: Document;
}

export function handFocusBack(selector: string | null, { fallback = false, waitMs = 2000, doc = document }: HandBackOptions = {}): void {
  const run = ++latest;
  until = Date.now() + waitMs;
  const was = doc.activeElement;
  let tries = Math.max(1, Math.round(waitMs / TRY_EVERY_MS));
  let pressed = false;
  const onPress = (): void => {
    pressed = true;
  };
  const onControl = (event: Event): void => {
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest(SCENE_CONTROLS) == null || (was !== null && was.contains(target))) return;
    if (event instanceof KeyboardEvent && (QUIET_KEYS.has(event.key) || event.repeat)) return;
    pressed = true;
  };
  doc.addEventListener('pointerdown', onPress, { capture: true, once: true });
  doc.addEventListener('keydown', onControl, { capture: true });
  doc.addEventListener('click', onControl, { capture: true });
  const stop = (): void => {
    doc.removeEventListener('pointerdown', onPress, { capture: true });
    doc.removeEventListener('keydown', onControl, { capture: true });
    doc.removeEventListener('click', onControl, { capture: true });
    if (run === latest) until = 0;
  };
  const attempt = (): void => {
    if (pressed || run !== latest) return stop();
    const active = doc.activeElement;
    const nothing = active === null || active === doc.body;
    if (!nothing && active !== was && active.closest('[data-ui-popover], [role="menu"]') === null && active.closest(SCENE_CONTROLS) === null) return stop();
    if (nothing && doc.hasFocus()) {
      const wanted = fallback || selector === null ? null : firstShown(selector, doc);
      const target = wanted ?? (fallback || selector === null || tries <= 1 ? fallbackControl(doc) : null);
      target?.focus({ preventScroll: true });
      if (target !== null && doc.activeElement === target) return stop();
    }
    if (--tries > 0) setTimeout(attempt, TRY_EVERY_MS);
    else stop();
  };
  setTimeout(attempt, TRY_EVERY_MS);
}

/** The card of a scene on the timeline (its first piece when it is split). */
export const sceneCardSelector = (sceneId: string): string => `[data-scene-key="${CSS.escape(sceneId)}"]`;
