/**
 * A tolerant scan of an artboard file for the Theme tab: elements with their
 * attributes, `style` declarations and `<style>` rules, each declaration
 * keeping where its value sits in the file so it can be rewritten in place.
 */

/** The scan gave up: the file is too big or too deep to read. */
export class ScanLimit extends Error {}

export interface Attr {
  value: string;
  /** '"', "'" or '' (unquoted or no value). */
  quote: string;
  nameStart: number;
  valueStart: number;
  valueEnd: number;
  /** Written without `=`. */
  bare: boolean;
}

export interface Decl {
  prop: string;
  value: string;
  /** The value's range in the file; -1 when the declaration was implied by a shorthand. */
  start: number;
  end: number;
  important: boolean;
  /** For declarations in an attribute: its quote, '' when unquoted. */
  quote?: string;
}

export interface El {
  index: number;
  tag: string;
  parent: El | null;
  kids: El[];
  attrs: Map<string, Attr>;
  start: number;
  /** Just after the tag name. */
  nameEnd: number;
  /** Characters of text it shows directly. */
  text: number;
  classes: string[];
  /** Its `style` attribute's declarations. */
  inline: Decl[];
  ghost: boolean;
}

export interface Rule {
  index: number;
  complexes: Complex[];
  decls: Decl[];
  /** Only applies in some state (hover, a media query, a sibling): read, never applied. */
  state: boolean;
  /** In a page-level sheet range. */
  bare: boolean;
  bodyStart: number;
  bodyEnd: number;
  selector: string;
}

export interface Compound {
  tag?: string;
  id?: string;
  classes: string[];
  attrs: { name: string; value?: string }[];
  root: boolean;
  state: boolean;
}

export interface Complex {
  /** Compounds left to right. */
  parts: Compound[];
  /** Between parts: ' ', '>', '+' or '~'. */
  joins: string[];
  specificity: number;
  state: boolean;
}

export interface Scan {
  html: string;
  root: El;
  els: El[];
  rules: Rule[];
  comments: { start: number; end: number }[];
}

const MAX_HTML = 2e6;
const MAX_ELEMENTS = 20000;
const MAX_DEPTH = 256;
const MAX_RULES = 4000;
const wordSet = (words: string): ReadonlySet<string> => new Set(words.split(' '));
/** Elements whose content is text, not markup. */
const RAW = wordSet('script style textarea title');
/** Elements that never have content. */
const VOID = wordSet('wbr track source param meta link input img hr embed col br base area');
/** Elements whose own text is not artboard text. */
const SILENT = wordSet('select defs svg html helmet head');
/** Elements that only wrap the artboard's markup; selectors see through them. */
export const WRAPPERS = new Set(['x-dc', 'sc-for', 'sc-if', 'helmet']);

const VENDORS = ['webkit-', 'moz-', 'ms-', 'o-'];
const isPropName = (name: string): boolean => /^[-a-zA-Z][-\w]*$/.test(name.startsWith('--') ? name.slice(2) : name);

function propName(raw: string, inAttr: boolean): string {
  if (raw.startsWith('--')) return raw;
  let name = raw;
  if (inAttr && /^[A-Za-z]+$/.test(name) && /[a-z][A-Z]/.test(name)) {
    name = name.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
    if (VENDORS.some((prefix) => name.startsWith(prefix))) name = '-' + name;
  }
  return name.toLowerCase();
}

const WEIGHT_WORDS = wordSet('bold bolder lighter');
const FONT = /^((?:(?:normal|italic|oblique|small-caps|bold|bolder|lighter|[1-9]00)\s+)*)(\d*\.?\d+(?:px|pt|em|rem|%))(?:\s*\/\s*(\d*\.?\d+(?:px|em|%)?|normal))?\s+(\S[\s\S]*)$/i;

