import { LIMITS } from '@openartifactsai/slides-core';

/** Panoramas, diagrams and scrolling screenshots can trade short-side pixels for more detail. */
export function pictureEdge(w: number, h: number): number {
  const base = LIMITS.imageEdge;
  const aspect = Math.max(w, h) / Math.max(1, Math.min(w, h));
  return Math.min(8192, Math.floor(base * Math.max(1, Math.sqrt(.75 * aspect))));
}

/** A picture that is re-encoded aims for this size even when the host can accept more. */
export const PICTURE_BYTES = 1536 * 1024;
