/** Color helpers for the painted looks (channels 0–1). */

import { LOOK_INK } from '../drawn-svg/look-marks.ts';
import { clamp } from './raster.ts';
import type { Rgb } from './surface.ts';

/** A `#rrggbb` color as channels, or `undefined` for the pen's own ink. */
export function paintRgb(color: string): Rgb | undefined {
  if (color === LOOK_INK) return undefined;
  const channel = (at: number): number => parseInt(color.slice(at, at + 2), 16) / 255;
  return [channel(1), channel(3), channel(5)];
}

/** Perceived lightness, by the old television weights. */
export const lumaOf = ([r, g, b]: Rgb): number => 0.3 * r + 0.59 * g + 0.11 * b;

/** How far apart a color's channels are. */
export const channelSpread = (rgb: Rgb): number => Math.max(...rgb) - Math.min(...rgb);

/** Close to white: light and nearly grey. */
export const nearWhite = (rgb: Rgb): boolean => lumaOf(rgb) > 0.93 && channelSpread(rgb) < 0.06;

/** A color with its saturation scaled about its lightness. */
export function saturate(rgb: Rgb, amount: number): Rgb {
  const grey = lumaOf(rgb);
  return [clamp(grey + (rgb[0] - grey) * amount, 0, 1), clamp(grey + (rgb[1] - grey) * amount, 0, 1), clamp(grey + (rgb[2] - grey) * amount, 0, 1)];
}

/** Relative luminance of a `#rrggbb` color (linear light). */
export function hexLight(color: string): number {
  const linear = (at: number): number => {
    const value = parseInt(color.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5);
}
