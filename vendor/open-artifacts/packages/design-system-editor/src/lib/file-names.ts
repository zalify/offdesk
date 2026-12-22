import { uiText } from '../i18n/locale.ts';

/** Files by their names: `a.svg`, `a.svg and b.svg`, and past two the first and how many more (`a.svg and 2 more`). */
export function fileNames(paths: readonly string[], language = globalThis.document?.documentElement.lang): string {
  const names = paths.map((path) => path.slice(path.lastIndexOf('/') + 1));
  const shown = names.length <= 2 ? names : [names[0]!, uiText('{count} more', { count: names.length - 1 })];
  return new Intl.ListFormat(language || undefined, { type: 'conjunction' }).format(shown);
}
