/**
 * Paste as plain text (⇧⌘V, Ctrl+Shift+V): the paste that follows such a
 * key within a second keeps only the words, without the formatting or
 * the pictures the clipboard also carries.
 */

import { shortcutLetter } from '@openartifactsai/ui/keys';

/** How long after the key its paste counts as plain, in milliseconds. */
const PLAIN_PASTE_WINDOW = 1000;

let plainPasteKeyAt = Number.NEGATIVE_INFINITY;

/** The fields of a keydown {@link notePasteKey} reads. */
export interface PasteKeyLike {
  key: string;
  code?: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/** Whether a keydown is the paste key (with ⌥ by its key position, since ⌥ changes the letter). */
export function isPasteKey(event: PasteKeyLike): boolean {
  if (!event.metaKey && !event.ctrlKey) return false;
  return event.altKey ? event.code === 'KeyV' : shortcutLetter(event) === 'v';
}

/** Whether a keydown is the plain paste key of the platform (⌘V, Ctrl+V): no ⇧ or ⌥, and only the platform's modifier. */
export function isPlatformPasteKey(event: PasteKeyLike, apple: boolean): boolean {
  return isPasteKey(event) && event.metaKey === apple && event.ctrlKey !== apple && !event.altKey && !event.shiftKey;
}

/** Notes a paste key: with ⇧ the next paste is plain, without it is not. */
export function notePasteKey(event: PasteKeyLike, now = Date.now()): void {
  if (isPasteKey(event)) plainPasteKeyAt = event.shiftKey ? now : Number.NEGATIVE_INFINITY;
}

/** Whether the paste happening now was asked for as plain text. */
export function pastingPlainText(now = Date.now()): boolean {
  return now - plainPasteKeyAt < PLAIN_PASTE_WINDOW;
}

/** Listens for the paste keys on a window; returns a function that stops. */
export function watchPasteKeys(target: Pick<Window, 'addEventListener' | 'removeEventListener'> = window): () => void {
  const onKeyDown = (event: KeyboardEvent): void => notePasteKey(event);
  target.addEventListener('keydown', onKeyDown, true);
  return () => target.removeEventListener('keydown', onKeyDown, true);
}
