/**
 * The picture posted with an annotated comment: what it shows (what was in view when it was posted, and the anchor's box
 * and the marks' bounds with 80 screen pixels round them where they reach past it), at what scale (screen resolution, the longest side at most 1600 pixels), the marks drawn on the
 * editor's picture of the content, a 320-pixel-wide thumbnail, and the base64 the host takes.
 *
 * The maths is pure; {@link composePicture} needs a browser (canvas, `createImageBitmap`).
 */

import type { CommentAnnotationInput } from '@openartifactsai/runtime';
import { drawMarks } from './draw.ts';
import { markToScreen, unionBox } from './model.ts';
import { ANNOTATE_LIMITS, type AnnotationBox, type AnnotationMark, type AnnotationPictureUpload } from './types.ts';

/** Room round the anchor and the marks, in screen pixels. */
export const PICTURE_PAD = 80;
/** How long taking the picture may take before the composer says it failed, ms. */
export const PICTURE_TIMEOUT_MS = 3000;
/** Keep thin strokes visible after the thumbnail is reduced and WebP-compressed. */
export const THUMB_STROKE_WIDTH = 3;

/**
 * The box (space units) a picture shows: what was in view (`view`), so the marks come with what they are about and what
 * is round them, as the person saw it; and the anchor's box and the marks' bounds with `PICTURE_PAD` screen pixels round
 * them (`zoom`: screen pixels per unit), where they reach past the view or there is none. Kept inside `bounds` when the
 * space has them.
 */
export function pictureBox(anchor: AnnotationBox | null, marks: AnnotationBox | null, zoom: number, bounds: AnnotationBox | null = null, view: AnnotationBox | null = null): AnnotationBox | null {
  const core = anchor && marks ? unionBox(anchor, marks) : (anchor ?? marks);
  if (!core) return null;
  const pad = PICTURE_PAD / (zoom || 1);
  const padded = { x: core.x - pad, y: core.y - pad, w: core.w + 2 * pad, h: core.h + 2 * pad };
  let box = view && view.w > 0 && view.h > 0 ? unionBox(view, padded) : padded;
  if (bounds) {
    const left = Math.max(box.x, bounds.x);
    const top = Math.max(box.y, bounds.y);
    const right = Math.min(box.x + box.w, bounds.x + bounds.w);
    const bottom = Math.min(box.y + box.h, bounds.y + bounds.h);
    if (right > left && bottom > top) box = { x: left, y: top, w: right - left, h: bottom - top };
  }
  return box;
}

/**
 * Picture pixels per space unit: as sharp as the screen shows it (`zoom` × `pixelRatio`), the longest side at most
 * {@link ANNOTATE_LIMITS.pictureSide}.
 */
export function pictureScale(box: AnnotationBox, zoom: number, pixelRatio = 1): number {
  const longest = Math.max(box.w, box.h);
  const sharp = (zoom || 1) * (pixelRatio || 1);
  return longest > 0 ? Math.min(sharp, ANNOTATE_LIMITS.pictureSide / longest) : sharp;
}

/** The picture's size in pixels for a box at a scale (whole pixels, at least 1, the longest side within the limit). */
export function pictureSize(box: AnnotationBox, scale: number): { width: number; height: number } {
  const side = (v: number): number => Math.min(ANNOTATE_LIMITS.pictureSide, Math.max(1, Math.round(v * scale)));
  return { width: side(box.w), height: side(box.h) };
}

/** The marks as they land on a picture of `box` at `scale`. */
export const marksOnPicture = (marks: readonly AnnotationMark[], box: AnnotationBox, scale: number): AnnotationMark[] =>
  marks.map((mark) => markToScreen(mark, { x: -box.x * scale, y: -box.y * scale, zoom: scale }));

/** Places marks on a thumbnail, making thin strokes visible without changing the saved marks. */
export const marksOnThumbnail = (marks: readonly AnnotationMark[], box: AnnotationBox, scale: number): AnnotationMark[] =>
  marksOnPicture(marks, box, scale).map((mark) =>
    'width' in mark ? { ...mark, width: Math.max(mark.width, THUMB_STROKE_WIDTH) } : mark,
  );

/** The thumbnail's size: 320 wide (or the picture's width when narrower), in proportion. */
export function thumbSize(width: number, height: number): { width: number; height: number } {
  const w = Math.min(ANNOTATE_LIMITS.thumbWidth, width);
  return { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round((height * w) / Math.max(1, width))) };
}

