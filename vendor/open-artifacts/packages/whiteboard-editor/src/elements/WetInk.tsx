/**
 * The drawing layer: the wet paint of crayon, marker and brush strokes
 * being drawn (`services/wet-ink.ts`), above the board's items, with a
 * paper edge under a crayon stroke on a dark board with styled drawings.
 */

import { useEffect, useRef } from 'react';
import { cachedStrokePath } from '@openartifactsai/whiteboard-core';
import { LINE_EDGE, edgesLinesInHand } from '../lib/line-edges.ts';
import { useInteraction } from '../selection/store.ts';
import { inkPaintsWet, startWetInk } from '../services/wet-ink.ts';
import { useBoard } from '../state/board.ts';
import { useDrawingPaint } from '../state/drawing-paint.ts';
import { useColorScheme } from '../state/theme.ts';

/** The paper edge under a crayon stroke being drawn in wet paint (see `lib/line-edges.ts`). */
function WetInkEdge() {
  const scheme = useColorScheme();
  const edged = useBoard((state) => edgesLinesInHand(state.board.content.elements, scheme));
  const painting = useDrawingPaint((state) => state.on !== null);
  const ink = useInteraction((state) => state.ink);
  if (!edged || painting || ink?.brush !== 'pencil' || ink.points === undefined || !inkPaintsWet(ink.brush)) return null;
  return (
    <svg className="wb-wet-ink-edge" aria-hidden>
      <path className="wb-line-edge" d={cachedStrokePath(ink.points)} strokeWidth={ink.width + 2 * LINE_EDGE} />
    </svg>
  );
}

export function WetInk() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = host.current;
    return node === null ? undefined : startWetInk(node);
  }, []);
  return (
    <>
      <WetInkEdge />
      <div ref={host} className="wb-wet-ink" aria-hidden />
    </>
  );
}
