/**
 * One look painting job, as the look worker (or the page, without workers)
 * runs it: parse the vetted drawing, paint it in the look, and encode the
 * pixels as PNG on an offscreen canvas.
 */

import { paintDrawingLook, type ColorScheme } from '@openartifactsai/whiteboard-core';
import { parseRestylableDrawnSvg } from '../export/drawn-svg.ts';
import { canvasReadsBackFaithfully } from '../lib/canvas-probe.ts';
import type { RasterLook } from '../lib/drawing-looks.ts';

/** A drawing to paint in a look. */
export interface LookJob {
  id: number;
  /** The vetted SVG source. */
  svg: string;
  look: RasterLook;
  scheme: ColorScheme;
  width: number;
  height: number;
}

/** A painted look (`null` when the drawing could not be painted). */
export interface LookJobResult {
  id: number;
  blob: Blob | null;
}

let faithfulCanvas: boolean | undefined;

/** Whether this thread's canvases give pixels back as written (checked once). */
export function canvasIsFaithful(): boolean {
  if (faithfulCanvas === undefined) {
    const ctx = new OffscreenCanvas(8, 8).getContext('2d', { willReadFrequently: true });
    faithfulCanvas = ctx !== null && canvasReadsBackFaithfully(ctx);
  }
  return faithfulCanvas;
}

/**
 * Paints a job; `null` when the drawing cannot be painted, there is no
 * offscreen canvas or the canvas adds noise (the drawing then shows unpainted).
 */
export async function paintLookJob(job: LookJob): Promise<Blob | null> {
  try {
    if (typeof OffscreenCanvas === 'undefined' || !canvasIsFaithful()) return null;
    const drawing = parseRestylableDrawnSvg(job.svg, job.look);
    const painting = drawing === undefined ? undefined : paintDrawingLook(drawing.root, drawing.shut, job.look, job.width, job.scheme === 'dark', drawing.layers);
    if (painting === undefined) return null;
    const canvas = new OffscreenCanvas(painting.wide, painting.tall);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.putImageData(new ImageData(painting.rgba, painting.wide, painting.tall), 0, 0);
    return await canvas.convertToBlob({ type: 'image/png' });
  } catch {
    return null;
  }
}
