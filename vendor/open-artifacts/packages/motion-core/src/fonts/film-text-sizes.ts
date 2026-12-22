/**
 * A film's own text sizes, read from its base.css: the classes its words wear, each with how it sets them, named
 * small, body, large, extra (large) and huge. The `line` class is large; the `sub` class, or the most worn smaller
 * one, is body; the others are the most worn sizes in the bands around those. A film with fewer than two has none.
 */

import { BASE_CSS_MODULE } from '../recolor/film-palette.ts';
import { TEXT_STYLE_BOUNDS } from '../records/retouched.ts';

export const TEXT_SIZE_NAMES = ['small', 'body', 'large', 'extra', 'huge'] as const;
export type TextSizeName = (typeof TEXT_SIZE_NAMES)[number];
export type TextStack = 'sans' | 'serif' | 'mono' | 'display';

/** How one of the film's text sizes sets its words. */
export interface TextSizeStyle {
  name: TextSizeName;
  px: number;
  weight: number;
  italic: 0 | 1;
  leading: number | 'normal';
  /** Letter spacing, in ems. */
  tracking: number;
  /** The film's font stack it names, when its font-family begins with one. */
  face?: TextStack;
}

/** The declarations of a rule that set how words look; `boxed` names a property that makes it more than words. */
export interface CssTextRule {
  look: Record<string, string>;
  boxed?: string;
}

const LOOK_PROPERTIES = new Set(['font-size', 'font-weight', 'font-style', 'font-family', 'line-height', 'letter-spacing']);
const BOX_PREFIXES = ['background', 'border', 'padding', 'position', 'display', 'width', 'height', 'box-shadow', 'text-transform'];
const LINE_CLASS = 'line';
const SUB_CLASS = 'sub';

const isNameChar = (char: string): boolean => char === '-' || char === '_' || (char >= '0' && char <= '9') || (char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z');

/** `.name` or `#name`: the only selectors read. */
const isSimpleSelector = (selector: string): boolean => (selector[0] === '.' || selector[0] === '#') && selector.length > 1 && [...selector.slice(1)].every(isNameChar);

function withoutComments(css: string): string {
  let out = '';
  let at = 0;
  while (at < css.length) {
    const open = css.indexOf('/*', at);
    if (open < 0) return out + css.slice(at);
    out += css.slice(at, open);
    const close = css.indexOf('*/', open + 2);
    if (close < 0) return out;
    at = close + 2;
  }
  return out;
}

/** The rules of a stylesheet whose selectors are simple, outside any at-rule block, by selector (later ones added on). */
export function cssTextRules(css: string): Map<string, CssTextRule> {
  const rules = new Map<string, CssTextRule>();
  const text = withoutComments(css);
  let depth = 0;
  let start = 0;
  let selector = '';
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '{') {
      if (depth === 0) {
        const head = text.slice(start, index);
        selector = head.slice(head.lastIndexOf(';') + 1);
        start = index + 1;
      }
      depth += 1;
    } else if (char === '}' && depth > 0) {
      depth -= 1;
      if (depth !== 0) continue;
      const body = text.slice(start, index);
      start = index + 1;
      if (body.includes('{')) continue;
      const rule: CssTextRule = { look: {} };
      for (const declaration of body.split(';')) {
        const colon = declaration.indexOf(':');
        if (colon < 0) continue;
        const property = declaration.slice(0, colon).trim().toLowerCase();
        if (LOOK_PROPERTIES.has(property)) rule.look[property] = declaration.slice(colon + 1).trim();
        else if (BOX_PREFIXES.some((prefix) => property.startsWith(prefix))) rule.boxed = property;
      }
      for (const name of selector.split(',').map((part) => part.trim())) {
        if (!isSimpleSelector(name)) continue;
        const was = rules.get(name);
        rules.set(name, { look: { ...was?.look, ...rule.look }, ...(rule.boxed ?? was?.boxed ? { boxed: rule.boxed ?? was?.boxed } : {}) });
      }
    }
  }
  return rules;
}

/** How often words wear a class: in all, on headings, and beside the line and sub classes. */
export interface ClassUses {
  all: number;
  headings: number;
  line: number;
  sub: number;
}

const NO_USES: ClassUses = { all: 0, headings: 0, line: 0, sub: 0 };
const TEXT_TAGS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

