import { setKitLanguage } from '@openartifactsai/editor-kit/language';
import { packages, type PageLanguage } from './packs.ts';

const supported = new Map<string, PageLanguage>([['en', 'en']]);
for (const key in packages) {
  const tag = key as keyof typeof packages;
  const language = key.split('-')[0]!;
  supported.set(tag.toLowerCase(), tag);
  if (!supported.has(language)) supported.set(language, tag);
}

/** The language of the editor is independent of the spoken language of an animation. */
export function languageOf(preferences: readonly string[]): PageLanguage {
  for (const preference of preferences) {
    const tag = preference.toLowerCase().replaceAll('_', '-');
    const base = tag.split('-')[0]!;
    if (base === 'zh') return /-hant\b/.test(tag) || (!/-hans\b/.test(tag) && /-(tw|hk|mo)\b/.test(tag)) ? 'zh-Hant' : 'zh-Hans';
    if (base === 'no') return 'nb';
    if (base === 'tl') return 'fil';
    if (base === 'es') return tag === 'es' || /-(es|gq)\b/.test(tag) ? 'es-ES' : 'es-419';
    const match = supported.get(tag) ?? supported.get(base);
    if (match) return match;
  }
  return 'en';
}

type Messages = Readonly<Record<string, string>>;
const language = typeof document === 'undefined' ? 'en' : languageOf(navigator.languages ?? [navigator.language]);

async function loadMessages(): Promise<Messages> {
  if (language === 'en') return {};
  try {
    const messages = await packages[language]();
    document.documentElement.lang = language;
    return messages.default;
  } catch {
    return {};
  }
}

const labels = await loadMessages();

type Field = string | number | boolean;

export function formatLabel(template: string, parts: readonly Field[]): string {
  return template.replace(/\{(\d+)\}/g, (placeholder, index: string) =>
    Number(index) < parts.length ? String(parts[Number(index)]) : placeholder,
  );
}

/** Tracks and built-in controls come from the film model. Authored labels never go through this lookup. */
export function builtInName(english: string): string {
  return Object.hasOwn(labels, english) ? labels[english]! : english;
}

type Catalog = Awaited<ReturnType<(typeof packages)[keyof typeof packages]>>['default'];
type Fields<Key extends string, Args extends Field[] = []> = Key extends `${string}{${Args['length']}}${string}`
  ? Fields<Key, [...Args, Field]>
  : Args;

/**
 * The shared comment views and annotation tools read their words through this page's dictionary (the words they share
 * with this page, and those of `ANNOTATE_WORDS`); words it does not have stay in English.
 */
setKitLanguage({
  uiText: (text) => builtInName(text),
  uiFormat(parts, ...values) {
    const key = parts.reduce((made, part, index) => (index === 0 ? part : `${made}{${index - 1}}${part}`), '');
    return formatLabel(builtInName(key), values.map((value) => (value ?? '') as Field));
  },
  uiLocale: (fallback = 'en-US') => (language === 'en' ? fallback : language),
});

export function uiText<Key extends keyof Catalog>(english: Key, ...parts: Fields<Key>): string {
  const template = builtInName(english);
  return parts.length ? formatLabel(template, parts) : template;
}
