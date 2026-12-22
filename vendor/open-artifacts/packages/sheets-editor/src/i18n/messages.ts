import { AGENT_NAME, DEFAULT_AGENT_NAME } from '../agent/agent-name.ts';
import * as IntlMessageformat from 'intl-messageformat';

/** An English message in ICU syntax, with its id when it has one. */
export interface MessageDescriptor {
  defaultMessage: string;
  id?: string;
}

/** Words inside a message that are shown apart from the words around them, such as a name the user gave. */
export interface WordSetApart {
  setApart: string;
  /** The words are the name of a column. */
  namesColumn?: boolean;
}

/** A piece of a message: plain text, or words set apart. */
export type MessagePart = string | WordSetApart;

/** A value that formats into plain text. */
export type PlainMessageValue = string | number | boolean | undefined;

/** A value that stays a separate part of the formatted message. */
export type MessageObjectValue = WordSetApart | readonly MessagePart[];

/** Any value a message can take. `null` formats as nothing but, being an object, makes the message come back in parts. */
export type MessageValue = PlainMessageValue | null | MessageObjectValue;

const localWordsOf = (name: string): Record<string, string> => ({
  'Agent isn’t available in this Sheet.': `${name} isn’t listening to this Sheet. Ask it to wait for requests here, then try again.`,
  '{cells} added to your message to Agent.': `{cells} sent to ${name}.`,
  '{cells} added to your message to Agent. Typing in the Sheet is paused. The message box is outside the Sheet. Press Escape to go back to the cells.': `{cells} sent to ${name}.`,
  'Added to your message to Agent. Send it when you’re ready.': `Sent to ${name}.`,
  'Rule added to your message to Agent. Describe the change you want in the message box.': `Rule sent to ${name}. Tell ${name} the change you want.`,
  '{cells} added to your message to Agent. Typing in the Sheet is paused. The message box is hidden behind this Sheet. Press Escape to type in the Sheet again.': `{cells} sent to ${name}.`,
  'Rule added to your message to Agent. The message box is hidden behind this Sheet, so open the chat to describe the change.': `Rule sent to ${name}. Tell ${name} the change you want.`,
});
const AGENT_IN_WORDS = /\bAgent\b(?! Sheets?\b| Docs?\b)/g;
const agentWordsCache = new Map<string, string>();
let agentWordsName = '';
let localWords: Record<string, string> = {};
function agentWordsOf(message: string): string {
  if (typeof message !== 'string') return message;
  if (agentWordsName !== AGENT_NAME) {
    agentWordsName = AGENT_NAME;
    localWords = localWordsOf(AGENT_NAME);
    agentWordsCache.clear();
  }
  let words = agentWordsCache.get(message);
  if (words === undefined) {
    words = localWords[message] ?? (AGENT_NAME === DEFAULT_AGENT_NAME ? message : message.replace(AGENT_IN_WORDS, () => AGENT_NAME));
    agentWordsCache.set(message, words);
  }
  return words;
}
/** The Intl constructors a message or the page formats with. */
export type IntlFormatterKind = 'NumberFormat' | 'DateTimeFormat' | 'PluralRules' | 'DisplayNames' | 'ListFormat' | 'RelativeTimeFormat' | 'Collator';
/** The language the page is shown in, with its translated messages by id. */
export interface SheetLocale {
  tag: string;
  translations: Map<string, string>;
}
/** Compiled messages of one locale, and the messages that failed to compile in it. */
export interface MessageCache {
  locale: string;
  formatters: IntlMessageformat.Formatters;
  read: Map<string, IntlMessageformat.IntlMessageFormat>;
  failed: Set<string>;
}
/** A locale Intl may lack, and the one to format with instead (and for plurals, when that differs). */
interface IntlFallbackLocale {
  locale: string;
  plural?: string;
  /** Use the fallback even where the browser knows the language. */
  always?: boolean;
}
export function compileMessage(message: string, cache: MessageCache): IntlMessageformat.IntlMessageFormat {
  let cached = cache.read.get(message);
  if (cached !== undefined) return cached;
  let compiled = new IntlMessageformat.default(message, cache.locale, undefined, {
    ignoreTag: true,
    formatters: cache.formatters,
  });
  cache.read.set(message, compiled);
  return compiled;
}
export function formatMessageText(
  message: string,
  cache: MessageCache,
  values?: Record<string, MessageValue>,
): string | MessageObjectValue | (string | MessageObjectValue)[] | null {
  if (cache.failed.has(message)) return null;
  try {
    return compileMessage(message, cache).format<MessageObjectValue>(values);
  } catch (error) {
    cache.failed.add(message);
    reportError(error);
    return null;
  }
}
/** Formats a message. With only plain values it comes back as text; with any object value, as its parts. */
export function translateMessage(descriptor: MessageDescriptor, values?: Record<string, PlainMessageValue>): string;
export function translateMessage(descriptor: MessageDescriptor, values: Record<string, MessageValue>): MessagePart[];
export function translateMessage(descriptor: MessageDescriptor, values: Record<string, MessageValue> = {}): string | MessagePart[] {
  let formatted = translatedOrDefaultMessage(descriptor, values);
  let asParts = (): MessagePart[] => [formatted].flat(2);
  if (Object.values(values).some((value) => typeof value === 'object')) return asParts();
  return typeof formatted === 'string' ? formatted : joinMessageParts(asParts());
}
/** The locale to give an Intl constructor for the page's language, or one close to it that the constructor knows. */
export function fallbackIntlLocale(kind: IntlFormatterKind, tag: string): string {
  let dash = tag.indexOf('-');
  let language = (dash < 0 ? tag : tag.slice(0, dash)).toLowerCase();
  let fallback = Object.hasOwn(INTL_FALLBACK_LOCALES, language) ? INTL_FALLBACK_LOCALES[language] : undefined;
  if (fallback === undefined) return tag;
  let Formatter: { supportedLocalesOf(locales: string[]): string[] } | undefined = Intl[kind];
  try {
    if (Formatter === undefined || (Formatter.supportedLocalesOf([tag]).length > 0 && !fallback.always)) return tag;
  } catch {
    return tag;
  }
  return kind === 'PluralRules' && fallback.plural !== undefined ? fallback.plural : fallback.locale;
}
export function validSheetLanguageTag(tag: unknown): tag is string {
  if (typeof tag !== 'string' || !SHEET_LANGUAGE_TAG.test(tag)) return false;
  try {
    Intl.getCanonicalLocales(tag);
    return true;
  } catch {
    return false;
  }
}
/** Runs `read` with the page's messages and formats in English, whatever language the page is shown in. */
export function withBaseMessageLocale<Result>(read: () => Result): Result {
  let locale = activeSheetLocale;
  activeSheetLocale = null;
  try {
    return read();
  } finally {
    activeSheetLocale = locale;
  }
}
/** Translated messages by id, or null when `words` is not a record of them (or is empty). */
export function readSheetTranslations(words: unknown): Map<string, string> | null {
  if (!isTranslationRecord(words)) return null;
  let translations = new Map<string, string>();
  for (let [id, message] of Object.entries(words)) {
    if (typeof message !== 'string') return null;
    translations.set(id, message);
  }
  return translations.size === 0 ? null : translations;
}
export function memoizeIntlOptions<Options, Made>(make: (options: Options | undefined) => Made): (options?: Options) => Made {
  let made = new Map<string, Made>();
  return (options) => {
    let key = JSON.stringify(options ?? null);
    let found = made.get(key) ?? make(options);
    made.set(key, found);
    return found;
  };
}
export function makeSheetIntlFormatters(localeFor: (kind: IntlFormatterKind) => string): IntlMessageformat.Formatters {
  let numberFormat = memoizeIntlOptions((options: Intl.NumberFormatOptions | undefined) => new Intl.NumberFormat(localeFor('NumberFormat'), options));
  let dateTimeFormat = memoizeIntlOptions((options: Intl.DateTimeFormatOptions | undefined) => new Intl.DateTimeFormat(localeFor('DateTimeFormat'), options));
  let pluralRules = memoizeIntlOptions((options: Intl.PluralRulesOptions | undefined) => new Intl.PluralRules(localeFor('PluralRules'), options));
  return {
    getNumberFormat: (_locales, options) => numberFormat(options),
    getDateTimeFormat: (_locales, options) => dateTimeFormat(options),
    getPluralRules: (_locales, options) => pluralRules(options),
  };
}
/** A message in the page's language when it has a translation that formats, else the English one. */
export function translatedOrDefaultMessage(
  descriptor: MessageDescriptor,
  values: Record<string, MessageValue>,
): string | MessageObjectValue | (string | MessageObjectValue)[] {
  let translated = descriptor.id === undefined ? undefined : translationWithId(descriptor.id);
  if (translated !== undefined) {
    let formatted = formatMessageText(agentWordsOf(translated), cacheOfSheetLocale(sheetLanguageTag()), values);
    if (formatted !== null) return formatted;
  }
  let fallback = agentWordsOf(descriptor.defaultMessage);
  return formatMessageText(fallback, defaultMessageCache, values) ?? fallback;
}
export let activeSheetLocale: SheetLocale | null = null;
export const setActiveSheetLocale = (locale: SheetLocale | null): void => void (activeSheetLocale = locale);
export const usesBaseMessageLocale = (): boolean => activeSheetLocale === null;
export const localeForSheetFormatting = (kind: IntlFormatterKind): string =>
  activeSheetLocale === null ? MESSAGE_LOCALE : fallbackIntlLocale(kind, activeSheetLocale.tag);
