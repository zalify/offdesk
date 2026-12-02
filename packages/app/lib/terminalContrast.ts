// Hue-preserving WCAG contrast lifter for terminal cells (used by the native
// canvas renderer so light themes stay crisp even when TUIs emit dark-mode
// ANSI 16, 256-color, 24-bit truecolor, or dim gray text).

const MAX_CACHE_ENTRIES = 2048;
const contrastCache = new Map<string, string>();

export function parseCssColorRgb(color: string): [number, number, number] | null {
  const s = color.trim();
  if (s.startsWith("#")) {
    const hex = s.slice(1);
    if (hex.length === 3) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      return Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) ? null : [r, g, b];
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      return Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) ? null : [r, g, b];
    }
    return null;
  }
  const m = /^rgba?\(\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)/i.exec(s);
  if (!m) return null;
  const r = Math.max(0, Math.min(255, Math.round(Number(m[1]))));
  const g = Math.max(0, Math.min(255, Math.round(Number(m[2]))));
  const b = Math.max(0, Math.min(255, Math.round(Number(m[3]))));
  return Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) ? null : [r, g, b];
}

function channelLum(c255: number): number {
  const c = c255 / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function rgbRelativeLuminance(r: number, g: number, b: number): number {
  return 0.2126 * channelLum(r) + 0.7152 * channelLum(g) + 0.0722 * channelLum(b);
}

function lumContrast(l1: number, l2: number): number {
  return l1 >= l2 ? (l1 + 0.05) / (l2 + 0.05) : (l2 + 0.05) / (l1 + 0.05);
}

function toHex(r: number, g: number, b: number): string {
  return (
    "#" +
    ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)
  );
}

/**
 * Scale RGB proportionally toward black `(0, 0, 0)` until contrast against
 * `bgLum` reaches `minRatio`. Preserves hue and chromatic character so pale
 * sky-blue becomes crisp ocean blue and canary yellow becomes rich ochre.
 */
function darkenToContrast(
  fg: [number, number, number],
  bgLum: number,
  minRatio: number,
): { rgb: [number, number, number]; ratio: number } {
  const [r, g, b] = fg;
  // Minimum darkening needed: find largest t in [0, 1] whose floored RGB hits minRatio.
  let lo = 0;
  let hi = 1;
  let bestRgb: [number, number, number] = [0, 0, 0];
  let bestRatio = lumContrast(0, bgLum);
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) * 0.5;
    const nr = Math.floor(r * mid);
    const ng = Math.floor(g * mid);
    const nb = Math.floor(b * mid);
    const cr = lumContrast(rgbRelativeLuminance(nr, ng, nb), bgLum);
    if (cr >= minRatio) {
      bestRgb = [nr, ng, nb];
      bestRatio = cr;
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return { rgb: bestRgb, ratio: bestRatio };
}

/**
 * Blend RGB toward white `(255, 255, 255)` until contrast against `bgLum`
 * reaches `minRatio` (used when lifting dark text on dark cell backgrounds).
 */
function lightenToContrast(
  fg: [number, number, number],
  bgLum: number,
  minRatio: number,
): { rgb: [number, number, number]; ratio: number } {
  const [r, g, b] = fg;
  // Minimum lightening needed: find smallest t in [0, 1] whose ceiled RGB hits minRatio.
  let lo = 0;
  let hi = 1;
  let bestRgb: [number, number, number] = [255, 255, 255];
  let bestRatio = lumContrast(1, bgLum);
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) * 0.5;
    const nr = Math.min(255, Math.ceil(r + (255 - r) * mid));
    const ng = Math.min(255, Math.ceil(g + (255 - g) * mid));
    const nb = Math.min(255, Math.ceil(b + (255 - b) * mid));
    const cr = lumContrast(rgbRelativeLuminance(nr, ng, nb), bgLum);
    if (cr >= minRatio) {
      bestRgb = [nr, ng, nb];
      bestRatio = cr;
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return { rgb: bestRgb, ratio: bestRatio };
}

/**
 * Ensure `fg` has at least `minRatio` WCAG 2 contrast against `bg`, returning
 * `fg` untouched when it already meets the ratio or `minRatio <= 1`.
 * Results are cached in a bounded Map for zero-overhead 60/120fps painting.
 */
export function ensureTerminalContrast(fg: string, bg: string, minRatio: number): string {
  if (minRatio <= 1) return fg;
  const key = `${fg}|${bg}|${minRatio}`;
  const cached = contrastCache.get(key);
  if (cached !== undefined) return cached;

  const fgRgb = parseCssColorRgb(fg);
  const bgRgb = parseCssColorRgb(bg);
  if (!fgRgb || !bgRgb) return fg;

  const fgLum = rgbRelativeLuminance(fgRgb[0], fgRgb[1], fgRgb[2]);
  const bgLum = rgbRelativeLuminance(bgRgb[0], bgRgb[1], bgRgb[2]);
  const current = lumContrast(fgLum, bgLum);

  let result = fg;
  if (current < minRatio) {
    // Prefer darkening on light/mid backgrounds (or when fg is already darker than bg);
    // prefer lightening on dark backgrounds (or when fg is lighter than bg).
    const preferDarken = bgLum > 0.179 || (fgLum < bgLum && bgLum > 0.08);
    const primary = preferDarken
      ? darkenToContrast(fgRgb, bgLum, minRatio)
      : lightenToContrast(fgRgb, bgLum, minRatio);
    if (primary.ratio >= minRatio) {
      result = toHex(primary.rgb[0], primary.rgb[1], primary.rgb[2]);
    } else {
      const secondary = preferDarken
        ? lightenToContrast(fgRgb, bgLum, minRatio)
        : darkenToContrast(fgRgb, bgLum, minRatio);
      const chosen = secondary.ratio > primary.ratio ? secondary : primary;
      result = toHex(chosen.rgb[0], chosen.rgb[1], chosen.rgb[2]);
    }
  }

  if (contrastCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = contrastCache.keys().next().value;
    if (oldest !== undefined) contrastCache.delete(oldest);
  }
  contrastCache.set(key, result);
  return result;
}

export function clearTerminalContrastCache(): void {
  contrastCache.clear();
}
