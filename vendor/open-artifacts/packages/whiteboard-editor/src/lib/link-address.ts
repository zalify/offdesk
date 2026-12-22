/**
 * Telling a typed web address from text that only looks like one. An
 * address typed without `http://` or `https://` gets `https://` added, but
 * only when it reads as a site: a dotted host name (`example.com`), a name
 * with a path (`intranet/`, `host:8080/`) or `localhost`. Text with an `@`
 * before any path (an email address) and plain words are not addresses.
 */

/** Said when the link field holds no web address. */
import { uiText } from '../i18n/locale.ts';
export const INVALID_WEB_ADDRESS_MESSAGE = uiText('Enter a web address like https://example.com');

/** True when `input`, typed without a scheme, cannot be taken for a web address. */
export function isUnlikelyWebAddress(input: string): boolean {
  const text = input.trim();
  if (/^https?:\/\//i.test(text)) return false;
  const site = text.split(/[/?#]/, 1)[0] ?? '';
  if (site.includes('@')) return true;
  if (/^localhost(?:[:/?#]|$)/i.test(text)) return false;
  const name = /^[^/?#:.][^/?#:]*/.exec(text)?.[0];
  if (name === undefined) return true;
  const dotted = name.slice(1, -1).includes('.');
  const withPath = /^(?::\d+)?\//.test(text.slice(name.length));
  return !dotted && !withPath;
}
