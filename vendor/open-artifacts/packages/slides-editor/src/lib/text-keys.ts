/**
 * The text keys: ⇧⌘X strikethrough, ⇧⌘7 / ⇧⌘8 numbered and bulleted lists,
 * ⇧⌘. / ⇧⌘, bigger and smaller text, and while typing ⇧⌘L / ⇧⌘E / ⇧⌘R to
 * align the text (Ctrl instead of ⌘ off Apple platforms). Keys are read by
 * the physical key where Shift changes the typed character.
 */

import { FONT_SIZE_RANGE } from '@openartifactsai/slides-core';
import { shortcutLetter } from '@openartifactsai/ui/keys';
import type { ModifiedKey } from './shortcut-keys.ts';

/** Sizes the size menus offer and the size keys step through, in px. */
const SIZE_RUNS: readonly (readonly [from: number, to: number, step: number])[] = [
  [10, 20, 2],
  [24, 32, 4],
  [40, 48, 8],
  [64, 72, 8],
  [96, 120, 24],
  [160, 200, 40],
];
export const COMMON_SIZES: readonly number[] = SIZE_RUNS.flatMap(([from, to, step]) => Array.from({ length: (to - from) / step + 1 }, (_, i) => from + i * step));

export { FONT_SIZE_RANGE };

/** ⌘ on Apple platforms, Ctrl elsewhere, held with Shift and without Option. */
function shiftCommand(event: ModifiedKey, apple: boolean): boolean {
  if (!event.shiftKey || event.altKey) return false;
  return apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

/** ⇧⌘X: strikethrough. */
export function isStrikeKey(event: ModifiedKey, apple: boolean): boolean {
  return shiftCommand(event, apple) && shortcutLetter(event) === 'x';
}

/** ⇧⌘7 a numbered list, ⇧⌘8 a bulleted one. */
export function listKey(event: ModifiedKey & { code?: string }, apple: boolean): 'ol' | 'ul' | null {
  if (!shiftCommand(event, apple)) return null;
  if (event.code === 'Digit7') return 'ol';
  if (event.code === 'Digit8') return 'ul';
  return null;
}

/** ⇧⌘. one size up, ⇧⌘, one size down. */
export function textSizeKey(event: ModifiedKey & { code?: string; keyCode?: number }, apple: boolean): 1 | -1 | null {
  if (!shiftCommand(event, apple)) return null;
  if (event.code === 'Period' || event.keyCode === 190 || event.key === '.' || event.key === '>') return 1;
  if (event.code === 'Comma' || event.keyCode === 188 || event.key === ',' || event.key === '<') return -1;
  return null;
}

/** While typing: ⇧⌘L left, ⇧⌘E center, ⇧⌘R right. */
export function textAlignKey(event: ModifiedKey, apple: boolean): 'left' | 'center' | 'right' | null {
  if (!shiftCommand(event, apple)) return null;
  const letter = shortcutLetter(event);
  return letter === 'l' ? 'left' : letter === 'e' ? 'center' : letter === 'r' ? 'right' : null;
}

/**
 * The next font size from `size` in `direction`: the next common size, or a
 * quarter more or less beyond the largest one; kept within `min`–`max` and
 * never a step the wrong way.
 */
export function stepFontSize(size: number, direction: 1 | -1, min: number = FONT_SIZE_RANGE.min, max: number = FONT_SIZE_RANGE.max): number {
  const largest = COMMON_SIZES[COMMON_SIZES.length - 1]!;
  let next: number;
  if (direction > 0) next = COMMON_SIZES.find((common) => common > size) ?? Math.round(size * 1.25);
  else if (size > largest) next = Math.max(largest, Math.round(size / 1.25));
  else next = [...COMMON_SIZES].reverse().find((common) => common < size) ?? Math.ceil(size) - 1;
  const bounded = Math.min(max, Math.max(min, next));
  return direction > 0 ? Math.max(size, bounded) : Math.min(size, bounded);
}

/** The sizes a size menu lists: the common ones and `also`, within `min`–`max`, smallest first. */
export function sizeChoices(also: ReadonlyArray<number | undefined>, min: number = FONT_SIZE_RANGE.min, max: number = FONT_SIZE_RANGE.max): number[] {
  const all = new Set<number>([...COMMON_SIZES, ...also.filter((n): n is number => n !== undefined)]);
  return [...all].filter((n) => n >= min && n <= max).sort((a, b) => a - b);
}

/** The whole number typed in a size field (leading zeros, then "px" or "p", allowed), as its digits. */
function typedNumber(typed: string): string | undefined {
  let text = typed.normalize('NFKC').trim().toLowerCase();
  if (text.endsWith('px')) text = text.slice(0, -2);
  else if (text.endsWith('p')) text = text.slice(0, -1);
  const digits = text.trimEnd().replace(/^0+/, '');
  return digits !== '' && [...digits].every((char) => char >= '0' && char <= '9') ? digits : undefined;
}

/**
 * The sizes a typed size matches: whole numbers in range starting with the
 * digits typed (a trailing "px" allowed); all choices when nothing is typed.
 */
export function sizesMatching(typed: string, also: ReadonlyArray<number | undefined>, min: number = FONT_SIZE_RANGE.min, max: number = FONT_SIZE_RANGE.max): number[] {
  if (typed.trim() === '') return sizeChoices(also, min, max);
  const digits = typedNumber(typed);
  if (digits === undefined) return [];
  const out: number[] = [];
  for (let n = min; n <= max; n += 1) if (String(n).startsWith(digits)) out.push(n);
  return out;
}
