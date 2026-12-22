import { SNAPSHOT_SETTINGS } from '@openartifactsai/motion-core';
import { ExportCheckError, FrameRenderError, FrameStallError, RasterDecodeError, SnapshotLimitError } from './errors.ts';
import type { FrameSource } from './frame-source.ts';
import { MAX_RASTER_SIDE } from './raster/host.ts';
import type { RasterHost } from './raster/host.ts';
import type { ExportFrame } from './types.ts';
import { words } from './words.ts';

const fitsRaster = (side: number): boolean => side >= 1 && side <= MAX_RASTER_SIDE;

/** Draws `over` on `under` (both `pw` × `ph`) as one picture, and lets both go. */
export type LayFrame = (under: ImageBitmap, over: ImageBitmap, pw: number, ph: number) => ImageBitmap;

export const layFrame: LayFrame = (under, over, pw, ph) => {
  try {
    const picture = new OffscreenCanvas(pw, ph);
    const context = picture.getContext('2d');
    if (context === null) throw new Error('no 2d context to draw a frame on');
    context.drawImage(under, 0, 0, pw, ph);
    context.drawImage(over, 0, 0, pw, ph);
    return picture.transferToImageBitmap();
  } finally {
    under.close();
    over.close();
  }
};

/**
 * Frames from the stage, as pictures: the stage's snapshot drawn by the raster frame, over the backdrop the stage took
 * out of it when it did (`lay`). A frame the film could not draw is a FrameRenderError; one the browser held up is a
 * FrameStallError.
 */
export function stageExportFrame(source: FrameSource, raster: RasterHost, lay: LayFrame = layFrame): ExportFrame {
  return async (t, width, height) => {
    const facts = source.facts();
    if (facts === null) throw new FrameStallError(words.filmNotLoaded);
    const answer = await source.frame(t, { scale: width / facts.width, smallMedia: false, readFx: SNAPSHOT_SETTINGS.fx === 'read', smooth: false, lift: true });
    switch (answer.kind) {
      case 'unloaded':
        throw new FrameStallError(words.filmNotLoaded);
      case 'failed':
        throw answer.env ? new FrameStallError(answer.message) : new FrameRenderError(answer.message, t, answer.hold);
      case 'picture': {
        const { under } = answer;
        if (!fitsRaster(answer.pw) || !fitsRaster(answer.ph) || Math.abs(answer.pw - width) > 1 || Math.abs(answer.ph - height) > 1) {
          under?.close();
          throw new ExportCheckError(words.frameTorn, 'torn_frame');
        }
        let over: ImageBitmap;
        try {
          over = await raster.raster(answer.svg, answer.pw, answer.ph);
        } catch (error) {
          under?.close();
          if (error instanceof RasterDecodeError || error instanceof SnapshotLimitError) throw new FrameRenderError(error.message, t, true);
          throw error;
        }
        return under === undefined ? over : lay(under, over, answer.pw, answer.ph);
      }
      default: {
        const never: never = answer;
        return never;
      }
    }
  };
}
