/**
 * How the page side of `sample` makes a picked image small enough to travel, before it leaves the page: decoded
 * (turned upright), scaled to about `SAMPLE_IMAGE_TARGET_PIXELS` and at most `SAMPLE_IMAGE_MAX_SIDE` on its longest
 * side, and encoded again (JPEG for a photo, PNG or WebP when it has transparency) until it fits its share of the call's
 * byte budget. A small image that already fits goes as picked.
 *
 * The decisions are plain functions, tested in Node; the canvas work is behind {@link ImageCodec}, which a browser
 * gives (`browserImageCodec`) and a test fakes. client/sample.ts imports this file; a build bundles the two, and the
 * local environment joins it in front of sample.ts from source (local.ts), so it imports values only from the
 * protocol's sample.ts, and its top-level names are its own.
 */

import { SAMPLE_IMAGE_MAX_BYTES, SAMPLE_IMAGE_MAX_SIDE, SAMPLE_IMAGE_TARGET_PIXELS, SAMPLE_IMAGES_MAX_TOTAL_BYTES, SAMPLE_MAX_IMAGE_INPUT_PIXELS, SAMPLE_MAX_IMAGE_INPUT_SIDE } from '@openartifactsai/protocol/sample';

/** An image drawn at one size, ready to encode. */
export interface DrawnImage {
  /** Some pixel is not fully opaque. */
  alpha: boolean;
  /** The drawing encoded as `type`; null when the browser cannot (or gives another type). */
  encode(type: string, quality?: number): Promise<Blob | null>;
}

/** A decoded image (already upright), drawn at any size. */
export interface DecodedImage {
  width: number;
  height: number;
  draw(width: number, height: number): Promise<DrawnImage>;
  close(): void;
}

/** What decodes and draws; null from {@link browserImageCodec} where the page has no canvas. */
export interface ImageCodec {
  decode(blob: Blob): Promise<DecodedImage>;
}

/** One way to encode: a size, a type, a quality (lossy types only). */
export interface ImageAttempt {
  width: number;
  height: number;
  type: 'image/jpeg' | 'image/png' | 'image/webp';
  quality?: number;
}

/** What preparing one image gives: the bytes to send, or why it cannot go. */
export type PreparedImage = { blob: Blob; kept: boolean } | { problem: string };

/** The scales tried after the first, as fractions of it, when an encoding is still over budget. */
const SAMPLE_IMAGE_STEPS = [1, 0.75, 0.5, 0.35] as const;
const SAMPLE_IMAGE_PHOTO = [0.85, 0.72, 0.6] as const;
const SAMPLE_IMAGE_KEEPABLE = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

/** Each image's share of a call of `count` images: at most `SAMPLE_IMAGE_MAX_BYTES`, the total at most `SAMPLE_IMAGES_MAX_TOTAL_BYTES`. */
export function imageByteBudget(count: number): number {
  return Math.min(SAMPLE_IMAGE_MAX_BYTES, Math.floor(SAMPLE_IMAGES_MAX_TOTAL_BYTES / Math.max(1, count)));
}

/** Why an image of this size is not taken at all (too wide or too many pixels to decode), or null. */
export function imageInputProblem(width: number, height: number): string | null {
  if (!(width > 0 && height > 0)) return 'it has no pixels';
  if (Math.max(width, height) > SAMPLE_MAX_IMAGE_INPUT_SIDE) return `it is over ${SAMPLE_MAX_IMAGE_INPUT_SIDE} pixels on a side`;
  if (width * height > SAMPLE_MAX_IMAGE_INPUT_PIXELS) return `it is over ${SAMPLE_MAX_IMAGE_INPUT_PIXELS} pixels`;
  return null;
}

/** The scale that brings an image to about the target pixels and within the longest side; never above 1. */
export function imageScale(width: number, height: number): number {
  return Math.min(1, Math.sqrt(SAMPLE_IMAGE_TARGET_PIXELS / (width * height)), SAMPLE_IMAGE_MAX_SIDE / Math.max(width, height));
}