/** The longhands a `font` shorthand stands for, or null when it doesn't parse. */
function expandFont(decl: Decl): Decl[] | null {
  const quoted = decl.quote !== undefined ? { quote: decl.quote } : {};
  const implied = (prop: string, value: string): Decl => ({ prop, value, start: -1, end: -1, important: decl.important, ...quoted });
  const keyword = decl.value.toLowerCase();
  if (keyword === 'inherit' || keyword === 'unset') return ['font-style', 'font-weight', 'font-size', 'line-height', 'font-family'].map((prop) => implied(prop, 'inherit'));
  if (decl.value.length > 400) return null;
  const m = FONT.exec(decl.value);
  if (!m) return null;
  const at = (offset: number, text: string, prop: string): Decl => ({ prop, value: text, start: decl.start + offset, end: decl.start + offset + text.length, important: decl.important, ...quoted });
  const out = [implied('font-style', 'normal'), implied('font-weight', 'normal'), implied('line-height', 'normal')];
  for (const word of m[1]!.matchAll(/\S+/g)) {
    const lower = word[0].toLowerCase();
    if (lower === 'italic' || lower === 'oblique') out.push(at(word.index, word[0], 'font-style'));
    else if (WEIGHT_WORDS.has(lower) || /^[1-9]00$/.test(lower)) out.push(at(word.index, word[0], 'font-weight'));
  }
  const sizeAt = m[1]!.length;
  out.push(at(sizeAt, m[2]!, 'font-size'));
  let rest = sizeAt + m[2]!.length;
  if (m[3] !== undefined) {
    const lh = decl.value.indexOf(m[3], decl.value.indexOf('/', rest));
    out.push(at(lh, m[3], 'line-height'));
    rest = lh + m[3].length;
  }
  out.push(at(decl.value.length - m[4]!.length, m[4]!, 'font-family'));
  return out;
}

/** Declarations of a rule body, or of an attribute when `quote` is given; `offset` is where `text` starts in the file. */
export function parseDecls(text: string, offset: number, quote?: string): Decl[] {
  const inAttr = quote !== undefined;
  const out: Decl[] = [];
  const push = (from: number, to: number): void => {
    const piece = text.slice(from, to);
    const colon = piece.indexOf(':');
    if (colon < 0) return;
    const prop = propName(piece.slice(0, colon).trim(), inAttr);
    let start = from + colon + 1;
    let end = to;
    while (start < end && /\s/.test(text[start]!)) start++;
    while (end > start && /\s/.test(text[end - 1]!)) end--;
    const bang = text.lastIndexOf('!', end - 1);
    const important = bang >= start && text.slice(bang + 1, end).trimStart().toLowerCase() === 'important';
    if (important) {
      end = bang;
      while (end > start && /\s/.test(text[end - 1]!)) end--;
    }
    if (start >= end || !isPropName(prop)) return;
    const decl: Decl = { prop, value: text.slice(start, end), start: offset + start, end: offset + end, important, ...(quote !== undefined ? { quote } : {}) };
    if (prop === 'font') {
      const longhands = expandFont(decl);
      if (longhands) {
        out.push(...longhands);
        return;
      }
    }
    out.push(decl);
  };
  // Semicolons end a declaration unless quoted, inside parentheses or part of an entity in an attribute.
  let nesting = 0;
  let inQuote = '';
  let from = 0;
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (inQuote !== '') {
      if (c === inQuote) inQuote = '';
      i += c === '\\' ? 2 : 1;
      continue;
    }
    switch (c) {
      case '"':
      case "'":
        inQuote = c;
        break;
      case '(':
        nesting += 1;
        break;
      case ')':
        nesting -= 1;
        break;
      case ';':
        if (nesting <= 0) {
          push(from, i);
          from = i + 1;
        }
        break;
      case '&':
        if (inAttr) {
          const entity = /^&[#\w]{1,6};/.exec(text.slice(i, i + 8));
          if (entity) i += entity[0].length - 1;
        }
        break;
    }
    i += 1;
  }
  push(from, text.length);
  return out;
}

const NAME = /^[\w-]+/;
const ATTR = /^\[\s*([\w-]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s"']*))\s*)?\]/;
const PSEUDO = /^(::?)([\w-]+)(?:\([^)]*\))?/;
const TYPE = /^[A-Za-z][-\w]*/;

/** One simple selector at the start of `text` and how long it is, or null. */
function simpleSelector(text: string, into: Compound): number | null {
  const lead = text[0];
  if (lead === '#' || lead === '.') {
    const name = NAME.exec(text.slice(1))?.[0];
    if (name === undefined) return null;
    if (lead === '#') into.id = name;
    else into.classes.push(name);
    return name.length + 1;
  }
  if (lead === '[') {
    const m = ATTR.exec(text);
    if (!m) return null;
    const value = m[2] ?? m[3] ?? m[4];
    into.attrs.push(value === undefined ? { name: m[1]!.toLowerCase() } : { name: m[1]!.toLowerCase(), value });
    return m[0].length;
  }
  if (lead === ':') {
    const m = PSEUDO.exec(text);
    if (!m) return null;
    if (m[1] === ':' && m[2]!.toLowerCase() === 'root') into.root = true;
    else into.state = true;
    return m[0].length;
  }
  if (lead === '*') return 1;
  const tag = TYPE.exec(text)?.[0];
  if (tag === undefined) return null;
  into.tag = tag.toLowerCase();
  return tag.length;
}

function parseCompound(text: string): Compound | null {
  const out: Compound = { classes: [], attrs: [], root: false, state: false };
  for (let at = 0; at < text.length; ) {
    const used = simpleSelector(text.slice(at), out);
    if (used === null) return null;
    at += used;
  }
  return out;
}

function splitTop(text: string, by: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let q = '';
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (q) {
      if (c === q) q = '';
      continue;
    }
    if (c === '"' || c === "'") q = c;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === by && depth === 0) {
      out.push(text.slice(from, i));
      from = i + 1;
    }
  }
  out.push(text.slice(from));
  return out;
}

