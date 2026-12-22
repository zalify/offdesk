/**
 * Color arithmetic for the Theme tab: colors are lower-case `#rrggbb`, with
 * two more hex digits of alpha when not opaque.
 */

/** The color keywords the Theme tab reads, as name and `rrggbb`. */
const KEYWORDS = 'aqua 00ffff black 000000 blue 0000ff fuchsia ff00ff gold ffd700 gray 808080 green 008000 grey 808080 lime 00ff00 maroon 800000 navy 000080 olive 808000 orange ffa500 pink ffc0cb purple 800080 red ff0000 silver c0c0c0 teal 008080 white ffffff yellow ffff00';
const NAMED = new Map<string, string>();
for (let words = KEYWORDS.split(' '), i = 0; i < words.length; i += 2) NAMED.set(words[i]!, '#' + words[i + 1]!);

/** Color keywords read where a value names one. */
export const COLOR_NAMES: readonly string[] = [...NAMED.keys()];

const byte = (value: number): string => {
  const rounded = Math.round(value);
  return (rounded < 0 ? 0 : rounded > 255 ? 255 : rounded).toString(16).padStart(2, '0');
};

function channel(text: string, max: number): number | null {
  const value = Number.parseFloat(text);
  if (!Number.isFinite(value)) return null;
  return text.trim().endsWith('%') ? (value / 100) * max : value;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number): number => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number): number => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

/** A CSS color as `#rrggbb[aa]`; null for anything else. */
export function toHex(text: string): string | null {
  const value = text.trim().toLowerCase();
  const named = NAMED.get(value);
  if (named !== undefined) return named;
  const hex = /^#([0-9a-f]{3,8})$/.exec(value)?.[1];
  if (hex) {
    const full = hex.length === 3 || hex.length === 4 ? [...hex].map((c) => c + c).join('') : hex;
    if (full.length === 6) return '#' + full;
    if (full.length === 8) return '#' + (full.endsWith('ff') ? full.slice(0, 6) : full);
    return null;
  }
  const fn = /^(rgba?|hsla?)\(([^()]*)\)$/.exec(value);
  if (!fn) return null;
  const parts = fn[2]!.split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3 || parts.length > 4) return null;
  const alpha = parts[3] !== undefined ? channel(parts[3], 1) : 1;
  if (alpha === null) return null;
  let rgb: [number, number, number];
  if (fn[1]!.startsWith('rgb')) {
    const values = parts.slice(0, 3).map((part) => channel(part, 255));
    if (values.some((v) => v === null)) return null;
    rgb = values as [number, number, number];
  } else {
    const h = Number.parseFloat(parts[0]!);
    const s = channel(parts[1]!, 1);
    const l = channel(parts[2]!, 1);
    if (!Number.isFinite(h) || s === null || l === null) return null;
    rgb = hslToRgb(((h % 360) + 360) % 360, s, l);
  }
  const a = alpha >= 1 ? '' : byte(Math.max(0, alpha) * 255);
  return '#' + rgb.map(byte).join('') + a;
}

interface Hex {
  rgb: string;
  /** Two hex digits, or '' when opaque. */
  alpha: string;
}

export function splitHex(color: string): Hex | undefined {
  const text = color.trim().toLowerCase();
  if (text[0] !== '#' || (text.length !== 7 && text.length !== 9) || !/^[\da-f]+$/.test(text.slice(1))) return undefined;
  const alpha = text.slice(7);
  return { rgb: text.slice(0, 7), alpha: alpha === 'ff' ? '' : alpha };
}

/** The color without its alpha (anything else unchanged). */
export const solid = (color: string): string => splitHex(color)?.rgb ?? color;

/** The alpha digits of a color, '' when opaque. */
export const alphaOf = (color: string): string => splitHex(color)?.alpha ?? '';

export const hasAlpha = (color: string): boolean => alphaOf(color) !== '';

const channels = (color: string): [number, number, number] => [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16) / 255) as [number, number, number];

