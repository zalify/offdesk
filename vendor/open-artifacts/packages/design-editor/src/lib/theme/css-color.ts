/**
 * Color values as a design system's tokens give them: hex, `rgb()`, `hsl()`, `oklab()`, `oklch()`, `lab()` and
 * `lch()`, read to `#rrggbb[aa]`. Keywords and `var()` are not colors here.
 */

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const gamma = (v: number): number => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
const hex2 = (v: number): string => {
  const n = Math.round(clamp01(v) * 255);
  return (n < 16 ? '0' : '') + n.toString(16);
};

/** A number, or a percentage of `full`; `none` is 0. */
function amount(text: string, full: number): number | undefined {
  if (text === 'none') return 0;
  const percent = text.endsWith('%');
  const body = percent ? text.slice(0, -1) : text;
  if (!/^-?\d*\.?\d+(?:e-?\d+)?$/.test(body)) return undefined;
  return percent ? (Number(body) / 100) * full : Number(body);
}

const TURN: Record<string, number> = { '': 1, deg: 1, rad: 180 / Math.PI, grad: 0.9, turn: 360 };

/** An angle in degrees, 0 to 360. */
function angle(text: string): number | undefined {
  const m = /^(-?\d*\.?\d+)([a-z]*)$/.exec(text === 'none' ? '0' : text);
  if (!m || !Object.hasOwn(TURN, m[2]!)) return undefined;
  return (((Number(m[1]) * TURN[m[2]!]!) % 360) + 360) % 360;
}

/** sRGB channels (0 to 1, unclamped) of an OKLab color. */
function fromOklab(l: number, a: number, b: number): number[] {
  const cones = [
    (l + 0.3963377774 * a + 0.2158037573 * b) ** 3,
    (l - 0.1055613458 * a - 0.0638541728 * b) ** 3,
    (l - 0.0894841775 * a - 1.291485548 * b) ** 3,
  ];
  const rows = [
    [4.0767416621, -3.3077115913, 0.2309699292],
    [-1.2684380046, 2.6097574011, -0.3413193965],
    [-0.0041960863, -0.7034186147, 1.707614701],
  ];
  return rows.map(([x, y, z]) => gamma(x! * cones[0]! + y! * cones[1]! + z! * cones[2]!));
}

/** sRGB channels of a CIE Lab color (D50, adapted to D65). */
function fromLab(l: number, a: number, b: number): number[] {
  const fy = (l + 16) / 116;
  const cube = (f: number): number => (f ** 3 > 216 / 24389 ? f ** 3 : (116 * f - 16) / (24389 / 27));
  const xyz50 = [cube(fy + a / 500) * 0.96422, l > 8 ? fy ** 3 : l / (24389 / 27), cube(fy - b / 200) * 0.82521];
  const toD65 = [
    [0.9555766, -0.0230393, 0.0631636],
    [-0.0282895, 1.0099416, 0.0210077],
    [0.0122982, -0.020483, 1.3299098],
  ];
  const xyz = toD65.map(([x, y, z]) => x! * xyz50[0]! + y! * xyz50[1]! + z! * xyz50[2]!);
  const toRgb = [
    [3.2404542, -1.5371385, -0.4985314],
    [-0.969266, 1.8760108, 0.041556],
    [0.0556434, -0.2040259, 1.0572252],
  ];
  return toRgb.map(([x, y, z]) => gamma(x! * xyz[0]! + y! * xyz[1]! + z! * xyz[2]!));
}

/** Polar to rectangular: chroma and hue to a and b. */
function fromPolar(c: number, h: number): [number, number] {
  const radius = Math.max(0, c);
  const turn = (h * Math.PI) / 180;
  return [radius * Math.cos(turn), radius * Math.sin(turn)];
}

function hslChannels(h: number, s: number, l: number): number[] {
  const light = clamp01(l / 100);
  const reach = clamp01(s / 100) * Math.min(light, 1 - light);
  return [0, 8, 4].map((offset) => {
    const k = (offset + h / 30) % 12;
    const ramp = Math.min(k - 3, 9 - k);
    return light - reach * (ramp < -1 ? -1 : ramp > 1 ? 1 : ramp);
  });
}

