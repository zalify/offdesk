/**
 * Words and color rows of the pen's and arrow's tray.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { capitalizeFirstLetter, inkPalette, isCustomInkColor, type HexColor } from '@openartifactsai/whiteboard-core';
import { DEFAULT_INK_LABEL } from './color-rows.ts';
import { isBoardAlone } from '../state/alone.ts';

/** What the arrow tray's color choices are called. */
export const INK_COLOR_LABEL = uiText('Ink color');
/** What the arrow tray's button opening a color picker is called. */
export const ANY_COLOR_LABEL = uiText('Any color');
/** What the touch button removing a color is called while the color in hand is not one the board added. */
export const REMOVE_INK_IDLE_LABEL = uiText('Remove color (pick a color you added first)');
/** The tip of that button then. */
export const REMOVE_INK_IDLE_TIP = uiText('Pick a color you added to remove it');

/** What the control removing one of the board's colors is called ("for everyone" unless the board is one person's). */
export function removeInkLabel(hex: string, alone = isBoardAlone()): string {
  return alone ? uiFormat`Remove color ${hex.toUpperCase()}` : uiFormat`Remove color ${hex.toUpperCase()} for everyone`;
}

/**
 * Said when a color is taken off the board's colors: which one, and the
 * tool in hand that went back to the plain ink with it (`back`), if any.
 */
export function removedInkMessage(hex: string, back: 'pen' | 'arrow' | undefined): string {
  const removed = uiFormat`Removed ${hex.toUpperCase()} from the board\u2019s colors.`;
  return back === undefined ? removed : uiFormat`${removed} The ${back} is back to ${DEFAULT_INK_LABEL}.`;
}

/** One color choice of the arrow tray: the ink it stores, its paint, its name, and how to remove it when the board added it. */
export interface InkOption {
  name: string;
  value: string;
  label: string;
  removeLabel?: string;
}

/**
 * The arrow tray's colors: the plain ink and the nine tones (around the
 * current ink), then the board's colors, one's own recent colors and a
 * custom current ink, each once and none already in the palette. Only the
 * board's colors can be removed.
 */
export function arrowInkOptions(current: string, added: readonly HexColor[], own: readonly HexColor[], drawn: (ink: string) => string): InkOption[] {
  const palette = inkPalette(current);
  const extra = [...new Set([...added, ...own, ...(isCustomInkColor(current) ? [current] : [])])].filter((ink) => !palette.some((entry) => entry.ink === ink));
  return [
    ...palette.map(({ ink, tone }) => ({ name: ink, value: drawn(ink), label: tone === undefined ? DEFAULT_INK_LABEL : capitalizeFirstLetter(tone) })),
    ...extra.map((ink) => ({ name: ink, value: drawn(ink), label: ink.toUpperCase(), ...(added.includes(ink) ? { removeLabel: removeInkLabel(ink) } : {}) })),
  ];
}
