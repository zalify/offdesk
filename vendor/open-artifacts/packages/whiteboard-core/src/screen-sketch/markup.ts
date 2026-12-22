/**
 * Reads the markup of a screen sketch into a small tree.
 *
 * Forgiving like a browser: unknown tags are kept, stray closing tags are
 * ignored, `<li>`, `<p>`, `<option>` and table cells close their open
 * siblings. Only the attributes a sketch uses are kept; `class` turns into
 * CSS declarations (see `utilities.ts`), merged under the inline `style`.
 * Text is decoded, its white space folded; empty text is dropped.
 */

import { overLimitReason, SCREEN_SKETCH_LIMITS, type SketchWork } from './limits.ts';
import { utilityDeclarations } from './utilities.ts';

/** One element of a sketch. */
export interface SketchNode {
  tag: string;
  attrs: ReadonlyMap<string, string>;
  /** Its CSS, from its classes and inline style (`flow: inline` marks an inline display). */
  css: Map<string, string>;
  kids: SketchKid[];
  /** Where its start tag begins in the markup (-1 for the root). */
  start: number;
}

/** A child: an element or a run of text. */
export type SketchKid = SketchNode | string;

/** Where white space stood around the children of each element, as the markup had it. */
export type SketchSpacing = Map<SketchNode, Set<number>>;

const KEPT_ATTRIBUTES = new Set([
  'aria-current', 'checked', 'class', 'height', 'max', 'placeholder', 'role',
  'rows', 'selected', 'style', 'title', 'type', 'value',
]);

/** Elements whose whole content is skipped. */
const SKIPPED = new Set(['head', 'iframe', 'noscript', 'object', 'script', 'style', 'template']);

/** Elements with no content (no closing tag). */
const EMPTY = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

/** Open elements a new one of these closes first. */
const CLOSED_BY: Readonly<Record<string, readonly string[]>> = {
  li: ['li'],
  p: ['p'],
  option: ['option'],
  td: ['td', 'th'],
  th: ['td', 'th'],
  tr: ['td', 'th', 'tr'],
};

/** Named character references a sketch may use, as code points. */
const NAMED_CHARACTERS: Readonly<Record<string, number>> = {
  amp: 0x26, apos: 0x27, bull: 0x2022, check: 0x2713, copy: 0xa9, darr: 0x2193, deg: 0xb0,
  eacute: 0xe9, euro: 0x20ac, gt: 0x3e, hearts: 0x2665, hellip: 0x2026, laquo: 0xab, larr: 0x2190,
  ldquo: 0x201c, lsaquo: 0x2039, lsquo: 0x2018, lt: 0x3c, mdash: 0x2014, middot: 0xb7, minus: 0x2212,
  nbsp: 0x20, ndash: 0x2013, plus: 0x2b, pound: 0xa3, quot: 0x22, raquo: 0xbb, rarr: 0x2192,
  rdquo: 0x201d, rsaquo: 0x203a, rsquo: 0x2019, star: 0x2606, starf: 0x2605, times: 0xd7, uarr: 0x2191,
};

function fromCodePoint(code: number): string {
  return code >= 32 && code < 0x10ffff ? String.fromCodePoint(code) : '';
}

/** Decodes character references; unknown names stay as written. */
export function decodeCharacters(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,6});/gi, (whole: string, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) return fromCodePoint(parseInt(body.slice(2), 16));
    if (body.startsWith('#')) return fromCodePoint(Number(body.slice(1)));
    const code = NAMED_CHARACTERS[body];
    return code === undefined || !Object.hasOwn(NAMED_CHARACTERS, body) ? whole : String.fromCodePoint(code);
  });
}

/** Inline `style` declarations, names lower-cased, two names read as their usual twins. */
function inlineDeclarations(style: string): [string, string][] {
  const out: [string, string][] = [];
  for (const declaration of style.split(';')) {
    const colon = declaration.indexOf(':');
    if (colon <= 0) continue;
    let name = declaration.slice(0, colon).trim().toLowerCase();
    if (name === 'background-color') name = 'background';
    else if (name === 'flex-grow') name = 'flex';
    out.push([name, declaration.slice(colon + 1).trim().toLowerCase()]);
  }
  return out;
}

/** A tree, or why the markup is past a limit. */
export type ReadMarkup = { root: SketchNode } | { over: string };

/**
 * Reads `markup` for a screen `width` wide (classes with a larger
 * breakpoint are left out). `spacing`, when given, collects where white
 * space stood between children.
 */
