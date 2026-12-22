/** Editor language is independent of the dashboard's text, code and data. */
import { nameDashboard } from '../platform/frame.ts';
import { setKitLanguage } from '@openartifactsai/editor-kit/language';
import { readEditorLanguage, setUiLanguage, uiText, uiFormat, uiLocale, type HostLanguage } from '@openartifactsai/ui/language';
export { dictionaryFor, languages, matchLanguage, uiText, uiFormat, uiLocale, type HostLanguage } from '@openartifactsai/ui/language';

/** Some runtimes offer a message language without the corresponding date or list formats. */
export function formatLanguage(tag: string): string {
  const base = new Intl.Locale(tag).language;
  if (base === 'bho') return 'hi';
  if (Intl.DateTimeFormat.supportedLocalesOf(tag).length && Intl.ListFormat.supportedLocalesOf(tag).length) return tag;
  const alternatives: Record<string, string> = {
    be: 'en-GB', ha: 'en-NG', ig: 'en-NG', ny: 'en-MW', om: 'en-KE',
    rn: 'fr-BI', rw: 'en-RW', so: 'en-KE', wo: 'fr-SN', yo: 'en-NG',
  };
  return alternatives[base] ?? tag;
}

export async function loadLanguage(): Promise<void> {
  const host = (window as Window & { openArtifactsDataLanguage?: HostLanguage }).openArtifactsDataLanguage;
  const active = await readEditorLanguage(host);
  if (active.lang !== 'en' || Object.keys(active.messages).length) setUiLanguage({ ...active, lang: formatLanguage(active.lang) });
  setKitLanguage({ uiText, uiFormat, uiLocale });
  document.documentElement.lang = active.lang;
  nameDashboard(uiText('Data'));
}
