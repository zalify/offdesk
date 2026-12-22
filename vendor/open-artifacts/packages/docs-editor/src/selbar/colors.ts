/** The selection toolbar's colour menus: each colour's row and what a choice announces. */
import { HIGHLIGHT_COLORS, type HighlightColor, TEXT_COLORS, type TextColor } from '../editor/schema.ts';

/** How each colour reads in the menu; grey is spelled the American way on the page. */
const COLOR_WORDS: Record<(typeof TEXT_COLORS)[number] | (typeof HIGHLIGHT_COLORS)[number], string> = {
  grey: 'Gray',
  red: 'Red',
  orange: 'Orange',
  yellow: 'Yellow',
  green: 'Green',
  teal: 'Teal',
  blue: 'Blue',
  purple: 'Purple',
  pink: 'Pink',
};

export interface ColorRow<Key extends string> {
  key: Key;
  /** The row's own word ("Red"). */
  label: string;
  /** Said once the choice has landed ("Text color red"). */
  said: string;
}

const lower = (word: string) => word.toLowerCase();

export const TEXT_COLOR_ROWS: readonly ColorRow<TextColor>[] = TEXT_COLORS.map(key => ({
  key,
  label: COLOR_WORDS[key],
  said: `Text color ${lower(COLOR_WORDS[key])}`,
}));

export const DEFAULT_TEXT_ROW: ColorRow<'default'> = { key: 'default', label: 'Default', said: 'Text color default' };

export const HIGHLIGHT_ROWS: readonly ColorRow<HighlightColor>[] = HIGHLIGHT_COLORS.map(key => ({
  key,
  label: COLOR_WORDS[key],
  said: `Highlight ${lower(COLOR_WORDS[key])}`,
}));

export const HIGHLIGHT_OFF = 'Highlight off';
