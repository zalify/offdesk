/**
 * Perceptual color for the hand-drawn looks: hex colors in OKLCH
 * (lightness 0–1, chroma, hue in radians), nudged in lightness and
 * chroma, and the relative luminance used to tell dark paint from light.
 */

/** A color as OKLCH. */
export interface LookLch {
  lightness: number;
  chroma: number;
  hue: number;
}

type Row = readonly [number, number, number];
type Matrix3 = readonly [Row, Row, Row];

/** Linear sRGB → cone response (OKLab's first step). */
const LINEAR_TO_CONE: Matrix3 = [
  [0.4122214708, 0.5363325363, 0.0514459929],
  [0.2119034982, 0.6806995451, 0.1073969566],
  [0.0883024619, 0.2817188376, 0.6299787005],
];
/** Cube-rooted cone response → OKLab. */
const CONE_TO_LAB: Matrix3 = [
  [0.2104542553, 0.793617785, -0.0040720468],
  [1.9779984951, -2.428592205, 0.4505937099],
  [0.0259040371, 0.7827717662, -0.808675766],
];
/** OKLab → cube-rooted cone response. */
const LAB_TO_CONE: Matrix3 = [
  [1, 0.3963377774, 0.2158037573],
  [1, -0.1055613458, -0.0638541728],
  [1, -0.0894841775, -1.291485548],
];
/** Cone response → linear sRGB. */
const CONE_TO_LINEAR: Matrix3 = [
  [4.0767416621, -3.3077115913, 0.2309699292],
  [-1.2684380046, 2.6097574011, -0.3413193965],
  [-0.0041960863, -0.7034186147, 1.707614701],
];

function times(matrix: Matrix3, [a, b, c]: Row): Row {
  const row = (r: Row): number => r[0] * a + r[1] * b + r[2] * c;
  return [row(matrix[0]), row(matrix[1]), row(matrix[2])];
}

function each(row: Row, fn: (value: number) => number): Row {
  return [fn(row[0]), fn(row[1]), fn(row[2])];
}

const linearOf = (channel: number): number => (channel > 0.04045 ? ((channel + 0.055) / 1.055) ** 2.4 : channel / 12.92);
const gammaOf = (channel: number): number => (channel > 0.0031308 ? 1.055 * channel ** (1 / 2.4) - 0.055 : channel * 12.92);

/** The sRGB channels (0–1) of `#rrggbb`. */
function channelsOf(hex: string): Row {
  const value = parseInt(hex.slice(1, 7), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

function hexOf(channels: Row): string {
  const byte = (channel: number): string =>
    Math.round(Math.min(1, Math.max(0, channel)) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${byte(channels[0])}${byte(channels[1])}${byte(channels[2])}`;
}

const lchCache = new Map<string, LookLch>();

/** A `#rrggbb` color in OKLCH. */
export function hexToLch(hex: string): LookLch {
  const known = lchCache.get(hex);
  if (known !== undefined) return known;
  const cone = times(LINEAR_TO_CONE, each(channelsOf(hex), linearOf));
  const [lightness, a, b] = times(CONE_TO_LAB, each(cone, Math.cbrt));
  const lch = { lightness, chroma: Math.hypot(a, b), hue: Math.atan2(b, a) };
  if (lchCache.size > 600) lchCache.clear();
  lchCache.set(hex, lch);
  return lch;
}

/** An OKLCH color as `#rrggbb`, chroma pulled in until it fits in sRGB. */
export function lchToHex({ lightness, chroma, hue }: LookLch): string {
  let fitted = chroma;
  for (let attempt = 0; ; attempt++) {
    const lab: Row = [lightness, fitted * Math.cos(hue), fitted * Math.sin(hue)];
    const linear = times(CONE_TO_LINEAR, each(times(LAB_TO_CONE, lab), (value) => value ** 3));
    if (attempt >= 16 || linear.every((channel) => channel > -0.002 && channel < 1.002)) return hexOf(each(linear, (channel) => gammaOf(Math.max(0, channel))));
    fitted *= 0.88;
  }
}

/** A color with `lightness` added (0–1 scale) and its chroma scaled by `chroma`. */
export function shiftLch(hex: string, lightness = 0, chroma = 1): string {
  if (lightness === 0 && chroma === 1) return hex;
  const lch = hexToLch(hex);
  return lchToHex({ lightness: Math.min(1, Math.max(0, lch.lightness + lightness)), chroma: lch.chroma * chroma, hue: lch.hue });
}

/** A color lightened (less so the lighter it already is) or darkened, and its chroma scaled. */
export function tuneLookColor(hex: string, lightness = 0, chroma = 1): string {
  const room = lightness > 0 ? Math.min(1, (1 - hexToLch(hex).lightness) / 0.2) : 1;
  return shiftLch(hex, lightness * room, chroma);
}

/** WCAG relative luminance of `#rrggbb`. */
export function hexLuminance(hex: string): number {
  const [r, g, b] = each(channelsOf(hex), linearOf);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** True when two colors are close in OKLab (lightness and hue together). */
export function nearLookColors(a: string, b: string, distance: number): boolean {
  const [one, two] = [hexToLch(a), hexToLch(b)];
  return Math.hypot(one.lightness - two.lightness, one.chroma * Math.cos(one.hue) - two.chroma * Math.cos(two.hue), one.chroma * Math.sin(one.hue) - two.chroma * Math.sin(two.hue)) < distance;
}
