/**
 * Formatted text pasted from another app's HTML, read into lines: their
 * words with bold, italic, underline, strike-through and links, and
 * whether each line is a list item (its kind, depth, number or written
 * label) or a heading. The reading is checked against the plain text the
 * app put beside the HTML, so a paste never loses or reorders words.
 */

import { htmlPieces, readHtmlText, type HtmlPiece, type HtmlTag } from './html-tags.ts';
import { raisedDigits, withRaisedNumbers } from './superscripts.ts';

/** How a stretch of pasted words looks. */
export interface PastedLook {
  bold?: true;
  italic?: true;
  underline?: true;
  strike?: true;
  href?: string;
}

/** A look over `start`–`end` (UTF-16 offsets) of a line's text. */
export interface PastedMark extends PastedLook {
  start: number;
  end: number;
}

/** One pasted line. */
export interface PastedLine {
  text: string;
  marks: PastedMark[];
  list?: 'bullet' | 'number';
  /** Nesting depth of a list item, from 0. */
  level?: number;
  /** The number of a numbered item, when the source says it. */
  n?: number;
  /** A numbered item's label as written (`a.`, `iv.`, `1.2`) when it is not a plain number. */
  label?: string;
  /** Heading level, 1–3. */
  heading?: number;
}

/** The most a paste may hold to be read for formatting. */
export const PASTE_READ_LIMITS = { text: 50_000, html: 1_000_000, lines: 500 } as const;

/** Tags that end the line being read (opening or closing). */
const LINE_BREAK_TAGS = new Set([
  ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
  ...['article', 'blockquote', 'br', 'dd', 'div', 'dt', 'figcaption', 'footer', 'header', 'hr', 'li', 'ol', 'p', 'pre', 'section', 'summary', 'ul'],
]);

/** Tags that hold nothing, so they are never open. */
const EMPTY_TAGS = new Set(['br', 'hr', 'wbr', 'input', 'col', 'meta', 'link', 'img']);

/** How deep open elements are followed; deeper ones take the look of the last followed. */
const MAX_OPEN_ELEMENTS = 64;

/** How many pieces after a flex row are looked through for its end. */
const FLEX_LOOKAHEAD = 40;

const sameLook = (a: PastedLook, b: PastedLook): boolean =>
  a.bold === b.bold && a.italic === b.italic && a.underline === b.underline && a.strike === b.strike && a.href === b.href;

const PLAIN: PastedLook = {};

/** Marks for the runs of characters that look alike (plain characters get none). */
export function marksOfLooks(looks: readonly PastedLook[]): PastedMark[] {
  const marks: PastedMark[] = [];
  looks.forEach((look, at) => {
    const last = marks[marks.length - 1];
    if (last !== undefined && last.end === at && sameLook(last, look)) last.end += 1;
    else if (!sameLook(look, PLAIN)) marks.push({ ...look, start: at, end: at + 1 });
  });
  return marks;
}

/** A line with `before` put in front of its text and `after` behind, its marks moved along. */
export function linePaddedWith<T extends PastedLine>(line: T, before: string, after = ''): T {
  const shift = before.length;
  return { ...line, text: before + line.text + after, marks: line.marks.map((mark) => ({ ...mark, start: mark.start + shift, end: mark.end + shift })) };
}

/* ------------------------------------------------------------------------ */
/* Looks and layout of elements                                             */
/* ------------------------------------------------------------------------ */

/** The declarations of an inline style, names and values lower-case; a later one wins. */
export function styleDeclarations(style: string): Map<string, string> {
  const declarations = new Map<string, string>();
  for (const part of style.toLowerCase().split(';')) {
    const colon = part.indexOf(':');
    if (colon >= 0) declarations.set(part.slice(0, colon).trim(), part.slice(colon + 1).trim());
  }
  return declarations;
}

/** What a `font-weight` says about boldness, when it says anything. */
function weightIsBold(weight: string | undefined): boolean | undefined {
  if (weight === undefined) return undefined;
  if (weight.startsWith('bold')) return true;
  if (['normal', 'lighter', 'initial'].some((word) => weight.startsWith(word))) return false;
  const hundreds = '0123456789'.includes(weight[1] ?? 'x') && '0123456789'.includes(weight[2] ?? 'x') ? Number(weight[0]) : Number.NaN;
  if (hundreds >= 6) return true;
  if (hundreds >= 1) return false;
  return undefined;
}

/** What a `font-style` says about slant, when it says anything. */
function styleIsItalic(style: string | undefined): boolean | undefined {
  if (style === undefined) return undefined;
  if (style.startsWith('italic') || style.startsWith('oblique')) return true;
  if (style.startsWith('normal') || style.startsWith('initial')) return false;
  return undefined;
}

