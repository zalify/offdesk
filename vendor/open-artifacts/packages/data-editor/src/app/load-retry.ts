/**
 * After the dashboard failed to load and the viewer pressed Retry: once the content is in, say so, and when the
 * Retry button had focus and went away with it (focus fell to the page body), put focus on the content instead.
 */

import { uiText } from '../i18n/locale.ts';

export const CONTENT_LOADED_MESSAGE = uiText('The latest content loaded');

/** The attribute that draws an inset focus ring on the content container while it holds focus this way. */
export const FOCUS_LANDED_ATTRIBUTE = 'data-focus-landed';

/** The parts of an element the focus pick reads. */
export interface FocusCandidate {
  tagName: string;
  isContentEditable: boolean;
  getAttribute(name: string): string | null;
  closest(selector: string): unknown;
  getClientRects(): { length: number };
}

/** Input types that don't take typed text: focus may land on them. */
const NON_TEXT_INPUTS = new Set(['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'file', 'color', 'image']);

/** Whether focusing the element would put a caret in a field (or open a picker) rather than land on content. */
export function isTextEntry(element: FocusCandidate): boolean {
  if (element.isContentEditable) return true;
  const tag = element.tagName.toLowerCase();
  if (tag === 'textarea' || tag === 'select') return true;
  if (tag !== 'input') return false;
  return !NON_TEXT_INPUTS.has((element.getAttribute('type') ?? 'text').toLowerCase());
}

/** The first candidate focus may land on: drawn, not a text field, not inside something inert or hidden. */
export function pickLandingFocus<T extends FocusCandidate>(candidates: readonly T[]): T | null {
  for (const element of candidates) {
    if (element.getClientRects().length === 0 || isTextEntry(element)) continue;
    if (element.closest('[inert], [aria-hidden="true"]') !== null) continue;
    return element;
  }
  return null;
}

/** What a Retry press left to do once the content loads. */
export interface PendingRetry {
  /** Focus was on the Retry button when it was pressed. */
  hadFocus: boolean;
}

let pending: PendingRetry | null = null;

/** Notes a Retry of a failed load; `hadFocus`: the pressed button had focus. */
export function noteLoadRetry(hadFocus: boolean): void {
  pending = { hadFocus: hadFocus || pending?.hadFocus === true };
}

/** The Retry waiting for the content, taken (so it is acted on once). */
export function takeLoadRetry(): PendingRetry | null {
  const taken = pending;
  pending = null;
  return taken;
}

/** Drops a noted Retry (the load failed again: the next press notes it anew). */
export function dropLoadRetry(): void {
  pending = null;
}
