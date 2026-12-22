/**
 * Copied words, line by line: what copying items writes as plain text (and
 * what richer formats are built from). Each line keeps its emphasis and its
 * links, and says whether it is a section's title or a list item.
 */

import { omitAuthorshipFields, type BoardElement } from './schema.ts';
import { TEXT_LINK_PATTERN, type InlineToken } from './text/inline-markdown.ts';
import { DEFAULT_TEXT_PROFILE, linkTargetsInText, parseTextRows, readsLineMarks, textProfileForElement } from './text/markup.ts';
import { tokenizeNoteInline } from './text/note-markdown.ts';
import { dropArrowJoiners } from './text/text-arrows.ts';
import { breakMarkdownLinkSyntax } from './text-limits.ts';

/** A stretch of a copied line in one style. */
export interface CopiedRun {
  text: string;
  bold?: true;
  italic?: true;
  /** Underlined words (links are left to show themselves as links). */
  underline?: true;
  strike?: true;
  /** Where the words link to. */
  href?: string;
}

/** One line of copied words. */
export interface CopiedLine {
  runs: CopiedRun[];
  /** A section's title. */
  heading?: true;
  list?: 'bullet' | 'number';
  /** How deep the list item is nested (0 for the outermost). */
  level: number;
  /** The number a numbered item shows. */
  n?: number;
}

const LONGEST_COPIED_HREF = 2048;

/** A link target that is safe to hand to other apps, or `undefined`. */
function copiedHref(href: string): string | undefined {
  const unsafe = (char: string): boolean => char === '\\' || /\p{Cc}|\p{Cf}|\p{Cn}/u.test(char);
  if (href.length > LONGEST_COPIED_HREF || [...href].some(unsafe)) return undefined;
  return TEXT_LINK_PATTERN.test(href) ? href : undefined;
}

/** A token as a copied run (typed-arrow joiners dropped; `breakLinks` also breaks Markdown link syntax in it). */
export function copiedRun(token: InlineToken, breakLinks = true): CopiedRun {
  const words = dropArrowJoiners(token.text);
  const text = breakLinks ? breakMarkdownLinkSyntax(words) : words;
  const href = token.kind === 'link' ? copiedHref(token.href) : undefined;
  const run: CopiedRun = { text };
  if (token.kind === 'bold' || token.kind === 'bolditalic') run.bold = true;
  if (token.kind === 'italic' || token.kind === 'bolditalic') run.italic = true;
  if (href !== undefined) run.href = href;
  else if (token.under === true) run.underline = true;
  if (token.struck === true) run.strike = true;
  return run;
}

/** The words an item shows: a text's or label's markup, a link card's address. */
function wordsOf(element: BoardElement): string {
  if ('text' in element && typeof element.text === 'string') return element.text;
  return element.type === 'arrow' ? (element.label ?? '') : '';
}

/** The copied lines of items, in the order given; items without words give none. */
export function copiedLines(elements: readonly BoardElement[]): CopiedLine[] {
  const lines: CopiedLine[] = [];
  for (const element of elements.map(omitAuthorshipFields)) {
    if (element.type === 'link') {
      const href = copiedHref(element.href);
      lines.push({ runs: [href === undefined ? { text: element.href } : { text: element.href, href }], level: 0 });
      continue;
    }
    const words = wordsOf(element);
    if (words.trim() === '') continue;
    const targets = linkTargetsInText(words);
    const profile = textProfileForElement(element) ?? DEFAULT_TEXT_PROFILE;
    for (const row of parseTextRows(words, profile).rows) {
      const line: CopiedLine = { runs: tokenizeNoteInline(row.text, targets, true, readsLineMarks(profile)).map((token) => copiedRun(token)), level: row.kind === 'p' ? 0 : row.level };
      if (row.kind === 'ul') line.list = 'bullet';
      else if (row.kind === 'ol') Object.assign(line, { list: 'number', n: row.n });
      else if (element.type === 'container') line.heading = true;
      lines.push(line);
    }
  }
  return lines;
}

/** A line's words with each link's address after it in brackets (unless the words are the address). */
export function lineWordsWithAddresses(line: Pick<CopiedLine, 'runs'>): string {
  return line.runs
    .map((run, index) => {
      const next = line.runs[index + 1];
      const shows = run.href === undefined || run.text === run.href || next?.href === run.href;
      return shows ? run.text : `${run.text} (${run.href})`;
    })
    .join('');
}

/**
 * Copied lines as plain text: list items get a bullet (or their number)
 * after two spaces per level, links their address in brackets.
 */
export function copiedLinesText(lines: readonly CopiedLine[]): string {
  const counts: number[] = [];
  return lines
    .map((line) => {
      if (line.list === undefined) {
        counts.length = 0;
        return lineWordsWithAddresses(line);
      }
      counts.length = line.level + 1;
      const count = line.list === 'number' ? (line.n ?? (counts[line.level] ?? 0) + 1) : 0;
      counts[line.level] = count;
      const mark = line.list === 'bullet' ? '\u2022' : `${count}.`;
      return '  '.repeat(line.level) + mark + ' ' + lineWordsWithAddresses(line);
    })
    .join('\n');
}