const tagAt = (text: string, at: number): string => {
  let end = at;
  while (end < text.length && isNameChar(text[end]!) && text[end] !== '-') end += 1;
  return text.slice(at, end);
};

/** The class list of an attribute or property value that begins at `at` with a quote (after an optional backslash). */
function quotedAt(text: string, at: number): string | null {
  let from = at;
  if (text[from] === '\\') from += 1;
  const quote = text[from];
  if (quote !== '"' && quote !== "'") return null;
  let end = from + 1;
  while (end < text.length && text[end] !== '"' && text[end] !== "'" && text[end] !== '<' && text[end] !== '>') end += 1;
  return text.slice(from + 1, end);
}

/** Each class worn by a paragraph or heading in markup (`<p class="…">`) or built in code (`el('p', { class: '…' })`). */
function wornClasses(text: string): Array<{ tag: string; classes: string[] }> {
  const worn: Array<{ tag: string; classes: string[] }> = [];
  const split = (list: string): string[] => list.split(/[\s\\]+/).filter((name) => name !== '');
  for (let at = text.indexOf('<'); at >= 0; at = text.indexOf('<', at + 1)) {
    const tag = tagAt(text, at + 1);
    const after = text[at + 1 + tag.length];
    if (!TEXT_TAGS.has(tag) || after === undefined || after.trim() !== '') continue;
    const window = text.slice(at, at + 1 + tag.length + 200);
    const ends = [window.indexOf('>', 1), window.indexOf('<', 1)].filter((index) => index >= 0);
    const head = window.slice(0, ends.length > 0 ? Math.min(...ends) : window.length);
    const attribute = head.indexOf('class=');
    const list = attribute < 0 ? null : quotedAt(head, attribute + 6);
    if (list !== null) worn.push({ tag, classes: split(list) });
  }
  for (let at = text.indexOf('el('); at >= 0; at = text.indexOf('el(', at + 1)) {
    if (at > 0 && isNameChar(text[at - 1]!)) continue;
    let index = at + 3;
    const skip = (): void => {
      while (index < text.length && text[index]!.trim() === '') index += 1;
    };
    skip();
    const quote = text[index];
    if (quote !== '"' && quote !== "'") continue;
    const tag = tagAt(text, index + 1);
    index += 1 + tag.length;
    if (text[index] !== quote || !TEXT_TAGS.has(tag)) continue;
    index += 1;
    skip();
    if (text[index] !== ',') continue;
    index += 1;
    skip();
    if (text[index] !== '{') continue;
    index += 1;
    skip();
    if (!text.startsWith('class', index)) continue;
    index += 5;
    skip();
    if (text[index] !== ':') continue;
    index += 1;
    skip();
    const list = quotedAt(text, index);
    if (list !== null) worn.push({ tag, classes: split(list) });
  }
  return worn;
}

/** How often each class is worn by the film's paragraphs and headings. */
export function textClassUses(texts: readonly string[]): Map<string, ClassUses> {
  const uses = new Map<string, ClassUses>();
  for (const text of texts) {
    for (const { tag, classes } of wornClasses(text)) {
      const line = classes.includes(LINE_CLASS) ? 1 : 0;
      const sub = classes.includes(SUB_CLASS) ? 1 : 0;
      for (const name of classes) {
        const count = uses.get(name) ?? NO_USES;
        uses.set(name, { all: count.all + 1, headings: count.headings + (tag === 'p' ? 0 : 1), line: count.line + line, sub: count.sub + sub });
      }
    }
  }
  return uses;
}

/** A length in ems: px over the size, a percentage, or a bare number or em. */
function inEms(value: string, px: number): number | undefined {
  const trimmed = value.trim();
  const unit = trimmed.endsWith('px') ? 'px' : trimmed.endsWith('em') ? 'em' : trimmed.endsWith('%') ? '%' : '';
  const number = Number(trimmed.slice(0, trimmed.length - unit.length));
  if (trimmed.slice(0, trimmed.length - unit.length).trim() === '' || !Number.isFinite(number)) return undefined;
  return unit === 'px' ? number / px : unit === '%' ? number / 100 : number;
}

const within = (value: number, [low, high]: readonly [number, number]): boolean => Number.isFinite(value) && value >= low && value <= high;

