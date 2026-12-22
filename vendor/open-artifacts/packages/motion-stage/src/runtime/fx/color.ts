/** Colors as [r, g, b] or [r, g, b, a], each 0..1, gamma-encoded sRGB. */
export type Rgb = readonly [number, number, number];
export type Rgba = readonly [number, number, number, number];

const unit = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

const HEX = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`; null for anything else. */
export function parseHex(text: string): Rgba | null {
  const found = HEX.exec(text.trim());
  if (!found) return null;
  let digits = found[1] ?? '';
  if (digits.length <= 4) digits = digits.replace(/./g, (d) => d + d);
  const byte = (at: number): number => parseInt(digits.slice(at, at + 2), 16) / 255;
  return [byte(0), byte(2), byte(4), digits.length === 8 ? byte(6) : 1];
}

const twoDigits = (v: number): string => Math.round(unit(v) * 255).toString(16).padStart(2, '0');

/** `#rrggbb`, alpha dropped. */
export const toHex = (c: Rgb | Rgba): string => '#' + twoDigits(c[0]) + twoDigits(c[1]) + twoDigits(c[2]);

/** `#rrggbb`, or `#rrggbbaa` when the color is see-through. */
export const toHexAlpha = (c: Rgba): string => toHex(c) + (c[3] < 1 ? twoDigits(c[3]) : '');

/** `rgb(…)` / `rgba(…)` with numbers 0..255 (or percentages) and an optional alpha; null for any other form. */
export function parseRgbFunction(text: string): Rgba | null {
  const found = /^rgba?\(\s*([^)]*)\)$/i.exec(text.trim());
  if (!found) return null;
  const parts = (found[1] ?? '').split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3 || parts.length > 4) return null;
  const channel = (part: string, max: number): number => (part.endsWith('%') ? parseFloat(part) / 100 : parseFloat(part) / max);
  const values = parts.map((part, i) => channel(part, i < 3 ? 255 : 1));
  if (!values.every(Number.isFinite)) return null;
  return [unit(values[0] ?? 0), unit(values[1] ?? 0), unit(values[2] ?? 0), parts.length === 4 ? unit(values[3] ?? 1) : 1];
}

const toLinear = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

type Matrix = readonly [Rgb, Rgb, Rgb];
const times = (m: Matrix, v: Rgb): Rgb => {
  const row = (r: Rgb): number => r[0] * v[0] + r[1] * v[1] + r[2] * v[2];
  return [row(m[0]), row(m[1]), row(m[2])];
};

// The OKLab transform (Björn Ottosson, 2020): linear sRGB to cone response, then cone response to Lab.
const RGB_TO_LMS: Matrix = [
  [0.4122214708, 0.5363325363, 0.0514459929],
  [0.2119034982, 0.6806995451, 0.1073969566],
  [0.0883024619, 0.2817188376, 0.6299787005],
];
const LMS_TO_LAB: Matrix = [
  [0.2104542553, 0.793617785, -0.0040720468],
  [1.9779984951, -2.428592205, 0.4505937099],
  [0.0259040371, 0.7827717662, -0.808675766],
];
const LAB_TO_LMS: Matrix = [
  [1, 0.3963377774, 0.2158037573],
  [1, -0.1055613458, -0.0638541728],
  [1, -0.0894841775, -1.291485548],
];
const LMS_TO_RGB: Matrix = [
  [4.0767416621, -3.3077115913, 0.2309699292],
  [-1.2684380046, 2.6097574011, -0.3413193965],
  [-0.0041960863, -0.7034186147, 1.707614701],
];

export function toOklab(c: Rgb): Rgb {
  const lms = times(RGB_TO_LMS, [toLinear(c[0]), toLinear(c[1]), toLinear(c[2])]);
  return times(LMS_TO_LAB, [Math.cbrt(lms[0]), Math.cbrt(lms[1]), Math.cbrt(lms[2])]);
}

export function fromOklab(lab: Rgb): Rgb {
  const cone = times(LAB_TO_LMS, lab);
  const linear = times(LMS_TO_RGB, [cone[0] ** 3, cone[1] ** 3, cone[2] ** 3]);
  return [unit(toGamma(Math.max(0, linear[0]))), unit(toGamma(Math.max(0, linear[1]))), unit(toGamma(Math.max(0, linear[2])))];
}

/** `k` of the way from a to b (0 gives a, 1 gives b), blended in OKLab so the middle keeps its brightness. */
export function mixRgb(a: Rgb, b: Rgb, k: number): Rgb {
  if (k === 0) return a;
  if (k === 1) return b;
  const from = toOklab(a);
  const to = toOklab(b);
  return fromOklab([from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k, from[2] + (to[2] - from[2]) * k]);
}

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [1, 1, 1];

/** −1 is black, 0 the color itself, 1 white. */
export const shadeRgb = (c: Rgb, k: number): Rgb => mixRgb(c, k < 0 ? BLACK : WHITE, Math.min(1, Math.abs(k)));

/** A canvas fill style for the color at alpha `a`. */
export const rgbaText = (c: Rgb, a: number): string =>
  'rgba(' + Math.round(unit(c[0]) * 255) + ',' + Math.round(unit(c[1]) * 255) + ',' + Math.round(unit(c[2]) * 255) + ',' + (Number.isFinite(a) ? unit(a) : 1) + ')';
