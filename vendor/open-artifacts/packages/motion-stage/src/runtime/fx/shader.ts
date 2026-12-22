import { uniforms } from './backdrop.ts';
import type { GlPainter, Surface } from './gl.ts';
import type { UniformValue } from './glsl.ts';

type Draw = (inputs?: Record<string, unknown>) => HTMLCanvasElement;

function physicalSize(side: number) {
  return Number.isFinite(side) ? Math.min(8192, Math.max(1, Math.floor(side))) : 1;
}

function output(surface: Surface) {
  const canvas = document.createElement('canvas');
  canvas.width = surface.width;
  canvas.height = surface.height;
  const sink = 'transferToImageBitmap' in surface ? canvas.getContext('bitmaprenderer') : null;
  return (source: Surface) => {
    if (sink && 'transferToImageBitmap' in source) {
      const picture = source.transferToImageBitmap();
      sink.transferFromImageBitmap(picture);
    } else {
      const paint = canvas.getContext('2d');
      if (!paint) throw new Error('Cannot display the shader result on this device.');
      paint.globalCompositeOperation = 'copy';
      paint.drawImage(source, 0, 0);
    }
    return canvas;
  };
}

/** Programs share a WebGL context. A film can keep and composite several results at once. */
export function shader(painter: Pick<GlPainter, 'draw' | 'compile'>, w: number, h: number, source: string): Draw {
  const width = physicalSize(w);
  const height = physicalSize(h);
  painter.compile(source);
  const latest = new Map<string, UniformValue>();
  let present: ReturnType<typeof output> | undefined;
  return (inputs = {}) => {
    const update = uniforms(new Map(Object.entries(inputs)));
    for (const [key, value] of update) latest.set(key, value);
    const surface = painter.draw(source, width, height, width, height, latest);
    present ??= output(surface);
    return present(surface);
  };
}
