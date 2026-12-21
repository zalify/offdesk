/**
 * Matching for the ⌘K / ⌘F search palette: plain text in titles and refs, and
 * a task ref however it is typed ("ZAL-384", "zal 384", "zal384").
 */

const REF_QUERY = /^([a-z][a-z0-9]*?)[-\s]?(\d{1,9})$/i;

/** The ref a query spells ("zal 384" → "ZAL-384"), or null. */
export function refFromQuery(query: string): string | null {
  const m = REF_QUERY.exec(query.trim());
  return m ? `${m[1].toUpperCase()}-${Number(m[2])}` : null;
}

/** The same ref spelled the same way, or null when it isn't one. */
export function normalizeRef(ref: string | null | undefined): string | null {
  return ref ? refFromQuery(ref) : null;
}

/**
 * Whether `text` answers `query` (case aside): every word of it, or for a
 * query that spells a ref, the text as typed or that ref as a whole.
 */
export function matchesPaletteQuery(text: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = text.toLowerCase();
  const ref = refFromQuery(q);
  if (!ref) return q.split(/\s+/).every((word) => hay.includes(word));
  // The text as typed ("v2" finds "v2026"), or the ref as a whole: "zal384"
  // and "zal 384" find "ZAL-384", not "ZAL-3841"
  if (hay.includes(q)) return true;
  const at = hay.indexOf(ref.toLowerCase());
  return at >= 0 && !/\d/.test(hay.charAt(at + ref.length));
}
