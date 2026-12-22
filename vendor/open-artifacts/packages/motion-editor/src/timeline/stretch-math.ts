/** Selecting a stretch of the film on the scene cards: which stretch a press and its drag make, and what a press opens. Pure. */

import { makeRangeCommentAnchor, playSeconds, type AnchorClock } from '@openartifactsai/motion-core';

/** A stretch of the film, in seconds as played. */
export interface Stretch {
  from: number;
  to: number;
}

/** A drag shorter than this (px) selects nothing. */
export const STRETCH_PX = 6;

export const stretchBetween = (a: number, b: number): Stretch => ({ from: Math.min(a, b), to: Math.max(a, b) });

/** The stretch a drag `px` pixels long is selecting, or `null` while it is too short to mean one. */
export const draggedStretch = (from: number, to: number, px: number): Stretch | null => (Math.abs(px) >= STRETCH_PX ? stretchBetween(from, to) : null);

/** Whether a stretch is long enough to comment on: some pixels wide on the cards, and as long as a comment's stretch must be. */
export function worthOffering(span: Stretch, pxPerSecond: number, clock: AnchorClock): boolean {
  return (span.to - span.from) * pxPerSecond >= STRETCH_PX && makeRangeCommentAnchor(playSeconds(span.from), playSeconds(span.to), clock) !== null;
}

/** Two moments within half a frame of each other are the same one. */
export const sameMoment = (a: number, b: number, fps: number): boolean => Math.abs(a - b) < 0.5 / (fps > 0 ? fps : 60);

/** A comment's stretch on the cards, as shares of the film (`to` is `null` for a moment). */
export interface StretchMark {
  id: string;
  from: number;
  to: number | null;
}

/** The comment a press at `at` (a share of the film) opens: one whose stretch is there; the open one first, then an unresolved one. */
export function stretchUnder<M extends StretchMark>(marks: readonly M[], at: number, active: string | null, unresolved: ReadonlySet<string>): M | null {
  const under = marks.filter((mark) => mark.to !== null && at >= mark.from - 1e-6 && at <= mark.to + 1e-6);
  return under.find((mark) => mark.id === active) ?? under.find((mark) => unresolved.has(mark.id)) ?? under[0] ?? null;
}

/** Where a box `half` px each side goes to stand at `x` and stay within `seen` px (centred when it is wider than that). */
export const keepWithin = (x: number, half: number, seen: number): number => (seen < half * 2 ? seen / 2 : Math.min(seen - half, Math.max(half, x)));
