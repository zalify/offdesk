/**
 * A brush stroke's paint on the board. The crayon, the marker and the brush
 * show wet paint (`services/wet-strokes.ts`) over their vector paint, which
 * stays beneath, hidden while the wet paint shows. Until a stroke's wet
 * paint is ready, its last wet paint shows (fitted to its points), or
 * nothing while its paint is still on the drawing layer, or its vector
 * paint after a short wait. Where wet paint cannot be laid, and for the
 * highlighter, the vector paint shows.
 */

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { cachedStrokePath, isWetBrush, type ColorScheme, type StrokeBrush, type StrokeElement, type WetBrush } from '@openartifactsai/whiteboard-core';
import { LINE_EDGE } from '../lib/line-edges.ts';
import { inFrameCapture, paintsWet, wetStrokeKey } from '../lib/wet-strokes.ts';
import { useDrawingLooks } from '../state/drawing-looks.ts';
import { useWetStrokes, type WetShown } from '../state/wet-strokes.ts';
import { useBoardRecovery } from '../services/load-recovery.ts';
import { requestWetStroke, retainWetStroke, wetPaintReady } from '../services/wet-strokes.ts';
import { BrushPaint } from './BrushPaint.tsx';

let observer: IntersectionObserver | undefined;
const watchers = new WeakMap<Element, (inView: boolean) => void>();

/** Calls `onChange` as `node` comes into view and leaves it (one observer for all strokes). Returns a stop function. */
function watchInView(node: Element, onChange: (inView: boolean) => void): () => void {
  if (typeof IntersectionObserver === 'undefined') {
    onChange(true);
    return () => undefined;
  }
  observer ??= new IntersectionObserver((entries) => {
    for (const entry of entries) watchers.get(entry.target)?.(entry.isIntersecting);
  });
  watchers.set(node, onChange);
  observer.observe(node);
  return () => {
    watchers.delete(node);
    observer?.unobserve(node);
  };
}

function useInView(node: RefObject<Element | null>): boolean {
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const element = node.current;
    return element === null ? undefined : watchInView(element, setInView);
  }, [node]);
  return inView;
}

/** A painting of earlier points placed over the stroke's points now, stretched from the box it was painted for. */
function fitted(shown: WetShown, points: readonly number[]): { x: number; y: number; w: number; h: number } {
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let index = 0; index + 1 < points.length; index += 2) {
    minX = Math.min(minX, points[index]!);
    minY = Math.min(minY, points[index + 1]!);
    maxX = Math.max(maxX, points[index]!);
    maxY = Math.max(maxY, points[index + 1]!);
  }
  const [x0, y0, x1, y1] = shown.bounds;
  const sx = x1 - x0 > 0.01 && maxX - minX > 0.01 ? (maxX - minX) / (x1 - x0) : 1;
  const sy = y1 - y0 > 0.01 && maxY - minY > 0.01 ? (maxY - minY) / (y1 - y0) : 1;
  return { x: minX + (shown.left - x0) * sx, y: minY + (shown.top - y0) * sy, w: shown.w * sx, h: shown.h * sy };
}

/** A board stroke's brush paint, in the stroke's own coordinates. */
export function WetStrokePaint({ element, brush, scheme, edged = false }: { element: StrokeElement; brush: StrokeBrush; scheme: ColorScheme; edged?: boolean }) {
  const paused = useBoardRecovery((state) => state.paused);
  if (!isWetBrush(brush) || !paintsWet({ brush, place: 'board', paused, capture: inFrameCapture(), engine: wetPaintReady() })) {
    return <BrushPaint stroke={{ points: element.points, width: element.width, color: element.color, brush }} scheme={scheme} edged={edged} />;
  }
  return (
    <>
      {edged && brush === 'pencil' ? <path className="wb-line-edge" d={cachedStrokePath(element.points)} strokeWidth={element.width + 2 * LINE_EDGE} /> : null}
      <WetStroke element={element} brush={brush} scheme={scheme} />
    </>
  );
}

function WetStroke({ element, brush, scheme }: { element: StrokeElement; brush: WetBrush; scheme: ColorScheme }) {
  const scale = useDrawingLooks((state) => state.scale);
  const stroke = { id: element.id, wet: element.wet, points: element.points, width: element.width, color: element.color, brush };
  const key = wetStrokeKey(stroke, scheme, scale);
  const shown = useWetStrokes((state) => state.painted.get(key));
  const keptKey = useWetStrokes((state) => state.latest.get(element.id));
  const kept = useWetStrokes((state) => (keptKey === undefined ? undefined : state.painted.get(keptKey)));
  const failed = useWetStrokes((state) => state.failed.has(key));
  const drying = useWetStrokes((state) => state.drying.has(element.id));
  const vector = useRef<SVGGElement>(null);
  const inView = useInView(vector);
  useEffect(() => {
    if (!inView || failed) return;
    const release = retainWetStroke(key);
    requestWetStroke({ stroke, scheme, scale });
    return release;
  }, [key, inView, failed]);
  useLayoutEffect(() => {
    if (inView && shown === undefined && keptKey !== undefined) return retainWetStroke(keptKey);
  }, [inView, shown, keptKey]);
  const painting = failed ? undefined : (shown ?? kept);
  const place = painting === undefined ? undefined : shown !== undefined ? { x: shown.left, y: shown.top, w: shown.w, h: shown.h } : fitted(painting, element.points);
  const state = painting !== undefined ? 'painted' : failed ? 'vector' : drying ? 'drying' : 'waits';
  return (
    <>
      {painting !== undefined && place !== undefined ? (
        <image className="wb-wet" href={painting.url} x={place.x} y={place.y} width={place.w} height={place.h} preserveAspectRatio="none" />
      ) : null}
      <g ref={vector} className="wb-wet-vector" data-wb-wet={state}>
        <BrushPaint stroke={stroke} scheme={scheme} />
      </g>
    </>
  );
}
