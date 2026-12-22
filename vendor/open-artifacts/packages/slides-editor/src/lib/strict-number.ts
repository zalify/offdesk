/**
 * Text typed into a number field that takes numbers only, in its own unit:
 * anything else (`3em`, `10pt`, `abc`) changes nothing, and the field says so.
 */

import { evaluateNumberInput } from '@openartifactsai/ui/numbers';
import { plainDigits, readTypedNumber } from '@openartifactsai/ui/number-entry';

/** Keep expressions, unit suffixes and localized input intact until Enter, stepping, or blur. */
const EXTRA = /[\p{L}\s%\uff05\u00b0+\u00d7\u00f7*/()\uff0b\uff0a\uff0f\uff08\uff09\u0660-\u0669\u06f0-\u06f9\uff10-\uff19\u066b]/u;

export function hasForeignText(text: string): boolean {
  return EXTRA.test(text) || /[\d.)]\s*[-\u2212\uff0d]/.test(text);
}

export function isForeignKey(key: string): boolean {
  return [...key].length === 1 && EXTRA.test(key);
}

/**
 * The number part of `text`: the text without a trailing `unit` (any case,
 * a space before it allowed). Null when what is left is no number.
 */
export function strictNumberText(text: string, unit: string | undefined, decimal = '.'): string | null {
  if (text.length > 512) return null;
  let body = plainDigits(text.normalize('NFKC')).trim();
  if (unit) {
    const end = body.length - unit.length;
    if (end > 0 && body.slice(end).toLowerCase() === unit.toLowerCase()) body = body.slice(0, end).trimEnd();
  }
  if (readTypedNumber(body, decimal) !== null) return body;
  // No units in the operands. The suffix above describes the whole result.
  if (/[\p{L}%]/u.test(body)) return null;
  const result = evaluateNumberInput(body, decimal === ',' ? 'decimal' : 'refuse');
  if (!result || result.unit !== undefined) return null;
  const digits = String(result.value);
  return decimal === ',' ? digits.replace('.', ',') : digits;
}
