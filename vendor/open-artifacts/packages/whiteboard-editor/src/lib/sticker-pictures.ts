/**
 * The agent's pictures the sticker picker offers: near-square pictures the
 * agent put on the board (not sketches, videos or cropped ones), newest
 * first, each picture once. Picked, a copy goes on the board, its longer
 * side twice a sticker's.
 */

import { DEFAULT_STICKER_SIZE, copyableElementFields, createElementId, isSvgBase64DataUrl, type BoardElement, type ColorScheme, type ImageElement } from '@openartifactsai/whiteboard-core';
import { drawnImagePenFor, drawnImageSrc } from '../export/drawn-svg.ts';
import type { Point } from './camera.ts';

/** The longer side of a placed copy. */
export const PICTURE_COPY_SIZE = 2 * DEFAULT_STICKER_SIZE;

/** A picture's width over height must lie between these to be offered. */
const PICTURE_ASPECT = { min: 0.6, max: 1.6 } as const;

/** The agent's pictures on a board, newest first, each picture once, at most `limit`. */
export function boardPictures(elements: readonly BoardElement[], limit: number): ImageElement[] {
  const bySrc = new Map<string, ImageElement>();
  for (let i = elements.length - 1; i >= 0; i--) {
    const element = elements[i]!;
    if (element.type !== 'image' || element.by !== 'agent' || element.sketch !== undefined || element.video !== undefined || element.crop !== undefined) continue;
    const aspect = element.w / element.h;
    if (!(aspect > PICTURE_ASPECT.min && aspect < PICTURE_ASPECT.max) || bySrc.has(element.src)) continue;
    bySrc.set(element.src, element);
  }
  return [...bySrc.values()].slice(0, limit);
}

/** What a picture shows on this board: a drawing in the pen (and look) it is drawn with, else its file. */
export function pictureShownSrc(image: ImageElement, elements: readonly BoardElement[], scheme: ColorScheme): string {
  const drawing = isSvgBase64DataUrl(image.src) || image.src.startsWith('data:image/svg+xml');
  return drawing ? drawnImageSrc(image, drawnImagePenFor(image, elements, scheme)) : image.src;
}

/** The size a copy of a picture is placed at. */
export function pictureCopySize(image: Pick<ImageElement, 'w' | 'h'>): { w: number; h: number } {
  const scale = PICTURE_COPY_SIZE / Math.max(image.w, image.h);
  return { w: image.w * scale, h: image.h * scale };
}

/** A copy of a picture centered on `center` (without its groups, turn or link). */
export function pictureCopyAt(image: ImageElement, center: Point): ImageElement {
  const { groups: _groups, turn: _turn, href: _href, ...rest } = copyableElementFields(structuredClone(image));
  const { w, h } = pictureCopySize(image);
  return { ...rest, id: createElementId(), x: center.x - w / 2, y: center.y - h / 2, w, h };
}
