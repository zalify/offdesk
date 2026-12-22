/**
 * The pencil grain as pictures: one wrapping tile per color, the color laid
 * over the paper tooth ({@link pencilGrainCover}). The board's SVG uses it
 * as a pattern image, the picture export as a canvas pattern.
 */

import { PENCIL_GRAIN_TILE, parseRgbaColor, pencilGrainCover } from '@openartifactsai/whiteboard-core';

const tiles = new Map<string, HTMLCanvasElement>();
const urls = new Map<string, string>();

/** The grain tile in `color` (a CSS hex), or `undefined` without a DOM. */
export function pencilGrainTile(color: string): HTMLCanvasElement | undefined {
  const known = tiles.get(color);
  if (known !== undefined) return known;
  if (typeof document === 'undefined') return undefined;
  const canvas = document.createElement('canvas');
  canvas.width = PENCIL_GRAIN_TILE;
  canvas.height = PENCIL_GRAIN_TILE;
  const ctx = canvas.getContext('2d');
  const rgba = parseRgbaColor(color);
  if (ctx === null || rgba === undefined) return undefined;
  const cover = pencilGrainCover();
  const image = ctx.createImageData(PENCIL_GRAIN_TILE, PENCIL_GRAIN_TILE);
  const [r, g, b] = [rgba.r, rgba.g, rgba.b].map((channel) => Math.round(channel * 255));
  cover.forEach((alpha, index) => {
    image.data.set([r ?? 0, g ?? 0, b ?? 0, alpha], index * 4);
  });
  ctx.putImageData(image, 0, 0);
  tiles.set(color, canvas);
  return canvas;
}

/** The grain tile in `color` as a PNG data URL, or `undefined` without a DOM. */
export function pencilGrainUrl(color: string): string | undefined {
  const known = urls.get(color);
  if (known !== undefined) return known;
  const url = pencilGrainTile(color)?.toDataURL('image/png');
  if (url !== undefined) urls.set(color, url);
  return url;
}
