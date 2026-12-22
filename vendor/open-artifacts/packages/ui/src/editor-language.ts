export const languages = [
  'am', 'bho', 'bn', 'da', 'de-DE', 'es-419', 'es-ES', 'fi', 'fil', 'fr-FR', 'gu', 'ha', 'hi-IN', 'id-ID', 'it-IT',
  'ja-JP', 'kn', 'ko-KR', 'ml', 'mr', 'nb', 'nl', 'pt-BR', 'ru', 'sv', 'sw', 'ta', 'te', 'th', 'tr', 'uk', 'vi', 'zh-Hans', 'zh-Hant',
] as const;
export type Language = (typeof languages)[number];
export type Messages = Readonly<Record<string, string>>;

export interface HostLanguage {
  lang: string;
  settled?: Messages | undefined;
  words?: Promise<Messages | null> | undefined;
}
export interface LanguageRequest {
  search: string;
  frameName?: string | undefined;
  host?: HostLanguage | undefined;
}

export interface EditorLanguage {
  lang: string;
  messages: Messages;
}

const english: EditorLanguage = { lang: 'en', messages: {} };

/**
 * Only a bundled language can become part of a request path. An editor that
 * ships more languages than the shared set passes its own list.
 */
export function matchLanguage<L extends string = Language>(tag: string, bundled: readonly L[] = languages as readonly string[] as readonly L[]): L | undefined {
  try {
    const locale = new Intl.Locale(tag);
    const exact = bundled.find((language) => language === locale.baseName);
    if (exact) return exact;
    const request = locale.maximize();
    return bundled.find((language) => {
      const candidate = new Intl.Locale(language).maximize();
      return request.language === candidate.language && request.script === candidate.script;
    });
  } catch {
    return undefined;
  }
}

function frameLanguage(name?: string): string | null {
  if (!name) return null;
  try {
    const frame: unknown = JSON.parse(name);
    if (frame && typeof frame === 'object' && 'lang' in frame && typeof frame.lang === 'string') return frame.lang;
  } catch {
    // A frame may have an ordinary name.
  }
  return null;
}

function isDictionary(value: unknown): value is Messages {
  if (typeof value !== 'object' || !value || Array.isArray(value)) return false;
  const entries = Object.values(value);
  return entries.length > 0 && entries.every((entry) => typeof entry === 'string' && entry.trim());
}

export async function dictionaryFor<L extends string = Language>(
  request: LanguageRequest,
  read: (language: L, signal: AbortSignal) => Promise<unknown>,
  timeout = 3000,
  bundled: readonly L[] = languages as readonly string[] as readonly L[],
): Promise<EditorLanguage> {
  const { host, search, frameName } = request;
  const tag = host?.lang ?? new URLSearchParams(search).get('lang') ?? frameLanguage(frameName);
  if (!tag) return english;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const offered = host?.settled ?? host?.words;
    const local = offered ? undefined : matchLanguage(tag, bundled);
    if (!offered && !local) return english;
    const lang = local ?? new Intl.Locale(tag).baseName;
    const controller = new AbortController();
    const expired = new Promise<null>((resolve) => {
      timer = setTimeout(() => { controller.abort(); resolve(null); }, timeout);
    });
    const messages = await Promise.race([local ? read(local, controller.signal) : offered, expired]);
    if (isDictionary(messages)) return { lang, messages };
  } catch {
    // A language pack must never prevent an editor from opening.
  } finally {
    clearTimeout(timer);
  }
  return english;
}

export function languageDirection(tag: string): 'ltr' | 'rtl' {
  const script = new Intl.Locale(tag).maximize().script;
  return script && ['Arab', 'Hebr', 'Thaa', 'Syrc', 'Nkoo', 'Adlm', 'Rohg'].includes(script) ? 'rtl' : 'ltr';
}

/** Ask the host first. Without a pack from the host, fetch just the selected built-in language. */
export function readEditorLanguage(host?: HostLanguage, bundled: readonly string[] = languages): Promise<EditorLanguage> {
  return dictionaryFor<string>(
    { host, search: location.search, frameName: window === window.parent ? undefined : window.name },
    async (tag, signal) => {
      const response = await fetch(`./locales/${tag}.json`, { signal, credentials: 'same-origin' });
      return response.ok ? response.json() : null;
    },
    3000,
    bundled,
  );
}