/** A pasted link target worth keeping: short, readable, and a web address with a host and no sign-in. */
export function pastedHref(raw: string | undefined): string | undefined {
  const href = raw?.trim();
  if (href === undefined || href.length > 2048 || /[\\\p{Cc}\p{Cf}\p{Cn}]/u.test(href) || !/^https?:\/\/[^\s]*$/.test(href)) return undefined;
  try {
    const url = new URL(href);
    const named = url.hostname !== '' && !url.hostname.endsWith('.');
    return named && url.username === '' && url.password === '' ? href : undefined;
  } catch {
    return undefined;
  }
}

/** The look of the words inside an element, given the look around it. */
export function lookInside(name: string, attributes: ReadonlyMap<string, string>, around: PastedLook): PastedLook {
  const style = styleDeclarations(attributes.get('style') ?? '');
  const decoration = style.get('text-decoration-line') ?? style.get('text-decoration') ?? '';
  const href = name === 'a' ? pastedHref(attributes.get('href')) : around.href;
  const bold = weightIsBold(style.get('font-weight')) ?? (name === 'b' || name === 'strong' || around.bold === true);
  const italic = styleIsItalic(style.get('font-style')) ?? (name === 'i' || name === 'em' || around.italic === true);
  const underline = href === undefined && (name === 'u' || name === 'ins' || decoration.includes('underline') || around.underline === true);
  const strike = name === 's' || name === 'del' || name === 'strike' || decoration.includes('line-through') || around.strike === true;
  return {
    ...(bold && { bold: true }),
    ...(italic && { italic: true }),
    ...(underline && { underline: true }),
    ...(strike && { strike: true }),
    ...(href !== undefined && { href }),
  };
}

/** Whether an element stands apart from the words around it, and whether its children each do. */
export interface Layout {
  apart: boolean;
  parts: boolean;
}

/** The block-like display an inline style gives (`block`, `flex` or `grid`): its first such `display`. */
function blockDisplay(style: string): string | undefined {
  for (const part of style.toLowerCase().split(';')) {
    const colon = part.indexOf(':');
    if (colon < 0 || part.slice(0, colon).trim() !== 'display') continue;
    const value = part.slice(colon + 1).trim();
    const kind = ['block', 'flex', 'grid'].find((name) => value.startsWith(name) && !/[\w]/.test(value[name.length] ?? ''));
    if (kind !== undefined) return kind;
  }
  return undefined;
}

export function layoutOf(attributes: ReadonlyMap<string, string>, around: Layout | undefined): Layout {
  const display = blockDisplay(attributes.get('style') ?? '');
  return { apart: display !== undefined || around?.parts === true, parts: display === 'flex' || display === 'grid' };
}

/** Whether the words of an element keep their spaces and line breaks. */
function keepsSpaces(name: string, attributes: ReadonlyMap<string, string>, around: { keepSpaces: boolean } | undefined): boolean {
  const whiteSpace = styleDeclarations(attributes.get('style') ?? '').get('white-space');
  if (whiteSpace?.startsWith('normal') === true || whiteSpace?.startsWith('nowrap') === true) return false;
  if (whiteSpace?.startsWith('pre') === true || whiteSpace?.startsWith('break-spaces') === true) return true;
  return name === 'pre' || around?.keepSpaces === true;
}

/** A small whole number written in an attribute, else `fallback`. */
function attributeNumber(value: string | undefined, fallback: number): number {
  return value !== undefined && value.length >= 1 && value.length <= 6 && [...value].every((char) => char >= '0' && char <= '9') ? Number(value) : fallback;
}

/** The numbering style an `ol` or `li` asks for: from its style's list-style, else its `type`. */
function numberingOf(attributes: ReadonlyMap<string, string>): string | undefined {
  const style = styleDeclarations(attributes.get('style') ?? '');
  const declared = (style.get('list-style-type') ?? style.get('list-style') ?? '').slice(0, 60);
  const named = declared.split(/\s+/).find((word) => word === 'decimal' || /^(?:lower|upper)-(?:alpha|latin|roman)$/.test(word));
  if (named !== undefined) return named;
  return { 1: 'decimal', a: 'lower-alpha', A: 'upper-alpha', i: 'lower-roman', I: 'upper-roman' }[attributes.get('type') ?? ''];
}

/** The Roman numeral letters for ones, fives and tens at each place (units, tens, hundreds). */
const ROMAN_PLACES = ['ivx', 'xlc', 'cdm'] as const;

/** One decimal digit at a place, in Roman numerals (`4` at the tens is `xl`). */
function romanDigit(digit: number, place: string): string {
  const [one = '', five = '', ten = ''] = place;
  if (digit === 9) return one + ten;
  if (digit === 4) return one + five;
  return (digit >= 5 ? five : '') + one.repeat(digit % 5);
}

/** A number below 4000 in lower-case Roman numerals. */
function romanNumeral(n: number): string {
  const thousands = 'm'.repeat(Math.floor(n / 1000));
  const digits = String(n % 1000).padStart(3, '0');
  return thousands + [...digits].map((digit, at) => romanDigit(Number(digit), ROMAN_PLACES[2 - at] ?? '')).join('');
}

