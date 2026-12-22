/** Each editor runs in its own document. An editor can supply labels once, before its controls load. */
import type { Messages as Words } from './editor-language.ts';
export * from './editor-language.ts';

let active: { lang: string; messages: Words } | undefined;

export function setUiLanguage(language: { lang: string; messages: Words }): void {
  active = language;
}

/** Preserve existing choices of region and browser defaults on English pages. */
export function uiLocale(fallback = 'en-US'): string {
  return active?.lang ?? fallback;
}

type Field = string | number | null | undefined;
const slot = /\{(\d+)\}/g;

/** Templates are plain text. A bad host string may not hide, duplicate or inject arguments. */
export function formatLabel(messages: Words, text: string, values: readonly unknown[] = []): string {
  const word = Object.hasOwn(messages, text) ? messages[text] ?? text : text;
  const holes = (input: string): string => (input.match(slot) ?? []).sort().join('');
  const template = word !== text && holes(word) !== holes(text) ? text : word;
  return template.replace(slot, (token, key: string) => {
    const index = Number(key) - 1;
    return index >= 0 && index < values.length ? String(values[index] ?? '') : token;
  });
}

export function uiText(text: string): string {
  return active ? formatLabel(active.messages, text, []) : text;
}

export function uiFormat(strings: TemplateStringsArray, ...values: Field[]): string {
  const text = strings.reduce((output, part, i) => `${output}{${i}}${part}`);
  return formatLabel(active?.messages ?? {}, text, values);
}
