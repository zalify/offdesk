/**
 * The requested UI language is independent of the document in each artboard.
 * A host can supply its own strings, or just name the language it wants.
 */

import { setKitLanguage } from '@openartifactsai/editor-kit/language';

export const languages = [
  'am', 'bho', 'bn', 'da', 'de-DE', 'es-419', 'es-ES', 'fi', 'fil', 'fr-FR', 'gu', 'ha', 'hi-IN', 'id-ID', 'it-IT',
  'ja-JP', 'kn', 'ko-KR', 'ml', 'mr', 'nb', 'nl', 'pt-BR', 'ru', 'sv', 'sw', 'ta', 'te', 'th', 'tr', 'uk', 'vi', 'zh-Hans', 'zh-Hant',
] as const;
type Language = (typeof languages)[number];
type Messages = Readonly<Record<string, string>>;
interface HostLanguage {
  lang: string;
  settled?: Messages;
  words?: Promise<Messages | null>;
}

export interface LanguageRequest {
  host?: HostLanguage;
  search: string;
  /** Present only inside a frame. A regular window name has no effect. */
  frameName?: string;
}

export function languageOf({ host, search, frameName }: LanguageRequest): string | undefined {
  const explicit = host?.lang ?? new URLSearchParams(search).get('lang');
  if (explicit !== null) return explicit;
  if (!frameName) return;
  try {
    const data: unknown = JSON.parse(frameName);
    if (data && typeof data === 'object' && 'lang' in data && typeof data.lang === 'string') return data.lang;
  } catch {
    // Frames also use ordinary non-JSON names.
  }
}

/** Only catalog names in this list can become part of a request URL. */
export function matchLanguage(tag: string): Language | undefined {
  try {
    const locale = new Intl.Locale(tag);
    const exact = languages.find(name => name === locale.baseName);
    if (exact) return exact;
    const full = locale.maximize();
    return languages.find(name => {
      const available = new Intl.Locale(name).maximize();
      return available.language === full.language && available.script === full.script;
    });
  } catch {
    return;
  }
}

function catalog(value: unknown): value is Messages {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entries = Object.values(value);
  return entries.length > 0 && entries.every(word => typeof word === 'string' && word.trim());
}

export interface Dictionary {
  lang: string;
  messages: Messages;
}

const english: Dictionary = { lang: 'en', messages: {} };

export async function dictionaryFor(
  request: LanguageRequest,
  read: (language: Language, signal: AbortSignal) => Promise<unknown>,
  timeout = 3000,
): Promise<Dictionary> {
  const requested = languageOf(request);
  if (!requested) return english;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const provided = request.host?.settled ?? request.host?.words;
    const local = provided ? undefined : matchLanguage(requested);
    if (!local && !provided) return english;
    const lang = local ?? new Intl.Locale(requested).baseName;
    const controller = new AbortController();
    const expired = new Promise<null>(resolve => {
      timer = setTimeout(() => { controller.abort(); resolve(null); }, timeout);
    });
    const messages = await Promise.race([local ? read(local, controller.signal) : provided, expired]);
    if (catalog(messages)) return { lang, messages };
  } catch {
    // Editor startup and opening a file must work offline, even with a broken language pack.
  } finally {
    clearTimeout(timer);
  }
  return english;
}

type Fields = Readonly<Record<string, string | number>>;
const placeholder = /\{(\w+)\}/g;

/** Message fields are plain text, never markup. Missing fields and broken translations keep the English label. */
export function formatLabel(messages: Messages, text: string, fields?: Fields): string {
  const translated = Object.hasOwn(messages, text) ? messages[text] : undefined;
  const key = translated && (!fields || (text.match(placeholder) ?? []).sort().join() === (translated.match(placeholder) ?? []).sort().join())
    ? translated : text;
  if (!fields) return key;
  return key.replace(placeholder, (token, name: string) => Object.hasOwn(fields, name) ? String(fields[name]) : token);
}

let active = english;

export const hasTranslation = (): boolean => active !== english;

export function uiText(text: string, fields?: Fields): string {
  return formatLabel(active.messages, text, fields);
}

export function uiFormat(parts: TemplateStringsArray, ...values: (string | number | undefined | null)[]): string {
  const key = parts.reduce((s, part, n) => s + `{${n}}` + part);
  const fields = Object.fromEntries(values.map((value, n) => [String(n + 1), value ?? '']));
  return uiText(key, fields);
}

export async function loadLanguage(): Promise<void> {
  const host = (window as Window & { openArtifactsDesignLanguage?: HostLanguage }).openArtifactsDesignLanguage;
  active = await dictionaryFor({ host, search: location.search, frameName: window.parent === window ? undefined : window.name }, async (lang, signal) => {
    const response = await fetch(`./locales/${lang}.json`, { signal, credentials: 'same-origin' });
    return response.ok ? response.json() : null;
  });
  // The shared comment views and annotation tools speak the editor's language.
  setKitLanguage({ uiText: (text) => uiText(text), uiFormat, uiLocale: (fallback = 'en-US') => (active === english ? fallback : active.lang) });
  document.documentElement.lang = active.lang;
  document.title = uiText('Design');
}
