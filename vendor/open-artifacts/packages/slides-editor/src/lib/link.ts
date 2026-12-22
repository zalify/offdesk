/** What an address typed into the link card becomes on a slide. */

import { isSafeHref } from '@openartifactsai/slides-core';

const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

function hasExplicitScheme(text: string): boolean {
  const colon = text.indexOf(':');
  if (colon <= 0) return false;
  const first = text.charCodeAt(0);
  const isLetter = (first >= 65 && first <= 90) || (first >= 97 && first <= 122);
  if (!isLetter) return false;
  for (let i = 1; i < colon; i++) {
    const ch = text.charCodeAt(i);
    const ok =
      (ch >= 65 && ch <= 90) ||
      (ch >= 97 && ch <= 122) ||
      (ch >= 48 && ch <= 57) ||
      ch === 43 ||
      ch === 45 ||
      ch === 46;
    if (!ok) return false;
  }
  return true;
}

/** The link written for a typed address (https added to a bare host, mailto to an email), or null when a slide cannot keep it. */
export function typedLink(raw: string): string | null {
  const typed = raw.trim();
  if (!typed) return null;
  const href = hasExplicitScheme(typed)
    ? typed
    : EMAIL.test(typed) && !typed.includes('/')
      ? `mailto:${typed}`
      : `https://${typed}`;
  return isSafeHref(href) ? href : null;
}
