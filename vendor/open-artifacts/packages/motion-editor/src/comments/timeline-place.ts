/**
 * Which comments have their pin and card by the scene cards rather than on the picture, and where there: those on a
 * stretch of the film, and those on one of the timeline's rows.
 */

import { create } from 'zustand';
import { PIN_SIZE, type PinBox } from '@openartifactsai/editor-kit';
import type { VideoAnchor } from './anchor-place.ts';

/** The scene cards are on the page. */
export const useScenesUp = create<{ up: boolean }>()(() => ({ up: false }));

export const onTimeline = (anchor: VideoAnchor): boolean => anchor.kind !== 'film' && (anchor.kind === 'range' || anchor.on !== undefined);

/** A box on the page (px). */
export interface PageBox {
  left: number;
  top: number;
  right: number;
}

/** A pin stands just right of its moment, and its tip this far over the cards: the room its stem takes. */
const LEAN_PX = 2;
const STEM_PX = 10;

/**
 * Where a comment's pin goes on the page when it has none over the cards (it is being written, or is gathered behind a
 * "+N"): over `at`, a share of the film, and within the part of the timeline in view.
 */
export function pinOverCards(at: number, cards: PageBox, seen: { left: number; right: number }): PinBox {
  const x = cards.left + at * (cards.right - cards.left) + LEAN_PX;
  const left = Math.min(Math.max(x, seen.left), Math.max(seen.left, seen.right - PIN_SIZE));
  return { left, top: cards.top - STEM_PX - PIN_SIZE, flip: false, up: true };
}