export const sheetLanguageTag = (): string | undefined => activeSheetLocale?.tag;
/** The `lang` of what the user types into: unset in English, empty (the user's own language) otherwise. */
export const sheetLanguageMarker = (): '' | undefined => (activeSheetLocale === null ? undefined : '');
export const translationWithId = (id: string): string | undefined => activeSheetLocale?.translations.get(id);
export const isTranslationRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
export const joinMessageParts = (parts: readonly MessagePart[]): string =>
  parts.map((part) => (typeof part === 'string' ? part : part.setApart)).join('');
export const INTL_FALLBACK_LOCALES: Record<string, IntlFallbackLocale> = {
  be: { locale: 'en-GB' },
  bho: { locale: 'hi', always: true },
  ha: { locale: 'en-NG' },
  ig: { locale: 'en-NG' },
  ny: { locale: 'en-MW' },
  om: { locale: 'en-KE' },
  rn: { locale: 'fr-BI', plural: 'en' },
  rw: { locale: 'en-RW' },
  so: { locale: 'en-KE' },
  wo: { locale: 'fr-SN' },
  yo: { locale: 'en-NG' },
};
export const SHEET_LANGUAGE_TAG = /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8}){0,3}$/;
export const MESSAGE_LOCALE = 'en-US';

export const activeSheetLocaleNow = (): SheetLocale | null => activeSheetLocale;
export const createMessageCache = (localeFor: (kind: IntlFormatterKind) => string): MessageCache => ({
  locale: localeFor('DateTimeFormat'),
  formatters: makeSheetIntlFormatters(localeFor),
  read: new Map(),
  failed: new Set(),
});
export const defaultMessageCache = createMessageCache(() => MESSAGE_LOCALE);
export const cacheOfSheetLocale = memoizeIntlOptions((_tag: string | undefined) => createMessageCache(localeForSheetFormatting));
