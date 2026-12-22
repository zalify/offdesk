import { observeTime, usesTime } from '../../frame-dependency.ts';
import { readColor } from '../css-color.ts';
import { rng } from '../numbers.ts';
import type { Rgb } from '../color.ts';

export type Brush = CanvasRenderingContext2D;
export type Paint = (brush: Brush) => void;
export const clampTo = (v: number | undefined, a: number, b: number, fallback: number) =>
  v == null || !Number.isFinite(v) ? fallback : Math.min(Math.max(v, a), b);
export const rgb = (name: unknown): Rgb => {
  const [r, g, b] = readColor(name);
  return [r, g, b];
};
export function scaleFor(pixels: number | undefined, w: number, h: number) {
  const level = Math.ceil(Math.log2(clampTo(pixels, 1 / 16, 2, 1)) * 2 - 0.000001) / 2;
  return Math.min(2 ** level, Math.sqrt(4194304 / (w * h)), 8192 / w, 8192 / h);
}
export function buffer(w: number, h: number): Brush {
  const surface = document.createElement('canvas');
  surface.width = Math.max(1, Math.ceil(w));
  surface.height = Math.max(1, Math.ceil(h));
  const c = surface.getContext('2d', { willReadFrequently: true });
  if (!c) throw new Error('Could not allocate a 2D layer');
  return c;
}
export function seeded<T>(name: string | number, draw: () => T): T {
  const before = Math.random;
  try {
    Math.random = rng(name);
    return draw();
  } finally {
    Math.random = before;
  }
}

let brushColor = '';
export function withBrushColor(value: string, draw: () => void) {
  const before = brushColor;
  brushColor = value;
  try {
    draw();
  } finally {
    brushColor = before;
  }
}

// A small change in display size should preserve both the cached art and its brush stream.
export function paintKey(tool: string, name: string, width: number, height: number, ...params: (number | string)[]) {
  const size = Math.round(4 * Math.log2(width));
  const aspect = Math.round(50 * Math.log2(width / height));
  return [tool, name, `${size}x${aspect}`, ...params, brushColor].join('|');
}

export interface Painting extends HTMLCanvasElement {
  still?: boolean;
  box?: readonly [width: number, height: number, scale: number];
}
interface Tile {
  bitmap: Painting;
  bytes: number;
  frame?: number;
}

/** Bound the cache by pixel bytes. Time-dependent paints, videos and pending images or fonts can be reused within a frame. */
export class Pictures {
  private tiles = new Map<string, Tile>();
  private bytes = 0;
  private made = new Set<string>();
  readonly frame: () => number;
  constructor(frame: () => number) {
    this.frame = frame;
  }
  draw(id: string, name: string, make: (observe: (c: Brush) => void) => Painting): Painting {
    const hit = this.tiles.get(id);
    if (hit) {
      this.tiles.delete(id);
      if (hit.frame == null || hit.frame === this.frame()) {
        this.tiles.set(id, hit);
        if (hit.frame != null) usesTime();
        return hit.bitmap;
      }
      this.bytes -= hit.bytes;
    }
    let volatile = false;
    function watch(c: Brush) {
      for (const kind of ['fillText', 'strokeText', 'drawImage'] as const) {
        const original = c[kind];
        Object.defineProperty(c, kind, {
          configurable: true,
          writable: true,
          value: (...args: unknown[]) => {
            if (kind === 'drawImage') {
              const item = args[0];
              if (item instanceof HTMLVideoElement || (item instanceof HTMLImageElement && !item.complete)) usesTime();
            } else if (document.fonts.status !== 'loaded') usesTime();
            Reflect.apply(original, c, args);
          },
        });
      }
    }
    const bitmap = observeTime(
      () => {
        volatile = true;
      },
      () => seeded(name, () => make(watch)),
    );
    bitmap.still = !volatile;
    const bytes = bitmap.width * bitmap.height * 4;
    this.tiles.set(id, { bitmap, bytes, frame: volatile ? this.frame() : undefined });
    this.bytes += bytes;
    if (this.made.size < 120 && this.made.add(name).size === 120)
      console.error('FX.lens and FX.form created 120 different images. Keep their names, colors, sizes and blur radii stable.');
    for (const [key, tile] of this.tiles) {
      if (this.bytes <= 64 * 1024 * 1024 || this.tiles.size < 2) break;
      this.bytes -= tile.bytes;
      this.tiles.delete(key);
    }
    return bitmap;
  }
}

/** A texture drawn from an external image may be displayable but unreadable. */
export function pixels(c: Brush): ImageData | null {
  const { width, height } = c.canvas;
  if (!width || !height) return null;
  try {
    return c.getImageData(0, 0, width, height);
  } catch (error) {
    // DOM exceptions may come from a different frame.
    if (typeof error === 'object' && error && 'name' in error && error.name === 'SecurityError') return null;
    throw error;
  }
}
