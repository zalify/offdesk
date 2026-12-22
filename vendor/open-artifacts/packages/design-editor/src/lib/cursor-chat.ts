import { uiText } from '../i18n/locale.ts';
/**
 * Cursor chat's line: what one person types at their pointer for the others
 * on the design to see beside it.
 */

/** Most characters of a line. */
export const MAX_CHAT_CHARS = 50;

/** How long an untouched line stays (ms) before it fades out over {@link CHAT_FADE_MS}. */
export const CHAT_IDLE_MS = 5000;

/** The fade before an idle line closes (ms). */
export const CHAT_FADE_MS = 600;

/** Said when the line closed by itself while it had the focus. */
export const CHAT_CLOSED = uiText('Cursor chat closed');

/** At most {@link MAX_CHAT_CHARS} characters, by character not code unit. */
export function clampLine(text: string): string {
  return Array.from(text).slice(0, MAX_CHAT_CHARS).join('');
}

/**
 * A line as others see it: breaks and runs of spaces become one space,
 * invisible format characters go (joiners stay), at most
 * {@link MAX_CHAT_CHARS} characters; nothing but blanks is empty.
 */
export function chatLine(text: string): string {
  // A run of breaks is one space even when a dropped format character sat beside it.
  let joined = '';
  let inBreak = false;
  for (const char of text) {
    if (/\s|\p{Cc}|\p{Zl}|\p{Zp}/u.test(char)) {
      if (!inBreak) joined += ' ';
      inBreak = true;
      continue;
    }
    inBreak = false;
    if (char === '\u200c' || char === '\u200d' || !/\p{Cf}/u.test(char)) joined += char;
  }
  const line = clampLine(joined).trim();
  return /^[\s\u200c\u200d\p{Variation_Selector}]*$/u.test(line) ? '' : line;
}

/** A key that opens the line: `/` alone, not held down. (The caller also skips keys an input method is composing.) */
export function opensChat(event: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; repeat: boolean }): boolean {
  return event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.repeat;
}

/** Where the line goes: below and right of the pointer, kept inside the window (flipped above near the bottom). */
export function chatPlace(at: { x: number; y: number }, size: { width: number; height: number }, view: { width: number; height: number }): { left: number; top: number } {
  const left = Math.max(4, Math.min(at.x + 10, view.width - size.width - 4));
  const top = at.y + 16 + size.height > view.height - 4 ? Math.max(4, at.y - 12 - size.height) : at.y + 16;
  return { left, top };
}
