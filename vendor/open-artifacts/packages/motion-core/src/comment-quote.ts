/**
 * A comment made while part of a text is highlighted is on that part: the agent is told which characters, and the
 * comment's label shows a few of its words. Pure.
 */

import { cutToBytes } from './ink-marks.ts';

/** The most a comment's label holds, in UTF-8 bytes. */
export const MOST_LABEL_BYTES = 128;
/** The most a comment's location detail holds, in UTF-8 bytes. */
export const MOST_QUOTED_DETAIL_BYTES = 512;
/** How many characters of a quote the label shows. */
const LABEL_QUOTE_CHARS = 16;
/** How many characters of each quote the detail tries, longest first; then none. */
const DETAIL_QUOTE_CHARS: readonly (number | null)[] = [40, 16, null];

/** The highlighted words of a text and where they start in it. */
export interface QuotedPart {
  words: string;
  at: number;
}

/** The part `[start, end)` of `text` without the spaces round it; `null` when it is blank or all of the text. */
export function quotedPart(text: string, start: number, end: number): QuotedPart | null {
  const picked = text.slice(Math.min(start, end), Math.max(start, end));
  const words = picked.trim();
  if (words === '' || words === text.trim()) return null;
  return { words, at: Math.min(start, end) + (picked.length - picked.trimStart().length) };
}

const utf8 = new TextEncoder();

/** Each half of a surrogate pair standing alone becomes U+FFFD. */
function wellFormed(text: string): string {
  let out = '';
  for (const char of text) {
    const unit = char.charCodeAt(0);
    out += char.length === 1 && unit >= 0xd800 && unit <= 0xdfff ? '\uFFFD' : char;
  }
  return out;
}

/** One line of at most `most` characters, cut with an ellipsis; double quotes become ’ so they do not end the quote. */
export function quoteLine(text: string, most: number): string {
  const line = Array.from(wellFormed(text).replace(/\s+/g, ' ').trim().replaceAll('"', '’'));
  if (line.length <= most) return line.join('');
  return `${line.slice(0, Math.max(0, most - 1)).join('').trimEnd()}…`;
}

const inQuotes = (text: string): string => (text === '' ? '' : ` "${text}"`);

/** What the agent is told of a comment on part of `text`, added to what it is told of the place. */
export function withQuotedPart(place: { label: string; detail: string }, text: string, part: QuotedPart): { label: string; detail: string } {
  const label = cutToBytes(`${place.label} ·${inQuotes(quoteLine(part.words, LABEL_QUOTE_CHARS))}`, MOST_LABEL_BYTES);
  const which = `${place.detail}, only the highlighted part, characters ${part.at} to ${part.at + part.words.length}`;
  const tries = DETAIL_QUOTE_CHARS.map((most) => (most === null ? which : `${which}${inQuotes(quoteLine(part.words, most))} in${inQuotes(quoteLine(text, most))}`));
  const detail = tries.find((each) => utf8.encode(each).length <= MOST_QUOTED_DETAIL_BYTES) ?? cutToBytes(which, MOST_QUOTED_DETAIL_BYTES);
  return { label, detail };
}
