/**
 * One wet painting job, as the wet stroke worker (or the page, without
 * workers) runs it: lay the stroke's paint and encode the pixels as PNG on
 * an offscreen canvas. A job named `warm` only readies the paper and grain
 * textures for a scale.
 */

import { paintWetStroke, warmWetPaint, type ColorScheme, type WetStroke } from '@openartifactsai/whiteboard-core';
import { canvasIsFaithful } from './drawing-look-paint.ts';

/** A stroke to paint wet. */
export interface WetJob {
  id: number;
  stroke: WetStroke;
  seed: number;
  scale: number;
  scheme: ColorScheme;
  /** Only ready the textures for `scale`. */
  warm?: boolean;
}

/** A wet painting: its PNG and its box in the stroke's own units. */
export interface WetJobPainting {
  blob: Blob;
  left: number;
  top: number;
  w: number;
  h: number;
}

/** A job's answer (`null` when the stroke could not be painted). */
export interface WetJobResult {
  id: number;
  painting: WetJobPainting | null;
}

/** True when wet paint can be laid and encoded on this thread. */
export function wetEngineReady(): boolean {
  return typeof OffscreenCanvas !== 'undefined' && canvasIsFaithful();
}

/** Paints a job; `null` when the stroke has no paint, there is no offscreen canvas or the canvas adds noise. */
export async function paintWetJob(job: WetJob): Promise<WetJobPainting | null> {
  try {
    if (job.warm === true) {
      warmWetPaint(job.scale);
      return null;
    }
    if (!wetEngineReady()) return null;
    const painting = paintWetStroke(job.stroke, job.seed, job.scale, job.scheme);
    if (painting === undefined) return null;
    const canvas = new OffscreenCanvas(painting.wide, painting.tall);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.putImageData(new ImageData(painting.rgba, painting.wide, painting.tall), 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    return { blob, left: painting.left, top: painting.top, w: painting.w, h: painting.h };
  } catch {
    return null;
  }
}
