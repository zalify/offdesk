/**
 * SVG assets in other colors: `{ color }` fills in the file's `currentColor` (black in a picture otherwise), and
 * `{ swap: { 'rrggbb': color | 'none' } }` changes up to eight of the file's own colors. The result is still a
 * picture, never markup on the stage. The file is read as bytes, one character each, so its encoding is untouched.
 */

export const MOST_SWAPS = 8;

/** Three or six hex digits and nothing else. */
const HEX_DIGITS = /^(?:[0-9a-f]{3}){1,2}$/i;
/** A hex color in running text: three or six digits that no name character carries on. */
const HEX_IN_TEXT = /#((?:[0-9a-f]{3}){1,2})(?![\w-])/gi;
const OPENS_URL = /url\(\s*(?:["']|&(?:quot|apos|#3[49]|#x2[27]);)?$/i;
const OPENS_HREF = /href\s*=\s*["']?$/i;

/** A `#` right after these names an element or a character, never a color. */
const pointsElsewhere = (before: string): boolean => before.endsWith('&') || OPENS_URL.test(before) || OPENS_HREF.test(before);

/** `#rgb` or `#rrggbb` as `#rrggbb`, lower case. */
export function longHex(hex: string): string {
  const digits = hex.replace(/^#/, '').toLowerCase();
  return '#' + (digits.length === 3 ? [...digits].map((d) => d + d).join('') : digits);
}

/** Every `currentColor`, in any case, set to `css`. */
export function withCurrentColor(svg: string, css: string): string {
  const word = 'currentcolor';
  const lower = svg.toLowerCase();
  let out = '';
  let from = 0;
  for (let at = lower.indexOf(word); at >= 0; at = lower.indexOf(word, at + word.length)) {
    out += svg.slice(from, at) + css;
    from = at + word.length;
  }
  return out + svg.slice(from);
}

/** The file with its own colors swapped; `found` gets each one it met. */
export function withSwappedColors(svg: string, swap: ReadonlyMap<string, string>, found: Set<string>): string {
  return svg.replace(HEX_IN_TEXT, (whole: string, digits: string, at: number) => {
    const key = longHex(digits);
    const to = swap.get(key);
    if (to === undefined || pointsElsewhere(svg.slice(Math.max(0, at - 14), at))) return whole;
    found.add(key);
    return to;
  });
}

export interface ReadSwap {
  /** `#rrggbb` → the color it becomes; 'none' is that color at no alpha, valid wherever a paint goes and keeping a gradient's hue. */
  swap: Map<string, string>;
  /** Keys it could not take: not a hex, a color the stage cannot read, or past eight. */
  refused: string[];
}

/** A film's swap object, each value resolved by `color` (the stage's computed color, or '' for none). */
export function readSwap(given: Record<string, unknown>, color: (css: string) => string): ReadSwap {
  const swap = new Map<string, string>();
  const refused: string[] = [];
  for (const [key, value] of Object.entries(given)) {
    const digits = key.startsWith('#') ? key.slice(1) : key;
    const hex = HEX_DIGITS.test(digits);
    const long = hex ? longHex(digits) : '';
    let to = '';
    if (hex && swap.size < MOST_SWAPS) {
      const css = String(value);
      to = css === 'none' ? long + '00' : color(HEX_DIGITS.test(css) ? '#' + css : css);
    }
    if (to) swap.set(long, to);
    else refused.push(key);
  }
  return { swap, refused };
}

export const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/** Bytes to a string of one character per byte, and back: what base64 takes. */
export function bytesToText(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return text;
}