function parseComplex(text: string): Complex | null {
  const words = text.replace(/\s*([~+>])\s*/g, ' $1 ').trim().split(/\s+/);
  const parts: Compound[] = [];
  const joins: string[] = [];
  let join = '';
  for (const word of words) {
    if (word === '>' || word === '+' || word === '~') {
      if (!parts.length || join) return null;
      join = word;
      continue;
    }
    const compound = parseCompound(word);
    if (!compound) return null;
    if (parts.length) joins.push(join || ' ');
    join = '';
    parts.push(compound);
  }
  if (!parts.length || join) return null;
  let specificity = 0;
  for (const part of parts) specificity += (part.id !== undefined ? 10000 : 0) + 100 * (part.classes.length + part.attrs.length + (part.root ? 1 : 0)) + (part.tag !== undefined ? 1 : 0);
  const state = parts.some((part) => part.state) || joins.some((each) => each === '+' || each === '~');
  return { parts, joins, specificity, state };
}

export function parseSelector(text: string): Complex[] {
  return splitTop(text, ',').flatMap((each) => {
    const complex = each.trim() ? parseComplex(each.trim()) : null;
    return complex ? [complex] : [];
  });
}

const blankComments = (css: string): string => css.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, (m) => ' '.repeat(m.length));

const NESTING_AT_RULES = wordSet('media supports container layer keyframes -webkit-keyframes');
const nests = (prelude: string): boolean => {
  const m = /^@(-webkit-)?(\w+)/i.exec(prelude);
  return m !== null && NESTING_AT_RULES.has(((m[1] ?? '') + m[2]!).toLowerCase());
};

