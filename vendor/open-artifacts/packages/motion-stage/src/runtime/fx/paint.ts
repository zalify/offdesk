import { rgbaText } from './color.ts';
import type { Rgb } from './color.ts';
import { hash, rng } from './numbers.ts';

/** A 2D context a step paints on: the backdrop's own, or an offscreen one from `FX.mk`. */
export type Paintable = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** What a paint is told of the picture: film size, real size, real pixels per film pixel, and the film's clock. */
export interface Frame {
  W: number;
  H: number;
  pw: number;
  ph: number;
  px: number;
  T: number;
}

/** An offscreen 2D context of `w` by `h` real pixels. */
export function makeLayer(w: number, h: number): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(Number(w) || 1));
  canvas.height = Math.max(1, Math.round(Number(h) || 1));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('this browser gives no 2d canvas');
  return context;
}

/** A gradient stop: a color spread evenly with the others, or `[at, color]`. */
export type Stop = string | readonly [number, string];

function addStops(gradient: CanvasGradient, stops: readonly unknown[]): CanvasGradient {
  const last = Math.max(1, stops.length - 1);
  stops.forEach((stop, i) => {
    if (Array.isArray(stop)) gradient.addColorStop(Number(stop[0]), String(stop[1]));
    else gradient.addColorStop(i / last, String(stop));
  });
  return gradient;
}

export const linear = (c: Paintable, x0: number, y0: number, x1: number, y1: number, stops: readonly unknown[]): CanvasGradient =>
  addStops(c.createLinearGradient(x0, y0, x1, y1), stops);

export const radial = (c: Paintable, x: number, y: number, r0: number, r1: number, stops: readonly unknown[]): CanvasGradient =>
  addStops(c.createRadialGradient(x, y, r0, x, y, r1), stops);

/** A soft round light at x, y of radius r, laid on by screen unless `blend` says otherwise. */
export function glowAt(c: Paintable, x: number, y: number, r: number, color: Rgb, a: number, blend: GlobalCompositeOperation): void {
  if (!(r > 0)) return;
  c.save();
  c.globalCompositeOperation = blend;
  c.fillStyle = radial(c, x, y, 0, r, [
    [0, rgbaText(color, a)],
    [0.25, rgbaText(color, a / 2)],
    [0.6, rgbaText(color, a * 0.12)],
    [1, rgbaText(color, 0)],
  ]);
  c.fillRect(x - r, y - r, 2 * r, 2 * r);
  c.restore();
}

const GRAIN_SIDE = 256;
let grainTile: HTMLCanvasElement | null = null;

/** One tile of grey specks, the same on every computer. */
function grainTexture(): HTMLCanvasElement {
  if (grainTile) return grainTile;
  const layer = makeLayer(GRAIN_SIDE, GRAIN_SIDE);
  const image = layer.createImageData(GRAIN_SIDE, GRAIN_SIDE);
  const next = rng(5);
  for (let at = 0; at < image.data.length; at += 4) {
    const v = 128 + 127 * (next() + next() - 1);
    image.data[at] = v;
    image.data[at + 1] = v;
    image.data[at + 2] = v;
    image.data[at + 3] = 255;
  }
  layer.putImageData(image, 0, 0);
  grainTile = layer.canvas;
  return grainTile;
}

/** Film grain over the whole picture at strength `a`, moving 24 times a second of the film's clock. */
export function grainOver(c: Paintable, f: Frame, a: number, blend: GlobalCompositeOperation): void {
  const pattern = c.createPattern(grainTexture(), 'repeat');
  if (!pattern) return;
  const tick = Math.floor(f.T * 24);
  const size = Math.max(1, f.px * 1.5);
  c.save();
  c.setTransform(size, 0, 0, size, -hash(tick) * GRAIN_SIDE * size, -hash(tick + 0.5) * GRAIN_SIDE * size);
  c.globalAlpha = Math.max(0, Math.min(1, a));
  c.globalCompositeOperation = blend;
  c.fillStyle = pattern;
  c.fillRect(0, 0, f.pw / size + GRAIN_SIDE, f.ph / size + GRAIN_SIDE);
  c.restore();
}

