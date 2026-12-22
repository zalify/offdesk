import { brightness, contrast, parseRgb } from './tones.ts';
import type { Rgb } from './tones.ts';

/** The film's colors as the stage paints them: what `var(--main)` and the rest come to, read once per call. */
export interface Palette {
  /** The color, or null when the stage cannot paint it (an unset variable, a typo). */
  read(css: string): Rgb | null;
  /** The color, black when it cannot be read. */
  rgb(css: string): Rgb;
  /** Its brightness, 0 to 1. */
  light(css: string): number;
  /** The first of `inks` that reads on `ground` at 4.5 to 1, else the one that reads best. */
  readableOn(ground: string, inks: readonly string[]): string;
}

/** The palette of the stage `root` (the film's #stage, whose variables the film sets). */
export function readPalette(root: HTMLElement): Palette {
  const seen = new Map<string, Rgb | null>();
  const probe = document.createElement('span');
  probe.style.display = 'none';
  const paint = (css: string): Rgb | null => {
    probe.style.color = '';
    probe.style.color = css;
    return probe.style.color ? parseRgb(getComputedStyle(probe).color) : null;
  };
  const read = (css: string): Rgb | null => {
    const key = String(css).trim();
    const known = seen.get(key);
    if (known !== undefined) return known;
    const inner = key.startsWith('var(') && key.endsWith(')') ? key.slice(4, -1).trim() : '';
    const name = inner.startsWith('--') && /^[\w-]+$/.test(inner.slice(2)) ? inner : undefined;
    let got: Rgb | null = null;
    if (name === undefined || getComputedStyle(root).getPropertyValue(name).trim() !== '') {
      root.appendChild(probe);
      got = paint(key) ?? paint(`color-mix(in srgb, ${key} 100%, transparent)`);
      probe.remove();
    }
    seen.set(key, got);
    return got;
  };
  const rgb = (css: string): Rgb => read(css) ?? [0, 0, 0];
  return {
    read,
    rgb,
    light: (css) => brightness(rgb(css)),
    readableOn(ground, inks) {
      const under = read(ground);
      if (under === null) return inks[0] ?? '#000000';
      let best = inks[0] ?? '#000000';
      let most = -1;
      for (const ink of inks) {
        const c = read(ink);
        if (c === null) continue;
        const ratio = contrast(c, under);
        if (ratio >= 4.5) return ink;
        if (ratio > most) [most, best] = [ratio, ink];
      }
      return best;
    },
  };
}
