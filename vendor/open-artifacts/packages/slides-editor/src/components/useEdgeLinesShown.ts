/** When the edge lines stand in for the slide rail at the stage's left edge. */

import { useOrder } from '../state/outline.ts';
import { railWanted, useView } from '../state/view.ts';
import { useCoarsePointer } from '../services/pointer.ts';

/**
 * Whether the edge lines show: the one-slide view of a deck with slides,
 * with the rail not shown (a narrow window, or Slide thumbnails turned off),
 * a mouse or a pen to point with (a finger has no hover to open them), and
 * no show running.
 */
export function useEdgeLinesShown(): boolean {
  const mode = useView((s) => s.mode);
  const rail = useView(railWanted);
  const presenting = useView((s) => s.presenting !== null);
  const slides = useOrder().length > 0;
  const coarse = useCoarsePointer();
  return mode === 'edit' && slides && !rail && !coarse && !presenting;
}
