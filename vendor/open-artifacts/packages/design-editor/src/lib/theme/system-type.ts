/**
 * The type of a design system as the Theme tab uses it: its text styles,
 * read to px, and the ladder of display, heading, lead, eyebrow, body and
 * caption styles a look offers.
 */

import { uiText } from '../../i18n/locale.ts';
import type { FontFamily } from './analyze.ts';
import type { LookFamily, LookStyle, LookTypeStyle, TypeRole } from './look.ts';
import { TYPE_BODY, TYPE_CAPTION, TYPE_CODE, TYPE_EYEBROW, TYPE_LEAD } from './token-words.ts';

const MAX_GROUPS = 12;
const MAX_STYLES = 80;
const MAX_FAMILIES = 12;
const MAX_GROUP_NAME = 120;
const ID = /^[A-Za-z0-9][\w.-]{0,63}$/;

const round3 = (n: number): number => Math.round(n * 1e3) / 1e3;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

interface Length {
  n: number;
  unit: 'px' | 'rem' | 'em' | '%';
}

/** A length as tokens write it: a number (px) or `<n>px|rem|em|%`. */
function readLength(value: unknown): Length | undefined {
  if (typeof value === 'number') return Number.isFinite(value) && Math.abs(value) < 1e4 ? { n: round3(value), unit: 'px' } : undefined;
  if (typeof value !== 'string') return undefined;
  const text = value.trim().toLowerCase();
  if (text === '0') return { n: 0, unit: 'px' };
  const unit = (['px', 'rem', 'em', '%'] as const).find((each) => text.endsWith(each));
  if (unit === undefined) return undefined;
  const number = text.slice(0, -unit.length);
  return /^-?\d{1,4}(\.\d{1,6})?$/.test(number) ? { n: Number(number), unit } : undefined;
}

/** `rem` and `em` count 16px; anything else is taken as px. */
const toPx = (length: Length): number => (length.unit === 'rem' || length.unit === 'em' ? length.n * 16 : length.n);

/** A font stack that can go into a declaration as it is. */
function isSafeStack(stack: string): boolean {
  if (stack.length < 1 || stack.length > 200 || /[;{}<>()\\\r\n\f]/.test(stack) || stack.includes('/*') || stack.includes('*/')) return false;
  let quote: string | null = null;
  for (const char of stack) {
    if (quote === null) quote = char === '"' || char === "'" ? char : null;
    else if (char === quote) quote = null;
  }
  return quote === null;
}

