/**
 * How text sizes are named in the chrome and in speech, and what the text
 * style button shows: a named size as its name and pixels ("Large 28"), a
 * pixel size (or none set) as the typeface and pixels ("Sans 31"), and
 * items of different sizes as "Mixed".
 */

import { uiText } from '../i18n/locale.ts';
import { TEXT_SIZE_STYLES, type BoardTextSize, type TextSize } from '@openartifactsai/whiteboard-core';

/** The typeface word shown before a pixel size. */
export const TEXT_FACE_NAME = 'Sans';

/** A named text size's name ("Extra large" for the title size). */
export function textSizeName(size: TextSize): string {
  return size === 'title' ? uiText('Extra large') : TEXT_SIZE_STYLES[size].label;
}

/** What the text style button shows: a name, and the pixel size beside it when there is one. */
export interface TextStyleChip {
  name: string;
  size?: string;
}

/**
 * The text style button's face for items whose stored sizes are `sizes`
 * (`undefined`: none set) and which all show at `px` (`undefined`: they
 * differ).
 */
export function textStyleChip(sizes: readonly (BoardTextSize | undefined)[], px: number | undefined): TextStyleChip {
  const [first] = sizes;
  const same = sizes.length > 0 && sizes.every((size) => size === first);
  if (same && typeof first === 'string') return { name: textSizeName(first), size: TEXT_SIZE_STYLES[first].px.toLocaleString() };
  if (px === undefined) return { name: uiText('Mixed') };
  return { name: TEXT_FACE_NAME, size: Math.round(px).toLocaleString() };
}

/** The button's name as read with its control's ("Large 28"). */
export function textStyleChipText(chip: TextStyleChip): string {
  return chip.size === undefined ? chip.name : `${chip.name} ${chip.size}`;
}