const linear = (c: number): number => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

export function luminance(color: string): number {
  const [r, g, b] = channels(color).map(linear) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio (alpha ignored). */
export function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

export const isDark = (color: string): boolean => luminance(color) < 0.18;

const TO_CONE: readonly (readonly [number, number, number])[] = [
  [0.4122214708, 0.5363325363, 0.0514459929],
  [0.2119034982, 0.6806995451, 0.1073969566],
  [0.0883024619, 0.2817188376, 0.6299787005],
];
const TO_LAB: readonly (readonly [number, number, number])[] = [
  [0.2104542553, 0.793617785, -0.0040720468],
  [1.9779984951, -2.428592205, 0.4505937099],
  [0.0259040371, 0.7827717662, -0.808675766],
];
const FROM_LAB: readonly (readonly [number, number])[] = [
  [0.3963377774, 0.2158037573],
  [-0.1055613458, -0.0638541728],
  [-0.0894841775, -1.291485548],
];
const FROM_CONE: readonly (readonly [number, number, number])[] = [
  [4.0767416621, -3.3077115913, 0.2309699292],
  [-1.2684380046, 2.6097574011, -0.3413193965],
  [-0.0041960863, -0.7034186147, 1.707614701],
];
const apply3 = (m: readonly (readonly [number, number, number])[], v: readonly number[]): [number, number, number] =>
  m.map(([a, b, c]) => a * v[0]! + b * v[1]! + c * v[2]!) as [number, number, number];

/** OKLab [L, a, b]. */
export function oklab(color: string): [number, number, number] {
  const cone = apply3(TO_CONE, channels(color).map(linear)).map(Math.cbrt);
  return apply3(TO_LAB, cone);
}

export const lightness = (color: string): number => oklab(color)[0];

export function chroma(color: string): number {
  const [, a, b] = oklab(color);
  return Math.hypot(a, b);
}

/** Hue angle in degrees, -180..180. */
export function hue(color: string): number {
  const [, a, b] = oklab(color);
  return (Math.atan2(b, a) * 180) / Math.PI;
}

/** OKLab distance, scaled by 100. */
export function labDistance(x: string, y: string): number {
  const [p, q] = [oklab(x), oklab(y)];
  return 100 * Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** `x` moved toward `y` by `t` (0..1), channel by channel. */
export function mix(x: string, y: string, t: number): string {
  const [p, q] = [channels(x), channels(y)];
  return '#' + [0, 1, 2].map((i) => Math.round((p[i]! * (1 - t) + q[i]! * t) * 255).toString(16).padStart(2, '0')).join('');
}

/** What a color with alpha shows over an opaque ground. */
export function over(color: string, ground: string): string {
  const hex = splitHex(color);
  return hex === undefined || hex.alpha === '' ? solid(color) : mix(ground, hex.rgb, Number.parseInt(hex.alpha, 16) / 255);
}

/** A color read as a hue rather than a gray; the bar lowers for light colors. */
export function isChromatic(color: string): boolean {
  const l = lightness(color);
  const bar = l < 0.35 ? 0.09 : l < 0.75 ? 0.055 : Math.max(0.03, 0.055 - ((l - 0.75) / 0.15) * 0.025);
  return chroma(color) >= bar;
}

export const isVivid = (color: string): boolean => chroma(color) >= 0.09;

export function hueGap(x: string, y: string): number {
  const d = Math.abs(hue(x) - hue(y)) % 360;
  return d > 180 ? 360 - d : d;
}

const BANDS: readonly (readonly [number, number])[] = [
  [10, 35],
  [55, 110],
  [120, 170],
];
const STATUS_BANDS: readonly (readonly [number, number])[] = [
  [10, 45],
  [45, 110],
  [120, 170],
];

/** Which of the red, yellow and green hue bands a color falls in, -1 for none. */
export function hueBand(color: string, status = false): number {
  const h = hue(color);
  return (status ? STATUS_BANDS : BANDS).findIndex(([low, high]) => h >= low && h <= high);
}

/** Light and nearly gray. */
export function isPale(color: string): boolean {
  const [l] = oklab(color);
  return l > 0.85 && chroma(color) < 0.06;
}

/** How many hues a list has, counting hues closer than 25° once. */
export function hueCount(colors: readonly string[]): number {
  const kept: string[] = [];
  for (const color of colors) if (kept.every((each) => hueGap(each, color) >= 25)) kept.push(color);
  return kept.length;
}

/** Two colors of one hue family. */
export function sameFamily(x: string, y: string | undefined): boolean {
  if (y === undefined) return false;
  const gap = hueGap(x, y);
  if (lightness(x) > 0.85) return gap < 45;
  return gap < 5 || (gap < 12 && hueBand(x) === hueBand(y));
}

const encode = (c: number): number => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/** Linear sRGB channels of an OKLab color. */
function labToLinear(l: number, a: number, b: number): [number, number, number] {
  const cone = FROM_LAB.map(([x, y]) => (l + x * a + y * b) ** 3);
  return apply3(FROM_CONE, cone);
}

/** Inside sRGB, allowing for rounding. */
const displayable = (rgb: readonly number[]): boolean => rgb.every((v) => v >= -5e-4 && v <= 1.0005);

/**
 * The color of `ref`'s hue at OKLab lightness `l` and chroma `c`, with the chroma lowered until it fits in sRGB.
 */
export function atTone(ref: string, l: number, c: number): string {
  const [, a, b] = oklab(ref);
  const own = Math.hypot(a, b);
  let k = c > 0 && own > 1e-4 ? Math.min(c, 0.5) : 0;
  for (;;) {
    const rgb = k === 0 ? labToLinear(l, 0, 0) : labToLinear(l, (k * a) / own, (k * b) / own);
    if (k === 0 || displayable(rgb)) return '#' + rgb.map((v) => byte(255 * encode(clamp01(v)))).join('');
    k = Math.max(0, k - 0.004);
  }
}

/** `color` moved toward white or black (away from the ground) in 2% steps until `measure` reaches `target`. */
export function nudge(color: string, ground: string, target: number, measure: (candidate: string) => number): string {
  const tone = isDark(ground) ? '#ffffff' : '#000000';
  for (let t = 0.02; t < 1; t += 0.02) {
    const candidate = mix(solid(color), tone, t);
    if (measure(candidate) >= target) return candidate;
  }
  return tone;
}

const RGB_LEAD = /^(rgba?\(\s*)(\d+)(\s*[, ]\s*)(\d+)(\s*[, ]\s*)(\d+)/i;

/**
 * `hex` written the way `old` was: an `rgb()` keeps its separators and whatever follows the blue channel when the
 * alpha agrees; a hex is short when the old one was short and the new one can be, upper-case when the old one was.
 */
export function writeLike(old: string, hex: string): string {
  const parts = splitHex(hex);
  if (!parts) return hex;
  const lead = RGB_LEAD.exec(old);
  if (lead && alphaOf(toHex(old) ?? '') === parts.alpha) {
    const values = [0, 1, 2].map((i) => String(Number.parseInt(parts.rgb.substr(1 + 2 * i, 2), 16)));
    return lead[1] + values[0] + lead[3] + values[1] + lead[5] + values[2] + old.slice(lead[0].length);
  }
  let out = parts.rgb + parts.alpha;
  const wasShort = old[0] === '#' && (old.length === 4 || old.length === 5) && /^[\da-f]+$/i.test(old.slice(1));
  const pairs = out.slice(1).match(/../g) ?? [];
  if (wasShort && pairs.every((pair) => pair[0] === pair[1])) out = '#' + pairs.map((pair) => pair[0]).join('');
  return /[A-F]/.test(old) && !/[a-f]/.test(old) ? out.toUpperCase() : out;
}
