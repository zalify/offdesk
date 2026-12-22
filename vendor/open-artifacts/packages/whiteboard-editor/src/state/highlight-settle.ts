/**
 * A highlight laid onto a line of text slides there from where it was
 * drawn: for a moment its view draws its points part of the way from the
 * drawn ones. Only the view moves; the board already holds the laid stroke.
 */

import { create } from 'zustand';
import type { ElementId, StrokeElement } from '@openartifactsai/whiteboard-core';
import { HIGHLIGHT_SETTLE_MS, settleShare, settlingPoints } from '../lib/highlight-snap.ts';

/** The highlight sliding: its id, its points as drawn (relative to the stroke), how far along it is. */
interface HighlightSettle {
  id: ElementId;
  from: readonly number[];
  share: number;
}

export const useHighlightSettle = create<{ settle: HighlightSettle | null }>(() => ({ settle: null }));

let frame = 0;

function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Slides the highlight `id` onto its line from `from`, its points as drawn; nothing moves with reduced motion. */
export function settleHighlight(id: ElementId, from: readonly number[]): void {
  if (prefersReducedMotion() || typeof requestAnimationFrame !== 'function') return;
  if (frame !== 0) cancelAnimationFrame(frame);
  const began = performance.now();
  useHighlightSettle.setState({ settle: { id, from, share: 0 } });
  const step = (): void => {
    const elapsed = (performance.now() - began) / HIGHLIGHT_SETTLE_MS;
    if (elapsed >= 1) {
      frame = 0;
      useHighlightSettle.setState({ settle: null });
      return;
    }
    useHighlightSettle.setState({ settle: { id, from, share: settleShare(elapsed) } });
    frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
}

/** The stroke as its view draws it now: sliding onto its line, or as it is. */
export function useSettlingStroke(element: StrokeElement): StrokeElement {
  const settle = useHighlightSettle((state) => (state.settle?.id === element.id ? state.settle : null));
  return settle === null ? element : { ...element, points: settlingPoints(element.points, settle.from, settle.share) };
}
