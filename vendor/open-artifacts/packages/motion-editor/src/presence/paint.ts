/** What the effects' canvases share: their frame clock, the colours they read off the page, and the screen they are on. */

import { parseCssColor } from '@openartifactsai/motion-core';

/** A phone, or a very small window: frames come a little less often there. */
export const SMALL_SCREEN = '(pointer: coarse) and (max-width: 599px), (max-width: 480px) and (max-height: 480px)';
/** How long a small screen waits before asking for the next frame, in ms. */
export const SMALL_SCREEN_WAIT_MS = 24;
/** With less motion wanted, the effects stand at this moment of their run (seconds in). */
export const STILL_MOMENT_S = 3.4;
/** With less motion wanted, a still is drawn again at most this often, in ms. */
export const STILL_REDRAW_MS = 250;

let smallQuery: MediaQueryList | undefined;

export const smallScreen = (): boolean => (smallQuery ??= matchMedia(SMALL_SCREEN)).matches;
export const lessMotion = (): boolean => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

/** Runs `then` on a coming frame (on a small screen, a moment later unless `soon`); the function returned cancels it. */
export function nextFrame(then: () => void, soon = false): () => void {
  let frame = 0;
  const ask = (): void => void (frame = requestAnimationFrame(then));
  const wait = !soon && smallScreen() ? setTimeout(ask, SMALL_SCREEN_WAIT_MS) : (ask(), undefined);
  return () => {
    clearTimeout(wait);
    cancelAnimationFrame(frame);
  };
}

export type Rgb = readonly [number, number, number];

/** A CSS colour as 0-1 channels and its alpha; `null` when it is not one. */
export function parseColor(text: string): { rgb: Rgb; alpha: number } | null {
  const color = parseCssColor(text);
  if (color === null) return null;
  const [r, g, b] = color.rgb;
  return { rgb: [r / 255, g / 255, b / 255], alpha: color.alpha };
}

const FALLBACK_INK: Rgb = [0.145, 0.49, 0.878];

/** The editor's accent, the colour the effects are drawn in. */
export function accentInk(from: Element = document.documentElement): Rgb {
  return parseColor(getComputedStyle(from).getPropertyValue('--color-chrome-accent'))?.rgb ?? FALLBACK_INK;
}

/** Whether the ground `element` is drawn on is dark: the nearest background with colour in it, upward. */
export function onDarkGround(element: Element | null): boolean {
  for (let at = element; at !== null; at = at.parentElement) {
    const color = parseColor(getComputedStyle(at).backgroundColor);
    if (color === null || color.alpha === 0) continue;
    const [r, g, b] = color.rgb;
    return r * 0.299 + g * 0.587 + b * 0.114 < 0.5;
  }
  return matchMedia('(prefers-color-scheme: dark)').matches;
}
