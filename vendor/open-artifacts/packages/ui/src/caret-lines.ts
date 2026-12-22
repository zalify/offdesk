/** Measuring a textarea's last visual row and its direction for horizontal caret movement. */

export const rightLetter = /[\u0590-\u05ff\u061c\u0620-\u064a\u066e-\u08ff\u200f\ufb1d-\ufefc]/;
const westernDigit = /[0-9\u06f0-\u06f9]/;
const easternDigit = /[\u0600-\u0605\u0660-\u0669\u066b\u066c\u06dd]/;
const currencyOrPercent = /[\p{Sc}%#\u00b0\u00b1\u0609\u060a\u066a\u2030-\u2034]/u;
const numericGap = /[.:/,\u00a0\u060c\u202f\u2044]/;
const isLetter = /\p{L}/u;
const wordEnd = /[\p{Letter}\p{Number}]$/u;
const arabic = /[\u0600-\u07bf\u0860-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/;
const rightScript = /[\u0590-\u05ff\u07c0-\u085f\ufb1d-\ufb4f\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;

/**
 * One symbol per code point while resolving the weak and neutral types.
 * L/R are strong, A is an Arabic letter, E and N distinguish European and
 * Arabic numbers. P is a numeric separator, S a sign and T a terminator.
 */
function kind(char: string): string {
  if (westernDigit.test(char)) return 'E';
  if (easternDigit.test(char)) return 'N';
  if (currencyOrPercent.test(char)) return 'T';
  if (numericGap.test(char)) return 'P';
  if (char === '+' || char === '-' || char === '\u2212') return 'S';
  const letter = isLetter.test(char);
  if (arabic.test(char)) return letter || char === '\u061c' ? 'A' : '.';
  if (rightScript.test(char) || char === '\u200f') return letter || char === '\u200f' ? 'R' : '.';
  if (letter || char === '\u200e') return 'L';
  return /\p{M}/u.test(char) ? 'M' : '.';
}

/** Resolve levels 0–2, enough to tell when the row ends in a leftward run of numbers or Latin text. */
export function caretLevels(text: string, rightToLeft: boolean): number[] {
  const start = rightToLeft ? 'R' : 'L';
  const sequence: string[] = [];
  let preceding = start;
  for (const char of text) {
    const raw = kind(char);
    let token = raw === 'M' ? (sequence.at(-1) ?? start) : raw;
    if (token === 'L' || token === 'R' || token === 'A') preceding = token;
    if (token === 'E' && preceding === 'A') token = 'N';
    sequence.push(token === 'A' ? 'R' : token);
  }
  // Join signs, prices and punctuation to the numbers on either side.
  const units = sequence.join('')
    .replace(/(?<=E)[SP](?=E)/g, 'E')
    .replace(/(?<=N)P(?=N)/g, 'N')
    .replace(/T+/g, (token: string, index: number, line: string) =>
      line[index - 1] === 'E' || line[index + token.length] === 'E' ? 'E'.repeat(token.length) : '.'.repeat(token.length));
  const levels: number[] = [];
  const base = rightToLeft ? 1 : 0;
  const left = rightToLeft ? 2 : 0;
  // A neutral span between runs with different directions follows the paragraph.
  let previousRight = rightToLeft;
  let afterRightLetter = rightToLeft;
  let gap = 0;
  const flush = (nextRight: boolean) => {
    const level = nextRight !== previousRight ? base : nextRight ? 1 : left;
    while (gap > 0) {
      levels.push(level);
      gap--;
    }
    previousRight = nextRight;
  };
  for (const unit of units) {
    if (unit === 'S' || unit === 'P' || unit === '.') {
      gap++;
      continue;
    }
    if (unit === 'R' || unit === 'L') afterRightLetter = unit === 'R';
    const asLetter = unit === 'L' || (unit === 'E' && !afterRightLetter);
    flush(!asLetter);
    levels.push(asLetter ? left : unit === 'R' ? 1 : 2);
  }
  flush(rightToLeft);
  return levels;
}

/** A hyphen can end a row except when it introduces a number. */
export function linePieces(word: string): string[] {
  const pieces: string[] = [];
  let position = 0;
  for (const found of word.matchAll(/-(?=.)/gs)) {
    const i = found.index;
    const after = word.charAt(i + 1);
    const code = /[a-z0-9]/i.test(word.charAt(i - 1)) && /[0-9]/.test(after);
    if (!code && /\p{Nd}/u.test(after)) continue;
    pieces.push(word.slice(position, i + 1));
    position = i + 1;
  }
  pieces.push(word.slice(position));
  return pieces;
}

interface RowMetrics {
  width: number;
  tab: number;
  measure: (token: string) => number;
  /** The text indent of the row the text starts on. */
  indent?: number;
}

/**
 * Return the suffix after the last wrap. Keep spaces at a line end from forcing another wrap; a piece wider than a whole
 * row breaks between its characters.
 */
export function finalRow(text: string, { width, tab, measure, indent = 0 }: RowMetrics): string {
  const space = measure(' ');
  let advance = indent;
  let row = 0;
  for (const part of text.matchAll(/[ \t]|[^ \t]+/g)) {
    const token = part[0];
    if (token === ' ') {
      advance += space;
    } else if (token === '\t') {
      const next = (Math.floor(advance / tab) + 1) * tab;
      advance = next - advance < space / 2 ? next + tab : next;
    } else {
      let from = part.index;
      for (const piece of linePieces(token)) {
        const end = from + piece.length;
        const size = measure(piece);
        advance += size;
        if (advance > width && from > row) {
          row = from;
          advance = size;
        }
        while (advance > width) {
          const lead = row === 0 ? indent : 0;
          const chars = Array.from(text.slice(row, end));
          if (chars.length < 2) break;
          let fit = 1;
          while (fit + 1 < chars.length && lead + measure(chars.slice(0, fit + 1).join('')) <= width) fit++;
          row += chars.slice(0, fit).join('').length;
          advance = measure(text.slice(row, end));
        }
        from = end;
      }
    }
  }
  return text.substring(row);
}

/** How far the page is zoomed (device pixels per CSS pixel over the screen's own ratio, a touch pinch aside). */
export interface PageScale {
  zoom: number;
  devicePixels: number;
}

export function pageScale(view: Window | null | undefined): PageScale {
  const none: PageScale = { zoom: 1, devicePixels: 1 };
  // The screen's own ratio is the whole number the resolution query matches; what devicePixelRatio has beyond it is zoom.
  const screen = view && [1, 2, 3].find((whole) => view.matchMedia?.(`(resolution: ${whole}dppx)`).matches);
  if (!view || !screen || view.devicePixelRatio === screen) return none;
  // A pinch on a touch screen leaves the layout alone; elsewhere the visual viewport's scale is no page zoom.
  const pinch = (view.navigator?.maxTouchPoints ?? 0) > 0 ? 1 : view.visualViewport?.scale || 1;
  const zoom = view.devicePixelRatio / screen / pinch;
  return Number.isFinite(zoom) && zoom > 0 ? { zoom, devicePixels: zoom * screen } : none;
}

const pixels = (value: string): number => Number.parseFloat(value) || 0;

/**
 * The widths a textarea's rows may wrap at: one per likely scrollbar width. Zoomed, borders snap to device pixels and
 * the scrollbar is the one that makes `clientWidth` come out right.
 */
export function wrapWidths(field: Pick<HTMLTextAreaElement, 'clientWidth' | 'offsetWidth'>, css: Pick<CSSStyleDeclaration, 'width' | 'boxSizing' | 'paddingLeft' | 'paddingRight' | 'borderLeftWidth' | 'borderRightWidth'>, { zoom, devicePixels }: PageScale): number[] {
  const padding = pixels(css.paddingLeft) + pixels(css.paddingRight);
  const width = Number.parseFloat(css.width);
  if (!Number.isFinite(width)) return [field.clientWidth - padding];
  if (css.boxSizing !== 'border-box') return [width];
  const snap = (value: string): number => {
    const size = pixels(value);
    return zoom === 1 ? size : Math.max(Math.floor(size * devicePixels + 0.001), Math.sign(size)) / devicePixels;
  };
  const border = snap(css.borderLeftWidth) + snap(css.borderRightWidth);
  const left = width - border - field.clientWidth;
  if (zoom === 1) {
    const gutters = new Set([left > 1 ? Math.round(left) : 0, Math.max(0, field.offsetWidth - field.clientWidth - Math.round(border))]);
    return [...gutters].map((gutter) => width - border - padding - gutter);
  }
  const outer = (width - border) * zoom;
  const fits = (gutter: number): boolean => Math.round(Math.round(outer - gutter + 0.004) / zoom) === field.clientWidth;
  const guess = Math.round(outer - field.clientWidth * zoom);
  const found = fits(0) ? [0] : [guess, guess - 1, guess + 1].filter((gutter) => gutter >= 2 && fits(gutter));
  return (found.length ? found : [left > 1 ? guess : 0]).map((gutter) => width - border - padding - gutter / zoom);
}

/**
 * The last visual row of `line` in a textarea, once per width it may wrap at, measured at the page zoom. `first` says
 * the line starts the field, so the text indent applies to it.
 */
export function measuredRows(line: string, field: HTMLTextAreaElement, css: CSSStyleDeclaration, first = false): string[] | undefined {
  if (css.letterSpacing !== 'normal') return;
  const pen = field.ownerDocument.createElement('canvas').getContext('2d');
  if (!pen) return;
  const scale = pageScale(field.ownerDocument.defaultView);
  const fontSize = scale.zoom === 1 ? css.fontSize : `${pixels(css.fontSize) * scale.zoom}px`;
  pen.font = [css.fontWeight, fontSize, css.fontFamily].join(' ');
  const measure = (word: string) => pen.measureText(word).width / scale.zoom;
  const spacing = measure(' ');
  const tab = (pixels(css.tabSize) * (/[a-z%]/i.test(css.tabSize) ? 1 : spacing)) || 8 * spacing;
  const indent = first ? pixels(css.textIndent) : 0;
  return wrapWidths(field, css, scale).map((width) => finalRow(line, { width, tab, measure, indent }));
}

function numberOnly(text: string): boolean {
  let previousWasDigit = false;
  for (const unit of text) {
    const digit = easternDigit.test(unit) || westernDigit.test(unit);
    if (!digit && !(previousWasDigit && numericGap.test(unit))) return false;
    previousWasDigit = digit;
  }
  return previousWasDigit;
}

function endsInUnit(text: string): boolean {
  const chars = Array.from(text.slice(-8));
  let i = chars.length - 1;
  while (i > 0 && currencyOrPercent.test(chars[i]!)) --i;
  return i < chars.length - 1 && chars.length - 1 - i <= 6 && /\p{N}/u.test(chars[i] ?? '');
}

function oneCodeUnit(text: string): boolean {
  if (typeof Intl.Segmenter !== 'function') return false;
  const tail = text.slice(-16);
  const chunks = new Intl.Segmenter().segment(tail);
  return chunks.containing(tail.length - 1)?.segment.length === 1;
}

export interface LineEnd {
  value: string;
  caret: number;
  plaintext?: boolean;
  /** The line's last visual row, or one per width the field may wrap at; `first` when the line starts the field. */
  row?: (line: string, first: boolean) => string | readonly string[] | undefined;
  wraps?: (line: string) => boolean;
}

/** A visual boundary where Safari needs the final character selected before taking a step. */
export function numericBoundary({ value, caret, plaintext, row, wraps }: LineEnd, byWord: boolean): number | undefined {
  let at = caret;
  if (byWord) {
    while (at > 0) {
      const tail = value.substring(Math.max(0, at - 8), at);
      if (wordEnd.test(tail) || endsInUnit(tail)) break;
      at--;
    }
  }
  if ((at !== value.length && value[at] !== '\n') || !rightLetter.test(value)) return;
  const start = value.lastIndexOf('\n', at - 1) + 1;
  const line = value.slice(start, at);
  const direction = line.match(/[\p{L}\u200e\u200f\u061c]/u)?.[0] ?? '';
  const rtl = !!plaintext && rightLetter.test(direction);
  const final = line.slice(-1);
  const numeric = /\p{Nd}$/u.test(line) || currencyOrPercent.test(final) || easternDigit.test(final);
  if (!numeric && !(rtl && /\p{L}$/u.test(line) && !rightLetter.test(final))) return;
  const word = line.substring(line.lastIndexOf(' ') + 1);
  const measured = row?.(line, start === 0);
  const rows = typeof measured === 'string' ? [measured] : measured ?? (word === line || wraps?.(line) ? [word] : []);
  // Any width the field may wrap at that leaves the number at the row's end counts.
  return rows.some((visible) => {
    if (!visible) return false;
    if (numberOnly(word) && word.endsWith(visible)) return true;
    if (at === value.length || !oneCodeUnit(line)) return false;
    const last = Array.from(visible).length;
    return caretLevels(line, rtl).slice(-last).every(level => level === 2);
  }) ? at : undefined;
}
