/**
 * Writing a plan into an artboard's markup: rewrite the colors where they are
 * written, the type declarations that set its text, and state on an element
 * whatever the rewrites can't reach; then mark which slot each one is.
 */

import { contrast, solid, splitHex, writeLike } from './color.ts';
import { decode, effective, isControl, isHidden, lookOf, ownTypeProps, textColorUse, typeUse, collectUses, walk, TYPE_PROPS, type Analysis, type ColorUse, type Shown, type Token, type TypeState } from './analyze.ts';
import type { Decl, El } from './scan.ts';
import { isSlotName } from './names.ts';
import type { LookRecord, PlanFamily, TextValue } from './look.ts';
import { plannedColor, plannedText, type Plan } from './plan.ts';
import { colorSlotFor, familyKey, textSlotFor, type ReadStyle } from './read.ts';

export interface WriteOptions {
  style: ReadStyle;
  /** The font stack to write for a family. */
  stack: (family: PlanFamily) => string;
  /** The record the artboard will remember. */
  after: LookRecord;
  /** Ranges to remove. */
  cut: readonly (readonly [number, number])[];
}

interface Edit {
  start: number;
  end: number;
  text: string;
}

const INHERITED = ['color', ...TYPE_PROPS];
const UNITS = new Set(['', 'px', 'pt', 'em', 'rem', '%']);

/** The unit of a plain length or number (`''` for a bare number), or null for anything else. */
function unitOf(value: string): string | null {
  const amount = /^-?[.\d]+/.exec(value)?.[0];
  if (amount === undefined) return null;
  const unit = value.slice(amount.length);
  return UNITS.has(unit) ? unit : null;
}
const MARKS = 'data-slots';
const MAX_MARKS = 24;

const near = (a: number, b: number, tolerance = 0.006): boolean => Math.abs(a - b) <= tolerance;
const fmt = (n: number, digits = 2): string => String(Number(n.toFixed(digits)));
const ratioOf = (type: TypeState, size = type.size): number =>
  type.lineHeight.kind === 'normal' ? 1.2 : type.lineHeight.kind === 'ratio' ? type.lineHeight.value : type.lineHeight.value / size;

