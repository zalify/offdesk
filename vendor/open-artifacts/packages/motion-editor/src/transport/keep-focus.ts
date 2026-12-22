/**
 * The toolbar is drawn again when it moves between the top of the page and the bottom (full screen, a narrower
 * page). A keyboard user's focus follows it: to the same control, or one that stands in for it.
 */

import { useLayoutEffect, type RefObject } from 'react';
import * as reviewWords from '../review/words.ts';
import * as words from './words.ts';

/** Controls that turn into one another: either name finds the other. */
const PAIRS: readonly (readonly string[])[] = [
  [words.MUTE, words.UNMUTE],
  [words.FULL_SCREEN, words.EXIT_FULL_SCREEN],
  [words.PLAY, words.PAUSE],
  [reviewWords.WATCH, reviewWords.EDIT],
];

/** The labels to look for, in turn, for focus that was on the control labelled `label`. */
export function focusOrder(label: string | null): string[] {
  const own = PAIRS.find((pair) => label !== null && pair.includes(label)) ?? [label ?? words.MORE];
  return [...new Set([...own, words.MORE, words.PLAY, words.PAUSE])];
}

/** Focuses the first control in a toolbar labelled one of `order`; `false` when none is there. */
export function focusBarControl(order: readonly string[], doc: Document = document): boolean {
  const controls = [...doc.querySelectorAll<HTMLElement>('[data-video-transport] [aria-label]')];
  for (const label of order) {
    const control = controls.find((each) => each.getAttribute('aria-label') === label);
    if (control === undefined) continue;
    control.focus();
    if (doc.activeElement === control) return true;
  }
  return false;
}

let owed: { order: string[]; at: number } | null = null;
const OWED_MS = 1000;

const focusLost = (): boolean => document.activeElement === null || document.activeElement === document.body;

/** Hands the focus a toolbar held over to the one drawn in its place. */
export function useKeepBarFocus(bar: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const due = owed;
    owed = null;
    if (due !== null && performance.now() - due.at < OWED_MS && focusLost()) focusBarControl(due.order);
    const element = bar.current;
    return () => {
      const active = document.activeElement;
      if (element === null || !(active instanceof HTMLElement) || !element.contains(active) || !document.hasFocus()) return;
      const order = focusOrder(active.getAttribute('aria-label'));
      owed = { order, at: performance.now() };
      requestAnimationFrame(() => {
        if (owed?.order !== order) return;
        owed = null;
        if (focusLost()) focusBarControl(order);
      });
    };
  }, [bar]);
}