/** Function arguments split at commas, slashes and spaces (a comma or slash with spaces round it is one break). */
function argumentsOf(text: string): string[] {
  const parts: string[] = [];
  let current = '';
  let i = 0;
  const space = (char: string | undefined): boolean => char !== undefined && /\s/.test(char);
  const mark = (char: string | undefined): boolean => char === ',' || char === '/';
  while (i < text.length) {
    if (!space(text[i]) && !mark(text[i])) {
      current += text[i];
      i++;
      continue;
    }
    let j = i;
    while (space(text[j])) j++;
    if (mark(text[j])) {
      j++;
      while (space(text[j])) j++;
    }
    parts.push(current);
    current = '';
    i = j;
  }
  parts.push(current);
  return parts;
}

const FUNCTIONS = ['rgba', 'rgb', 'hsla', 'hsl', 'oklch', 'oklab', 'lab', 'lch'];

/** A token's color value as `#rrggbb` (with two more digits when not opaque), or undefined. */
export function tokenColor(text: string): string | undefined {
  const value = text.trim().toLowerCase();
  if (value.length > 96) return undefined;
  if (value.startsWith('#')) {
    const digits = value.slice(1);
    if (![3, 4, 6, 8].includes(digits.length) || !/^[\da-f]+$/.test(digits)) return undefined;
    const full = digits.length <= 4 ? digits.replace(/./g, '$&$&') : digits;
    return '#' + (full.length === 8 && full.endsWith('ff') ? full.slice(0, 6) : full);
  }
  const open = value.indexOf('(');
  const name = value.slice(0, open);
  if (open < 0 || !FUNCTIONS.includes(name) || !value.endsWith(')')) return undefined;
  const args = argumentsOf(value.slice(open + 1, -1).trim());
  if (args.length !== 3 && args.length !== 4) return undefined;
  const alpha = args[3] === undefined ? 1 : amount(args[3], 1);
  let rgb: number[] | undefined;
  if (name.startsWith('rgb')) {
    const parts = args.slice(0, 3).map((arg) => amount(arg, 255));
    if (parts.every((part) => part !== undefined)) rgb = parts.map((part) => part! / 255);
  } else if (name.startsWith('hsl')) {
    const [h, s, l] = [angle(args[0]!), amount(args[1]!.replace(/%$/, ''), 100), amount(args[2]!.replace(/%$/, ''), 100)];
    if (h !== undefined && s !== undefined && l !== undefined) rgb = hslChannels(h, s, l);
  } else if (name.startsWith('ok')) {
    const l = amount(args[0]!, 1);
    let a = amount(args[1]!, 0.4);
    let b = name === 'oklab' ? amount(args[2]!, 0.4) : undefined;
    if (name === 'oklch') {
      const h = angle(args[2]!);
      if (a !== undefined && h !== undefined) [a, b] = fromPolar(a, h);
    }
    if (l !== undefined && a !== undefined && b !== undefined) rgb = fromOklab(clamp01(l), a, b);
  } else {
    const l = amount(args[0]!, 100);
    let a = amount(args[1]!, name === 'lab' ? 125 : 150);
    let b = name === 'lab' ? amount(args[2]!, 125) : undefined;
    if (name === 'lch') {
      const h = angle(args[2]!);
      if (a !== undefined && h !== undefined) [a, b] = fromPolar(a, h);
    }
    if (l !== undefined && a !== undefined && b !== undefined) rgb = fromLab(Math.max(0, Math.min(100, l)), a, b);
  }
  if (rgb === undefined || alpha === undefined || rgb.some((v) => !Number.isFinite(v))) return undefined;
  const opaque = '#' + rgb.map(hex2).join('');
  return alpha >= 1 ? opaque : opaque + hex2(alpha);
}