/** Edges darkened toward `color`, clear in the middle. */
export function vignetteOver(c: Paintable, f: Frame, a: number, color: Rgb): void {
  const diagonal = Math.hypot(f.W, f.H);
  c.save();
  c.setTransform(f.px, 0, 0, f.px, 0, 0);
  c.fillStyle = radial(c, f.W / 2, f.H / 2, diagonal * 0.22, diagonal * 0.54, [rgbaText(color, 0), rgbaText(color, a)]);
  c.fillRect(0, 0, f.W, f.H);
  c.restore();
}

const BLOOM_STEPS = [4, 8, 16, 32];
let bloomLayers: { pw: number; ph: number; layers: CanvasRenderingContext2D[] } | null = null;

/** Light that spills from the brightest parts of what is painted so far, laid over it by screen. */
export function bloomOver(c: Paintable, f: Frame, a: number): void {
  if (!bloomLayers || bloomLayers.pw !== f.pw || bloomLayers.ph !== f.ph)
    bloomLayers = { pw: f.pw, ph: f.ph, layers: BLOOM_STEPS.map((d) => makeLayer(Math.max(2, Math.floor(f.pw / d)), Math.max(2, Math.floor(f.ph / d)))) };
  const layers = bloomLayers.layers;
  const first = layers[0];
  if (!first) return;
  first.globalCompositeOperation = 'copy';
  first.drawImage(c.canvas, 0, 0, first.canvas.width, first.canvas.height);
  first.globalCompositeOperation = 'multiply';
  first.drawImage(first.canvas, 0, 0);
  first.drawImage(first.canvas, 0, 0);
  for (let i = 1; i < layers.length; i++) {
    const to = layers[i];
    const from = layers[i - 1];
    if (!to || !from) continue;
    to.globalCompositeOperation = 'copy';
    to.drawImage(from.canvas, 0, 0, to.canvas.width, to.canvas.height);
  }
  for (let i = layers.length - 2; i >= 1; i--) {
    const to = layers[i];
    const from = layers[i + 1];
    if (!to || !from) continue;
    to.globalCompositeOperation = 'lighter';
    to.globalAlpha = 0.7;
    to.drawImage(from.canvas, 0, 0, to.canvas.width, to.canvas.height);
    to.globalAlpha = 1;
  }
  const spread = layers[1];
  if (!spread) return;
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalCompositeOperation = 'screen';
  c.globalAlpha = Math.max(0, Math.min(1, a));
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = 'high';
  c.drawImage(spread.canvas, 0, 0, f.pw, f.ph);
  c.restore();
}

/** A picture's size, whatever kind it is. */
function sizeOf(picture: CanvasImageSource): { w: number; h: number } {
  if (picture instanceof HTMLImageElement) return { w: picture.naturalWidth, h: picture.naturalHeight };
  if (picture instanceof HTMLVideoElement) return { w: picture.videoWidth, h: picture.videoHeight };
  if (picture instanceof SVGImageElement) return { w: picture.width.baseVal.value, h: picture.height.baseVal.value };
  if ('displayWidth' in picture) return { w: picture.displayWidth, h: picture.displayHeight };
  return { w: Number(picture.width) || 0, h: Number(picture.height) || 0 };
}

/** The picture filling a `w` by `h` box centered on the origin, cropped to keep its shape. */
export function coverBox(c: Paintable, picture: CanvasImageSource, w: number, h: number): void {
  const size = sizeOf(picture);
  if (!(size.w > 0 && size.h > 0 && w > 0 && h > 0)) return;
  const k = Math.min(size.w / w, size.h / h);
  const sw = w * k;
  const sh = h * k;
  c.drawImage(picture, (size.w - sw) / 2, (size.h - sh) / 2, sw, sh, -w / 2, -h / 2, w, h);
}