/** A number in letters as lists count them: a–z, then aa, ab, … */
function letterNumeral(n: number): string {
  const letters: string[] = [];
  let rest = n;
  while (rest > 0) {
    const index = (rest - 1) % 26;
    letters.unshift('abcdefghijklmnopqrstuvwxyz'[index]!);
    rest = (rest - 1 - index) / 26;
  }
  return letters.join('');
}

/** How item `n` of a list is numbered in a numbering style (`3` → `c`, `iii`, `3`). */
export function listMarkerText(n: number, numbering: string): string {
  const lettered = numbering.includes('alpha') || numbering.includes('latin');
  const roman = !lettered && numbering.includes('roman') && n < 4000;
  const marker = lettered ? letterNumeral(n) : roman ? romanNumeral(n) : '';
  return (numbering.includes('upper') ? marker.toUpperCase() : marker) || String(n);
}

/* ------------------------------------------------------------------------ */
/* List marks written into the words                                        */
/* ------------------------------------------------------------------------ */

const isLetterOrDigit = (char: string | undefined): boolean => char !== undefined && /[\p{L}\p{N}]/u.test(char);
const isDigit = (char: string | undefined): boolean => char !== undefined && /\p{N}/u.test(char);
const isSpace = (char: string | undefined): boolean => char !== undefined && /\s/.test(char);

/** The mark and the spaces after it, when `chars` (code points) start with a mark followed by space. */
function markWithSpaces(chars: readonly string[], end: number): string | undefined {
  if (end <= 0 || !isSpace(chars[end])) return undefined;
  let after = end;
  while (isSpace(chars[after])) after += 1;
  return chars.slice(0, after).join('');
}

/** A bullet typed at the start of a line (`•`, `◦`, `▪`, `·`, then space, or `•` right before a letter). */
export function typedBullet(text: string): string | undefined {
  const chars = [...text];
  if (!['\u2022', '\u25e6', '\u25aa', '\u00b7'].includes(chars[0] ?? '')) return undefined;
  const end = chars[1] === '\ufe0e' ? 2 : 1;
  const spaced = markWithSpaces(chars, end);
  if (spaced !== undefined) return spaced;
  return chars[0] === '\u2022' && chars[1] !== undefined && /\p{L}/u.test(chars[1]) ? '\u2022' : undefined;
}

/** Letters a symbol font shows as bullets in office documents. */
const SYMBOL_FONT_BULLETS = 'o\u00d8\u00fcvqnluw\u00e8\u00e0\u00f0';

/** A bullet an office document writes before a list paragraph's words: one symbol, then space. */
function officeBullet(text: string): string | undefined {
  const chars = [...text];
  const first = chars[0];
  if (first === undefined) return undefined;
  const symbol = SYMBOL_FONT_BULLETS.includes(first) || (!isLetterOrDigit(first) && !isSpace(first) && !'\u2610\u2611\u2612'.includes(first));
  return symbol ? markWithSpaces(chars, 1) : undefined;
}

/** The end of a run of 1–`most` letters or digits from `at`, or -1. */
function wordRunEnd(chars: readonly string[], at: number, most: number): number {
  let end = at;
  while (end - at < most && isLetterOrDigit(chars[end])) end += 1;
  return end === at || isLetterOrDigit(chars[end]) ? -1 : end;
}

/** A number an office document writes before a list paragraph's words (`1.`, `a)`, `(iv)`, `2.3.1`), then space. */
function officeNumber(text: string): string | undefined {
  const chars = [...text];
  const open = chars[0] === '(' ? 1 : 0;
  // A word of up to 7 letters or digits closed by `.` or `)`.
  const word = wordRunEnd(chars, open, 7);
  if (word > 0 && (chars[word] === '.' || chars[word] === ')')) {
    const spaced = markWithSpaces(chars, word + 1);
    if (spaced !== undefined) return spaced;
  }
  // Digits and dots, starting with a digit.
  if (isDigit(chars[0])) {
    let end = 1;
    while (end < 12 && (isDigit(chars[end]) || chars[end] === '.')) end += 1;
    const spaced = markWithSpaces(chars, end);
    if (spaced !== undefined) return spaced;
  }
  // Outline numbers: a word, then one to four `.word` parts, maybe closed.
  if (word > 0) {
    let end = word;
    let parts = 0;
    while (parts < 4 && chars[end] === '.') {
      const next = wordRunEnd(chars, end + 1, 4);
      if (next < 0) break;
      end = next;
      parts += 1;
    }
    if (parts > 0) return markWithSpaces(chars, end) ?? (chars[end] === '.' || chars[end] === ')' ? markWithSpaces(chars, end + 1) : undefined);
  }
  return undefined;
}

/* ------------------------------------------------------------------------ */
/* Amounts split across flex rows                                           */
/* ------------------------------------------------------------------------ */

const isCurrency = (char: string | undefined): boolean => char !== undefined && /\p{Sc}/u.test(char);

