import { watchCanvasLoss } from '../canvas-loss.ts';
import { ExportCheckError } from '../errors.ts';
import { paintWhole } from '../paint-whole.ts';
import type { ExportDimensions } from '../types.ts';
import { words } from '../words.ts';

/** Where an export's frames are drawn and read back as RGBA. */
export interface ExportSurface {
  paint(image: CanvasImageSource | null): void;
  pixels(): Uint8ClampedArray<ArrayBuffer>;
  /** Each read gives the caller its own buffer, safe to detach after use. */
  freshPixels?: boolean;
  /** Starts watching the canvas: the check says whether the browser took it away. */
  watchLoss?(): () => boolean;
}

export type SurfaceMaker = (size: ExportDimensions) => ExportSurface;

/** A canvas the output's size; with no `backdrop`, what a frame leaves clear stays transparent. */
export function surfaceOn(size: ExportDimensions, backdrop: string | null): ExportSurface {
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d', backdrop === null ? { willReadFrequently: true } : { alpha: false, willReadFrequently: true });
  if (context === null) throw new ExportCheckError(words.noCanvas, 'no_canvas');
  context.imageSmoothingQuality = 'high';
  const readBack = (): Uint8ClampedArray<ArrayBuffer> => context.getImageData(0, 0, canvas.width, canvas.height).data;
  return { paint: (image) => paintWhole(context, image, backdrop), pixels: readBack, freshPixels: true, watchLoss: () => watchCanvasLoss(canvas, context) };
}

/** A GIF's frames are drawn on black. */
export const createOpaqueSurface: SurfaceMaker = (size) => surfaceOn(size, '#000');
