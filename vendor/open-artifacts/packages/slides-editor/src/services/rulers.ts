/**
 * Deck-level canvas guides (`deck.json` `guides`) and ruler tick math.
 */

import { slideDimensions, type DeckGuides, type DeckIndex } from '@openartifactsai/slides-core';
import { useDeck } from '../state/deck.ts';

export interface GuideSet {
  x: number[];
  y: number[];
  zero: 'top-left' | 'center';
}

export function readGuides(index: DeckIndex): GuideSet {
  return {
    x: [...(index.guides?.x ?? [])],
    y: [...(index.guides?.y ?? [])],
    zero: index.guides?.zero ?? 'top-left',
  };
}

export function writeGuides(label: string, next: GuideSet): void {
  const index = useDeck.getState().index;
  const clean: DeckGuides = {};
  if (next.x.length > 0) clean.x = [...new Set(next.x.map((n) => Math.round(n)))].sort((a, b) => a - b);
  if (next.y.length > 0) clean.y = [...new Set(next.y.map((n) => Math.round(n)))].sort((a, b) => a - b);
  if (next.zero === 'center') clean.zero = 'center';
  const updated = { ...index };
  if (clean.x || clean.y || clean.zero) updated.guides = clean;
  else delete updated.guides;
  useDeck.getState().apply(label, { index: updated });
}

export function addGuide(axis: 'x' | 'y', pos: number, label: string): void {
  const index = useDeck.getState().index;
  const dims = slideDimensions(index.size);
  const max = axis === 'x' ? dims.width : dims.height;
  const clamped = Math.max(0, Math.min(max, Math.round(pos)));
  const current = readGuides(index);
  writeGuides(label, {
    ...current,
    [axis]: [...current[axis], clamped],
  });
}

export function moveGuide(axis: 'x' | 'y', indexInAxis: number, pos: number, label: string): void {
  const index = useDeck.getState().index;
  const dims = slideDimensions(index.size);
  const max = axis === 'x' ? dims.width : dims.height;
  const current = readGuides(index);
  if (pos < -16 || pos > max + 16) {
    writeGuides(label, {
      ...current,
      [axis]: current[axis].filter((_, i) => i !== indexInAxis),
    });
    return;
  }
  const clamped = Math.max(0, Math.min(max, Math.round(pos)));
  writeGuides(label, {
    ...current,
    [axis]: current[axis].map((v, i) => (i === indexInAxis ? clamped : v)),
  });
}

export function removeGuide(axis: 'x' | 'y', indexInAxis: number, label: string): void {
  const index = useDeck.getState().index;
  const current = readGuides(index);
  writeGuides(label, {
    ...current,
    [axis]: current[axis].filter((_, i) => i !== indexInAxis),
  });
}

/** Computes a crisp ruler tick interval in slide px for the given zoom scale. */
export function rulerStep(scale: number): number {
  const candidates = [50, 100, 200, 400, 500];
  for (const step of candidates) {
    if (step * scale >= 48) return step;
  }
  return 500;
}

/** Formats a slide coordinate according to the deck's zero-point mode. */
export function rulerLabel(coord: number, span: number, zero: 'top-left' | 'center'): string {
  return String(Math.round(zero === 'center' ? coord - span / 2 : coord));
}

/** Snaps a single coordinate to the nearest deck guide within `threshold` slide px. */
export function snapCoordToGuides(
  value: number,
  guides: readonly number[],
  threshold = 8,
): { snapped: number; guide: number } | null {
  let best: { snapped: number; guide: number; dist: number } | null = null;
  for (const g of guides) {
    const dist = Math.abs(value - g);
    if (dist <= threshold && (!best || dist < best.dist)) {
      best = { snapped: g, guide: g, dist };
    }
  }
  return best ? { snapped: best.snapped, guide: best.guide } : null;
}
