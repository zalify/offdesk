import type { NoteCrop } from '@openartifactsai/design-core';
import { coverScale, cropFromPosition, cropZoomLimit, panPicture, pictureRect, zoomPicture, type Box, type Size } from './note-crop.ts';

/** A percentage inset describes the visible part of the natural image, before object-fit. */
export function viewBoxCrop(natural: Size, frame: Box, viewBox: string | undefined, position: string | undefined): NoteCrop {
  const start = cropFromPosition(position);
  const parts = viewBox?.trim().match(/^inset\(([^)]+)\)$/)?.[1]?.trim().split(/\s+/);
  if (!parts || parts.length > 4 || parts.some((v) => !/^(?:0|(?:\d+(?:\.\d+)?|\.\d+)%)$/.test(v))) return start;
  const [top, right = top, bottom = top, left = right] = parts.map((v) => parseFloat(v) / 100) as [number, ...number[]];
  const w = 1 - left - right;
  const h = 1 - top - bottom;
  if (w <= 0 || h <= 0) return start;
  const scale = coverScale({ w: w * natural.w, h: h * natural.h }, frame);
  const zoom = scale / coverScale(natural, frame);
  const align = (edge: number, visible: number, extent: number, at: number) =>
    extent >= 1 ? 0.5 : Math.max(0, Math.min(1, (edge + (visible - extent) * at) / (1 - extent)));
  return { zoom, x: align(left, w, frame.w / (natural.w * scale), start.x), y: align(top, h, frame.h / (natural.h * scale), start.y) };
}

const percent = (n: number) => `${Number((Math.min(1, Math.max(0, n)) * 100).toFixed(4))}%`;

/** Move the image inside its CSS box without changing the element's dimensions or clip-path. */
export function changeElementCrop(natural: Size, frame: Box, current: NoteCrop, action: { kind: 'move'; dx: number; dy: number } | { kind: 'zoom'; factor: number }) {
  const picture = pictureRect(natural, frame, current);
  const limit = cropZoomLimit(natural, frame);
  const next = action.kind === 'move'
    ? panPicture(picture, frame, action.dx, action.dy)
    : zoomPicture(picture, frame, natural, action.factor, frame.x + frame.w / 2, frame.y + frame.h / 2, limit);
  const x = frame.x - next.x;
  const y = frame.y - next.y;
  const align = (offset: number, spare: number) => percent(spare > 0.001 ? offset / spare : 0.5);
  const inset = [y / next.h, 1 - (x + frame.w) / next.w, 1 - (y + frame.h) / next.h, x / next.w];
  const zoom = next.w / (natural.w * coverScale(natural, frame));
  return {
    limited: action.kind === 'zoom' && action.factor > 1 && zoom >= limit - 1e-6,
    patch: {
      'object-fit': 'cover',
      'object-position': `${align(x, next.w - frame.w)} ${align(y, next.h - frame.h)}`,
      'object-view-box': zoom > 1.000001 ? `inset(${inset.map(percent).join(' ')})` : null,
    },
  };
}
