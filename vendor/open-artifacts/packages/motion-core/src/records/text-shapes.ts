/** Small checks on how values in the records are written: plain digits, short decimals, base-36 keys, hex colours. */

const isDigit = (char: string): boolean => char >= '0' && char <= '9';

/** `least` to `most` digits and nothing else. */
export const isDigits = (text: string, least: number, most: number): boolean => text.length >= least && text.length <= most && [...text].every(isDigit);

/** A number with up to `whole` digits before an optional point and up to `fraction` after it, and a minus when `signed`. */
export function isShortDecimal(text: string, whole: number, fraction: number, signed: boolean): boolean {
  const unsigned = signed && text.startsWith('-') ? text.slice(1) : text;
  const [before, after, extra] = unsigned.split('.');
  if (before === undefined || extra !== undefined || !isDigits(before, 1, whole)) return false;
  return after === undefined || isDigits(after, 1, fraction);
}

/** One to `most` lowercase letters and digits, as a number in base 36 is written. */
export const isBase36 = (text: string, most: number): boolean =>
  text.length >= 1 && text.length <= most && [...text].every((char) => isDigit(char) || (char >= 'a' && char <= 'z'));

/** `#` and six lowercase hex digits. */
export const isLowerHexColor = (text: string): boolean => text.length === 7 && text.startsWith('#') && [...text.slice(1)].every((char) => '0123456789abcdef'.includes(char));
