import { translateMessage, localeForSheetFormatting, sheetLanguageTag, usesBaseMessageLocale, withBaseMessageLocale } from '../i18n/messages.ts';
import { isNoSpaceScript, foldWordForMatch } from '../formulas/word-tokens.ts';
import { compareLabelsByCodePoint } from './import.ts';
import type { ComboboxOption } from '../kit/combobox.tsx';
/** The language names of each locale the page writes in. */
export const languageNamesFormatter = new Map<string, Intl.DisplayNames>();

export function languageNameOfLocale(locale: string): string {
  let writtenIn = localeForSheetFormatting('DisplayNames'),
    names =
      languageNamesFormatter.get(writtenIn) ??
      new Intl.DisplayNames(writtenIn, {
        type: 'language',
        languageDisplay: 'standard',
      });
  return (languageNamesFormatter.set(writtenIn, names), names.of(locale) ?? locale);
}

/** Whether a locale's label, or its label in English, has a word starting with what was typed. */
export function doesLocaleMatchTyped({ label, labelInEnglish = label }: Pick<ComboboxOption, 'label' | 'labelInEnglish'>, typed: string): boolean {
  let typedFolded = `${isNoSpaceScript(typed) ? '' : ' '}${foldLocaleWords(typed)}`;
  return [label, labelInEnglish].some((name) => ` ${foldLocaleWords(name)}`.includes(typedFolded));
}
export const sortByLabel = function sortByLabel<Choice extends { label: string }>(choices: Iterable<Choice>): Choice[] {
  let tag = sheetLanguageTag();
  let compare = tag === undefined ? compareLabelsByCodePoint : new Intl.Collator(tag).compare;
  return [...choices].toSorted((choice, other) => compare(choice.label, other.label));
};

export const foldLocaleWords = (text: string): string =>
  foldWordForMatch(text)
    .replaceAll(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
export const localeMessages = {
  locale: () =>
    translateMessage({
      defaultMessage: 'Locale',
      id: '4DDuQyzqZV',
    }),
  whatGoesByIt: () =>
    translateMessage({
      defaultMessage:
        'Sets how numbers (1,234.5 or 1.234,5), dates (12/31/2026 or 31/12/2026), new currency amounts, and month and day names are written for everyone who opens this Sheet. With a decimal comma, formulas separate arguments with semicolons.',
      id: 'zR1o5jt0ws',
    }),
};
export const localeSetWords = (locale: string): string =>
  translateMessage(
    {
      defaultMessage: 'Locale set to {locale}',
      id: 'sjyIYA/suy',
    },
    {
      locale: languageNameOfLocale(locale),
    },
  );
export const localeChoices = (locales: readonly string[]): ComboboxOption[] =>
  sortByLabel(
    locales.map(
      (locale) => ({
        value: locale,
        label: languageNameOfLocale(locale),
        ...(!usesBaseMessageLocale() && {
          labelInEnglish: withBaseMessageLocale(() => languageNameOfLocale(locale)),
        }),
      }),
    ),
  );
