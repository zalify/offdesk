/**
 * Raised numbers in pasted HTML: `m<sup>2</sup>` or a span set to
 * `vertical-align: super` reads as `m²`, so a pasted unit or footnote keeps
 * the look the plain text of the copy cannot carry. Only a number standing
 * right after a word is raised; anything else in a `<sup>` stays as it is.
 */

import { readHtmlText, type HtmlPiece } from './html-tags.ts';

const PLAIN = '0123456789+-−–';
const RAISED = '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁻⁻';

/** `text` with its digits and signs raised. */
export function raisedDigits(text: string): string {
  return text.replace(/[\d+\-−–]/g, (char) => RAISED.charAt(PLAIN.indexOf(char)));
}

/** How many raised digits `text` has. */
function raisedCount(text: string): number {
  return text.match(/[⁰¹²³⁴-⁹]/g)?.length ?? 0;
}

/** Text without spaces, in capitals and with digits raised: the key two spellings of the same words share. */
export function matchKey(text: string): string {
  return raisedDigits(text.replace(/\s+/g, '').toUpperCase());
}

/** Whether `html` words are `plain` with some digits raised: the same words, more of them raised. */
export function prefersRaised(html: string, plain: string): boolean {
  return raisedCount(html) > raisedCount(plain) && matchKey(html) === matchKey(plain);
}

/** What a raised run may hold: a number, with an optional sign and the marks between footnote numbers. */
const RAISED_NUMBER = /^[+\-−–]?\d[\d\s.,)*+\-−–]*$/;
/** A character after which a raised number belongs to the word before it. */
const RAISES_AFTER = /[^\s+\-−–([]/;
/** Whether inline styles raise their text (`vertical-align: super`, in any spacing or case). */
function raisesText(style: string): boolean {
  return style.toLowerCase().replace(/\s+/g, '').includes('vertical-align:super');
}
/** Tags after which no word stands right before. */
const BREAKS = new Set(['br', 'hr', 'p', 'div', 'li', 'tr', 'td', 'th', 'table', 'pre', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
/** How far ahead a raised run is looked for its end. */
const LOOKAHEAD = 40;
/** A text piece longer than this is not part of a raised number. */
const LONGEST_RAISED_TEXT = 80;

/** The pieces of HTML with the numbers it raises right after a word written raised. */
export function* withRaisedNumbers(pieces: Iterable<HtmlPiece | undefined>, html: string): Generator<HtmlPiece | undefined> {
  if (!/<sup[\s>]/i.test(html) && !raisesText(html)) {
    yield* pieces;
    return;
  }
  const ahead: (HtmlPiece | undefined)[] = [];
  let afterWord = false;
  const raiseFrom = (opening: { name: string }): void => {
    let depth = 1;
    const end = ahead.findIndex((piece) => piece !== undefined && 'tag' in piece && piece.tag.name === opening.name && (depth += piece.tag.closing ? -1 : 1) === 0);
    if (end < 0) return;
    const inside = ahead.slice(0, end).map((piece) => {
      if (piece === undefined || !('text' in piece)) return '';
      return piece.text.length > LONGEST_RAISED_TEXT ? '?' : (readHtmlText(piece.text) ?? '?');
    });
    if (!RAISED_NUMBER.test(inside.join(''))) return;
    inside.forEach((words, at) => {
      const piece = ahead[at];
      if (words !== '' && piece !== undefined && 'text' in piece) ahead[at] = { ...piece, text: raisedDigits(words) };
    });
  };
  const next = (): HtmlPiece | undefined => {
    const piece = ahead.shift();
    if (piece === undefined || 'comment' in piece) return piece;
    if ('text' in piece) {
      const words = readHtmlText(piece.text) ?? piece.text;
      if (words !== '') afterWord = RAISES_AFTER.test(words.slice(-1));
      return piece;
    }
    const { tag } = piece;
    if (BREAKS.has(tag.name)) afterWord = false;
    else if (afterWord && !tag.closing && (tag.name === 'sup' || raisesText(tag.attributes.get('style') ?? ''))) raiseFrom(tag);
    return piece;
  };
  for (const piece of pieces) if (ahead.push(piece) > LOOKAHEAD) yield next();
  while (ahead.length > 0) yield next();
}
