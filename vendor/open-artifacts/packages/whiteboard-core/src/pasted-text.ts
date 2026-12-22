/**
 * Formatted text pasted from other apps, written as the board's own text:
 * lists, bold, italic, underline, strike-through and links in the
 * Markdown the board stores. Lines whose formatting cannot be written
 * faithfully are pasted as their plain words.
 */

import { sanitizeClipboardTableCell } from './clipboard.ts';
import { normalizeHttpUrl } from './links.ts';
import { linesOfPastedMarkdown } from './pasted-markdown.ts';
import { linePaddedWith, linesOfPastedHtml, marksOfLooks, PASTE_READ_LIMITS, type PastedLine, type PastedMark } from './pasted-lines.ts';
import { MAX_TEXT_CHARS } from './schema.ts';
import { escapeInlineMarkdown } from './text/inline-markdown.ts';
import { keepLineMarksAsTyped } from './text/line-marks.ts';
import { markdownLinkSource, textWithListPrefixes } from './text/markup.ts';
import { escapeListMarker } from './text/note-markdown.ts';
import { breakMarkdownLinkSyntax } from './text-limits.ts';

/** How deep pasted lists may nest. */
const MAX_PASTED_LIST_DEPTH = 8;

/** The most marks, and characters of link addresses, one paste keeps. */
const PASTED_MARK_LIMITS = { marks: 2000, addressChars: 100_000 } as const;

/** Whether a stretch of text shows anything (not only spaces, controls or invisible characters). */
const showsSomething = (text: string): boolean => /[^\s\p{C}\p{Default_Ignorable_Code_Point}\u2800]/u.test(text);

/** The number a label stands for when it is a plain one (`3.`, `(3)`, `12)`), else `undefined`. */
function plainLabelNumber(label: string): number | undefined {
  const digits = /^\(?([0-9]{1,3})[.)]$/.exec(label)?.[1];
  return digits !== undefined && String(Number(digits)) === digits ? Number(digits) : undefined;
}

/**
 * Lines in a stretch (between paragraphs) where a numbered item carries a
 * label that is not a plain number (`a.`, `iv.`, `1.2`) become ordinary
 * lines with their labels written in front, indented by their depth: the
 * board's lists only count 1, 2, 3.
 */
function labelsWrittenOut(lines: readonly PastedLine[], before: readonly PastedLine[]): PastedLine[] {
  const numbered = lines.map((line) => (line.label === undefined ? line : { ...line, n: plainLabelNumber(line.label) }));
  let stretch = 0;
  const stretches = numbered.map((line) => (line.list === undefined && line.text !== '' ? ++stretch : stretch));
  const odd = new Set(stretches.filter((_, at) => numbered[at]?.label !== undefined && numbered[at]?.n === undefined));
  const shallowest = Math.min(...before.map((line) => (line.list !== undefined ? (line.level ?? 0) : MAX_PASTED_LIST_DEPTH)));
  return numbered.map((line, at) => {
    if (line.list !== 'number' || !odd.has(stretches[at] ?? -1)) return line;
    const { list: _list, n, label = `${n ?? 1}.`, ...rest } = line;
    const depth = Math.min(MAX_PASTED_LIST_DEPTH, (before[at]?.level ?? 0) - shallowest);
    return linePaddedWith({ ...rest, label, level: 0 }, '\u00a0'.repeat(4 * depth) + label + ' ');
  });
}

/**
 * Pasted lines made ready to write: list depths renumbered from 0 in the
 * order they appear, bold dropped from headings (they are bold already),
 * links kept only on words that show, and a paste's marks and link
 * addresses capped.
 */
export function tidyPastedLines(lines: readonly PastedLine[]): PastedLine[] {
  let marksLeft: number = PASTED_MARK_LIMITS.marks;
  let addressLeft: number = PASTED_MARK_LIMITS.addressChars;
  const depths: number[] = [];
  const depthOf = (line: PastedLine): number => {
    const level = line.level ?? 0;
    while (depths.length > 0 && (line.list === undefined || depths[depths.length - 1]! > level)) depths.pop();
    if (line.list !== undefined && (depths[depths.length - 1] ?? -1) < level) depths.push(level);
    return Math.min(MAX_PASTED_LIST_DEPTH, Math.max(0, depths.length - 1));
  };
  const tidied = lines.map((line): PastedLine => {
    marksLeft -= line.marks.length;
    const marks = (marksLeft < 0 ? [] : line.marks).flatMap(({ bold, href, ...rest }): PastedMark[] => {
      const linked = href !== undefined && showsSomething(line.text.slice(rest.start, rest.end)) && (addressLeft -= href.length) >= 0;
      const mark: PastedMark = { ...rest, ...(bold === true && line.heading === undefined && { bold }), ...(linked && { href }) };
      return Object.keys(mark).length > 2 ? [mark] : [];
    });
    return { ...line, level: depthOf(line), marks };
  });
  return labelsWrittenOut(tidied, lines);
}

