/**
 * A canvas over the layer that draws marks (`draw.ts`) at the screen's pixel ratio, sized to its box; its backing
 * store follows the box and the ratio, each changing without the other.
 */

import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { canvasMeasure } from './draw.ts';
import type { MeasureText } from './model.ts';
import { pixelRatioOf, watchPixelRatio } from './pixel-ratio.ts';

export interface MarksCanvasProps {
  /** Draws on the context, in layer pixels (the ratio is already applied). */
  draw(ctx: CanvasRenderingContext2D, measure: MeasureText): void;
  /**
   * Checked on every frame, for a camera that moves without a render (a board panned in place): `true` redraws.
   */
  stale?(): boolean;
  /** The measurer of this canvas, once it has one. */
  onMeasure?(measure: MeasureText): void;
  className?: string;
}

/** Marks drawn over the box of the nearest positioned parent; presses go through. */
export function MarksCanvas({ draw, stale, onMeasure, className }: MarksCanvasProps): ReactNode {
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = useRef({ width: 0, height: 0, ratio: 1 });
  const measure = useRef<MeasureText | null>(null);
  const drawing = useRef(draw);
  drawing.current = draw;
  const checking = useRef(stale);
  checking.current = stale;
  const watches = Boolean(stale);

  const paint = (): void => {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx) return;
    const { width, height, ratio } = size.current;
    if (el.width !== Math.round(width * ratio) || el.height !== Math.round(height * ratio)) {
      el.width = Math.round(width * ratio);
      el.height = Math.round(height * ratio);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, el.width, el.height);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    if (!measure.current) {
      // Its own context: measuring sets the font.
      const other = document.createElement('canvas').getContext('2d');
      measure.current = other ? canvasMeasure(other) : null;
      if (measure.current) onMeasure?.(measure.current);
    }
    if (measure.current) drawing.current(ctx, measure.current);
  };

  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const resize = (): void => {
      const box = el.getBoundingClientRect();
      size.current = { width: box.width, height: box.height, ratio: pixelRatioOf(window) };
      paint();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    // A sharper screen or a zoom that leaves the box the same size: the backing store follows the ratio.
    const unwatch = watchPixelRatio(window, resize);
    return () => {
      observer.disconnect();
      unwatch();
    };
  }, []);

  // Every render draws again (the marks, the camera or the selection changed).
  useLayoutEffect(() => paint());

  useEffect(() => {
    if (!watches) return;
    let frame = requestAnimationFrame(function tick() {
      if (checking.current?.()) paint();
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [watches]);

  return <canvas ref={canvas} aria-hidden="true" data-annotate-canvas="" className={className} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} />;
}