function closeOf(css: string, open: number): number {
  let depth = 0;
  let q = '';
  for (let i = open; i < css.length; i++) {
    const c = css[i]!;
    if (q) {
      if (c === '\\') i++;
      else if (c === q) q = '';
      continue;
    }
    if (c === '"' || c === "'") q = c;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  return css.length;
}

function scanRules(css: string, offset: number, depth: number, state: boolean, bare: boolean, out: Rule[]): void {
  let lead = 0;
  for (let i = 0; i < css.length; i++) {
    const c = css[i]!;
    if (c === '"' || c === "'") {
      const end = css.indexOf(c, i + 1);
      i = end < 0 ? css.length : end;
      continue;
    }
    if (c === '}') {
      lead = i + 1;
      continue;
    }
    if (c !== '{') continue;
    const close = closeOf(css, i);
    const prelude = css.slice(lead, i);
    const selector = prelude.slice(prelude.lastIndexOf(';') + 1).trim();
    const body = css.slice(i + 1, close);
    if (selector.startsWith('@')) {
      if (nests(selector) && depth < 16) scanRules(body, offset + i + 1, depth + 1, true, bare, out);
    } else if (selector.length <= 400) {
      if (out.length >= MAX_RULES) throw new ScanLimit('rules');
      const complexes = parseSelector(selector);
      out.push({
        index: out.length,
        complexes,
        decls: parseDecls(body, offset + i + 1),
        state: state || (complexes.length > 0 && complexes.every((each) => each.state)),
        bare,
        bodyStart: offset + i + 1,
        bodyEnd: offset + close,
        selector,
      });
    }
    i = close;
    lead = close + 1;
  }
}

const TAG = /^[A-Za-z][-:\w]*/;

/** Scans a file. `bare` are ranges of page-level sheets. Throws {@link ScanLimit} past its limits. */
export function scan(html: string, bare: readonly (readonly [number, number])[] = []): Scan {
  if (html.length > MAX_HTML) throw new ScanLimit('size');
  const mk = (tag: string, parent: El | null, start: number): El => ({ index: -1, tag, parent, kids: [], attrs: new Map(), start, nameEnd: start, text: 0, classes: [], inline: [], ghost: false });
  const root = mk('#root', null, 0);
  const els: El[] = [];
  const rules: Rule[] = [];
  const comments: { start: number; end: number }[] = [];
  const stack: El[] = [root];
  const top = (): El => stack[stack.length - 1]!;
  const addText = (count: number): void => {
    if (count > 0 && !SILENT.has(top().tag)) top().text += count;
  };
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    const textEnd = lt < 0 ? html.length : lt;
    addText(html.slice(i, textEnd).trim().length);
    if (lt < 0) break;
    i = lt;
    if (html.startsWith('<!--', i)) {
      const end = html.indexOf('-->', i + 4);
      if (end < 0) break;
      comments.push({ start: i, end: end + 3 });
      i = end + 3;
      continue;
    }
    if (html[i + 1] === '!' || html[i + 1] === '?') {
      const gt = html.indexOf('>', i);
      i = gt < 0 ? html.length : gt + 1;
      continue;
    }
    if (html[i + 1] === '/') {
      const name = TAG.exec(html.slice(i + 2, i + 66))?.[0].toLowerCase();
      const gt = html.indexOf('>', i);
      if (name) {
        const at = stack.map((el) => el.tag).lastIndexOf(name);
        if (at > 0) stack.length = at;
      }
      i = gt < 0 ? html.length : gt + 1;
      continue;
    }
    const name = TAG.exec(html.slice(i + 1, i + 65))?.[0];
    if (!name) {
      addText(1);
      i += 1;
      continue;
    }
    const el = mk(name.toLowerCase(), top(), i);
    el.nameEnd = i + 1 + name.length;
    let j = el.nameEnd;
    let selfClosed = false;
    while (j < html.length) {
      while (j < html.length && /\s/.test(html[j]!)) j++;
      const c = html[j];
      if (c === undefined) break;
      if (c === '>') {
        j++;
        break;
      }
      if (c === '/') {
        if (html[j + 1] === '>') {
          selfClosed = true;
          j += 2;
          break;
        }
        j++;
        continue;
      }
      const attrName = /^[^\s"'>/=]+/.exec(html.slice(j))?.[0] ?? html[j]!;
      const nameStart = j;
      j += attrName.length;
      let k = j;
      while (k < html.length && /\s/.test(html[k]!)) k++;
      let attr: Attr;
      if (html[k] === '=') {
        k++;
        while (k < html.length && /\s/.test(html[k]!)) k++;
        const q = html[k];
        if (q === '"' || q === "'") {
          const end = html.indexOf(q, k + 1);
          const stop = end < 0 ? html.length : end;
          attr = { value: html.slice(k + 1, stop), quote: q, nameStart, valueStart: k + 1, valueEnd: stop, bare: false };
          j = stop + 1;
        } else {
          let end = k;
          while (end < html.length && !/[\s>]/.test(html[end]!)) end++;
          attr = { value: html.slice(k, end), quote: '', nameStart, valueStart: k, valueEnd: end, bare: false };
          j = end;
        }
      } else attr = { value: '', quote: '', nameStart, valueStart: j, valueEnd: j, bare: true };
      const key = attrName.toLowerCase();
      if (!el.attrs.has(key)) el.attrs.set(key, attr);
    }
    if (els.length >= MAX_ELEMENTS) throw new ScanLimit('elements');
    el.index = els.length;
    els.push(el);
    top().kids.push(el);
    el.classes = (el.attrs.get('class')?.value ?? '').split(/\s+/).filter((each) => each && !each.includes('{'));
    const style = el.attrs.get('style');
    if (style && !style.bare) el.inline = parseDecls(style.value, style.valueStart, style.quote);
    if ((el.tag === 'input' || el.tag === 'textarea') && (el.attrs.get('placeholder')?.value || el.attrs.get('value')?.value)) el.text += 1;
    i = j;
    if (RAW.has(el.tag) && !selfClosed) {
      const close = html.toLowerCase().indexOf('</' + el.tag, i);
      const bodyEnd = close < 0 ? html.length : close;
      if (el.tag === 'style') {
        const inBare = bare.some(([from, to]) => i >= from && bodyEnd <= to);
        scanRules(blankComments(html.slice(i, bodyEnd)), i, 0, false, inBare, rules);
      }
      const gt = close < 0 ? -1 : html.indexOf('>', close);
      i = gt < 0 ? html.length : gt + 1;
      continue;
    }
    const inSvg = stack.some((each) => each.tag === 'svg' || each.tag === 'math');
    if (VOID.has(el.tag) || (selfClosed && inSvg)) continue;
    if (stack.length > MAX_DEPTH) throw new ScanLimit('depth');
    stack.push(el);
  }
  return { html, root, els, rules, comments };
}

/** The parent selectors and inheritance see: wrappers are skipped. */
export function styledParent(el: El): El | null {
  let p = el.parent;
  while (p && WRAPPERS.has(p.tag)) p = p.parent;
  return p;
}

/** Inside one of these tags (itself included). */
export function within(el: El, tags: ReadonlySet<string>): boolean {
  for (let p: El | null = el; p; p = p.parent) if (tags.has(p.tag)) return true;
  return false;
}
