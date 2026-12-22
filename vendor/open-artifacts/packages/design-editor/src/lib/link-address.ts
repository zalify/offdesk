import { uiText } from '../i18n/locale.ts';
/**
 * What a typed link becomes: a web address gets `https://` when it has no
 * scheme ("example.com" → "https://example.com"); in-page places (`#…`),
 * paths (`/…`), mail and phone links stay as typed. Script and data links,
 * other schemes, spaces and very long text are not links.
 */

/** Said under the link field when what was typed is not a link. */
export const LINK_INVALID = uiText('Enter a web address like https://example.com');

/** The longest link kept. */
const MAX_LENGTH = 2048;

/** Schemes kept as they are, besides the web's. */
const KEPT_SCHEMES = ['mailto:', 'tel:'];

/** The link to write for what was typed, or null when it is not one. */
export function linkAddress(typed: string): string | null {
  const text = typed.trim();
  if (!text || text.length > MAX_LENGTH) return null;
  for (const ch of text) if (ch.trim() === '') return null;
  if (text.startsWith('#') || (text.startsWith('/') && !text.startsWith('//'))) return text;
  const lower = text.toLowerCase();
  if (KEPT_SCHEMES.some((scheme) => lower.startsWith(scheme))) return text.length > lower.indexOf(':') + 1 ? text : null;
  const web = lower.startsWith('https://') ? 8 : lower.startsWith('http://') ? 7 : 0;
  if (web) return text.length > web ? lower.slice(0, web) + text.slice(web) : null;
  // Anything else with a scheme (`javascript:`, `data:`, `ftp://`) is refused; `host:port` is not a scheme.
  const colon = text.indexOf(':');
  if (colon > 0 && !/^\d/.test(text.slice(colon + 1)) && /^[a-z][a-z0-9+.-]*$/i.test(text.slice(0, colon))) return null;
  if (text.startsWith('//')) return `https:${text}`;
  return `https://${text}`;
}
