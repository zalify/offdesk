import { uiText } from '../i18n/locale.ts';
/**
 * A picture's adjustments (Brightness, Contrast, Saturation, Warmth, each
 * −100…100) read from and written to its CSS `filter`. Brightness, contrast
 * and saturation are `brightness()`, `contrast()` and `saturate()` at
 * 1 + value / 100; warmth is `sepia(value / 200)`, and cool (below 0) the same
 * sepia between two `invert(1)`s. An adjustment at 0 is left out. Other filter
 * functions stay as written, in place; new adjustments go before the first
 * `drop-shadow()`, so the shadow isn't tinted. A filter that can't be read
 * this way (variables, a value beyond what the sliders reach) can't be
 * adjusted here.
 */

export type Adjustment = 'brightness' | 'contrast' | 'saturation' | 'warmth';

export type Adjustments = Record<Adjustment, number>;

/** The adjustments in the order the sliders show them, with their names. */
export const ADJUSTMENTS: readonly (readonly [Adjustment, string])[] = [
  ['brightness', uiText('Brightness')],
  ['contrast', uiText('Contrast')],
  ['saturation', uiText('Saturation')],
  ['warmth', uiText('Warmth')],
];

export const NO_ADJUSTMENTS: Adjustments = { brightness: 0, contrast: 0, saturation: 0, warmth: 0 };

/** Why the sliders are off: the picture's filter is one they can't read. */
export const ADJUST_UNREADABLE = uiText('This image\u2019s adjustments can\u2019t be edited here.');
export const RESET_ADJUSTMENTS = uiText('Reset adjustments');

/** The CSS function of each adjustment (warmth is sepia). */
const FUNCTION: Record<Adjustment, string> = { brightness: 'brightness', contrast: 'contrast', saturation: 'saturate', warmth: 'sepia' };
/** The most sepia the Warmth slider writes (at ±100). */
const WARMTH_SEPIA = 0.5;

/** A filter as its parts: each adjustment's place, and the other functions as written. */
export interface ReadFilter {
  adjust: Adjustments;
  /** In order: an adjustment's name where it stands, or another function as written. */
  parts: (Adjustment | string)[];
}

/** Splits a filter into its functions (`name(args)`), or null when it has anything else. */
function functions(filter: string): string[] | null {
  const out: string[] = [];
  let i = 0;
  while (i < filter.length) {
    while (i < filter.length && filter[i]!.trim() === '') i++;
    if (i >= filter.length) break;
    const open = filter.indexOf('(', i);
    if (open <= i) return null;
    const name = filter.slice(i, open);
    for (const ch of name) if (!((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '-')) return null;
    let depth = 0;
    let end = open;
    for (; end < filter.length; end++) {
      if (filter[end] === '(') depth++;
      else if (filter[end] === ')' && --depth === 0) break;
    }
    if (end >= filter.length) return null;
    out.push(filter.slice(i, end + 1));
    i = end + 1;
  }
  return out;
}

/** A function's lone numeric argument (`1.2`, `120%` → 1.2), or null. */
function amount(part: string): number | null {
  const open = part.indexOf('(');
  const text = part.slice(open + 1, -1).trim();
  if (!text) return null;
  const percent = text.endsWith('%');
  const digits = percent ? text.slice(0, -1) : text;
  if (!/^\d*\.?\d+$/.test(digits)) return null;
  const value = Number(digits);
  return percent ? value / 100 : value;
}

const nameOf = (part: string): string => part.slice(0, part.indexOf('(')).toLowerCase();
const clamp = (value: number): number => Math.round(Math.min(100, Math.max(-100, value)));
const number = (value: number): string => String(Math.round(value * 1000) / 1000);

/** Reads a filter's adjustments; null when the filter can't be adjusted here. */
export function readAdjustments(filter: string | undefined): ReadFilter | null {
  const text = (filter ?? '').trim();
  const list = text === '' || text === 'none' ? [] : functions(text);
  if (list === null || list.some((part) => part.includes('var('))) return null;
  const adjust: Adjustments = { ...NO_ADJUSTMENTS };
  const parts: (Adjustment | string)[] = [];
  for (let i = 0; i < list.length; i++) {
    const part = list[i]!;
    const name = nameOf(part);
    // Cool: `invert(1) sepia(x) invert(1)`.
    const cool = name === 'invert' && amount(part) === 1 && nameOf(list[i + 1] ?? '') === 'sepia' && nameOf(list[i + 2] ?? '') === 'invert' && amount(list[i + 2]!) === 1;
    const kind = cool ? 'warmth' : (Object.keys(FUNCTION) as Adjustment[]).find((key) => FUNCTION[key] === name);
    const value = cool ? amount(list[i + 1]!) : amount(part);
    const reachable = value !== null && (kind === 'warmth' ? value <= WARMTH_SEPIA : value <= 2);
    if (!kind || parts.includes(kind) || !reachable) {
      parts.push(part);
      continue;
    }
    parts.push(kind);
    adjust[kind] = clamp(kind === 'warmth' ? ((cool ? -value : value) / WARMTH_SEPIA) * 100 : (value - 1) * 100);
    if (cool) i += 2;
  }
  return { adjust, parts };
}

/** The filter for these adjustments, keeping the other parts of `read`; undefined when nothing is left. */
export function writeAdjustments(adjust: Adjustments, read: ReadFilter): string | undefined {
  const missing = ADJUSTMENTS.map(([key]) => key).filter((key) => !read.parts.includes(key));
  const shadow = read.parts.findIndex((part) => part.toLowerCase().startsWith('drop-shadow('));
  const at = shadow < 0 ? read.parts.length : shadow;
  const ordered = [...read.parts.slice(0, at), ...missing, ...read.parts.slice(at)];
  const written = ordered
    .map((part) => {
      if (!(part in FUNCTION)) return part;
      const key = part as Adjustment;
      const value = adjust[key];
      if (value === 0) return '';
      if (key !== 'warmth') return `${FUNCTION[key]}(${number(1 + value / 100)})`;
      const sepia = `sepia(${number((Math.abs(value) / 100) * WARMTH_SEPIA)})`;
      return value > 0 ? sepia : `invert(1) ${sepia} invert(1)`;
    })
    .filter(Boolean);
  return written.length ? written.join(' ') : undefined;
}

/** Whether any adjustment is away from 0. */
export const isAdjusted = (adjust: Adjustments): boolean => ADJUSTMENTS.some(([key]) => adjust[key] !== 0);
