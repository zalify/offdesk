/**
 * Language tags and text direction of a slide's text.
 */

import type { TextDirection } from './model.ts';

/** The canonical form of a BCP 47 language tag (`pt-br` → `pt-BR`), or `undefined` when `tag` is not one. */
export function canonicalLanguageTag(tag: string | null | undefined): string | undefined {
  const trimmed = tag?.trim();
  if (!trimmed) return undefined;
  try {
    return Intl.getCanonicalLocales(trimmed)[0];
  } catch {
    return undefined;
  }
}

/** `ltr` or `rtl` from a `dir` attribute, or `undefined` for anything else. */
export function textDirection(value: string | null | undefined): TextDirection | undefined {
  const dir = value?.trim().toLowerCase();
  return dir === 'ltr' || dir === 'rtl' ? dir : undefined;
}

/** The warning for a `lang` that is not a language tag. */
export function badLanguageMessage(lang: string): string {
  return `lang="${lang.slice(0, 24)}" isn't a language tag, such as "fr" or "pt-BR" — dropped`;
}

/** The warning for `lang` on an element that does not keep one. */
export const LANG_PLACE_MESSAGE = 'lang is kept only on a <section> or a whole text box — dropped';
