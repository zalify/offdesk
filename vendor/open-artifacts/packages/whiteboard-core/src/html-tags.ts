/**
 * A small reader for clipboard HTML: the tags of a string in order, with
 * their attributes, and the text between them. It does not build a tree
 * and does not need a page, so the board's paste rules run anywhere.
 */

/** One tag as written: its lower-case name, whether it closes, its attributes (names lower-case). */
export interface HtmlTag {
  name: string;
  closing: boolean;
  attributes: ReadonlyMap<string, string>;
  /** Where the tag starts and ends in the string. */
  from: number;
  to: number;
}

/** A piece of clipboard HTML: a tag, a comment (its inner text in `comment`), or the text between. */
export type HtmlPiece = { tag: HtmlTag } | { comment: string; from: number; to: number } | { text: string; from: number; to: number };

/** Whether a character may be part of an attribute name. */
function isNameChar(char: string | undefined): boolean {
  return char !== undefined && char.trim() !== '' && !'"\'<>/='.includes(char);
}

/** Reads the attributes of a tag body (after its name); `undefined` when the body is malformed. */
function readAttributes(html: string, at: number): { attributes: Map<string, string>; end: number } | undefined {
  const attributes = new Map<string, string>();
  let index = at;
  for (;;) {
    while (index < html.length && /\s/.test(html[index] ?? '')) index += 1;
    const char = html[index];
    if (char === undefined) return undefined;
    if (char === '>') return { attributes, end: index + 1 };
    if (char === '/' && html[index + 1] === '>') return { attributes, end: index + 2 };
    if (!isNameChar(char)) return undefined;
    let nameEnd = index;
    while (isNameChar(html[nameEnd])) nameEnd += 1;
    const name = html.slice(index, nameEnd).toLowerCase();
    index = nameEnd;
    while (/\s/.test(html[index] ?? '')) index += 1;
    if (html[index] !== '=') {
      if (!attributes.has(name)) attributes.set(name, '');
      continue;
    }
    index += 1;
    while (/\s/.test(html[index] ?? '')) index += 1;
    const quote = html[index];
    let value: string;
    if (quote === '"' || quote === "'") {
      const close = html.indexOf(quote, index + 1);
      if (close < 0) return undefined;
      value = html.slice(index + 1, close);
      index = close + 1;
    } else {
      let valueEnd = index;
      while (valueEnd < html.length && !/[\s>]/.test(html[valueEnd] ?? '')) valueEnd += 1;
      value = html.slice(index, valueEnd);
      index = valueEnd;
    }
    if (!attributes.has(name)) attributes.set(name, decodeHtmlEntities(value));
  }
}

/** Decodes the character references clipboard HTML uses in attribute values and text. */
export function decodeHtmlEntities(text: string): string {
  if (!text.includes('&')) return text;
  const named: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, ref: string) => {
    if (ref.startsWith('#')) {
      const code = ref[1] === 'x' || ref[1] === 'X' ? Number.parseInt(ref.slice(2), 16) : Number.parseInt(ref.slice(1), 10);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return named[ref.toLowerCase()] ?? whole;
  });
}

/** Named references clipboard text uses; others make {@link readHtmlText} give up. */
const TEXT_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  middot: '\u00b7',
  sect: '\u00a7',
  bull: '\u2022',
  ndash: '\u2013',
  mdash: '\u2014',
  hellip: '\u2026',
  lsquo: '\u2018',
  rsquo: '\u2019',
  ldquo: '\u201c',
  rdquo: '\u201d',
};

/**
 * Text between tags with its character references read, or `undefined`
 * when one of them names nothing this reader knows (an unknown name, a
 * code point outside Unicode or a lone surrogate): such HTML is pasted as
 * plain text instead of being guessed at.
 */
export function readHtmlText(raw: string): string | undefined {
  if (!raw.includes('&')) return raw;
  let readable = true;
  const text = raw.replace(/&(#[xX][\da-fA-F]+|#\d+|[a-zA-Z][a-zA-Z\d]*);/g, (_whole, ref: string) => {
    let char: string | undefined;
    if (ref.startsWith('#')) {
      const hex = ref[1] === 'x' || ref[1] === 'X';
      const code = Number.parseInt(ref.slice(hex ? 2 : 1), hex ? 16 : 10);
      const surrogate = code >= 0xd800 && code <= 0xdfff;
      if (code > 0 && code <= 0x10ffff && !surrogate) char = String.fromCodePoint(code);
    } else if (Object.hasOwn(TEXT_ENTITIES, ref)) {
      char = TEXT_ENTITIES[ref];
    }
    if (char === undefined) readable = false;
    return char ?? '';
  });
  return readable ? text : undefined;
}

/** Elements whose content is not text to paste (scripts, styles, titles, drawings and the like): skipped whole. */
const SKIPPED_ELEMENTS = new Set(['script', 'style', 'title', 'textarea', 'xmp', 'template', 'noscript', 'svg']);

/** Where the content of a skipped element opened before `from` ends: at its closing tag, else the end of the string. */
function skippedContentEnd(html: string, name: string, from: number): number {
  const lower = html.toLowerCase();
  for (let at = lower.indexOf(`</${name}`, from); at >= 0; at = lower.indexOf(`</${name}`, at + 1)) {
    const after = lower[at + 2 + name.length];
    if (after === undefined || after === '>' || after === '/' || after.trim() === '') return at;
  }
  return html.length;
}

/** A tag's slash (when it closes) and name, read where the tag starts. */
const TAG_START = /(\/?)([A-Za-z][\w:-]*)/y;

/**
 * The pieces of clipboard HTML in order. Stops (yielding `undefined`)
 * at a tag or comment it cannot read, so callers can give up on broken
 * markup. Scripts, styles and other {@link SKIPPED_ELEMENTS} are left out
 * with all they hold.
 */
export function* htmlPieces(html: string): Generator<HtmlPiece | undefined> {
  let index = 0;
  while (index < html.length) {
    const open = html.indexOf('<', index);
    if (open < 0) {
      yield { text: html.slice(index), from: index, to: html.length };
      return;
    }
    if (open > index) yield { text: html.slice(index, open), from: index, to: open };
    if (html.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open + 4);
      if (end < 0) {
        yield undefined;
        return;
      }
      index = end + 3;
      yield { comment: html.slice(open + 4, end), from: open, to: index };
      continue;
    }
    // Declarations and processing instructions (`<!DOCTYPE …>`, `<?xml …?>`) say nothing to a paste.
    if ('!?'.includes(html[open + 1] ?? '') && html[open + 1] !== undefined) {
      const end = html.indexOf('>', open);
      if (end < 0) {
        yield undefined;
        return;
      }
      index = end + 1;
      continue;
    }
    TAG_START.lastIndex = open + 1;
    const start = TAG_START.exec(html);
    if (start === null) {
      yield { text: '<', from: open, to: open + 1 };
      index = open + 1;
      continue;
    }
    const closing = start[1] === '/';
    const name = (start[2] ?? '').toLowerCase();
    const nameEnd = TAG_START.lastIndex;
    const body = readAttributes(html, nameEnd);
    if (body === undefined) {
      yield undefined;
      return;
    }
    if (!closing && SKIPPED_ELEMENTS.has(name)) {
      const end = skippedContentEnd(html, name, body.end);
      const close = html.indexOf('>', end);
      index = end === html.length || close < 0 ? html.length : close + 1;
      continue;
    }
    yield { tag: { name, closing, attributes: body.attributes, from: open, to: body.end } };
    index = body.end;
  }
}
