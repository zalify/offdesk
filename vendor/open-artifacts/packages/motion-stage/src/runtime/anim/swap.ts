import type { AnimationData } from './prepare.ts';

/** A color the swap paints with, each part 0..1. */
export type SwapColor = readonly [number, number, number, number];

export interface SwapTarget {
  /** For fills, strokes and letters. */
  rgba: SwapColor;
  /** For a solid layer, which carries its color as CSS. */
  css: string;
}

export interface SwapOutcome {
  /** Each `#rrggbb` of the swap the file holds. */
  found: Set<string>;
  /** Colors that should turn partly see-through where the file has no way to: kept as they are. */
  kept: Set<string>;
}

type Node = Record<string, unknown>;
const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null && !Array.isArray(value);
const isColor = (value: unknown): value is number[] => Array.isArray(value) && value.length >= 3 && value.slice(0, 3).every((part) => typeof part === 'number');

/** Files older than 4.1.9 write color parts as 0..255; newer ones 0..1. */
function colorScale(version: unknown): number {
  const [major = 0, minor = 0, patch = 0] = String(version).split('.').map(Number);
  const old = major < 4 || (major === 4 && (minor < 1 || (minor === 1 && patch < 9)));
  return old ? 255 : 1;
}

const byte = (part: number, scale: number): string =>
  Math.max(0, Math.min(255, Math.round((part / scale) * 255)))
    .toString(16)
    .padStart(2, '0');

/** A static opacity's value, or null when it is animated. */
function staticOpacity(opacity: unknown): number | null {
  if (!isNode(opacity)) return 100;
  const value = Array.isArray(opacity['k']) ? opacity['k'][0] : opacity['k'];
  return typeof value === 'number' ? value : null;
}

/**
 * Changes the file's own colors in place: fills and strokes (a swap to a see-through color moves into the shape's
 * opacity), solid layers and the colors of letters. `'none'` (a color at no alpha) hides what wore it.
 */
export function swapAnimationColors(data: AnimationData, swap: ReadonlyMap<string, SwapTarget>): SwapOutcome {
  const outcome: SwapOutcome = { found: new Set(), kept: new Set() };
  const scale = colorScale(data['v']);
  const hexOf = (color: unknown): string => (isColor(color) ? '#' + color.slice(0, 3).map((part) => byte(part, scale)).join('') : '');
  const alphaOf = (color: unknown): number => swap.get(hexOf(color))?.rgba[3] ?? 1;

  /** Repaints one color; `solid`: it can't take an alpha, so a see-through target leaves it as it is. */
  const repaint = (color: unknown, solid: boolean): void => {
    const hex = hexOf(color);
    const target = swap.get(hex);
    if (!target || !isColor(color)) return;
    outcome.found.add(hex);
    const [r, g, b, a] = target.rgba;
    if (solid && a < 1) outcome.kept.add(hex);
    else if (a > 0) {
      color[0] = r * scale;
      color[1] = g * scale;
      color[2] = b * scale;
    }
  };

  const paint = (node: Node): void => {
    const color = node['c'] as Node;
    const keys = (Array.isArray(color['k']) ? color['k'] : [color['k']]).filter(isNode);
    const colors: unknown[] = keys.length > 0 ? keys.flatMap((key) => [key['s'], key['e']].filter(Array.isArray)) : [color['k']];
    const alphas = colors.map(alphaOf);
    const same = alphas.every((alpha) => alpha === alphas[0]);
    const base = staticOpacity(node['o']);
    if (same) {
      const alpha = alphas[0] ?? 1;
      if (alpha < 1) {
        if (base !== null) node['o'] = { a: 0, k: base * alpha };
        else
          for (const key of (node['o'] as Node)['k'] as unknown[])
            if (isNode(key)) for (const end of ['s', 'e']) if (Array.isArray(key[end]) && typeof key[end][0] === 'number') key[end][0] *= alpha;
      }
    } else if (base !== null) {
      // The opacity follows the color's keys, each end at the alpha its color swaps to.
      node['o'] = {
        a: 1,
        k: keys.map((key) => ({
          t: key['t'],
          i: key['i'],
          o: key['o'],
          h: key['h'],
          s: Array.isArray(key['s']) ? [base * alphaOf(key['s'])] : undefined,
          e: Array.isArray(key['e']) ? [base * alphaOf(key['e'])] : undefined,
        })),
      };
    }
    for (const each of colors) repaint(each, !same && base === null);
  };

  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!isNode(value)) return;
    if ((value['ty'] === 'fl' || value['ty'] === 'st') && isNode(value['c'])) {
      paint(value);
      return;
    }
    if (value['ty'] === 1 && typeof value['sc'] === 'string') {
      const target = swap.get(value['sc'].toLowerCase());
      if (target) {
        outcome.found.add(value['sc'].toLowerCase());
        value['sc'] = target.css;
      }
    }
    if (typeof value['f'] === 'string')
      for (const key of ['fc', 'sc']) {
        const hidden = alphaOf(value[key]) === 0;
        repaint(value[key], !hidden);
        if (hidden) delete value[key];
      }
    for (const key of Object.keys(value)) visit(value[key]);
  };
  visit([data['layers'], data['assets']]);
  return outcome;
}
