import { uiFormat, uiText } from '../i18n/locale.ts';

/** What a typed link address becomes: a full http(s) address, or null when it is not one. */

const SCHEMES = ['https://', 'http://', 'mailto:'];

const EMAIL_PATTERN = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

/** `text` up to the first of the `stops` characters. */
function upTo(text: string, stops: string): string {
  let end = text.length;
  for (const stop of stops) {
    const at = text.indexOf(stop);
    if (at >= 0 && at < end) end = at;
  }
  return text.slice(0, end);
}

const allDigits = (text: string): boolean => text !== '' && [...text].every((char) => char >= '0' && char <= '9');

/** Starts like an address with no scheme: localhost, a dotted host, or a host followed by a path (a port between). */
function startsLikeAddress(typed: string): boolean {
  const lower = typed.toLowerCase();
  if (lower.startsWith('localhost') && (lower.length === 9 || ':/?#'.includes(lower[9]!))) return true;
  const host = upTo(typed, '/?#:');
  if (host === '' || host.startsWith('.')) return false;
  if (host.slice(1, -1).includes('.')) return true;
  const after = typed.slice(host.length);
  if (after.startsWith('/')) return true;
  const slash = after.indexOf('/');
  return after.startsWith(':') && slash > 1 && allDigits(after.slice(1, slash));
}

/** The longest address a link keeps. */
export const MAX_LINK_ADDRESS = 2048;

/** `example.com` → `https://example.com`, `a@b.com` → `mailto:a@b.com`; null for what is not a web or email address. */
export function normalizeLinkAddress(text: string): string | null {
  const typed = text.trim();
  if (!typed || /\s/.test(typed) || typed.length > MAX_LINK_ADDRESS) return null;
  if (typed.toLowerCase().startsWith('mailto:')) {
    const addr = typed.slice(7);
    return EMAIL_PATTERN.test(addr) ? `mailto:${addr}` : null;
  }
  if (EMAIL_PATTERN.test(typed) && !typed.includes('/')) {
    return `mailto:${typed}`;
  }
  const scheme = SCHEMES.find((start) => start !== 'mailto:' && typed.slice(0, start.length).toLowerCase() === start);
  if (!scheme && (upTo(typed, '/?#').includes('@') || !startsLikeAddress(typed))) return null;
  const full = scheme ? scheme + typed.slice(scheme.length) : `https://${typed}`;
  const rest = full.slice(full.indexOf('//') + 2);
  return rest !== '' && !/\s/.test(rest) && full.length <= MAX_LINK_ADDRESS ? full : null;
}

/** The words of the link field. */
export const linkWords = {
  field: uiText('Link URL'),
  placeholder: uiText('Paste a link'),
  invalid: uiText('Enter a web or email address'),
  open: uiText('Open link'),
  openOff: uiText('Type an address to open it'),
  remove: uiText('Remove link'),
  removeTip: uiText('Remove the link'),
  save: uiText('Save link'),
  changed: uiText('This text changed in the meantime, so its link wasn\u2019t changed. The address is still here to copy.'),
  unsaved: uiText('The link field closed. The address you typed wasn\u2019t saved.'),
  /** The strip's link button: while typing it edits or sets the link; on a selected element it removes the link or links all of the text. */
  button: (typing: boolean, href: string | undefined): string =>
    typing ? (href !== undefined ? uiFormat`Edit the link (${href})` : uiText('Set the link')) : href !== undefined ? uiFormat`Remove the link (${href})` : uiText('Link the whole text'),
};