/** How a rule (over the stage's own) sets words; null where a value is out of what a person may set. */
export function cssTextLook(rule: Record<string, string>, stage: Record<string, string>, heading: boolean): Omit<TextSizeStyle, 'name'> | null {
  const size = rule['font-size'] ?? '';
  const px = size.endsWith('px') ? Number(size.slice(0, -2)) : Number.NaN;
  const value = (property: string): string => rule[property] ?? stage[property] ?? 'normal';
  const weightText = rule['font-weight'] ?? (heading ? 'bold' : value('font-weight'));
  const weight = Math.round(Number(weightText === 'bold' ? 700 : weightText === 'normal' ? 400 : weightText) / 100) * 100;
  const leading = value('line-height') === 'normal' ? 'normal' : inEms(value('line-height'), px);
  const tracking = value('letter-spacing') === 'normal' ? 0 : inEms(value('letter-spacing'), px);
  if (!within(px, TEXT_STYLE_BOUNDS.px.v) || !within(weight, TEXT_STYLE_BOUNDS.weight.v) || tracking === undefined || !within(tracking, TEXT_STYLE_BOUNDS.tracking.v)) return null;
  if (leading === undefined || (leading !== 'normal' && !within(leading, TEXT_STYLE_BOUNDS.leading.v))) return null;
  const style = value('font-style');
  const family = value('font-family');
  const face = (['sans', 'serif', 'mono', 'display'] as const).find((stack) => family.startsWith(`var(--${stack},`) || family.startsWith(`var(--${stack})`));
  return { px, weight, italic: style.startsWith('italic') || style.startsWith('oblique') ? 1 : 0, leading, tracking, ...(face === undefined ? {} : { face }) };
}

interface FilmCode {
  script: string;
  modules: ReadonlyArray<{ name: string; kind: string; text: string }>;
}

/** The film's text sizes, smallest first; [] when it sets fewer than two. */
export function filmTextSizes(film: FilmCode): TextSizeStyle[] {
  const rules = cssTextRules(film.modules.find((module) => module.name === BASE_CSS_MODULE)?.text ?? '');
  const uses = textClassUses([film.script, ...film.modules.filter((module) => module.kind === 'js' || module.kind === 'html').map((module) => module.text)]);
  const stage = rules.get('#stage')?.look ?? {};
  const looks = [...rules].flatMap(([selector, rule]) => {
    const name = selector.slice(1);
    const count = uses.get(name) ?? NO_USES;
    const own = name === LINE_CLASS || name === SUB_CLASS;
    if (selector[0] !== '.' || (!own && (count.all === 0 || rule.boxed !== undefined)) || rule.look['font-size'] === undefined) return [];
    const base = count.line * 2 > count.all ? LINE_CLASS : count.sub * 2 > count.all ? SUB_CLASS : undefined;
    const look = cssTextLook({ ...(base === undefined ? {} : rules.get(`.${base}`)?.look), ...rule.look }, stage, count.headings * 2 > count.all);
    return look === null ? [] : [{ name, uses: count.all, look }];
  });
  const large = looks.find((entry) => entry.name === LINE_CLASS)?.look;
  if (large === undefined) return [];
  // The look worn most from `low` up to `high` px; on a tie, the one nearest the large size.
  const mostWorn = (low: number, high: number): Omit<TextSizeStyle, 'name'> | undefined => {
    let best: (typeof looks)[number] | undefined;
    for (const entry of looks) {
      if (entry.look.px < low || entry.look.px >= high) continue;
      const gap = Math.abs(entry.look.px - large.px);
      if (best === undefined || entry.uses > best.uses || (entry.uses === best.uses && gap < Math.abs(best.look.px - large.px))) best = entry;
    }
    return best?.look;
  };
  const sub = looks.find((entry) => entry.name === SUB_CLASS)?.look;
  const body = sub !== undefined && sub.px < large.px ? sub : mostWorn(large.px * 0.25, large.px * 0.8);
  const extra = mostWorn(large.px * 1.2, Number.POSITIVE_INFINITY);
  const named: Array<[TextSizeName, Omit<TextSizeStyle, 'name'> | undefined]> = [
    ['small', body === undefined ? undefined : mostWorn(body.px / 2, body.px * 0.9)],
    ['body', body],
    ['large', large],
    ['extra', extra],
    ['huge', extra === undefined ? undefined : mostWorn(extra.px * 1.3, Number.POSITIVE_INFINITY)],
  ];
  const sizes = named.flatMap(([name, look]) => (look === undefined ? [] : [{ ...look, name }]));
  return sizes.length < 2 ? [] : sizes;
}
