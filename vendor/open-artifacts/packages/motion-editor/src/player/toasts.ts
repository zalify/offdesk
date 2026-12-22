/**
 * Where the page's notes (toasts) sit and how often one may repeat. Notes rise above the bottom bar and the rows of
 * laid things and sound under the timeline, so they hide none of them, but drop back to the corner rather than cover
 * the control that has focus. While the pointer is down on a note it stays put. A note that refuses a repeated
 * action shows once per {@link ONCE_TOAST_MS}.
 */

import { useEffect } from 'react';
import { toast } from '@openartifactsai/ui';
import { ONCE_TOAST_MS, TOAST_GAP_PX, onceEvery, toastFoot } from './toast-place.ts';

const FOOT_VARIABLE = '--toast-foot';
const HOLD_AFTER_RELEASE_MS = 300;
const LONGEST_HOLD_MS = 5000;
const RECHECK_MS = 250;

const once = onceEvery(ONCE_TOAST_MS);

/** Shows a note unless the same one showed in the last {@link ONCE_TOAST_MS}. */
export function toastOnce(title: string): void {
  if (once(title)) toast.add({ title });
}

const LIFTING = '[data-video-transport]:not([data-play-row]), [data-video-timeline] + [data-edit-tools-place]';
const COVERED = '[data-timeline-lane^="laid-"], [data-timeline-lane="voiceover"]';

/** How high the bars and rows in the page's lower half reach from its bottom edge. */
const reach = (elements: Iterable<Element>, pageHeight: number): number => {
  let most = 0;
  for (const element of elements) {
    const box = element.getBoundingClientRect();
    if (box.height > 0 && box.width > 0 && box.top >= pageHeight / 2) most = Math.max(most, pageHeight - box.top);
  }
  return most;
};

/** Keeps the notes' place (`--toast-foot` on the page) up to date. */
export function useToastPlacement(doc: Document = document): void {
  useEffect(() => {
    let hold: number | null = null;
    let holdUntil = 0;
    let release: ReturnType<typeof setTimeout> | null = null;
    let current = TOAST_GAP_PX;
    const root = doc.documentElement;
    const viewport = (): HTMLElement | null => doc.querySelector<HTMLElement>('[aria-label="Notifications"]');
    const place = (): void => {
      const notes = viewport();
      if (hold !== null && Date.now() > holdUntil) hold = null;
      const page = window.innerHeight;
      const box = notes === null || notes.childElementCount === 0 ? null : notes.getBoundingClientRect();
      const focused = doc.activeElement;
      const focus = focused instanceof HTMLElement && focused !== doc.body && notes?.contains(focused) !== true ? focused.getBoundingClientRect() : null;
      const foot = toastFoot({
        onBar: reach(doc.querySelectorAll(LIFTING), page),
        cover: reach(doc.querySelectorAll(COVERED), page),
        toasts: box !== null && box.height > 0 ? box : null,
        current,
        pageHeight: page,
        focus,
        hold,
      });
      if (foot === current) return;
      current = foot;
      root.style.setProperty(FOOT_VARIABLE, `${foot}px`);
    };
    const pressed = (event: PointerEvent): void => {
      const notes = viewport();
      if (notes === null || !(event.target instanceof Node) || !notes.contains(event.target)) return;
      if (release !== null) clearTimeout(release);
      hold = current;
      holdUntil = Date.now() + LONGEST_HOLD_MS;
    };
    const released = (): void => {
      if (hold === null) return;
      if (release !== null) clearTimeout(release);
      release = setTimeout(() => {
        hold = null;
        place();
      }, HOLD_AFTER_RELEASE_MS);
    };
    const timer = setInterval(place, RECHECK_MS);
    doc.addEventListener('pointerdown', pressed, true);
    doc.addEventListener('pointerup', released, true);
    doc.addEventListener('pointercancel', released, true);
    doc.addEventListener('dragend', released, true);
    doc.addEventListener('focusin', place);
    return () => {
      clearInterval(timer);
      if (release !== null) clearTimeout(release);
      doc.removeEventListener('pointerdown', pressed, true);
      doc.removeEventListener('pointerup', released, true);
      doc.removeEventListener('pointercancel', released, true);
      doc.removeEventListener('dragend', released, true);
      doc.removeEventListener('focusin', place);
      root.style.removeProperty(FOOT_VARIABLE);
    };
  }, [doc]);
}
