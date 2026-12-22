/**
 * The arithmetic of drawing hand titles, apart from the page: where a title sits in the frame, how small its words
 * get to fit, which plate it is drawn on, and which scene and second of it the film shows. Pure.
 */

import { contrastRatio, readableInk, sceneKeyOrIndex } from '@openartifactsai/motion-core';

export { titleBox, titleEdge } from '@openartifactsai/motion-core';

/** Each step down a title takes while its words are too tall for the frame. */
export const FIT_STEP = 0.92;
export const MOST_FIT_STEPS = 24;

/** The font size a title fits at: from `px`, a step down at a time while `tall(size)` says it is too tall. */
export function fittedSize(px: number, tall: (size: number) => boolean): number {
  let size = px;
  for (let step = 0; step < MOST_FIT_STEPS && tall(size); step++) size *= FIT_STEP;
  return size;
}

/** The plate under a labelled title: the film's ground where the ink reads on it, else black or white, whichever reads. */
export function titlePlate(ink: string, ground: string | null): string {
  if (ground !== null && contrastRatio(ink, ground) >= 4.5) return ground;
  return readableInk(ink);
}

/** `rgb(…)` or `rgba(…)` as `#rrggbb`, or `null`. */
export function rgbText(value: string): string | null {
  const match = /^rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)/.exec(value.trim());
  if (match === null) return null;
  return '#' + [match[1], match[2], match[3]].map((channel) => Math.max(0, Math.min(255, Math.round(Number(channel)))).toString(16).padStart(2, '0')).join('');
}

/** A part of the film as played: its id and where it begins on the film's own clock. */
export interface ShownPart {
  key: string | null;
  a0: number;
  /** Its length in its scene's own seconds, and the scene's whole length when it shows only some of it. */
  nat?: number;
  trim?: { was: number };
  split?: { was: number };
}

/**
 * The scene the film shows at its own second `T` (an id, or `_<n>`) and the second of that scene, or `null` when no
 * scene is drawn there (the card of a scene still to come shows in its place).
 */
export function sceneAt(parts: readonly ShownPart[], T: number, card: (key: string) => boolean): { scene: string; local: number; length?: number } | null {
  let index = -1;
  for (let i = 0; i < parts.length; i++) if (parts[i]!.a0 <= T + 1e-9) index = i;
  if (index < 0) return null;
  const part = parts[index]!;
  if (part.key !== null && card(part.key)) return null;
  const length = part.split?.was ?? part.trim?.was ?? part.nat;
  return { scene: sceneKeyOrIndex(part.key, index), local: Math.max(0, T - part.a0), ...(length !== undefined ? { length } : {}) };
}