/** List prefixes as the board writes them (`- `, `2. `, two spaces a level), numbering continued. */
function listPrefixes(lines: readonly PastedLine[]): string[] {
  const counts: number[] = [];
  return lines.map(({ list, level = 0, n }) => {
    counts.length = list === undefined ? 0 : level + 1;
    if (list !== 'number') counts[level] = 0;
    if (list === undefined) return '';
    if (list === 'bullet') return `${'  '.repeat(level)}- `;
    counts[level] = n ?? (counts[level] ?? 0) + 1;
    return `${'  '.repeat(level)}${counts[level]}. `;
  });
}

/** A heading's marks, bold over the whole line when `bold` (a paste of more than one line). */
function headingMarks(line: PastedLine, bold: boolean): PastedMark[] {
  if (line.heading === undefined || !bold) return line.marks;
  const looks = line.text.split('').map((_, at) => {
    const { start: _start, end: _end, ...look } = line.marks.find((mark) => mark.start <= at && at < mark.end) ?? { start: 0, end: 0 };
    return { ...look, bold: true as const };
  });
  return marksOfLooks(looks);
}

/** Words written with no formatting: Markdown and line-mark characters escaped. */
export function escapedPastedWords(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      const escaped = escapeInlineMarkdown(line);
      return line.includes('~~') || line.includes('</u>') ? keepLineMarksAsTyped(escaped) : escaped;
    })
    .join('\n');
}

/** Characters escaped so they read as typed, line marks included. */
const literal = (text: string): string => keepLineMarksAsTyped(escapeInlineMarkdown(text));

/**
 * A line's words with its marks written as the board's Markdown. Falls
 * back to the plain words when the result would be too long, when the
 * words hide link syntax, or when reading it back would not give the same
 * words.
 */
export function formattedPastedWords(text: string, marks: readonly PastedMark[]): string {
  const joined = marks.reduce<PastedMark[]>((runs, mark) => {
    const last = runs[runs.length - 1];
    if (mark.href !== undefined && last?.href === mark.href && last.end === mark.start) runs[runs.length - 1] = { ...last, end: mark.end };
    else runs.push(mark);
    return runs;
  }, []);
  let written = '';
  let from = 0;
  for (const mark of joined) {
    const inside = literal(text.slice(mark.start, mark.end));
    written += literal(text.slice(from, mark.start));
    from = mark.end;
    const core = inside.trim();
    if (core === '') {
      written += inside;
      continue;
    }
    const stars = '*'.repeat((mark.bold === true ? 2 : 0) + (mark.italic === true ? 1 : 0));
    const href = normalizeHttpUrl(mark.href);
    const styled = href !== undefined ? markdownLinkSource({ text: core, href }) : mark.underline === true ? `<u>${stars}${core}${stars}</u>` : `${stars}${core}${stars}`;
    const wrapped = mark.strike === true ? `~~${styled}~~` : styled;
    written += inside.replace(core, () => wrapped);
  }
  written += literal(text.slice(from));
  const plain = sanitizeClipboardTableCell(text).replace(/[\ufdd0-\ufdd4]/g, '');
  const faithful = written.length <= MAX_TEXT_CHARS && breakMarkdownLinkSyntax(plain) === plain && textWithListPrefixes(written) === textWithListPrefixes(escapedPastedWords(text));
  return faithful ? written : escapedPastedWords(text);
}

/**
 * Pasted lines written as the board's text, line by line (lists numbered
 * across them all); headings are written bold unless the paste is one
 * line, or always with `boldHeadings`.
 */
export function storedLinesOfPastedLines(lines: readonly PastedLine[], boldHeadings = lines.length !== 1): string[] {
  const prefixes = listPrefixes(lines);
  return lines.map((line, at) => {
    const words = formattedPastedWords(line.text, headingMarks(line, boldHeadings));
    return (prefixes[at] ?? '') + (line.list !== undefined ? words : escapeListMarker(words));
  });
}

/** Pasted lines written as the board's text. */
export function storedTextOfPastedLines(lines: readonly PastedLine[]): string {
  return storedLinesOfPastedLines(lines).join('\n');
}

/** Text pasted with ⇧⌘V on the board: every line kept as typed, list markers and formatting characters escaped. */
export function plainPastedText(text: string): string {
  return escapedPastedWords(text).split('\n').map(escapeListMarker).join('\n');
}

/** Whether clipboard HTML holds a table, its rows or cells (pasted as words, not formatting). */
export function holdsTable(html: string): boolean {
  return /<t(?:r|d|h|able)(?=[\s>])/i.test(html);
}

/**
 * The board's text for a paste from another app with formatting worth
 * keeping (lists, headings, bold, italic, underline, strike-through,
 * links), read from its HTML, or from Markdown or list lines in plain
 * text pasted alone; `undefined` when there is none to keep or it cannot
 * be read faithfully (the words are then pasted as they are).
 */
export function pastedFormattedText(text: string, html: string): string | undefined {
  if (text.length > PASTE_READ_LIMITS.text || html.length > PASTE_READ_LIMITS.html || holdsTable(html)) return undefined;
  const lines = html === '' ? linesOfPastedMarkdown(text) : (linesOfPastedHtml(html, text, false) ?? linesOfPastedHtml(html, text, true));
  if (lines === undefined) return undefined;
  const tidied = tidyPastedLines(lines);
  const formatted = tidied.some((line) => line.marks.length > 0 || line.list !== undefined || line.label !== undefined || line.heading !== undefined);
  return formatted ? storedTextOfPastedLines(tidied) : undefined;
}
