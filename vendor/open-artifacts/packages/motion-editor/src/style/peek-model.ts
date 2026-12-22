/**
 * Trying a palette on the picture: hovering a palette card while the film is paused draws the frame on show in that
 * palette over the picture, a moment later.
 */

import { create } from 'zustand';
import type { RecoloredColor } from '@openartifactsai/motion-core';

/** How long the pointer rests on a card before its frame is drawn. */
export const PEEK_DELAY_MS = 120;
/** A film wider than this is drawn at half its width. */
export const PEEK_FULL_WIDTH = 1280;

/** The colors of the palette card under the pointer, or `null`. */
export const usePalettePeek = create<{ pairs: readonly RecoloredColor[] | null }>()(() => ({ pairs: null }));

export const peekPalette = (pairs: readonly RecoloredColor[] | null): void => {
  if (usePalettePeek.getState().pairs !== pairs) usePalettePeek.setState({ pairs });
};

/** The scale a frame `width` wide is drawn at. */
export const peekScale = (width: number): number => (width > PEEK_FULL_WIDTH ? 0.5 : 1);

/** Whether every sampled pixel of an RGBA picture is fully opaque (a picture with see-through parts is not shown). */
export function opaquePicture(pixels: ArrayLike<number>): boolean {
  const count = Math.floor(pixels.length / 4);
  // About a thousand pixels spread over the picture are enough.
  const every = Math.max(1, Math.floor(count / 1024));
  for (let pixel = 0; pixel < count; pixel += every) if (pixels[pixel * 4 + 3] !== 255) return false;
  return true;
}
