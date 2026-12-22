/** Locale selection is scoped to this editor. The contents of the project, its
 * file names and data passed to the host never go through the dictionary. */
export const languages = [
  'de-DE', 'es-419', 'es-ES', 'fr-FR', 'hi-IN', 'id-ID', 'it-IT', 'ja-JP', 'ko-KR', 'pt-BR',
] as const;
type Language = typeof languages[number];
type Messages = Readonly<Record<string, string>>;
type Fields = Readonly<Record<string, number | string>>;
interface Dictionary { lang: string; messages: Messages }
interface HostLanguage {
  lang: string;
  settled?: Messages;
  words?: Promise<Messages | null>;
}
export interface LanguageRequest {
  host?: HostLanguage;
  search: string;
  frameName?: string;
}
const english: Dictionary = { lang: 'en', messages: {} };
let current = english;

/** An explicitly empty language requests the default. Ordinary frame names are ignored. */
export function languageOf({ host, search, frameName }: LanguageRequest): string | undefined {
  if (typeof host?.lang === 'string') return host.lang;
  const tag = new URLSearchParams(search).get('lang');
  if (tag !== null) return tag;
  if (!frameName) return;
  try {
    const frame: unknown = JSON.parse(frameName);
    if (frame && typeof frame === 'object' && 'lang' in frame && typeof frame.lang === 'string') return frame.lang;
  } catch {
    return undefined;
  }
}

/** Never turn input from an address or a frame into a resource path. */
export function matchLanguage(tag: string): Language | undefined {
  try {
    const locale = new Intl.Locale(tag);
    const exact = languages.find((language) => language === locale.baseName);
    if (exact) return exact;
    const { language, script } = locale.maximize();
    return languages.find((available) => {
      const candidate = new Intl.Locale(available).maximize();
      return candidate.language === language && candidate.script === script;
    });
  } catch {
    return;
  }
}

function valid(words: unknown): words is Messages {
  if (!words || typeof words !== 'object' || Array.isArray(words)) return false;
  const values = Object.values(words);
  return !!values.length && values.every((value) => typeof value === 'string' && value.trim() !== '');
}

export async function dictionaryFor(
  request: LanguageRequest,
  read: (language: Language, signal: AbortSignal) => Promise<unknown>,
  timeout = 3000,
): Promise<Dictionary> {
  const requested = languageOf(request);
  if (!requested) return english;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const supplied = request.host?.settled ?? request.host?.words;
    const language = matchLanguage(requested);
    if (!supplied && !language) return english;
    const lang = supplied ? new Intl.Locale(requested).baseName : language!;
    const expiry = new Promise<null>((resolve) => {
      timer = setTimeout(() => { controller.abort(); resolve(null); }, timeout);
    });
    const messages = await Promise.race([supplied ?? read(language!, controller.signal), expiry]);
    if (valid(messages)) return { lang, messages };
  } catch {
    // A broken or missing translation must never prevent opening a design system.
  } finally {
    clearTimeout(timer);
  }
  return english;
}

const fieldsIn = (label: string) => (label.match(/\{\w+\}/g) ?? []).sort().join('|');

/** No HTML, no repeated interpolation and no accidental loss of user input. */
export function formatLabel(messages: Messages, key: string, fields?: Fields): string {
  const word = Object.hasOwn(messages, key) ? messages[key] : undefined;
  const text = word && fieldsIn(key) === fieldsIn(word) ? word : key;
  if (!fields) return text;
  return text.replace(/\{(\w+)\}/g, (token, name: string) =>
    Object.hasOwn(fields, name) ? String(fields[name]) : token);
}

export function uiText(key: string, fields?: Fields): string {
  return formatLabel(current.messages, key, fields);
}

export function uiFormat(parts: TemplateStringsArray, ...args: (string | number | null | undefined)[]): string {
  const key = parts.reduce((label, part, i) => label + `{${i}}` + part);
  return uiText(key, Object.fromEntries(args.map((value, i) => [String(i + 1), value ?? ''])));
}

export async function loadLanguage(): Promise<void> {
  const host = (window as Window & { openArtifactsDesignSystemLanguage?: HostLanguage }).openArtifactsDesignSystemLanguage;
  const request = { search: location.search, ...(host && { host }), ...(window.parent !== window && { frameName: window.name }) };
  current = await dictionaryFor(request, async (language, signal) => {
    const response = await fetch(`./locales/${language}.json`, { signal, credentials: 'same-origin' });
    return response.ok ? response.json() : null;
  });
  document.documentElement.lang = current.lang;
  if (['Arab', 'Hebr', 'Thaa', 'Nkoo', 'Adlm'].includes(new Intl.Locale(current.lang).maximize().script ?? '')) document.documentElement.dir = 'rtl';
  document.title = uiText('Design system');
}