export function readSketchMarkup(markup: string, width: number, work: SketchWork, spacing?: SketchSpacing): ReadMarkup {
  work.spend(markup.length);
  const root: SketchNode = { tag: 'main', attrs: new Map(), css: new Map(), kids: [], start: -1 };
  const open: SketchNode[] = [root];
  let texts = 0;
  let tags = 0;
  let at = 0;
  const top = (): SketchNode => open[open.length - 1]!;

  const addText = (raw: string): void => {
    const parent = top();
    const index = parent.kids.length;
    const text = decodeCharacters(raw);
    const folded = text.replace(/\s+/g, ' ').trim();
    if (folded !== '') {
      texts += 1;
      if (texts <= SCREEN_SKETCH_LIMITS.tags) parent.kids.push(folded);
    }
    if (spacing !== undefined) {
      let marks = spacing.get(parent);
      if (marks === undefined) spacing.set(parent, (marks = new Set()));
      if (/^\s/.test(text)) marks.add(index);
      if (/\s$/.test(text)) marks.add(parent.kids.length);
    }
  };

  const skipPast = (needle: string, from: number): number => {
    const found = markup.indexOf(needle, from);
    return found < 0 ? markup.length : found + needle.length;
  };

  while (at < markup.length) {
    const lt = markup.indexOf('<', at);
    if (lt < 0) {
      addText(markup.slice(at));
      break;
    }
    addText(markup.slice(at, lt));
    const next = markup[lt + 1];
    if (markup.startsWith('<!--', lt)) {
      at = skipPast('-->', lt + 4);
      continue;
    }
    if (next === '!' || next === '?') {
      at = skipPast('>', lt);
      continue;
    }
    if (next === '/') {
      const gt = markup.indexOf('>', lt);
      const name = markup.slice(lt + 2, gt < 0 ? undefined : gt).trim().toLowerCase();
      const depth = open.findLastIndex((node) => node.tag === name);
      if (depth > 0) open.length = depth;
      at = gt < 0 ? markup.length : gt + 1;
      continue;
    }
    if (next === undefined || !/[a-z]/i.test(next)) {
      addText('<');
      at = lt + 1;
      continue;
    }
    const tag = readStartTag(markup, lt);
    at = tag.end;
    tags += 1;
    if (tags > SCREEN_SKETCH_LIMITS.tags) return { over: overLimitReason(`${SCREEN_SKETCH_LIMITS.tags} tags`) };
    work.spend(10);
    if (SKIPPED.has(tag.name)) {
      const closer = new RegExp(`</${tag.name}`, 'ig');
      closer.lastIndex = at;
      const found = closer.exec(markup);
      at = found === null ? markup.length : skipPast('>', found.index);
      continue;
    }
    const closes = CLOSED_BY[tag.name];
    if (closes !== undefined) while (open.length > 1 && closes.includes(top().tag)) open.pop();
    if (open.length > SCREEN_SKETCH_LIMITS.depth) return { over: overLimitReason(`${SCREEN_SKETCH_LIMITS.depth} levels of nesting`) };
    const parent = top();
    const css = new Map<string, string>([
      ...utilityDeclarations((tag.attrs.get('class') ?? '').toLowerCase(), width),
      ...inlineDeclarations(tag.attrs.get('style') ?? ''),
    ]);
    const display = css.get('display');
    if (display !== undefined && display.startsWith('inline')) {
      css.set('flow', 'inline');
      css.set('display', display === 'inline' ? 'inline' : display.slice('inline-'.length));
    }
    const align = parent.css.get('text-align');
    if (align !== undefined && !css.has('text-align')) css.set('text-align', align);
    const node: SketchNode = { tag: tag.name, attrs: tag.attrs, css, kids: [], start: lt };
    if (css.get('display') !== 'none') parent.kids.push(node);
    if (!EMPTY.has(tag.name) && !tag.selfClosing) open.push(node);
  }
  return { root };
}

/** Where a start tag's `style` value sits: its text runs from `from` to `to`, inside `quote` (may be empty). */
export interface StyleSpan {
  from: number;
  to: number;
  quote: string;
}

/** A start tag read from `<` at `lt`. */
export interface StartTag {
  name: string;
  attrs: Map<string, string>;
  selfClosing: boolean;
  /** Just past its `>`. */
  end: number;
  /** Just past its name. */
  named: number;
  /** Its last `style` with a value. */
  style?: StyleSpan;
  /** Its last `style` has no value (so it sets none). */
  bareStyle: boolean;
}

/** Reads the start tag that begins with `<` at `lt`. */
export function readStartTag(markup: string, lt: number): StartTag {
  let at = lt + 1;
  while (at < markup.length && !/[\s/>]/.test(markup[at]!)) at += 1;
  const named = at;
  const name = markup.slice(lt + 1, at).toLowerCase();
  const attrs = new Map<string, string>();
  let selfClosing = false;
  let style: StyleSpan | undefined;
  let bareStyle = false;
  while (at < markup.length && markup[at] !== '>') {
    const char = markup[at]!;
    if (char === '/' || /\s/.test(char)) {
      selfClosing = char === '/';
      at += 1;
      continue;
    }
    const nameStart = at;
    while (at < markup.length && !/[\s=/>]/.test(markup[at]!)) at += 1;
    const attribute = markup.slice(nameStart, at).toLowerCase();
    let value = '';
    let span: StyleSpan | undefined;
    if (markup[at] === '=') {
      at += 1;
      const quote = markup[at] === '"' || markup[at] === "'" ? markup[at] : undefined;
      if (quote !== undefined) {
        const close = markup.indexOf(quote, at + 1);
        const end = close < 0 ? markup.length : close;
        value = markup.slice(at + 1, end);
        span = { from: at + 1, to: end, quote };
        at = end + 1;
      } else {
        const valueStart = at;
        while (at < markup.length && !/[\s>]/.test(markup[at]!)) at += 1;
        value = markup.slice(valueStart, at);
        span = { from: valueStart, to: at, quote: '' };
      }
    }
    if (attribute === 'style') {
      bareStyle = span === undefined;
      if (span !== undefined) style = span;
    }
    if (attribute !== '' && KEPT_ATTRIBUTES.has(attribute)) attrs.set(attribute, decodeCharacters(value));
    if (at === nameStart) at += 1;
  }
  return { name, attrs, selfClosing, end: Math.min(markup.length, at + 1), named, ...(style !== undefined ? { style } : {}), bareStyle };
}

/** All the text inside a kid, its runs joined by spaces. */
export function sketchText(kid: SketchKid, work?: SketchWork): string {
  work?.spend(1);
  if (typeof kid === 'string') return kid;
  return kid.kids.map((child) => sketchText(child, work)).join(' ').trim();
}

/** The elements among a node's children. */
export function elementKids(node: SketchNode): SketchNode[] {
  return node.kids.filter((kid): kid is SketchNode => typeof kid !== 'string');
}