/** Every end of a run of `fewest`–`most` digits from `at`. */
function digitEnds(text: string, at: number, fewest: number, most: number): number[] {
  const ends: number[] = [];
  for (let end = at; end - at < most && text[end] !== undefined && text[end]! >= '0' && text[end]! <= '9'; ) {
    end += 1;
    if (end - at >= fewest) ends.push(end);
  }
  return ends;
}

/** Every end of a number from `at`: grouped (`1,234.5`) or plain (`1234`), with a decimal part that may stand alone on the next line. */
function numberEnds(text: string, at: number): number[] {
  const whole: number[] = [...digitEnds(text, at, 1, 12)];
  let grouped = digitEnds(text, at, 1, 3);
  for (let groups = 0; groups < 4; groups++) {
    grouped = grouped.flatMap((end) => (text[end] === '.' || text[end] === ',' ? digitEnds(text, end + 1, 3, 3) : []));
    whole.push(...grouped);
  }
  const ends = new Set<number>();
  for (const end of whole) {
    ends.add(end);
    if (text[end] === '.' || text[end] === ',') for (const after of digitEnds(text, end + 1, 1, 6)) ends.add(after);
    if (text[end] === '\n' && (text[end + 1] === '.' || text[end + 1] === ',')) {
      const from = text[end + 2] === '\n' ? [end + 2, end + 3] : [end + 2];
      for (const start of from) for (const after of digitEnds(text, start, 1, 2)) ends.add(after);
    }
  }
  return [...ends];
}

/** Ends after an optional line break at `at`. */
const maybeBreak = (text: string, at: number): number[] => (text[at] === '\n' ? [at, at + 1] : [at]);

/** Ends after a currency symbol at `at`. */
function currencyEnds(text: string, at: number): number[] {
  const char = String.fromCodePoint(text.codePointAt(at) ?? 0);
  return at < text.length && isCurrency(char) ? [at + char.length] : [];
}

/** Ends after a per-unit part (`/mo`, `/ user`), or the end itself (it is optional). */
function unitEnds(text: string, at: number): number[] {
  const ends = [at];
  for (const slash of maybeBreak(text, at)) {
    if (text[slash] !== '/') continue;
    for (const start of maybeBreak(text, slash + 1)) {
      const chars = [...text.slice(start)];
      let count = 0;
      let length = 0;
      while (count < 12 && chars[count] !== undefined && /\p{L}/u.test(chars[count]!)) {
        length += chars[count]!.length;
        count += 1;
        ends.push(start + length);
      }
    }
  }
  return ends;
}

/**
 * Whether pieces of text, read in order, spell one amount: a number with
 * a currency symbol (and maybe K, M or B and a per-unit part), or a
 * number with `%` or a currency symbol after it, maybe signed. Shops and
 * dashboards lay such amounts out as rows of separate pieces.
 */
export function looksLikeAmount(pieces: readonly string[]): boolean {
  const text = pieces.join('\n');
  const starts = [0];
  if ('+-\u2212'.includes(text[0] ?? 'x') && text.length > 0) {
    starts.push(1);
    if (text[1] === '\n' && text.indexOf('\n', 2) >= 0) starts.push(2);
  }
  const scaled = (end: number): number[] => (text[end] === 'K' || text[end] === 'M' || text[end] === 'B' ? [end, end + 1] : [end]);
  for (const start of starts) {
    const ends: number[] = [];
    for (const symbol of currencyEnds(text, start)) {
      // Symbol on its own line, then the number, then K, M or B.
      if (text[symbol] === '\n')
        for (const number of numberEnds(text, symbol + 1))
          for (const gap of maybeBreak(text, number)) if ('KMB'.includes(text[gap] ?? 'x') && text[gap] !== undefined) ends.push(...unitEnds(text, gap + 1));
      // Symbol, then the number, maybe K, M or B.
      for (const from of maybeBreak(text, symbol)) for (const number of numberEnds(text, from)) for (const end of scaled(number)) ends.push(...unitEnds(text, end));
    }
    for (const number of numberEnds(text, start))
      for (const gap of maybeBreak(text, number)) if (text[gap] === '%') ends.push(gap + 1);
      else ends.push(...currencyEnds(text, gap));
    if (ends.includes(text.length)) return true;
  }
  return false;
}

/** Whether a style spreads a flex row's pieces out (a grid, a column, spaced alignment or a real gap). */
function spreadsOut(style: string): boolean {
  const lower = style.toLowerCase();
  if (/display:\s*grid/.test(lower) || lower.includes('column') || ['between', 'around', 'evenly'].some((kind) => lower.includes(`space-${kind}`))) return true;
  for (let at = lower.indexOf('gap:'); at >= 0; at = lower.indexOf('gap:', at + 1)) {
    const end = lower.indexOf(';', at);
    const value = lower.slice(at + 4, end < 0 ? lower.length : end).trim();
    const small = value === 'normal' || value === '0' || /^[0-9](?:\.[0-9]+)?px$/.test(value) || /^0?\.[0-5][0-9]*r?em$/.test(value);
    if (!small) return true;
  }
  return false;
}

