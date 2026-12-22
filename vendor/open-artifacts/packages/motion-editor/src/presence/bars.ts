/**
 * The empty timeline while the agent makes a film: a row of upright bars that a soft swell of colour crosses from
 * left to right every few seconds. Pure: what to draw at a moment, for a 2D canvas to paint.
 */

import { ease } from './spots.ts';

/** How long the swell takes to cross, in seconds. */
export const SWELL_S = 4.2;
/** About how wide a bar is, gap included, in CSS px. */
export const BAR_PX = 24;
export const BAR_GAP_PX = 3;
export const BAR_RADIUS_PX = 4;
/** How long the bars take to show, in seconds. */
export const BARS_IN_S = 0.9;

export interface Bar {
  x: number;
  width: number;
  /** How much of the swell is on it, 0 to 1. */
  weight: number;
  alpha: number;
}

/** A steady pseudo-random number in [0, 1) for bar `index`. */
export function barJitter(index: number): number {
  const x = Math.sin(index * 91.7 + 13.1) * 24_634.6345;
  return x - Math.floor(x);
}

/** Where the swell's middle is at phase `phase` (0 to 1): slow at both ends of its run, past both edges. */
export function swellAt(phase: number, width: number, spread: number): number {
  const curve = phase < 0.5 ? 4 * phase ** 3 : 1 - (2 - 2 * phase) ** 3 / 2;
  return (width + spread * 3.2) * (phase * 0.55 + curve * 0.45) - spread * 1.6;
}

/** The bars across `width` px, `time` seconds after they began. */
export function barsAt(width: number, time: number): Bar[] {
  if (!(width > 0)) return [];
  const count = Math.max(1, Math.round(width / BAR_PX));
  const step = width / count;
  const spread = width * 0.196;
  const phase = (((time + 0.35) / SWELL_S) % 1 + 1) % 1;
  const middle = swellAt(phase, width, spread);
  const shown = ease(time / BARS_IN_S);
  return Array.from({ length: count }, (_, index) => {
    const jitter = barJitter(index);
    const centre = (index + 0.5) * step + (jitter - 0.5) * step * 1.9;
    const weight = Math.exp(-(((centre - middle) / spread) ** 2)) * (0.7 + 0.3 * jitter);
    return { x: index * step + BAR_GAP_PX / 2, width: step - BAR_GAP_PX, weight, alpha: (0.028 + 0.13 * weight) * shown };
  });
}

/** Paints `bars` `height` px tall, in `ink` (0-1 RGB): pale where the swell is thin, deeper where it is full. */
export function paintBars(context: CanvasRenderingContext2D, bars: readonly Bar[], height: number, ink: readonly [number, number, number]): void {
  for (const bar of bars) {
    const pale = 0.62 - 0.3 * bar.weight;
    const [r, g, b] = ink.map((channel) => Math.round(255 * (channel + (1 - channel) * pale)));
    context.fillStyle = `rgb(${r} ${g} ${b} / ${bar.alpha.toFixed(3)})`;
    context.beginPath();
    context.roundRect(bar.x, 0, Math.max(0, bar.width), height, BAR_RADIUS_PX);
    context.fill();
  }
}