/** Rejects with a timeout error when `work` takes longer than `ms`. */
export function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`The picture took longer than ${ms / 1000} seconds.`)), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** Base64 of bytes, without a `data:` prefix. */
export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function canvasOf(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function blobOf(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be encoded.'))), type, quality));
}

/** Fits a pasted reference picture's dimensions inside {@link ANNOTATE_LIMITS.pictureSide} (never upscaling). */
export function referencePictureSize(width: number, height: number, maxSide: number = ANNOTATE_LIMITS.pictureSide): { width: number; height: number } {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const longest = Math.max(w, h);
  if (longest <= maxSide) return { width: w, height: h };
  const scale = maxSide / longest;
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

/** Wraps an uploaded reference picture (no drawn marks) in a valid {@link CommentAnnotationInput}. */
export function referenceAnnotation(picture: AnnotationPictureUpload): CommentAnnotationInput {
  return {
    version: 1,
    space: { kind: 'reference', unit: 'px' },
    frame: { x: 0, y: 0, w: picture.width, h: picture.height },
    marks: [],
    picture,
  };
}

/**
 * Encodes a pasted image file (PNG, JPEG, WebP, GIF…) as a PNG within {@link ANNOTATE_LIMITS} plus a WebP thumbnail,
 * scaling down cleanly when needed so clipboard screenshots attach to comments without exceeding the 2 MiB host limit.
 */
export async function encodePastedPicture(file: Blob): Promise<AnnotationPictureUpload> {
  const image = await createImageBitmap(file);
  try {
    let maxSide: number = ANNOTATE_LIMITS.pictureSide;
    let png: Blob | null = null;
    let width = 1;
    let height = 1;
    for (let attempt = 0; attempt < 5; attempt++) {
      const fitted = referencePictureSize(image.width, image.height, maxSide);
      width = fitted.width;
      height = fitted.height;
      const canvas = canvasOf(width, height);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('No canvas to draw the picture on.');
      ctx.drawImage(image, 0, 0, width, height);
      const encoded = await blobOf(canvas, 'image/png');
      if (encoded.size <= ANNOTATE_LIMITS.pictureBytes) {
        png = encoded;
        break;
      }
      maxSide = Math.max(320, Math.round(maxSide * 0.72));
    }
    if (!png) throw new Error('The picture is too large.');
    const small = thumbSize(width, height);
    const thumbCanvas = canvasOf(small.width, small.height);
    const thumbCtx = thumbCanvas.getContext('2d');
    if (!thumbCtx) throw new Error('No canvas to draw the thumbnail on.');
    thumbCtx.drawImage(image, 0, 0, small.width, small.height);
    let thumb = await blobOf(thumbCanvas, 'image/webp', 0.8);
    if (thumb.type !== 'image/webp') thumb = await blobOf(thumbCanvas, 'image/png');
    const bytes = async (blob: Blob): Promise<string> => toBase64(new Uint8Array(await blob.arrayBuffer()));
    return {
      png: await bytes(png),
      ...(thumb.size <= ANNOTATE_LIMITS.thumbBytes ? { thumb: await bytes(thumb) } : {}),
      width,
      height,
    };
  } finally {
    image.close();
  }
}

/**
 * The picture to post: the editor's picture of `box` (content only) with the marks drawn on it, as PNG, and a
 * thumbnail as WebP (PNG where the browser has no WebP encoder), both base64.
 */
export async function composePicture(content: Blob, box: AnnotationBox, scale: number, marks: readonly AnnotationMark[]): Promise<AnnotationPictureUpload> {
  const { width, height } = pictureSize(box, scale);
  const canvas = canvasOf(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No canvas to draw the picture on.');
  const small = thumbSize(width, height);
  const thumbCanvas = canvasOf(small.width, small.height);
  const thumbCtx = thumbCanvas.getContext('2d');
  if (!thumbCtx) throw new Error('No canvas to draw the thumbnail on.');
  const image = await createImageBitmap(content);
  try {
    ctx.drawImage(image, 0, 0, width, height);
    thumbCtx.drawImage(image, 0, 0, small.width, small.height);
  } finally {
    image.close();
  }
  // The scale the picture actually has (whole pixels), so marks land where the content is.
  drawMarks(ctx, marksOnPicture(marks, box, width / Math.max(box.w, 1e-9)));
  const png = await blobOf(canvas, 'image/png');
  if (png.size > ANNOTATE_LIMITS.pictureBytes) throw new Error('The picture is too large.');
  // Drawing the full-size picture down can erase a thin mark against the content when WebP subsamples colours.
  // Redraw in the thumbnail's own coordinates, in the same order, with a minimum width for stroked marks.
  const thumbMarks = marksOnThumbnail(marks, box, small.width / Math.max(box.w, 1e-9));
  drawMarks(thumbCtx, thumbMarks);
  let thumb = await blobOf(thumbCanvas, 'image/webp', 0.8);
  if (thumb.type !== 'image/webp') thumb = await blobOf(thumbCanvas, 'image/png');
  const bytes = async (blob: Blob): Promise<string> => toBase64(new Uint8Array(await blob.arrayBuffer()));
  return {
    png: await bytes(png),
    ...(thumb.size <= ANNOTATE_LIMITS.thumbBytes ? { thumb: await bytes(thumb) } : {}),
    width,
    height,
  };
}
