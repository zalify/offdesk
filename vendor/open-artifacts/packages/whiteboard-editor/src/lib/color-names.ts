import { uiText } from '../i18n/locale.ts';
import { capitalizeFirstLetter, fillTone } from '@openartifactsai/whiteboard-core';

/**
 * Plain names for any color ("Light blue", "Dark gray"), for colors people
 * add themselves: buttons and screen readers say the name, not a hex code.
 * Colors are judged in OKLCH (lightness, chroma, hue), which follows how
 * people see them.
 */

type Name =
  | 'White' | 'Off-white' | 'Light gray' | 'Gray' | 'Dark gray' | 'Charcoal' | 'Black'
  | 'Light pink' | 'Pink' | 'Dark pink' | 'Red' | 'Dark red' | 'Beige' | 'Brown'
  | 'Light orange' | 'Orange' | 'Dark orange' | 'Light yellow' | 'Yellow' | 'Dark yellow'
  | 'Light green' | 'Green' | 'Dark green' | 'Light teal' | 'Teal' | 'Dark teal'
  | 'Light blue' | 'Blue' | 'Dark blue' | 'Light purple' | 'Purple' | 'Dark purple';

/** Colors with next to no hue, by lightness: the first whose floor the color reaches. */
const GRAYS: ReadonlyArray<readonly [floor: number, name: Name]> = [
  [0.99, 'White'], [0.9, 'Off-white'], [0.74, 'Light gray'], [0.58, 'Gray'], [0.4, 'Dark gray'], [0.24, 'Charcoal'], [0, 'Black'],
];

/** A stretch of hue (degrees, up to `upTo`): its light, plain and dark names, and the lightness below which it is dark. */
interface HueBand {
  upTo: number;
  light: Name;
  plain: Name;
  dark: Name;
  darkBelow: number;
  /** Orange and yellow turn brown or beige when dull. */
  earthy?: true;
}

const HUES: readonly HueBand[] = [
  { upTo: 12, light: 'Light pink', plain: 'Pink', dark: 'Dark pink', darkBelow: 0.45 },
  { upTo: 33, light: 'Light pink', plain: 'Red', dark: 'Dark red', darkBelow: 0.45 },
  { upTo: 78, light: 'Light orange', plain: 'Orange', dark: 'Dark orange', darkBelow: 0.63, earthy: true },
  { upTo: 100, light: 'Light yellow', plain: 'Yellow', dark: 'Dark yellow', darkBelow: 0.72, earthy: true },
  { upTo: 112, light: 'Light yellow', plain: 'Yellow', dark: 'Green', darkBelow: 0.7 },
  { upTo: 170, light: 'Light green', plain: 'Green', dark: 'Dark green', darkBelow: 0.45 },
  { upTo: 220, light: 'Light teal', plain: 'Teal', dark: 'Dark teal', darkBelow: 0.45 },
  { upTo: 282, light: 'Light blue', plain: 'Blue', dark: 'Dark blue', darkBelow: 0.45 },
  { upTo: 320, light: 'Light purple', plain: 'Purple', dark: 'Dark purple', darkBelow: 0.4 },
  { upTo: 332, light: 'Light pink', plain: 'Pink', dark: 'Purple', darkBelow: 0.55 },
  { upTo: 361, light: 'Light pink', plain: 'Pink', dark: 'Dark pink', darkBelow: 0.45 },
];

/** OKLCH of an sRGB color given as 0–255 channels. */
export function oklch(red: number, green: number, blue: number): { l: number; c: number; h: number } {
  const linear = (channel: number): number => {
    const v = channel / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = [linear(red), linear(green), linear(blue)];
  const lms = [
    Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b),
    Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b),
    Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b),
  ] as const;
  const l = 0.2104542553 * lms[0] + 0.793617785 * lms[1] - 0.0040720468 * lms[2];
  const a = 1.9779984951 * lms[0] - 2.428592205 * lms[1] + 0.4505937099 * lms[2];
  const bb = 0.0259040371 * lms[0] + 0.7827717662 * lms[1] - 0.808675766 * lms[2];
  return { l, c: Math.hypot(a, bb), h: ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360 };
}

/** How much chroma a color needs before it counts as having a hue: very light ones show it sooner (yellows aside), mid tones later. */
function chromaForHue(l: number, h: number): number {
  const yellowish = h >= 60 && h <= 112;
  if (l > 0.9 && !yellowish) return 0.012;
  if (l > 0.45 && l < 0.8) return 0.043;
  return 0.03;
}

function grayName(l: number): Name {
  for (const [floor, name] of GRAYS) if (l >= floor) return name;
  return 'Black';
}

/** The plain name of an OKLCH color. */
function nameOf({ l, c, h }: { l: number; c: number; h: number }): Name {
  if (l < 0.16 || c < chromaForHue(l, h)) return grayName(l);
  const band = HUES.find((each) => h < each.upTo) ?? HUES[HUES.length - 1]!;
  // Dull oranges and yellows read as brown (dark) or beige (light).
  if (band.earthy && (l < 0.83 ? c < 0.09 : l < 0.9 && h > 60 && c < 0.07)) return l < 0.63 ? 'Brown' : 'Beige';
  // Pale colors take the light name.
  if (l > 0.8 ? c < 0.13 : l > 0.75 && c < 0.08) return band.light;
  if (l < 0.5 && band.earthy) return 'Brown';
  return l >= band.darkBelow ? band.plain : band.dark;
}

/** The plain name of a `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa` color ("Light blue", "Blue 50%"); `undefined` for anything else or a clear one. */
export function colorName(hex: string): string | undefined {
  const text = hex.trim();
  const digits = text.slice(1);
  if (!text.startsWith('#') || ![3, 4, 6, 8].includes(digits.length) || !/^[\da-f]+$/i.test(digits)) return undefined;
  const full = digits.length <= 4 ? [...digits].map((digit) => digit + digit).join('') : digits;
  const [r, g, b, a = 255] = (full.match(/../g) ?? []).map((pair) => Number.parseInt(pair, 16));
  if (r === undefined || g === undefined || b === undefined || a === 0) return undefined;
  const name = uiText(nameOf(oklch(r, g, b)));
  const alpha = a / 255;
  return alpha < 0.995 ? `${name} ${Math.round(alpha * 100)}%` : name;
}

/** A fill's name as a menu shows it: the palette's name, else a plain name for the color. */
export function fillColorLabel(color: string): string {
  const tone = fillTone(color);
  return tone !== undefined ? uiText(capitalizeFirstLetter(tone)) : (colorName(color) ?? color.toUpperCase());
}
