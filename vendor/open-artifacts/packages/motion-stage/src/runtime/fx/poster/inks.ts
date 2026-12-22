/** The poster's inks: their names, their misregistration and screen angles, and how they read on each other. Pure. */

/** The base.css variable each named ink is printed from. */
export const INK_VARIABLES: Readonly<Record<string, string>> = { a: 'main', b: 'accent', c: 'third', key: 'second', paper: 'paper', ground: 'ground' };

/** How far each plate lands from true, in pixels. */
export const PLATE_SHIFT: Readonly<Record<string, readonly [number, number]>> = { a: [6, 4], b: [-6, 4], c: [5, -5], key: [0, 0], paper: [-3, -3] };
export const SHIFT_OTHERWISE: readonly [number, number] = [3, -3];
/** The angle each plate's dots are screened at, in degrees. */
export const SCREEN_ANGLE: Readonly<Record<string, number>> = { a: 15, b: 75, c: 0, key: 45, paper: 60 };
export const ANGLE_OTHERWISE = 30;

const channel = (hex: string, i: number): number => parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) || 0;
const channels = (hex: string): [number, number, number] => [channel(hex, 0), channel(hex, 1), channel(hex, 2)];

/** Relative luminance of a `#rrggbb` color. */
export function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((v) => {
    const x = v / 255;
    return x <= 0.04 ? x / 12.9 : Math.pow((x + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

/** The contrast of two `#rrggbb` colors, 1 to 21. */
export function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

type Hue = 'plain' | 'red' | 'other';
/** A grey, a red, or any other hue. */
export function hueOf(hex: string): Hue {
  const [r, g, b] = channels(hex);
  const hi = Math.max(r, g, b);
  const lo = Math.min(r, g, b);
  if (hi - lo <= 60) return 'plain';
  return r === hi && Math.abs(g - b) < (hi - lo) * 0.3 ? 'red' : 'other';
}

/** Red with only black, white or grey beside it among the colored inks (a, b, c, ground). */
export const redAlone = (inks: readonly string[]): boolean => {
  const hues = inks.map(hueOf);
  return hues.includes('red') && !hues.includes('other');
};

/** Halftone dots for a tint of 0 to 12: each dot's radius as a share of its cell. */
export const dotRadius = (level: number): number => Math.sqrt(level / 12 / Math.PI) * (level > 9 ? 1.12 : 1);

/** A seeded wobble: `n + 1` offsets, each leaning on the last, `amp` across. */
export function wobble(random: () => number, n: number, amp: number): number[] {
  const out: number[] = [];
  let v = 0;
  for (let i = 0; i <= n; i++) {
    v = v * 0.55 + (random() - 0.5) * amp;
    out.push(v);
  }
  return out;
}