/** A flex row whose pieces only spell an amount, read as one block so the amount stays on one line. */
function asBlockWhenAmount(tag: HtmlTag, ahead: readonly (HtmlPiece | undefined)[]): HtmlTag {
  const style = tag.attributes.get('style') ?? '';
  if (tag.closing || !layoutOf(tag.attributes, undefined).parts || spreadsOut(style)) return tag;
  let depth = 1;
  const end = ahead.findIndex((piece) => piece !== undefined && 'tag' in piece && piece.tag.name === tag.name && (depth += piece.tag.closing ? -1 : 1) === 0);
  const words = ahead.slice(0, Math.max(0, end)).flatMap((piece) => {
    if (piece === undefined || 'comment' in piece) return [];
    const said = 'tag' in piece ? piece.tag.attributes.get('alt') : piece.text.length > 80 ? piece.text : readHtmlText(piece.text);
    return said?.trim() || [];
  });
  return looksLikeAmount(words) ? { ...tag, attributes: new Map(tag.attributes).set('style', `display:block;${style}`) } : tag;
}

/** The pieces of `html`, with flex rows that only spell an amount read as blocks when `amounts`. */
function* linePieces(html: string, amounts: boolean): Generator<HtmlPiece | undefined> {
  if (!amounts || !html.toLowerCase().replace(/\s+/g, '').includes('display:flex')) {
    yield* withRaisedNumbers(htmlPieces(html), html);
    return;
  }
  const ahead: (HtmlPiece | undefined)[] = [];
  const next = (): HtmlPiece | undefined => {
    const piece = ahead.shift();
    return piece !== undefined && 'tag' in piece ? { tag: asBlockWhenAmount(piece.tag, ahead) } : piece;
  };
  for (const piece of withRaisedNumbers(htmlPieces(html), html)) if (ahead.push(piece) > FLEX_LOOKAHEAD) yield next();
  while (ahead.length > 0) yield next();
}

/* ------------------------------------------------------------------------ */
/* Reading lines                                                            */
/* ------------------------------------------------------------------------ */

/** An element being read. */
interface OpenElement extends Layout {
  name: string;
  look: PastedLook;
  keepSpaces: boolean;
}

/** What is known of the line being read before its words. */
type LineKind = Omit<PastedLine, 'text' | 'marks'>;

/** Lines read from HTML: the lines, the check box each list item starts with, and where a blank line stood. */
interface ReadHtml {
  lines: PastedLine[];
  ticks: Map<PastedLine, string>;
  blankBefore: Set<number>;
}

/** Reads one pass of clipboard HTML into lines. */
class HtmlLineReader {
  private readonly lines: PastedLine[] = [];
  private readonly ticks = new Map<PastedLine, string>();
  private readonly blankBefore = new Set<number>();
  private readonly open: OpenElement[] = [];
  /** The next number of each open list (`undefined` for bullets), and its numbering style. */
  private readonly listNumbers: (number | undefined)[] = [];
  private readonly listNumberings: (string | undefined)[] = [];
  private chars: string[] = [];
  private looks: PastedLook[] = [];
  private kind: LineKind = {};
  private tick = '';
  private preDepth = 0;
  private read = 0;
  /** An office list paragraph is being read (its mark is in its words). */
  private officeItem = false;
  /** That paragraph started with a picture (its bullet). */
  private pictureBullet = false;
  /** The line count when the last paragraph opened. */
  private paragraphAt = -1;
  /** The last line ended at an element that stands apart without being a block. */
  private brokeApart = false;

  private readonly root: Layout | undefined;

  constructor(root: Layout | undefined) {
    this.root = root;
  }

  private endLine(): void {
    while (this.chars[this.chars.length - 1] === ' ') {
      this.chars.pop();
      this.looks.pop();
    }
    if (this.chars.length === 0) return;
    const words = this.chars.join('');
    let mark: string | undefined;
    let numbered = false;
    if (this.kind.heading === undefined && this.preDepth === 0) {
      if (this.officeItem) {
        mark = officeNumber(words);
        numbered = mark !== undefined;
        mark ??= officeBullet(words);
      } else if (this.kind.list === undefined) {
        mark = typedBullet(words);
      }
    }
    let kind = this.kind;
    if (mark !== undefined) kind = { level: 0, ...kind, ...(numbered ? { list: 'number', label: mark.trim() } : { list: 'bullet' }) };
    else if (this.officeItem && this.pictureBullet) kind = { ...kind, list: 'bullet' };
    const skip = mark?.length ?? 0;
    const line: PastedLine = { ...kind, text: this.chars.slice(skip).join(''), marks: marksOfLooks(this.looks.slice(skip)) };
    this.lines.push(line);
    this.ticks.set(line, this.tick);
    this.chars = [];
    this.looks = [];
    this.kind = this.kind.heading !== undefined ? { heading: this.kind.heading } : {};
    this.officeItem = false;
    this.tick = '';
  }

