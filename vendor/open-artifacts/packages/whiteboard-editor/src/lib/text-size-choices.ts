/**
 * The sizes "Type a size" offers for text: before anything is typed, the
 * common sizes plus the ones in use; once a whole number is typed, every
 * size in range that starts with it.
 */
import { uiFormat } from '../i18n/locale.ts';
import { plainDigits } from '@openartifactsai/ui/number-entry';

/** Sizes offered before anything is typed, pixels: every even size up to 20, then ever wider steps up to 200. */
export const COMMON_TEXT_SIZES: readonly number[] = [...[10, 12, 14, 16, 18, 20], ...[24, 28, 32], ...[40, 48], ...[64, 72, 96], ...[120, 160, 200]];

/** The digits of a typed whole number of pixels (`24`, `024`, `24px`, `24 p`), digits of any script, without leading zeros; undefined when it is not one. */
function typedDigits(typed: string): string | undefined {
  const number = plainDigits(typed.normalize('NFKC')).trim().replace(/\s*p(?:x)?$/i, '');
  if (!/^[0-9]+$/.test(number)) return undefined;
  const digits = number.replace(/^0+/, '');
  return digits === '' ? undefined : digits;
}

/**
 * The sizes from `min` to `max` to list for `typed` text: the common sizes
 * and `kept` (the size when the list opened, the size now) when nothing is
 * typed, sorted; the sizes starting with a typed whole number; none for
 * anything else.
 */
export function textSizeChoices(typed: string, kept: readonly (number | undefined)[], min: number, max: number): number[] {
  if (typed.trim() === '') {
    const sizes = new Set([...COMMON_TEXT_SIZES, ...kept.filter((size): size is number => size !== undefined)]);
    return [...sizes].filter((size) => size >= min && size <= max).sort((a, b) => a - b);
  }
  const digits = typedDigits(typed);
  if (digits === undefined) return [];
  return Array.from({ length: max - min + 1 }, (_, index) => min + index).filter((size) => String(size).startsWith(digits));
}

/** What the list says when nothing it offers fits what was typed. */
export function wholeSizeMessage(min: number, max: number): string {
  return uiFormat`Enter a whole number from ${min.toLocaleString('en-US')} to ${max.toLocaleString('en-US')}.`;
}