/** The first face of a stack, and whether the stack falls back to sans, serif or mono. */
export function stackFamily(stack: string): LookFamily {
  let name = '';
  const lead = stack.replace(/^\s*/, '');
  const quote = lead[0];
  if (quote === '"' || quote === "'") {
    const end = lead.indexOf(quote, 1);
    if (end > 1 && end <= 81) name = lead.slice(1, end);
  } else {
    name = /^[^,'"]{1,80}/.exec(lead)?.[0] ?? '';
  }
  const last = (stack.split(',').pop() ?? '').trim().replace(/^["']|["']$/g, '').toLowerCase();
  const generic: FontFamily['generic'] = last.includes('mono') ? 'mono' : last === 'serif' || last.endsWith('ui-serif') ? 'serif' : 'sans';
  return { name: name.trim(), stack, generic };
}

/** Family stacks by key, at most twelve. */
function readStacks(families: unknown): Map<string, string> {
  const stacks = new Map<string, string>();
  for (const [key, stack] of isRecord(families) ? Object.entries(families) : []) {
    if (stacks.size === MAX_FAMILIES) break;
    if (typeof stack !== 'string') continue;
    const id = key.trim().toLowerCase();
    const text = stack.trim();
    if (ID.test(id) && isSafeStack(text)) stacks.set(id, text);
  }
  return stacks;
}

function readWeight(value: unknown): number {
  if (typeof value === 'number') return Number.isInteger(value) && value >= 1 && value <= 1000 ? value : 400;
  if (typeof value !== 'string') return 400;
  const text = value.trim();
  if (text === 'bold') return 700;
  const parts = text.split(/\s+/);
  const isWeight = (part: string): boolean => /^[1-9]\d{0,2}$/.test(part) || part === '1000';
  return parts.length <= 2 && parts.every(isWeight) ? Number(parts[0]) : 400;
}

function readLineHeight(value: unknown, size: number): number {
  const raw = typeof value === 'string' ? value.trim() : value;
  const ratio = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d(\.\d{1,6})?$/.test(raw) ? Number(raw) : undefined;
  if (ratio !== undefined && ratio > 0 && ratio < 10) return round3(ratio);
  if (typeof raw === 'string' && ratio !== undefined) return 1.4;
  const length = readLength(raw);
  if (length === undefined) return 1.4;
  return length.n >= 0 ? round3(toPx(length) / size) : 1.3;
}

function readTracking(value: unknown, size: number): number {
  const length = readLength(value);
  if (length === undefined) return 0;
  if (length.unit === 'em') return round3(length.n * size);
  if (length.unit === '%') return round3((length.n / 100) * size);
  return round3(length.unit === 'rem' ? length.n * 16 : length.n);
}

/** A system's text styles, by group, with sizes and spacing in px. */
export function readTypeStyles(data: unknown): LookTypeStyle[] {
  const type = isRecord(data) || Array.isArray(data) ? (data as Record<string, unknown>).type : undefined;
  if (typeof type !== 'object' || type === null) return [];
  const { families, groups } = type as Record<string, unknown>;
  const stacks = readStacks(families);
  const keyOf = (value: unknown): string => (typeof value === 'string' && stacks.has(value.trim().toLowerCase()) ? value.trim().toLowerCase() : '');
  const out: LookTypeStyle[] = [];
  const seen = new Set<string>();
  let read = 0;
  for (const group of Array.isArray(groups) ? groups : []) {
    if (read >= MAX_GROUPS) break;
    if (!isRecord(group)) continue;
    read++;
    const ownName = typeof group.name === 'string' ? [...group.name].slice(0, MAX_GROUP_NAME).join('') : '';
    const groupFamily = keyOf(group.family);
    for (const style of Array.isArray(group.styles) ? group.styles : []) {
      if (seen.size >= MAX_STYLES) break;
      if (!isRecord(style)) continue;
      const name = typeof style.name === 'string' ? style.name.trim().replace(/^\./, '') : '';
      const length = readLength(style.fontSize);
      if (!ID.test(name) || seen.has(name) || length === undefined) continue;
      seen.add(name);
      const fontSize = round3(toPx(length));
      if (fontSize <= 0) continue;
      const family = keyOf(style.family) || groupFamily;
      out.push({
        name,
        group: ownName || uiText('Type'),
        ...(ownName === '' ? { ownGroupWord: true } : {}),
        fontSize,
        lineHeight: readLineHeight(style.lineHeight, fontSize),
        fontWeight: readWeight(style.fontWeight),
        letterSpacing: readTracking(style.letterSpacing, fontSize),
        italic: style.fontStyle === 'italic',
        ...(family !== '' ? { family: stackFamily(stacks.get(family)!) } : {}),
      });
    }
  }
  return out;
}

/** The ladder a look offers, picked from a system's text styles for screens (`slide` prefers styles named for slides). */
export function typeLadder(all: readonly LookTypeStyle[], scale: 'screen' | 'slide' = 'screen'): Pick<LookStyle, 'styles' | 'headings' | 'ladder' | 'families'> {
  const styles = all.filter((style) => style.family?.generic !== 'mono' && !TYPE_CODE.test(style.name));
  const forSlides = styles.filter((style) => /slide|deck|present/i.test(`${style.name} ${style.group}`));
  const others = styles.filter((style) => !forSlides.includes(style));
  const pool = scale === 'screen' ? (others.length >= 3 ? others : styles) : forSlides.length >= 3 ? forSlides : styles;
  if (pool.length === 0) return { styles, headings: [], ladder: {}, families: {} };

  const nameHas = (style: LookTypeStyle, words: readonly string[]): boolean => words.some((word) => style.name.toLowerCase().includes(word));
  const regular = (style: LookTypeStyle): boolean => style.fontWeight < 600 && !nameHas(style, ['bold', 'strong', 'heavy']);
  const headingName = (style: LookTypeStyle): boolean => nameHas(style, ['display', 'title', 'head']) || /h[1-6]$/i.test(style.name);
  const named = (test: RegExp, also: (style: LookTypeStyle) => boolean = () => true): LookTypeStyle | undefined =>
    pool.find((style) => test.test(style.name.toLowerCase()) && also(style));
  const target = pool === forSlides ? 30 : 16;
  const body =
    named(TYPE_BODY, regular) ?? pool.filter(regular).sort((a, b) => Math.abs(a.fontSize - target) - Math.abs(b.fontSize - target))[0] ?? pool[pool.length - 1]!;

  const larger = pool.filter((style) => style.fontSize > body.fontSize && (!regular(style) || style.fontSize >= body.fontSize * 1.4 || headingName(style)));
  const bySize = new Map<number, LookTypeStyle>();
  for (const style of larger) if (style.group === larger[0]!.group && !bySize.has(style.fontSize)) bySize.set(style.fontSize, style);
  const headings = [...bySize.values()].sort((a, b) => b.fontSize - a.fontSize).slice(0, 4);

  const smaller = pool.filter((style) => style.fontSize < body.fontSize).sort((a, b) => b.fontSize - a.fontSize);
  const caption = named(TYPE_CAPTION, (style) => style.fontSize <= body.fontSize) ?? smaller.find(regular) ?? smaller[0] ?? body;
  const eyebrow =
    named(TYPE_EYEBROW) ?? pool.find((style) => style.fontSize === caption.fontSize && style.fontWeight > caption.fontWeight && style.group === caption.group) ?? caption;
  const lead = named(TYPE_LEAD, (style) => regular(style) && style.fontSize > body.fontSize) ?? body;
  const steps = headings.length > 0 ? headings : [body];
  const step = (i: number): LookTypeStyle => steps[Math.min(steps.length - 1, Math.floor((i * steps.length) / 4))]!;
  const ladder: Record<TypeRole, LookTypeStyle> = { display: step(0), h1: step(1), h2: step(2), h3: step(3), lead, eyebrow, body, caption };
  return {
    styles,
    headings,
    ladder,
    families: { ...(steps[0]!.family ? { heading: steps[0]!.family } : {}), ...(body.family ? { body: body.family } : {}) },
  };
}
