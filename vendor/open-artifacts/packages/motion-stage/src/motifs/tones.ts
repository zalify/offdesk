/** Colors as plain numbers: reading what the browser gives back, and how light and how far apart they are. */

export type Rgb = readonly [number, number, number];

/** A color as the browser writes a computed one (`rgb(…)`, `rgba(…)`, `color(srgb …)`) or a hex; null when it is neither. */
export function parseRgb(text: string): Rgb | null {
  const s = text.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,8})$/.exec(s)?.[1];
  if (hex !== undefined) {
    const short = hex.length === 3 || hex.length === 4;
    if (!short && hex.length !== 6 && hex.length !== 8) return null;
    const at = (k: number): number => parseInt(short ? hex.charAt(k).repeat(2) : hex.slice(k * 2, k * 2 + 2), 16);
    return [at(0), at(1), at(2)];
  }
  const inside = /^(?:rgba?|color)\(([^)]*)\)$/.exec(s)?.[1];
  if (inside === undefined) return null;
  const parts = inside.replace(/^srgb\s+/, '').split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3) return null;
  const srgb = s.startsWith('color(');
  const read = (part: string): number => {
    const n = parseFloat(part);
    if (!Number.isFinite(n)) return NaN;
    if (part.endsWith('%')) return (n / 100) * 255;
    return srgb ? n * 255 : n;
  };
  const keep = (n: number): number => Math.max(0, Math.min(255, n));
  const [r, g, b] = [read(parts[0] ?? ''), read(parts[1] ?? ''), read(parts[2] ?? '')];
  if (![r, g, b].every(Number.isFinite)) return null;
  return [keep(r), keep(g), keep(b)];
}

/** How opaque a computed color is, from 0 to 1. */
export function alphaOf(text: string): number {
  const s = text.trim().toLowerCase();
  if (s === 'transparent') return 0;
  const inside = /^(?:rgba?|color)\(([^)]*)\)$/.exec(s)?.[1];
  const parts = inside?.split('/') ?? [];
  if (parts.length > 1) {
    const a = parts[1]?.trim() ?? '1';
    return Math.max(0, Math.min(1, a.endsWith('%') ? parseFloat(a) / 100 : parseFloat(a)));
  }
  const comma = inside?.split(',') ?? [];
  if (comma.length === 4) return Math.max(0, Math.min(1, parseFloat(comma[3] ?? '1')));
  return 1;
}

const channel = (v: number): number => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/** Relative luminance, 0 for black to 1 for white. */
export const luminance = ([r, g, b]: Rgb): number => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

/** The contrast ratio of two colors, from 1 to 21. */
export function contrast(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** A plain brightness, 0 to 1, as the eye weighs the three channels (no gamma): good for "is this ground dark". */
export const brightness = ([r, g, b]: Rgb): number => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

/** A strong red, which needs care beside black and cream. */
export const isRed = ([r, g, b]: Rgb): boolean => r > 150 && g < 70 && b < 70;

/** How far apart two colors are, channel by channel. */
export const distance = (a: Rgb, b: Rgb): number => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0);

/** `#rrggbb` of a color. */
export const hexOf = (c: Rgb): string => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

/** A CSS mix of `color` with `toward` (`#fff` lightens, `#000` darkens), `percent` of the way. */
export const mixCss = (color: string, toward: string, percent: number): string => `color-mix(in srgb, ${toward} ${percent}%, ${color})`;
