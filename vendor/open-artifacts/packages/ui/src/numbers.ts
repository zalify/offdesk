/**
 * Number text for {@link ScrubNumberField}: reading what was typed (a
 * number, a unit, simple arithmetic) and rounding to a step. No DOM.
 */
import { plainDigits } from './number-entry.ts';

/** A typed number and the unit typed after it, if any. */
export interface TypedNumber {
  value: number;
  /** The unit written after the number (`px`, `%`…), or undefined. */
  unit?: string;
}

/** Operators of typed arithmetic, every minus and plus sign and the times and divide signs included. */
const OPERATOR_SIGNS = '\\-\\u2212\\uff0d\\u2012\\u2013\\u2014\\ufe63+\\uff0b\\ufe62*/\\u00d7\\u00f7';
const ARITHMETIC = new RegExp(`[\\p{N}.,)]\\s*[${OPERATOR_SIGNS}]`, 'u');
/** More parts than this (numbers, signs, parentheses) is no arithmetic anyone types. */
const MOST_PARTS = 64;

/** True when typed text is arithmetic: a number (or a closing parenthesis) followed by an operator. */
export function looksLikeArithmetic(text: string): boolean {
  return ARITHMETIC.test(text);
}

/** Signs typed arithmetic reads as `-`, `+`, `*` and `/`. */
const PLAIN_SIGNS: Readonly<Record<string, string>> = {
  '\u2212': '-',
  '\uff0d': '-',
  '\u2012': '-',
  '\u2013': '-',
  '\u2014': '-',
  '\ufe63': '-',
  '\uff0b': '+',
  '\ufe62': '+',
  '\u00d7': '*',
  '\u00f7': '/',
};

/**
 * Typed text with its signs and digits made plain: digits of other scripts,
 * other decimal points, every minus and plus sign, and the times and divide
 * signs as `*` `/`; invisible format characters dropped.
 */
function plainArithmetic(text: string): string {
  return [...plainDigits(text)].map((ch) => PLAIN_SIGNS[ch] ?? ch).join('').replace(/\p{Cf}/gu, '');
}

/** How many parts typed text has: each number, and each other character but spaces. */
function partCount(text: string): number {
  let parts = 0;
  let inNumber = false;
  for (const ch of text) {
    const numeric = (ch >= '0' && ch <= '9') || ch === '.';
    if (numeric && !inNumber) parts++;
    else if (!numeric && ch.trim() !== '') parts++;
    inNumber = numeric;
  }
  return parts;
}

/** An arithmetic result without float noise: 12 significant digits, then 6 decimals if that is exact, else 3. */
function cleanResult(value: number): number {
  const kept = Number(value.toPrecision(12));
  return (Number(kept.toFixed(6)) === kept ? kept : Number(kept.toFixed(3))) + 0;
}

/**
 * Reads typed text: `12`, `12px`, `-4.5`, `.5`, or arithmetic with
 * `+ - * /` (or the times and divide signs) and parentheses (`10 + 4`,
 * `100/3`, `(8+2)*2px`). A unit may follow the whole expression or its
 * first number. A comma is a decimal point, or (`commas: 'refuse'`, for a
 * field that does not take one) makes the text no number. Null when the
 * text is not that.
 */
export function evaluateNumberInput(text: string, commas: 'decimal' | 'refuse' = 'decimal'): TypedNumber | null {
  const plain = plainArithmetic(text.trim());
  if (commas === 'refuse' && plain.includes(',')) return null;
  const source = plain.replace(/,/g, '.');
  if (!source) return null;
  if (partCount(source) > MOST_PARTS) return null;
  // Units: letters or % after a number; all of them must be the same.
  let unit: string | undefined;
  const bare = source.replace(/(\d|\.)\s*([a-z]+|%)/gi, (_match, digit: string, u: string) => {
    const lower = u.toLowerCase();
    if (unit !== undefined && unit !== lower) unit = '\u0000';
    else unit = lower;
    return digit;
  });
  if (unit === '\u0000') return null;
  if (!/^[\d.\s+\-*/()]+$/.test(bare)) return null;
  let at = 0;
  const peek = () => {
    while (bare[at] === ' ') at++;
    return bare[at];
  };
  const number = (): number | null => {
    const match = /^(?:\d+\.?\d*|\.\d+)/.exec(bare.slice(at));
    if (!match) return null;
    at += match[0].length;
    return Number(match[0]);
  };
  const factor = (): number | null => {
    const ch = peek();
    if (ch === '-' || ch === '+') {
      at++;
      const inner = factor();
      return inner === null ? null : ch === '-' ? -inner : inner;
    }
    if (ch === '(') {
      at++;
      const inner = sum();
      if (inner === null || peek() !== ')') return null;
      at++;
      return inner;
    }
    return number();
  };
  const product = (): number | null => {
    let left = factor();
    while (left !== null && (peek() === '*' || peek() === '/')) {
      const op = bare[at++];
      const right = factor();
      if (right === null) return null;
      left = op === '*' ? left * right : left / right;
    }
    return left;
  };
  const sum = (): number | null => {
    let left = product();
    while (left !== null && (peek() === '+' || peek() === '-')) {
      const op = bare[at++];
      const right = product();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };
  const raw = sum();
  if (raw === null || peek() !== undefined || !Number.isFinite(raw)) return null;
  const value = looksLikeArithmetic(bare) ? cleanResult(raw) : raw;
  return unit === undefined ? { value } : { value, unit };
}

/** Decimals needed to show multiples of `step` (0.25 → 2). */
export function stepDecimals(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return 0;
  const text = String(step);
  const exp = /e-(\d+)$/.exec(text);
  if (exp) return Number(exp[1]);
  const dot = text.indexOf('.');
  return dot < 0 ? 0 : text.length - dot - 1;
}

/** Rounds `value` to `decimals` places, without `-0`. */
export function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const out = Math.round(value * factor) / factor;
  return Object.is(out, -0) ? 0 : out;
}

/** Clamps into `[min, max]` (either bound optional). */
export function clampNumber(value: number, min?: number, max?: number): number {
  let out = value;
  if (min !== undefined && out < min) out = min;
  if (max !== undefined && out > max) out = max;
  return out;
}

/** The nearest multiple of `step` (no snapping for a step that is not a positive number). */
export function snapToStep(value: number, step: number): number {
  if (!Number.isFinite(step) || step <= 0) return value;
  return Math.round(value / step) * step;
}

/** Where stepping starts in an empty (or mixed) field: 0, kept inside `[min, max]`. */
export function stepStart(min?: number, max?: number): number {
  return clampNumber(0, min, max);
}

/** Formats a value for a number field: rounded, no trailing zeros. */
export function formatNumber(value: number, decimals: number): string {
  return String(roundTo(value, decimals));
}
