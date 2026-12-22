import { uiFormat } from '../i18n/locale.ts';

/** The sizes speaker notes step through in the presenter views, as factors of the base size. */
export const NOTES_SIZES = [0.85, 1, 1.25, 1.5, 2, 2.5, 3] as const;

/** The size one step from `size` (undefined past either end). */
export function notesSizeStep(size: number, direction: 1 | -1): number | undefined {
  const at = NOTES_SIZES.findIndex((step) => Math.abs(step - size) < 1e-6);
  return NOTES_SIZES[(at < 0 ? 1 : at) + direction];
}

/** What a screen reader hears after a step. */
export function notesSizeWords(size: number): string {
  return uiFormat`Notes text size: ${Math.round(size * 100)}%`;
}

/** The name of a slide's notes field: its number, and its title when it has one. */
export function notesFieldName(index: number, title: string | undefined): string {
  return title ? uiFormat`Speaker notes for slide ${index + 1}: ${title}` : uiFormat`Speaker notes for slide ${index + 1}`;
}

/** What the notes field says when typing or pasting went past the limit. */
export function notesCutWords(max: number): string {
  return uiFormat`Speaker notes stop at ${max.toLocaleString('en-US')} characters, so the rest wasn\u2019t added.`;
}
