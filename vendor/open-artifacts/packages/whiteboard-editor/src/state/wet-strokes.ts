/**
 * Wet brush paintings this page holds: each painting's object URL and
 * where it sits, by key (`lib/wet-strokes.ts`); the latest painting of
 * each stroke; the paintings that could not be made; and the strokes just
 * drawn whose wet paint still shows on the drawing layer. The wet stroke
 * service fills it; views select from it.
 */

import { create } from 'zustand';

/** A wet painting: its object URL, its box in the stroke's own units, and the box of the points it was painted from. */
export interface WetShown {
  url: string;
  left: number;
  top: number;
  w: number;
  h: number;
  /** `[minX, minY, maxX, maxY]` of the stroke's points. */
  bounds: readonly [number, number, number, number];
}

export interface WetStrokesState {
  /** Paintings, by key. */
  painted: ReadonlyMap<string, WetShown>;
  /** The key of each stroke's latest painting, by stroke id. */
  latest: ReadonlyMap<string, string>;
  /** Keys that could not be painted (those strokes draw vector paint). */
  failed: ReadonlySet<string>;
  /** Strokes just drawn whose paint still shows on the drawing layer. */
  drying: ReadonlySet<string>;
}

export const useWetStrokes = create<WetStrokesState>()(() => ({ painted: new Map(), latest: new Map(), failed: new Set(), drying: new Set() }));
