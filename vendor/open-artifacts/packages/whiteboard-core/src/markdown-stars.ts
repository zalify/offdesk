/**
 * Which stars in Markdown text can format: a run of stars pairs up with
 * another into emphasis, or stands loose and is only a star.
 */

import { createCodeSpanScanner } from './text/inline-markdown.ts';

/** Text with code spans and escaped characters blanked out, same length, for finding the stars that format. */
export function blankedCodeAndEscapes(text: string): string {
  const unescaped = text.replace(/\\[\\*`[\]|]/g, '  ');
  const next = createCodeSpanScanner(unescaped);
  let blanked = '';
  let from = 0;
  for (let span = next(0); span !== undefined; span = next(span.end)) {
    blanked += unescaped.slice(from, span.start) + ' '.repeat(span.end - span.start);
    from = span.end;
  }
  return blanked + unescaped.slice(from);
}

const isAsciiWordChar = (char: string): boolean => /^[A-Za-z0-9]$/.test(char);
const ASCII_PUNCTUATION = '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~';
const isAsciiPunctuation = (char: string): boolean => char.length === 1 && ASCII_PUNCTUATION.includes(char);

/** A run of stars: where it is, how long, whether it can open or close emphasis, and how many of its stars found a partner. */
interface StarRun {
  at: number;
  size: number;
  opens: boolean;
  closes: boolean;
  paired: number;
}

/**
 * The runs of stars that can format (not in code or escaped). A run can
 * close when a visible character comes before it and open when one comes
 * after it; a single star with a letter or digit on one side and
 * punctuation on the other does neither on the punctuation side.
 */
function starRuns(text: string): StarRun[] {
  return [...blankedCodeAndEscapes(text).matchAll(/\*+/g)].map(({ index: at, 0: stars }) => {
    const before = text.charAt(at - 1);
    const after = text.charAt(at + stars.length);
    const single = stars.length === 1;
    const tight = (word: string, mark: string): boolean => single && isAsciiWordChar(word) && isAsciiPunctuation(mark);
    return { at, size: stars.length, closes: /\S/.test(before) && !tight(after, before), opens: /\S/.test(after) && !tight(before, after), paired: 0 };
  });
}

/** Pairs runs that close with the runs still waiting before them, nearest first, star by star. */
function pairStarRuns(runs: readonly StarRun[]): void {
  const waiting: StarRun[] = [];
  for (const run of runs) {
    while (run.closes && run.paired < run.size && waiting.length > 0) {
      const opener = waiting[waiting.length - 1]!;
      const count = Math.min(run.size - run.paired, opener.size - opener.paired);
      run.paired += count;
      opener.paired += count;
      if (opener.paired === opener.size) waiting.pop();
    }
    if (run.opens && run.paired < run.size) waiting.push(run);
  }
}

/** Stars escaped where they cannot pair up into emphasis: a run none of whose stars found a partner is escaped whole. */
export function starsEscapedWhereLoose(text: string): string {
  if (!text.includes('*')) return text;
  const runs = starRuns(text);
  pairStarRuns(runs);
  const loose = new Map(runs.filter((run) => run.paired === 0).map((run) => [run.at, run.size]));
  let written = '';
  for (let at = 0; at < text.length; at++) {
    const size = loose.get(at);
    if (size === undefined) written += text[at];
    else {
      written += '\\*'.repeat(size);
      at += size - 1;
    }
  }
  return written;
}