/** An image's size at `scale`, whole pixels, at least one each way, the longest side within the cap. */
export function scaledSize(width: number, height: number, scale: number): { width: number; height: number } {
  const w = Math.max(1, Math.min(SAMPLE_IMAGE_MAX_SIDE, Math.round(width * scale)));
  const h = Math.max(1, Math.min(SAMPLE_IMAGE_MAX_SIDE, Math.round(height * scale)));
  return { width: w, height: h };
}

/**
 * Whether the picked file can go as it is: a type a model takes, already within the size the scale allows, within its
 * byte budget, and (a JPEG) without an EXIF rotation a model may not apply.
 */
export function keepsAsPicked(type: string, bytes: number, width: number, height: number, budget: number, rotated: boolean): boolean {
  return SAMPLE_IMAGE_KEEPABLE.has(type) && imageScale(width, height) >= 1 && bytes <= budget && !rotated;
}

/**
 * The encodings to try, in order, for an image of this size: at the scale that fits, then smaller; for each, PNG then
 * WebP when it has transparency, else JPEG at falling qualities. The first that fits the budget is sent.
 */
export function imageAttempts(width: number, height: number, alpha: boolean): ImageAttempt[] {
  const first = imageScale(width, height);
  const out: ImageAttempt[] = [];
  const seen = new Set<string>();
  for (const step of SAMPLE_IMAGE_STEPS) {
    const size = scaledSize(width, height, first * step);
    const key = `${size.width}x${size.height}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (alpha) {
      out.push({ ...size, type: 'image/png' }, { ...size, type: 'image/webp', quality: 0.9 }, { ...size, type: 'image/webp', quality: 0.75 });
    } else {
      for (const quality of SAMPLE_IMAGE_PHOTO) out.push({ ...size, type: 'image/jpeg', quality });
    }
  }
  return out;
}

/**
 * Whether a JPEG's EXIF orientation turns it (any value but 1), read from its first bytes. Anything that is not a JPEG
 * with that tag is not turned.
 */
export function jpegRotated(bytes: Uint8Array): boolean {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return false;
    const marker = bytes[at + 1]!;
    if (marker === 0xda || marker === 0xd9) return false;
    const length = (bytes[at + 2]! << 8) | bytes[at + 3]!;
    if (length < 2) return false;
    if (marker === 0xe1 && at + 10 <= bytes.length && String.fromCharCode(...bytes.subarray(at + 4, at + 8)) === 'Exif') {
      return exifOrientation(bytes.subarray(at + 10, Math.min(bytes.length, at + 2 + length))) > 1;
    }
    at += 2 + length;
  }
  return false;
}

/** The orientation tag (0x0112) of an EXIF TIFF block, or 1. */
function exifOrientation(tiff: Uint8Array): number {
  if (tiff.length < 8) return 1;
  const little = tiff[0] === 0x49 && tiff[1] === 0x49;
  if (!little && !(tiff[0] === 0x4d && tiff[1] === 0x4d)) return 1;
  const u16 = (i: number): number => (i + 2 > tiff.length ? 0 : little ? tiff[i]! | (tiff[i + 1]! << 8) : (tiff[i]! << 8) | tiff[i + 1]!);
  const u32 = (i: number): number => (i + 4 > tiff.length ? 0 : little ? u16(i) + u16(i + 2) * 0x10000 : u16(i) * 0x10000 + u16(i + 2));
  const dir = u32(4);
  const entries = u16(dir);
  for (let i = 0; i < entries; i++) {
    const entry = dir + 2 + i * 12;
    if (entry + 12 > tiff.length) return 1;
    if (u16(entry) === 0x0112) return u16(entry + 8) || 1;
  }
  return 1;
}

/** The first 64 KB of a file, where a JPEG's EXIF block is. */
async function headOf(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.slice(0, 65_536).arrayBuffer());
}

/**
 * One picked image made ready to travel within `budget` bytes. Without a codec (no canvas here) a file that already
 * fits goes as picked and a larger one cannot go.
 */
export async function prepareImage(blob: Blob, budget: number, codec: ImageCodec | null): Promise<PreparedImage> {
  const rotated = blob.type === 'image/jpeg' && jpegRotated(await headOf(blob));
  if (!codec) {
    if (SAMPLE_IMAGE_KEEPABLE.has(blob.type) && blob.size <= budget && !rotated) return { blob, kept: true };
    return { problem: `it is ${blob.size} bytes, over the ${budget} this call allows, and this page cannot downsize images` };
  }
  let image: DecodedImage;
  try {
    image = await codec.decode(blob);
  } catch (error) {
    return { problem: `it could not be decoded (${(error as Error)?.message ?? error})` };
  }
  try {
    const tooBig = imageInputProblem(image.width, image.height);
    if (tooBig) return { problem: tooBig };
    if (keepsAsPicked(blob.type, blob.size, image.width, image.height, budget, rotated)) return { blob, kept: true };
    let drawn: { key: string; image: DrawnImage } | null = null;
    // Transparency is read once, at the first size: a smaller drawing of the same image has the same.
    let alpha: boolean | null = null;
    const first = scaledSize(image.width, image.height, imageScale(image.width, image.height));
    if (blob.type !== 'image/jpeg') {
      drawn = { key: `${first.width}x${first.height}`, image: await image.draw(first.width, first.height) };
      alpha = drawn.image.alpha;
    }
    for (const attempt of imageAttempts(image.width, image.height, alpha === true)) {
      const key = `${attempt.width}x${attempt.height}`;
      if (!drawn || drawn.key !== key) drawn = { key, image: await image.draw(attempt.width, attempt.height) };
      const out = await drawn.image.encode(attempt.type, attempt.quality);
      if (out && out.type === attempt.type && out.size > 0 && out.size <= budget) return { blob: out, kept: false };
    }
    return { problem: `it could not be made smaller than ${budget} bytes` };
  } finally {
    image.close();
  }
}

/** The page's canvas as an {@link ImageCodec}: `createImageBitmap` (upright) and an OffscreenCanvas or a <canvas>. */
export function browserImageCodec(): ImageCodec | null {
  const g = globalThis as unknown as {
    createImageBitmap?: (blob: Blob, options?: Record<string, unknown>) => Promise<ImageBitmap>;
    OffscreenCanvas?: new (w: number, h: number) => OffscreenCanvas;
    document?: Document;
  };
  if (typeof g.createImageBitmap !== 'function') return null;
  const hasOffscreen = typeof g.OffscreenCanvas === 'function';
  if (!hasOffscreen && !g.document?.createElement) return null;
  const canvasOf = (w: number, h: number): OffscreenCanvas | HTMLCanvasElement => {
    if (hasOffscreen) return new g.OffscreenCanvas!(w, h);
    const c = g.document!.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  };
  return {
    async decode(blob) {
      const bitmap = await g.createImageBitmap!(blob, { imageOrientation: 'from-image' });
      return {
        width: bitmap.width,
        height: bitmap.height,
        close: () => bitmap.close(),
        async draw(width, height) {
          const canvas = canvasOf(width, height);
          const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
          if (!ctx) throw new Error('no 2d canvas');
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(bitmap, 0, 0, width, height);
          let alpha = false;
          try {
            const data = ctx.getImageData(0, 0, width, height).data;
            for (let i = 3; i < data.length; i += 4) {
              if (data[i] !== 255) {
                alpha = true;
                break;
              }
            }
          } catch {
            alpha = true;
          }
          return {
            alpha,
            encode: (type, quality) => {
              if ('convertToBlob' in canvas) return canvas.convertToBlob({ type, quality }).catch(() => null);
              return new Promise<Blob | null>((resolve) => (canvas as HTMLCanvasElement).toBlob(resolve, type, quality));
            },
          };
        },
      };
    },
  };
}