  /** Adds words; `false` when there are too many to read. */
  addWords(words: string): boolean {
    this.read += words.length;
    if (this.read > 4 * PASTE_READ_LIMITS.text) return false;
    const inner = this.open[this.open.length - 1];
    const look = inner?.look ?? PLAIN;
    const keep = inner?.keepSpaces ?? false;
    const shown = keep ? words.replace(/\u00a0/g, ' ').replace(/\r\n?/g, '\n') : words.replace(/\s+/g, ' ');
    for (const char of shown.split('')) {
      if (char === '\n') {
        if (this.chars.length === 0) this.blankBefore.add(this.lines.length);
        else this.endLine();
      } else if (keep || char !== ' ' || (this.chars.length > 0 && this.chars[this.chars.length - 1] !== ' ')) {
        this.chars.push(char);
        this.looks.push(look);
      }
    }
    return true;
  }

  /** Reads a tag; `false` when the paste has too many lines. */
  addTag(tag: HtmlTag): boolean {
    const { name, closing, attributes } = tag;
    if (name === 'br' && this.chars.length === 0) this.blankBefore.add(this.lines.length);
    const at = closing ? this.open.map((element) => element.name).lastIndexOf(name) : -1;
    const around = this.open[this.open.length - 1];
    const layout = closing ? this.open[at] : name === 'body' || name === 'html' ? this.root : EMPTY_TAGS.has(name) ? undefined : layoutOf(attributes, around ?? this.root);
    const startsAsItem =
      this.kind.list !== undefined ||
      this.kind.heading !== undefined ||
      this.officeItem ||
      (this.chars.length < 4 && !(this.brokeApart && this.chars[0] === '\u00b7') && typedBullet(`${this.chars.join('')} `) !== undefined);
    if (name === 'img' && this.officeItem && this.chars.length === 0) this.pictureBullet = true;
    if (LINE_BREAK_TAGS.has(name) || (layout?.apart === true && !startsAsItem)) {
      this.brokeApart = !LINE_BREAK_TAGS.has(name) && layout?.parts !== true && (this.brokeApart || this.chars.length > 0);
      this.endLine();
    } else if (layout?.apart === true && this.chars.length > 0 && this.chars[this.chars.length - 1] !== ' ') {
      this.chars.push(' ');
      this.looks.push(PLAIN);
    }
    if (name === 'p') this.pictureBullet = false;
    if (name === 'p' && closing && this.paragraphAt === this.lines.length) this.blankBefore.add(this.paragraphAt);
    else if (name === 'p' && !closing) this.paragraphAt = this.lines.length;
    if (this.lines.length > PASTE_READ_LIMITS.lines) return false;

    const headingTag = name.length === 2 && name[0] === 'h' && '123456'.includes(name[1]!);
    if (headingTag) this.kind = closing ? {} : { heading: Math.min(3, Number(name[1])) };
    else if (name === 'p' && closing && this.kind.heading !== undefined) this.kind = {};
    else if (name === 'p' && attributes.get('role') === 'heading') this.kind = { heading: Math.min(3, attributeNumber(attributes.get('aria-level'), 1)) };

    if (closing) {
      if (at >= 0) this.open.length = at;
    } else if (!EMPTY_TAGS.has(name) && this.open.length < MAX_OPEN_ELEMENTS) {
      this.open.push({ name, apart: layout?.apart === true, parts: layout?.parts === true, look: lookInside(name, attributes, around?.look ?? PLAIN), keepSpaces: keepsSpaces(name, attributes, around) });
    }

    if (name === 'pre') this.preDepth = Math.max(0, this.preDepth + (closing ? -1 : 1));
    else if (name === 'ul' || name === 'ol') this.listTag(name, closing, attributes);
    else if (name === 'li' && closing) {
      this.kind = {};
      this.tick = '';
    } else if (name === 'li') this.listItem(attributes);
    else if (name === 'p' && !closing) this.officeParagraph(attributes);
    return true;
  }

  private listTag(name: string, closing: boolean, attributes: ReadonlyMap<string, string>): void {
    if (closing) {
      this.listNumbers.pop();
      this.listNumberings.pop();
      return;
    }
    this.listNumbers.push(name === 'ol' ? attributeNumber(attributes.get('start'), 1) : undefined);
    this.listNumberings.push(numberingOf(attributes));
  }

  private listItem(attributes: ReadonlyMap<string, string>): void {
    const last = this.listNumbers.length - 1;
    const next = this.listNumbers[last];
    const n = next === undefined ? undefined : attributeNumber(attributes.get('value'), next);
    if (n !== undefined) this.listNumbers[last] = n + 1;
    const depth = Math.max(this.listNumbers.length, attributeNumber(attributes.get('data-aria-level'), 1), attributeNumber(attributes.get('data-stringify-indent'), 0) + 1) - 1;
    this.kind = n !== undefined ? { level: depth, list: 'number', n } : { level: depth, list: 'bullet' };
    const numbering = numberingOf(attributes) ?? this.listNumberings[this.listNumberings.length - 1];
    const fromDocument = attributes.has('data-listid') || (attributes.get('style') ?? '').includes('mso-list:');
    if (n !== undefined && numbering !== undefined && (numbering !== 'decimal' || fromDocument)) this.kind.label = `${listMarkerText(n, numbering)}.`;
    const checked = attributes.get('data-checked');
    this.tick = checked === 'true' ? '[x] ' : checked === 'false' ? '[ ] ' : '';
  }

