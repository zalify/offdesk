/**
 * ⇧⌘. and ⇧⌘, (Ctrl on Windows and Linux) make text one size bigger or
 * smaller, on the selected items or the text being edited.
 */

import { TEXT_SIZE_PIXEL_RANGE } from '@openartifactsai/whiteboard-core';
import { isApplePlatform } from './tools.ts';

/**
 * The sizes a step goes through: every even size from 10 to 20, then a
 * type scale up to 200. Beyond 200 a step grows or shrinks the size by a quarter.
 */
export const TEXT_SIZE_STEPS: readonly number[] = [...Array.from({ length: 6 }, (_, index) => 10 + index * 2), 24, 28, 32, 40, 48, 64, 72, 96, 120, 160, 200];

/**
 * The pixel size one step up (`1`) or down (`-1`) from `px`, kept within
 * the allowed range; `undefined` when the size cannot move that way.
 */
export function steppedTextPx(px: number, direction: 1 | -1, range: { min: number; max: number } = TEXT_SIZE_PIXEL_RANGE): number | undefined {
  const largest = TEXT_SIZE_STEPS[TEXT_SIZE_STEPS.length - 1]!;
  let next: number;
  if (direction === 1) {
    next = TEXT_SIZE_STEPS.find((step) => step > px) ?? Math.round(px * 1.25);
  } else if (px > largest) {
    next = Math.max(largest, Math.round(px / 1.25));
  } else {
    next = TEXT_SIZE_STEPS.findLast((step) => step < px) ?? Math.ceil(px) - 1;
  }
  const kept = Math.min(range.max, Math.max(range.min, next));
  // Never the wrong way: a size already past the range end stays where it is.
  const moved = direction === 1 ? Math.max(px, kept) : Math.min(px, kept);
  return moved === px ? undefined : moved;
}

/** A key press, with the legacy key code some layouts are told apart by. */
export type SizeKeyPress = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'> & { keyCode?: number };

const SIZE_KEY_CODES: Readonly<Record<number, 1 | -1>> = { 190: 1, 188: -1 };
const SIZE_KEYS: Readonly<Record<string, 1 | -1>> = { '.': 1, ',': -1 };
/** What ⇧ turns . and , into on a US layout: trusted only when the event has no key code to go by. */
const SHIFTED_SIZE_KEYS: Readonly<Record<string, 1 | -1>> = { '>': 1, '<': -1 };

/** The step ⇧⌘. (`1`) or ⇧⌘, (`-1`) asks for, on any layout; `undefined` for any other key. */
export function textSizeKeyStep(event: SizeKeyPress, apple: boolean = isApplePlatform()): 1 | -1 | undefined {
  const mod = apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!mod || !event.shiftKey || event.altKey) return undefined;
  // Keys that make . or , only on some layouts, and on a Mac the keys whose ⇧⌘ chords mean something else.
  if (event.code === 'IntlBackslash' || event.code === 'Backquote' || event.code === 'Slash') return undefined;
  if (apple && (event.key === '?' || event.key === ':' || event.key === ';')) return undefined;
  if (event.keyCode) {
    const byCode = SIZE_KEY_CODES[event.keyCode];
    if (byCode !== undefined) return byCode;
  }
  return SIZE_KEYS[event.key] ?? (event.keyCode ? undefined : SHIFTED_SIZE_KEYS[event.key]);
}
