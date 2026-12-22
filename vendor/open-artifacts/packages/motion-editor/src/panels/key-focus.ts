/**
 * A side panel opened from the keyboard hands the focus to its heading, or to its tab in front when another tab shows.
 * It does so once per opening, and not after the person typed, pressed, scrolled or left the window in the meantime
 * (modifier keys and key repeats don't count). While the scene's words are still on their way, the heading waits for
 * them, at most {@link HEAD_WAIT_MS}.
 */

import { useEffect, useLayoutEffect, useState } from 'react';
import { MODAL_DIALOG } from '../layers/press-away.ts';
import { useUi } from '../stores/ui.ts';

export const HEAD_WAIT_MS = 1500;

const MODIFIER_KEYS: ReadonlySet<string> = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Fn', 'OS']);

/** The last opening handed on (or given up), and the last one the person moved on from. */
let handed = 0;
let movedOn = 0;
let watching = 0;

/** Whether an event means the person went on with something else. */
export function movesOn(event: { type: string; target: unknown; key?: string; repeat?: boolean }, view: unknown): boolean {
  if (event.type === 'blur') return event.target === view;
  if (event.type !== 'keydown') return true;
  return event.repeat !== true && !MODIFIER_KEYS.has(event.key ?? '');
}

function watchMovingOn(seq: number): void {
  if (watching === seq || typeof window === 'undefined') return;
  watching = seq;
  const stop = new AbortController();
  const hear = (event: Event): void => {
    if (!movesOn({ type: event.type, target: event.target, key: event instanceof KeyboardEvent ? event.key : undefined, repeat: event instanceof KeyboardEvent ? event.repeat : undefined }, window)) return;
    movedOn = seq;
    stop.abort();
  };
  for (const type of ['keydown', 'pointerdown', 'wheel', 'blur']) window.addEventListener(type, hear, { capture: true, signal: stop.signal });
  // Nothing to hand on once the panel closed or opened again.
  const unsubscribe = useUi.subscribe((state) => {
    if (state.panel === null || state.keyOpened !== seq) {
      stop.abort();
      unsubscribe();
    }
  });
  stop.signal.addEventListener('abort', () => unsubscribe());
}

/** Whether the focus may be handed to `target` now. */
function mayHand(target: HTMLElement): boolean {
  if (!document.hasFocus() || document.querySelector(MODAL_DIALOG) !== null) return false;
  const active = document.activeElement;
  const panel = target.closest('[data-video-panel]');
  return active === null || panel === null || !panel.contains(active);
}

/**
 * Hands the focus to what `find` gives once, after a keyboard opening of the panel. `waits` holds it back while the
 * words are on their way, up to {@link HEAD_WAIT_MS}.
 */
export function useKeyFocus(find: () => HTMLElement | null, waits: boolean): void {
  const seq = useUi((s) => s.keyOpened);
  const [waited, setWaited] = useState(0);
  useLayoutEffect(() => {
    if (seq > handed) watchMovingOn(seq);
  }, [seq]);
  useEffect(() => {
    if (seq <= handed) return;
    const timer = setTimeout(() => setWaited(seq), HEAD_WAIT_MS);
    return () => clearTimeout(timer);
  }, [seq]);
  useEffect(() => {
    if (seq <= handed || (waits && waited !== seq)) return;
    handed = seq;
    const target = find();
    if (movedOn === seq || target === null || !mayHand(target)) return;
    target.focus({ preventScroll: true });
  });
}