  /** An office list paragraph (`mso-list: l0 level2`): its depth; its mark is read from its words. */
  private officeParagraph(attributes: ReadonlyMap<string, string>): void {
    const level = /mso-list:\s*l[0-9]+\s+level([0-9])/.exec(attributes.get('style') ?? '')?.[1];
    if (level === undefined) return;
    this.officeItem = true;
    this.kind = { level: Math.max(0, Number(level) - 1) };
  }

  finish(): ReadHtml {
    this.endLine();
    return { lines: this.lines, ticks: this.ticks, blankBefore: this.blankBefore };
  }
}

/** Every child of the document stands apart (when the plain text has more lines than a first reading). */
const CHILDREN_APART: Layout = { apart: false, parts: true };

function readHtmlLines(html: string, altAsWords: boolean, root?: Layout, amounts = true): ReadHtml | undefined {
  const reader = new HtmlLineReader(root);
  for (const piece of linePieces(html, amounts)) {
    if (piece === undefined) return undefined;
    if ('comment' in piece) continue;
    if ('text' in piece) {
      const words = readHtmlText(piece.text);
      if (words === undefined || !reader.addWords(words)) return undefined;
    } else if (piece.tag.name === 'img' && altAsWords) {
      if (!reader.addWords(piece.tag.attributes.get('alt') ?? '')) return undefined;
    } else if (!reader.addTag(piece.tag)) return undefined;
  }
  return reader.finish();
}

/* ------------------------------------------------------------------------ */
/* Checking against the plain text                                          */
/* ------------------------------------------------------------------------ */

const WORD_CHAR = /[\p{Extended_Pictographic}\p{N}\p{L}]/gu;

/** A text's letters, digits and emoji, in order: what is matched against the plain text when spaces and punctuation may differ. */
function wordCharsOf(text: string): string[] {
  return text.match(WORD_CHAR) ?? [];
}

/** How many letters, digits and emoji a text has, web addresses left out. */
export function wordCharCount(text: string): number {
  return wordCharsOf(text.replace(/(?:https|http):\/\/[^\s]+/gi, '')).length;
}

/** A line of plain text with the list label it starts with (`1.`, `a)`, `o`, a fence) taken off. */
function withoutLeadingLabel(line: string): string {
  let at = 0;
  while (line[at] === ' ' || line[at] === '\t' || line[at] === '>') at += 1;
  const followedBySpace = (end: number): boolean => end < line.length && /\s/.test(line[end]!);
  const ascii = (char: string | undefined): boolean => char !== undefined && /[A-Za-z0-9_]/.test(char);
  const open = line[at] === '(' ? at + 1 : at;
  let end = open;
  while (end - open < 4 && ascii(line[end])) end += 1;
  if (end > open && (line[end] === '.' || line[end] === ')') && followedBySpace(end + 1)) return line.slice(end + 1);
  let digits = at;
  while (digits - at < 3 && line[digits] !== undefined && line[digits]! >= '0' && line[digits]! <= '9') digits += 1;
  if (digits > at && line[digits] === '\t') return line.slice(digits);
  if ((line[at] === 'o' || line[at] === 'O') && followedBySpace(at + 1)) return line.slice(at + 1);
  if (line.startsWith('```', at)) {
    let fence = at + 3;
    while (fence < line.length && !/\s/.test(line[fence]!)) fence += 1;
    if (followedBySpace(fence)) return line.slice(fence);
  }
  return line;
}

/** Plain text without the list labels, check boxes and picture notes apps write into it. */
export function withoutListLabels(text: string): string {
  return text
    .split('\n')
    .map(withoutLeadingLabel)
    .join('\n')
    .replace(/\[image: /gi, '')
    .replace(/\[x\]/gi, '')
    .replaceAll('\u25aa', '');
}

/**
 * Finds each line's words, in order, in the plain text (case and spaces
 * aside), and adds a blank line where the plain text has one between two
 * lines the HTML also broke at. `undefined` when a line cannot be found.
 */
function placedInPlainText(lines: readonly PastedLine[], blankBefore: ReadonlySet<number>, text: string, fromNewLine = true): PastedLine[] | undefined {
  const haystack = raisedDigits(text.toUpperCase());
  const result: PastedLine[] = [];
  let cursor = 0;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    if (fromNewLine && index > 0) cursor = Math.max(cursor, haystack.indexOf('\n', cursor));
    const searchFrom = cursor;
    let found = -1;
    for (const char of raisedDigits(line.text.toUpperCase()).replace(/\s+/g, '')) {
      cursor = haystack.indexOf(char, cursor);
      if (cursor < 0) return fromNewLine ? placedInPlainText(lines, blankBefore, text, false) : undefined;
      if (found < 0) found = cursor;
      cursor += char.length;
    }
    const previous = result[result.length - 1];
    const betweenItems = line.list !== undefined && previous?.list !== undefined;
    const blankBetween = haystack.slice(searchFrom, found).split('\n').slice(1, -1).some((part) => part.trim() === '');
    if (previous !== undefined && blankBefore.has(index) && !betweenItems && blankBetween) result.push({ text: '', marks: [] });
    result.push(line);
  }
  return result;
}

