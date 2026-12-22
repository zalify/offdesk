/**
 * Brush strokes in wet paint for pictures of the board: each crayon, marker
 * and brush stroke is painted once per picture scale and scheme, on a canvas
 * of its own, as a picture draws it. Painting stops once it has taken
 * {@link WET_PICTURE_BUDGET_MS}; the strokes left draw in vector paint.
 */

import { isWetBrush, paintWetStroke, wetStrokeSeed, type ColorScheme, type StrokeElement, type DrawingStroke } from '@openartifactsai/whiteboard-core';
import { wetStrokeKey } from '../lib/wet-strokes.ts';

/** How long the wet paint of one picture's strokes may take, ms. */
export const WET_PICTURE_BUDGET_MS = 8000;

/** A stroke's wet paint: its canvas and its box in the stroke's own units. */
export interface WetStrokePicture {
  image: HTMLCanvasElement;
  left: number;
  top: number;
  w: number;
  h: number;
}

/** Wet paint painted for pictures, kept while they are drawn (all the frames of an animation share it). */
export interface WetStrokePictures {
  /** A stroke's wet paint at `scale` pixels per board unit; `undefined` to draw it in vector paint. */
  paint(stroke: StrokeElement & { edit?: DrawingStroke }, scheme: ColorScheme, scale: number, seed?: number): WetStrokePicture | undefined;
  /** Lets the canvases go. */
  release(): void;
}

/** A new keeper of wet paint for pictures. */
export function wetStrokePictures(budgetMs: number = WET_PICTURE_BUDGET_MS): WetStrokePictures {
  const kept = new Map<string, WetStrokePicture | null>();
  let spent = 0;
  return {
    paint(stroke, scheme, scale, seed) {
      if (!isWetBrush(stroke.brush)) return undefined;
      const input = { id: stroke.id, points: stroke.points, width: stroke.width, color: stroke.color, brush: stroke.brush, wet: stroke.wet, edit: stroke.edit };
      const key = wetStrokeKey(input, scheme, scale, seed);
      const known = kept.get(key);
      if (known !== undefined) return known ?? undefined;
      if (spent >= budgetMs) return undefined;
      const start = performance.now();
      let picture: WetStrokePicture | null = null;
      try {
        const painting = paintWetStroke(input, seed ?? wetStrokeSeed(stroke.id), scale, scheme);
        const canvas = painting === undefined ? undefined : Object.assign(document.createElement('canvas'), { width: painting.wide, height: painting.tall });
        const ctx = canvas?.getContext('2d');
        if (painting !== undefined && canvas !== undefined && ctx) {
          ctx.putImageData(new ImageData(painting.rgba, painting.wide, painting.tall), 0, 0);
          picture = { image: canvas, left: painting.left, top: painting.top, w: painting.w, h: painting.h };
        }
      } catch {
        picture = null;
      }
      spent += performance.now() - start;
      kept.set(key, picture);
      return picture ?? undefined;
    },
    release() {
      for (const picture of kept.values()) if (picture !== null) picture.image.width = 0;
      kept.clear();
    },
  };
}
