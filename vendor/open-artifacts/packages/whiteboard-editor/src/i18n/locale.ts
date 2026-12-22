
/** The editor language is local to this page. Only interface labels go through the dictionary. */
import {
  dictionaryFor as sharedDictionaryFor, formatLabel, languageDirection, languages as sharedLanguages, matchLanguage as sharedMatchLanguage,
  readEditorLanguage, type EditorLanguage, type LanguageRequest,
} from '@openartifactsai/ui/language';
export { formatLabel, languageDirection, type EditorLanguage as Dictionary, type LanguageRequest, type Messages } from '@openartifactsai/ui/language';

/** The whiteboard ships Yoruba on top of the shared set. */
export const languages = [...sharedLanguages, 'yo'] as const;
export type Language = (typeof languages)[number];

export function matchLanguage(tag: string): Language | undefined {
  return sharedMatchLanguage<Language>(tag, languages);
}

export function dictionaryFor(
  request: LanguageRequest,
  read: (language: Language, signal: AbortSignal) => Promise<unknown>,
  timeout?: number,
): Promise<EditorLanguage> {
  return sharedDictionaryFor<Language>(request, read, timeout, languages);
}

let current: EditorLanguage = { lang: 'en', messages: {} };

export function uiText(key: string): string {
  return formatLabel(current.messages, key);
}

export function uiFormat(parts: TemplateStringsArray, ...values: unknown[]): string {
  const key = parts.reduce((text, part, index) => text + '{' + index + '}' + part);
  return formatLabel(current.messages, key, values);
}

export async function loadLanguage(): Promise<void> {
  const host = (window as Window & { openArtifactsWhiteboardLanguage?: LanguageRequest['host'] }).openArtifactsWhiteboardLanguage;
  current = await readEditorLanguage(host, languages);
  document.documentElement.lang = current.lang;
  document.documentElement.dir = languageDirection(current.lang);
  document.title = uiText('Whiteboard');
}
