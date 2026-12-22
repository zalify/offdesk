/**
 * Lines drawn through or under words: `~~struck~~` and `<u>underlined</u>`.
 *
 * Both are read only where a field shows marks, and only in pairs: a `~~`
 * opens when a word follows it and closes when a word comes before it;
 * `<u>` opens when no underline is open and `</u>` closes one. Unpaired
 * marks are shown as typed, and nothing is read inside code or links. A
 * zero-width non-joiner (U+200C) next to a typed `~` or inside a typed
 * `<u>` keeps it as typed; it is dropped when the text is shown.
 */

import type { InlineToken } from './inline-markdown.ts';

/** A line drawn along words. */
export type LineMark = 'struck' | 'under';

/** The line marks, the outer one first (a struck stretch wraps an underlined one). */
export const LINE_MARKS: readonly LineMark[] = ['struck', 'under'];

/** What each line mark is written as. */
export const LINE_MARK_SOURCE: Readonly<Record<LineMark, readonly [open: string, close: string]>> = {
  struck: ['~~', '~~'],
  under: ['<u>', '</u>'],
};

/** The character that keeps a typed `~` or `<u>` from reading as a mark. */
export const LINE_MARK_JOINER = '\u200c';

/** Line marks carried by a token. */
export interface LineMarked {
  struck?: true;
  under?: true;
}

/** Whether `<u>` or `</u>` starts right after position `at` (which holds `<`). */
function tagFollows(text: string, at: number): boolean {
  return text.startsWith('u>', at + 1) || text.startsWith('/u>', at + 1);
}

/** Text with every typed `~~`, trailing `~` and `<u>` / `</u>` kept from reading as marks. */
export function keepLineMarksAsTyped(text: string): string {
  let kept = '';
  for (let at = 0; at < text.length; at++) {
    const char = text[at]!;
    if (at === 0 && char === '~') kept += LINE_MARK_JOINER;
    kept += char;
    if ((char === '~' && (at + 1 === text.length || text[at + 1] === '~')) || (char === '<' && tagFollows(text, at))) kept += LINE_MARK_JOINER;
  }
  return kept;
}

/** Text with the joiners {@link keepLineMarksAsTyped} added taken out again. */
export function dropLineMarkJoiners(text: string): string {
  if (!text.includes(LINE_MARK_JOINER)) return text;
  let shown = '';
  for (let at = 0; at < text.length; at++) {
    const char = text[at]!;
    const keeps = char === LINE_MARK_JOINER && (text[at - 1] === '~' || text[at + 1] === '~' || (text[at - 1] === '<' && tagFollows(text, at)));
    if (!keeps) shown += char;
  }
  return shown;
}

/** A mark found in a token: where it is in the token and in the line. */
interface FoundMark {
  token: number;
  from: number;
  to: number;
  /** Position in the whole line (tokens counted one apart). */
  at: number;
  mark: LineMark;
  closing: boolean;
}

/** The marks typed in a token's text, in order. */
function marksIn(text: string, token: number, base: number): FoundMark[] {
  const found: FoundMark[] = [];
  for (let at = 0; at < text.length; ) {
    const tag = text.startsWith('<u>', at) ? 3 : text.startsWith('</u>', at) ? 4 : 0;
    const tildes = tag === 0 && text[at] === '~' && text[at + 1] === '~' && text[at - 1] !== '~' && text[at + 2] !== '~';
    if (tag === 0 && !tildes) {
      at++;
      continue;
    }
    const length = tag === 0 ? 2 : tag;
    found.push({ token, from: at, to: at + length, at: base + at, mark: tag === 0 ? 'struck' : 'under', closing: tag === 4 });
    at += length;
  }
  return found;
}

/** Whether a token holds no marks (code and links are taken whole). */
function isWhole(token: InlineToken | undefined): boolean {
  return token?.kind === 'code' || token?.kind === 'link';
}

/** Whether a word touches a mark on one side: the character there, or across into the next token. */
function wordAt(tokens: readonly InlineToken[], token: number, offset: number): boolean {
  const near = tokens[token];
  if (near === undefined) return false;
  if (isWhole(near)) return true;
  const char = offset < 0 ? near.text.slice(offset).charAt(0) : near.text.charAt(offset);
  return char !== '' && char.trim() !== '';
}

/**
 * The tokens of a line with its line marks read: paired marks are taken
 * out and every token between them carries the mark (code and links too);
 * unpaired marks stay as text.
 */
export function readLineMarks<T extends InlineToken>(tokens: readonly T[]): (T & LineMarked)[] {
  const paired = new Set<FoundMark>();
  const open: Partial<Record<LineMark, FoundMark>> = {};
  let base = 0;
  tokens.forEach((token, index) => {
    if (!isWhole(token))
      for (const found of marksIn(token.text, index, base)) {
        const before = found.from > 0 ? wordAt(tokens, index, found.from - 1) : wordAt(tokens, index - 1, -1);
        const after = found.to < token.text.length ? wordAt(tokens, index, found.to) : wordAt(tokens, index + 1, 0);
        const pending = open[found.mark];
        const closes = found.mark === 'under' ? found.closing : before;
        const opens = found.mark === 'under' ? !found.closing && pending === undefined : after;
        if (pending !== undefined && closes && found.at > pending.at + (pending.to - pending.from)) {
          paired.add(pending).add(found);
          delete open[found.mark];
        } else if (opens) open[found.mark] = found;
      }
    base += token.text.length + 1;
  });
  const marks = [...paired].sort((a, b) => a.at - b.at);
  const active: LineMarked = {};
  const read: (T & LineMarked)[] = [];
  let next = 0;
  tokens.forEach((token, index) => {
    if (isWhole(token)) {
      read.push({ ...token, ...active });
      return;
    }
    let from = 0;
    const cut = (to: number): void => {
      if (to > from) read.push({ ...token, ...active, text: dropLineMarkJoiners(token.text.slice(from, to)) });
    };
    for (; marks[next]?.token === index; next++) {
      const found = marks[next]!;
      cut(found.from);
      from = found.to;
      if (active[found.mark]) delete active[found.mark];
      else active[found.mark] = true;
    }
    cut(token.text.length);
  });
  return read;
}
