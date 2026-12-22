/** Small stills of the film's pictures for the Media tab, read two files at a time and kept for the page's life. */

import { readPhotoPixels } from '@openartifactsai/motion-core';
import { assetBytes } from '../host/assets.ts';
import { fetchableRef, tileFrame } from '../laid/tiles.ts';

/** Stills are drawn this many pixels tall. */
export const STILL_PX = 160;
/** At most this many files are read at once. */
export const READS_AT_ONCE = 2;

const pictures = new Map<string, Promise<HTMLCanvasElement | null>>();
const looks = new WeakMap<HTMLCanvasElement, { logo: boolean; light: number }>();
let reading = 0;
const waiting: (() => void)[] = [];

async function turn<T>(read: () => Promise<T>): Promise<T> {
  if (reading >= READS_AT_ONCE) await new Promise<void>((resolve) => waiting.push(resolve));
  reading += 1;
  try {
    return await read();
  } finally {
    reading -= 1;
    waiting.shift()?.();
  }
}

async function drawPicture(ref: string): Promise<HTMLCanvasElement | null> {
  const bytes = await assetBytes(ref);
  if (bytes === null || typeof document === 'undefined' || typeof createImageBitmap !== 'function') return null;
  try {
    const bitmap = await createImageBitmap(new Blob([bytes.slice(0)]));
    const canvas = document.createElement('canvas');
    canvas.height = Math.min(STILL_PX, bitmap.height);
    canvas.width = Math.max(1, Math.round((canvas.height * bitmap.width) / bitmap.height));
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvas;
  } catch {
    return null;
  }
}

/** A still of the picture file. */
export function pictureStill(ref: string): Promise<HTMLCanvasElement | null> {
  if (!fetchableRef(ref)) return Promise.resolve(null);
  let kept = pictures.get(ref);
  if (kept === undefined) {
    kept = turn(() => drawPicture(ref));
    pictures.set(ref, kept);
    void kept.then((canvas) => {
      if (canvas === null) pictures.delete(ref);
    });
  }
  return kept;
}

/** A frame of the video file at `second`, read in turn with the rest. */
export const videoStill = (ref: string, second: number): Promise<HTMLCanvasElement | null> => turn(() => tileFrame(ref, second));

/** Whether a still is a see-through logo, and how light what shows of it is (0 to 1). */
export function stillLook(canvas: HTMLCanvasElement): { logo: boolean; light: number } {
  let look = looks.get(canvas);
  if (look === undefined) {
    let pixels: ArrayLike<number> = [];
    try {
      pixels = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data ?? [];
    } catch {
      pixels = [];
    }
    look = readPhotoPixels(pixels);
    looks.set(canvas, look);
  }
  return look;
}
