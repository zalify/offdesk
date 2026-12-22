/**
 * The rules behind the multi-line text field: which way typed text runs on a
 * right-to-left page, and how tall a field that grows with its text is.
 */

/** Letters of the scripts written right to left (Hebrew through Arabic, their presentation forms and the RTL planes). */
const RTL_RANGES: readonly (readonly [number, number])[] = [
  [0x0590, 0x08ff],
  [0xfb1d, 0xfdff],
  [0xfe70, 0xfefc],
  [0x10800, 0x10fff],
  [0x1e800, 0x1efff],
];

const LEFT_TO_RIGHT_MARK = 0x200e;
const RIGHT_TO_LEFT_MARK = 0x200f;
const ARABIC_LETTER_MARK = 0x061c;

function isRtlLetter(code: number): boolean {
  return RTL_RANGES.some(([from, to]) => code >= from && code <= to);
}

/**
 * The direction typed text takes on a right-to-left page: that of its first
 * letter, or of a direction mark (LRM, RLM, ALM) met before any letter.
 * `undefined` while there is none, so the page's own direction holds.
 */
export function typedDirection(text: string): 'rtl' | 'ltr' | undefined {
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if (code === RIGHT_TO_LEFT_MARK || code === ARABIC_LETTER_MARK) return 'rtl';
    if (code === LEFT_TO_RIGHT_MARK) return 'ltr';
    if (/\p{L}/u.test(char)) return isRtlLetter(code) ? 'rtl' : 'ltr';
  }
  return undefined;
}

/** A field's measures, px, as the browser reports them. */
export interface TextAreaMeasure {
  /** The text's full height with the field's padding (`scrollHeight` with the height set to `auto`). */
  scrollHeight: number;
  lineHeight: number;
  /** Top plus bottom padding. */
  padding: number;
  /** Top plus bottom border. */
  border: number;
  /** `box-sizing: border-box`: the height counts padding and border. */
  borderBox: boolean;
  /** The field's `max-height` (Infinity when none). */
  maxHeight: number;
}

/** How tall a growing field is, and whether its text scrolls. */
export interface TextAreaFit {
  /** The CSS height, px. */
  height: number;
  /** The text is taller than the field may grow: let it scroll. */
  scrolls: boolean;
}

/**
 * The height of a field that grows with its text: never less than `rows`
 * lines, never more than its `max-height`.
 */
export function textAreaFit(measure: TextAreaMeasure, rows: number): TextAreaFit {
  const frame = measure.borderBox ? measure.border : 0;
  const floor = Math.max(1, rows) * measure.lineHeight + (measure.borderBox ? measure.padding + measure.border : 0);
  const wanted = Math.max(floor, measure.scrollHeight - (measure.borderBox ? 0 : measure.padding) + frame);
  const height = Math.min(wanted, measure.maxHeight);
  return { height, scrolls: wanted > measure.maxHeight };
}

/** A computed `line-height` in px; `normal` counts as 1.2 × the font size. */
export function lineHeightPx(lineHeight: string, fontSize: string): number {
  const value = Number.parseFloat(lineHeight);
  return Number.isFinite(value) ? value : 1.2 * (Number.parseFloat(fontSize) || 16);
}
