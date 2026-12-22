/**
 * Text placeholders: a hint a free text shows while it holds nothing but
 * whitespace. The hint is laid out, measured and hit like text, but it is
 * not content: it is not exported and an empty text keeping one is not
 * removed when its edit ends.
 */

import type { BoardElement, TextElement } from '../schema.ts';

/** A free text whose placeholder is showing. */
export type PlaceholderText = TextElement & { placeholder: string };

/** Smallest on-screen height, px, a text showing its placeholder is hit over. */
export const PLACEHOLDER_HIT_MIN_PX = 40;

/** True when the element is a text showing its placeholder (its text is blank after trimming). */
export function showsTextPlaceholder(element: BoardElement): element is PlaceholderText {
  return element.type === 'text' && element.placeholder !== undefined && element.placeholder !== '' && element.text.trim() === '';
}

/** What a text lays out as: its placeholder while that shows, else its text. */
export function textOrPlaceholder(element: TextElement): string {
  return showsTextPlaceholder(element) ? element.placeholder : element.text;
}

/** The closest prompt in the same column of a grouped form, if any. */
export function questionForAnswer(answer: BoardElement, page: readonly BoardElement[]): TextElement | undefined {
  if (answer.type !== 'text' || answer.placeholder === undefined || !answer.groups?.length) return;
  const group = answer.groups;
  let nearest: TextElement | undefined;
  for (const item of page) {
    if (item.type !== 'text' || !item.groups || item.groups.length !== group.length || item.wrap !== answer.wrap) continue;
    if (Math.abs(item.x - answer.x) >= 1 || item.y >= answer.y || (nearest && item.y <= nearest.y)) continue;
    if (item.groups.every((key, index) => group[index] === key)) nearest = item;
  }
  return nearest?.placeholder === undefined ? nearest : undefined;
}