function escapeFor(text: string, quote: string | undefined): string {
  if (quote === undefined) return text;
  return quote === "'" ? text.replace(/'/g, '&#39;') : text.replace(/"/g, '&quot;');
}

function tally<K>(counts: Map<K, Map<string, number>>, key: K, value: string): void {
  const per = counts.get(key) ?? new Map<string, number>();
  counts.set(key, per.set(value, (per.get(value) ?? 0) + 1));
}

const winner = (per: Map<string, number> | undefined): string | undefined => (per ? [...per].sort((a, b) => b[1] - a[1])[0]?.[0] : undefined);

/** The declaration each element inherits each text property from. */
function inheritedDecls(a: Analysis): Map<El, Map<string, Decl>> {
  const out = new Map<El, Map<string, Decl>>();
  const visit = (el: El, parent: Map<string, Decl>): void => {
    const decls = effective(a.applied.get(el) ?? []);
    const own = new Map(isControl(el.tag) ? [] : parent);
    for (const prop of ownTypeProps(el.tag)) own.delete(prop);
    for (const prop of INHERITED) {
      const entry = decls.get(prop);
      if (entry) own.set(prop, entry.decl);
    }
    out.set(el, own);
    for (const kid of el.kids) visit(kid, own);
  };
  for (const kid of a.root.kids) visit(kid, new Map());
  return out;
}

/** A type declaration's value for a planned look, or undefined when it can't say it. */
function rewriteType(prop: string, decl: Decl, type: TypeState, look: TextValue, stack: (family: PlanFamily, at: number) => string): string | undefined {
  const value = decode(decl.value);
  if (value === 'inherit') return undefined;
  const now = lookOf(type);
  const unit = unitOf(value);
  switch (prop) {
    case 'font-family':
      return look.family === undefined || familyKey(look.family) === familyKey(now.family) ? decl.value : stack(look.family, decl.start);
    case 'font-size':
      return unit !== 'px' ? undefined : near(look.fontSize, now.fontSize) ? decl.value : fmt(look.fontSize) + 'px';
    case 'font-weight':
      return value === 'bolder' || value === 'lighter' ? undefined : look.fontWeight === now.fontWeight ? decl.value : String(look.fontWeight);
    case 'font-style':
      return look.italic === now.italic ? decl.value : look.italic ? 'italic' : 'normal';
    case 'line-height': {
      if (unit === null) return undefined;
      if (near(look.lineHeight, now.lineHeight) && (unit !== 'px' || near(look.fontSize, now.fontSize))) return decl.value;
      if (unit === 'px') return fmt(look.lineHeight * look.fontSize) + 'px';
      if (unit === '') return fmt(look.lineHeight, 6);
      if (unit === 'em') return fmt(look.lineHeight, 6) + 'em';
      if (unit === '%') return fmt(look.lineHeight * 100, 4) + '%';
      return undefined;
    }
    case 'letter-spacing': {
      const same = unit === 'em' ? near(look.letterSpacing / look.fontSize, now.letterSpacing / now.fontSize, 6e-4) : near(look.letterSpacing, now.letterSpacing);
      return same ? decl.value : fmt(look.letterSpacing, 4) + 'px';
    }
    default:
      return undefined;
  }
}

/** The declarations an element needs so its text shows `look`, in writing order. */
function typeToState(look: TextValue, type: TypeState, pxLines: boolean, tracking: number, stack: (family: PlanFamily) => string): [string, string][] {
  const current = lookOf(type);
  const family = look.family;
  const wanted: [string, boolean, () => string][] = [
    ['font-family', family !== undefined && familyKey(family) !== familyKey(current.family), () => stack(family!)],
    ['font-size', !near(look.fontSize, current.fontSize), () => `${fmt(look.fontSize)}px`],
    ['font-weight', look.fontWeight !== current.fontWeight, () => `${look.fontWeight}`],
    ['font-style', look.italic !== current.italic, () => (look.italic ? 'italic' : 'normal')],
    ['line-height', !near(look.lineHeight, ratioOf(type, look.fontSize), 5e-4), () => (pxLines ? `${fmt(look.lineHeight * look.fontSize)}px` : fmt(look.lineHeight, 6))],
    ['letter-spacing', !near(look.letterSpacing, tracking, 0.005), () => `${fmt(look.letterSpacing, 4)}px`],
  ];
  return wanted.filter(([, differs]) => differs).map(([prop, , value]) => [prop, value()]);
}

/** The slot name to mark a use with: only when the record wouldn't find it by its color. */
function markName(after: LookRecord, prop: ColorUse['prop'], planned: { value: string; slot: string }): string | undefined {
  const found = colorSlotFor(after, prop, solid(planned.value));
  if (Object.hasOwn(after.colors, planned.slot)) return found !== planned.slot ? planned.slot : undefined;
  return found !== undefined ? 'own' : undefined;
}

/** Where an attribute sits, with one space before it. */
function attrRange(html: string, attr: { valueStart: number; valueEnd: number; quote: string }, name: string): { start: number; end: number } {
  const from = Math.max(0, attr.valueStart - name.length - 8);
  const at = from + html.slice(from, attr.valueStart).toLowerCase().lastIndexOf(name);
  return { start: /\s/.test(html[at - 1] ?? '') ? at - 1 : at, end: attr.valueEnd + (attr.quote !== '' ? 1 : 0) };
}

const writable = (a: Analysis, el: El): boolean => el.nameEnd >= a.span[0] && el.nameEnd <= a.span[1] && el.attrs.get('style')?.quote !== '';

/** The markup with the plan written in, and how many held-color texts it leaves hard to read. */
export function writePlan(a: Analysis, plan: Plan, options: WriteOptions): { html: string; unreadable: number } {
  const html = a.html;
  const { usesOf } = collectUses(a);
  const writableTokens = a.tokens.filter((token) => token.writable);
  const inherited = inheritedDecls(a);
  const textColors = new Map<El, { value: string; slot: string; pinned?: boolean }>();
  const textLooks = new Map<El, { look: TextValue; slot?: string }>();
  for (const el of a.els) {
    const was = a.shown.get(el)!;
    const use = textColorUse(a, el);
    const color =
      (use !== undefined ? plannedColor(plan, use) : undefined) ??
      (el.text > 0 && !isHidden(el) && !was.held && was.color !== undefined ? { value: was.color, slot: 'own', pinned: true } : undefined);
    if (color) textColors.set(el, color);
    const declaresType = (a.applied.get(el) ?? []).some((entry) => (TYPE_PROPS as readonly string[]).includes(entry.decl.prop));
    const tUse = el.text > 0 || declaresType ? typeUse(a, el) : undefined;
    const look = tUse !== undefined ? (plannedText(plan, tUse) ?? (el.text > 0 ? { look: lookOf(was.type) } : undefined)) : undefined;
    if (look) textLooks.set(el, look);
  }

  const values = new Map<Token, Map<string, number>>();
  const slots = new Map<Token, Map<string, number>>();
  const roles = new Map<Token, ColorUse['prop']>();
  const vote = (token: Token, prop: ColorUse['prop'], planned: { value: string; slot: string }): void => {
    tally(values, token, planned.value);
    tally(slots, token, planned.slot);
    roles.set(token, prop);
  };
  for (const token of writableTokens)
    for (const use of usesOf.get(token) ?? []) {
      const planned = plannedColor(plan, use);
      if (planned) vote(token, use.prop, planned);
    }
  for (const [el, color] of textColors) {
    const decl = inherited.get(el)?.get('color');
    const token = decl ? a.tokensOf.get(decl)?.[0]?.token : undefined;
    if (token?.writable) vote(token, 'text', color);
  }
  const newHex = new Map<Token, string>();
  for (const token of writableTokens) {
    const hex = winner(values.get(token)) ?? (token.effect ? effectColor(plan, options.style, token.hex) : undefined);
    if (hex !== undefined && splitHex(hex) !== undefined && hex !== token.hex) newHex.set(token, hex);
  }

  const typeVotes = new Map<Decl, Map<string, number>>();
  const familyAt = (family: PlanFamily, _at: number): string => options.stack(family);
  for (const [el, { look }] of textLooks)
    for (const prop of TYPE_PROPS) {
      const decl = inherited.get(el)?.get(prop);
      if (!decl || decl.start < 0 || decl.start < a.span[0] || decl.end > a.span[1]) continue;
      const next = rewriteType(prop, decl, a.shown.get(el)!.type, look, familyAt);
      if (next === undefined || (next !== decl.value && decl.quote === '' && /[\s"']/.test(next))) continue;
      tally(typeVotes, decl, next === decl.value ? next : escapeFor(next, decl.quote));
    }
  const newValues = new Map<Decl, string>();
  for (const [decl, per] of typeVotes) {
    const best = winner(per)!;
    if (best !== decl.value) newValues.set(decl, best);
  }

  const stated = new Map<El, Map<string, string>>();
  let unreadable = 0;
  walk(
    a,
    {
      value: (decl) => newValues.get(decl) ?? decl.value,
      hex: (token) => newHex.get(token) ?? token.hex,
      stated: (el) => {
        const map = stated.get(el);
        return map ? Object.fromEntries(map) : undefined;
      },
    },
    (el, now: Shown) => {
      const was = a.shown.get(el)!;
      if (was.held && was.color !== undefined && el.text > 1 && !isHidden(el) && contrast(was.color, now.inner) < Math.min(3, 0.75 * contrast(was.color, was.inner))) unreadable += 1;
      const color = textColors.get(el)?.value;
      const look = textLooks.get(el)?.look;
      const say = new Map<string, string>(color !== undefined && now.color !== color ? [['color', color]] : []);
      if (look !== undefined) {
        const spacing = effective(a.applied.get(el) ?? []).get('letter-spacing')?.decl;
        const spacingText = spacing === undefined ? undefined : (newValues.get(spacing) ?? spacing.value);
        const tracking = spacingText?.endsWith('em') ? Number.parseFloat(spacingText) * look.fontSize : now.type.letterSpacing;
        for (const [prop, value] of typeToState(look, now.type, was.type.lineHeight.kind === 'px', tracking, options.stack)) say.set(prop, value);
      }
      if (say.size === 0 || el.ghost || !writable(a, el)) return undefined;
      stated.set(el, say);
      return color !== undefined ? { color } : {};
    },
  );

  const edits: Edit[] = options.cut.map(([start, end]) => ({ start, end, text: '' }));
  for (const [token, hex] of newHex) edits.push({ start: token.start, end: token.end, text: writeLike(token.raw, hex) });
  for (const token of writableTokens) {
    if (token.sheet === undefined) continue;
    const slot = winner(slots.get(token));
    const name = slot !== undefined ? markName(options.after, roles.get(token)!, { value: newHex.get(token) ?? token.hex, slot }) : undefined;
    const comment = name !== undefined ? `/*@${name}*/` : '';
    if (comment !== html.slice(token.end, token.sheet.end)) edits.push({ start: token.end, end: token.sheet.end, text: comment });
  }
  for (const el of a.els) {
    if (el.ghost || isHidden(el) || !writable(a, el)) continue;
    const styleAttr = el.attrs.get('style');
    const decls = effective(a.applied.get(el) ?? []);
    const appended: string[] = [];
    for (const [prop, value] of stated.get(el) ?? []) {
      const inline = el.inline.filter((decl) => decl.prop === prop).pop();
      const located = inline !== undefined && inline.start >= 0 ? inline : undefined;
      const quoted = escapeFor(value, styleAttr?.quote ?? '"');
      const needsImportant = decls.get(prop)?.decl.important === true && located?.important !== true;
      if (located !== undefined && !needsImportant && !(a.tokensOf.get(located) ?? []).some(({ token }) => newHex.has(token) && token.start >= located.start)) newValues.set(located, quoted);
      else appended.push(`${prop}: ${quoted}${needsImportant ? ' !important' : ''}`);
    }
    const added = appended.join('; ');
    const marks = marksFor(a, el, plan, usesOf, options.after, textColors.get(el), textLooks.get(el), stated.get(el));
    const marksAttr = el.attrs.get(MARKS);
    let inserted = '';
    if (marksAttr === undefined) inserted = marks !== '' ? ` ${MARKS}="${marks}"` : '';
    else if (marks === '') edits.push({ ...attrRange(html, marksAttr, MARKS), text: '' });
    else if (marks !== marksAttr.value)
      edits.push(marksAttr.quote !== '' ? { start: marksAttr.valueStart, end: marksAttr.valueEnd, text: marks } : { ...attrRange(html, marksAttr, MARKS), text: ` ${MARKS}="${marks}"` });
    if (added !== '' && styleAttr !== undefined) {
      const existing = html.slice(styleAttr.valueStart, styleAttr.valueEnd);
      const tail = existing.trimEnd();
      const endsDone = tail.endsWith(';') && !/&[#\w]{1,8}$/.test(tail.slice(0, -1));
      edits.push({ start: styleAttr.valueEnd, end: styleAttr.valueEnd, text: (existing.trim() === '' ? '' : endsDone ? ' ' : '; ') + added });
    } else if (added !== '') inserted += ` style="${added}"`;
    if (inserted !== '') edits.push({ start: el.nameEnd, end: el.nameEnd, text: inserted });
  }
  for (const [decl, value] of newValues) edits.push({ start: decl.start, end: decl.end, text: value });
  edits.sort((x, y) => x.start - y.start || x.end - y.end);
  let out = '';
  let copied = 0;
  for (const edit of edits) {
    if (edit.start < copied) continue;
    out += html.slice(copied, edit.start) + edit.text;
    copied = edit.end;
  }
  return { html: out + html.slice(copied), unreadable };
}

/** A shadow's color when nothing votes for it: the plan's color for the reading's most used slot of that color. */
function effectColor(plan: Plan, style: ReadStyle, hex: string): string | undefined {
  const color = style.colors.filter((each) => solid(each.value) === solid(hex) && Object.hasOwn(plan.colors, each.id)).sort((x, y) => y.count - x.count)[0];
  return color !== undefined ? solid(plan.colors[color.id]!.to) + (splitHex(hex)?.alpha ?? '') : undefined;
}

function marksFor(
  a: Analysis,
  el: El,
  plan: Plan,
  usesOf: Map<Token, ColorUse[]>,
  after: LookRecord,
  textColor: { value: string; slot: string; pinned?: boolean } | undefined,
  textLook: { look: TextValue; slot?: string } | undefined,
  stated: Map<string, string> | undefined,
): string {
  const marks: string[] = [];
  for (const entry of a.applied.get(el) ?? []) {
    const decl = entry.decl;
    if (entry.rule !== undefined || decl.prop === 'color') continue;
    (a.tokensOf.get(decl) ?? []).forEach(({ token }, index) => {
      const use = token.start >= decl.start && token.end <= decl.end ? usesOf.get(token)?.[0] : undefined;
      const planned = use !== undefined ? plannedColor(plan, use) : undefined;
      const name = planned !== undefined ? markName(after, use!.prop, planned) : undefined;
      if (name !== undefined) marks.push(`${decl.prop}${index > 0 ? '.' + index : ''}:${name}`);
    });
  }
  const colorStated = stated?.has('color') === true || (textColor?.pinned !== true && el.inline.some((decl) => decl.prop === 'color'));
  const colorMark = textColor !== undefined && colorStated ? markName(after, 'text', textColor) : undefined;
  if (colorMark !== undefined) marks.push(`color:${colorMark}`);
  if (el.text > 0 && textLook?.slot !== undefined && textSlotFor(after, textLook.look) !== textLook.slot) marks.push(`type:${textLook.slot}`);
  return marks
    .filter((mark) => isSlotName(mark.slice(mark.indexOf(':') + 1)))
    .slice(0, MAX_MARKS)
    .join(' ');
}
