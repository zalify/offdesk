import type { Box } from './boxes.ts';

const step = 5;
const scratch = new WeakMap<HTMLCanvasElement, CanvasRenderingContext2D>();

/** Sample a small bitmap instead of reading the full canvas. A solid backdrop adds no subject. */
export function cells(pixels: Uint8ClampedArray, cols: number, rows: number): string[] {
  const out: string[] = [];
  for (let row = 0; row < rows; row++)
    for (let col = 0; col < cols; col++) {
      let hash = 0;
      let contrast = 0;
      let first = 0;
      for (let dy = 0; dy < step; dy++)
        for (let dx = 0; dx < step; dx++) {
          const i = ((row * step + dy) * cols * step + col * step + dx) * 4;
          const value = pixels[i + 3]! < 20 ? 0 : 1 + (pixels[i]! >> 4) * 256 + (pixels[i + 1]! >> 4) * 16 + (pixels[i + 2]! >> 4);
          if (!dx && !dy) first = value;
          if (first !== value) contrast++;
          hash = (Math.imul(hash, 31) + value) | 0;
        }
      out.push(contrast ? hash.toString(36) : '');
    }
  return out;
}

/** An authored canvas may change without its DOM bounds moving. Keep its drawing context and pixel buffer untouched. */
export function sampleCanvas(canvas: HTMLCanvasElement, frame: Box, cols: number, rows: number): string[] | null {
  const w = cols * step,
    h = rows * step;
  if (canvas.width === 0 || canvas.height === 0 || w < 1 || h < 1 || h > 2048) return null;
  let c = scratch.get(canvas);
  if (!c) {
    const created = canvas.ownerDocument.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (!created) return null;
    scratch.set(canvas, created);
    c = created;
  }
  if (c.canvas.width !== w || c.canvas.height !== h) {
    c.canvas.width = w;
    c.canvas.height = h;
  } else c.clearRect(0, 0, w, h);
  try {
    const box = canvas.getBoundingClientRect();
    c.drawImage(
      canvas,
      ((box.left - frame.x) / frame.w) * w,
      ((box.top - frame.y) / frame.h) * h,
      (box.width / frame.w) * w,
      (box.height / frame.h) * h,
    );
    return cells(c.getImageData(0, 0, w, h).data, cols, rows);
  } catch {
    // A cross-origin picture can prevent readback for the lifetime of the bitmap.
    scratch.delete(canvas);
    return null;
  }
}