/** A line's label with list marks taken off, for counting its words. */
const labelWords = (line: PastedLine): string => withoutListLabels(`${line.label ?? ''}\t`);

/**
 * Pasted HTML read into lines and checked against the plain text pasted
 * with it; `undefined` when it cannot be read, has too many lines, drops
 * words the plain text has, or does not follow it. With `altAsWords`,
 * pictures count as their descriptions.
 */
export function linesOfPastedHtml(html: string, text: string, altAsWords: boolean): PastedLine[] | undefined {
  const first = readHtmlLines(html, altAsWords);
  if (first === undefined) return undefined;
  const plainLines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  let read = first;
  const splitAmount = looksLikeAmount(plainLines) && plainLines.some((line) => [...line].length === 1 && isCurrency(line));
  if (plainLines.length > first.lines.length && !splitAmount) {
    const asRows = readHtmlLines(html, altAsWords, CHILDREN_APART, false);
    const same = asRows !== undefined && asRows.lines.map((line) => line.text.trim()).join('\n') === plainLines.join('\n');
    if (same) read = readHtmlLines(html, altAsWords, CHILDREN_APART) ?? first;
  }
  const { lines, ticks, blankBefore } = read;
  if (lines.length > PASTE_READ_LIMITS.lines) return undefined;
  const shown = lines.map((line) => labelWords(line) + line.text).join('\n');
  if (wordCharCount(withoutListLabels(text)) > wordCharCount(shown)) return undefined;
  const placed = placedInPlainText(lines, blankBefore, text);
  if (placed === undefined) return undefined;
  const only = placed.length === 1 ? placed[0] : undefined;
  const keepEdges = only !== undefined && only.list === undefined && !only.text.startsWith(' ');
  const lead = keepEdges && text.startsWith(' ') ? ' ' : '';
  const trail = keepEdges && text.endsWith(' ') ? ' ' : '';
  return placed.map((line) => linePaddedWith(line, lead + (ticks.get(line) ?? ''), trail));
}

/**
 * Clipboard HTML in parts (the words around a paste's tables), each part
 * read into lines and checked with the others against the plain text:
 * the lines and the tables' cells (`cells`, a list for each table) must
 * hold every word of it, and the cells' letters and then the lines must
 * stand in it in order. Each line comes with the part it was read from
 * (a blank line goes with the line after it; -1 for none).
 */
export function linesOfPastedHtmlParts(
  parts: readonly string[],
  cells: readonly (readonly string[])[],
  text: string,
  altAsWords: boolean,
): { lines: PastedLine[]; partOf: number[] } | undefined {
  const reads: ReadHtml[] = [];
  for (const part of parts) {
    const read = readHtmlLines(part, altAsWords);
    if (read === undefined) return undefined;
    reads.push(read);
  }
  const lines = reads.flatMap((read) => read.lines);
  if (lines.length > PASTE_READ_LIMITS.lines) return undefined;
  const blankBefore = new Set<number>();
  const partOfLine = new Map<PastedLine, number>();
  let offset = 0;
  reads.forEach((read, part) => {
    for (const at of read.blankBefore) if (at < read.lines.length) blankBefore.add(offset + at);
    for (const line of read.lines) partOfLine.set(line, part);
    offset += read.lines.length;
  });
  const words = reads.flatMap((read, part) => [...read.lines.map((line) => line.text), ...(cells[part] ?? [])]).join('\n');
  if (wordCharCount(withoutListLabels(text)) > wordCharCount(`${words}\n${lines.map(labelWords).join('')}`)) return undefined;
  const letters = wordCharsOf(words).join('');
  if (placedInPlainText([{ text: letters, marks: [] }], blankBefore, text) === undefined) return undefined;
  const placed = placedInPlainText(lines, blankBefore, text);
  if (placed === undefined) return undefined;
  const partOf = placed.map((line, at) => {
    const owner = line.text === '' ? placed[at + 1] : line;
    return owner === undefined ? -1 : (partOfLine.get(owner) ?? -1);
  });
  const ticked = placed.map((line) => linePaddedWith(line, reads[partOfLine.get(line) ?? 0]?.ticks.get(line) ?? ''));
  return { lines: ticked, partOf };
}
