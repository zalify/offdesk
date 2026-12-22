/**
 * Crop geometry. A cropped picture fills its frame (`object-fit: cover`)
 * scaled up by `zoom`; `x` / `y` (0–100) say where the picture's overflow
 * is split: at 0 its left (top) edge meets the frame's, at 100 its right
 * (bottom) edge does.
 *
 * Dragging an edge of the crop frame keeps the picture where it is on the
 * slide and moves only the frame: the frame may grow out to the picture's
 * edges and shrink down to a minimum size, and the crop is recomputed so the
 * picture stays still.
 */

import { uiText } from '../../i18n/locale.ts';
import { isPinned, nodeAt, patchNodeStyle, pinnedRectOf, pxValue, rotationOf, round2, setImageCrop, setImageFit, setNodeRect, updateNodeAt, type Crop, type NodePath, type Rect, type Slide } from '@openartifactsai/slides-core';
import { rotate } from './geometry.ts';

/** A width and height, px. */
export interface Size {
  w: number;
  h: number;
}

/** A box relative to the frame's top-left corner, px. */
export interface CropBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A crop handle: an edge or a corner, by compass position. */
export type CropEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/** Every crop handle. */
export const CROP_EDGES: readonly CropEdge[] = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];

/** The largest crop zoom. */
export const MAX_CROP_ZOOM = 50;

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** The scale at which the picture just covers the frame. */
export function coverScale(frame: Size, image: Size): number {
  return Math.max(frame.w / image.w, frame.h / image.h);
}

/** Where the whole picture lies, relative to the frame, for a crop. */
export function pictureRect(frame: Size, image: Size, crop: Crop): CropBox {
  const scale = coverScale(frame, image) * crop.zoom;
  const w = image.w * scale;
  const h = image.h * scale;
  return { x: ((frame.w - w) * crop.x) / 100, y: ((frame.h - h) * crop.y) / 100, w, h };
}

/**
 * The crop that puts the picture at `rect` (relative to the frame). An axis
 * the picture does not overflow keeps its previous position.
 */
export function cropFromPictureRect(frame: Size, image: Size, rect: CropBox, previous: Crop, maxZoom = MAX_CROP_ZOOM): Crop {
  const cover = coverScale(frame, image);
  const zoom = clamp(rect.w / (image.w * cover), 1, maxZoom);
  const scale = cover * zoom;
  const overflowX = image.w * scale - frame.w;
  const overflowY = image.h * scale - frame.h;
  return {
    zoom,
    x: overflowX > 1e-6 ? clamp((-rect.x / overflowX) * 100, 0, 100) : previous.x,
    y: overflowY > 1e-6 ? clamp((-rect.y / overflowY) * 100, 0, 100) : previous.y,
  };
}

/** The crop that shows the picture still in place inside a new frame `next` (relative to the old frame). */
export function cropToFrame(frame: Size, image: Size, crop: Crop, next: CropBox): Crop {
  const picture = pictureRect(frame, image, crop);
  return cropFromPictureRect(next, image, { x: picture.x - next.x, y: picture.y - next.y, w: picture.w, h: picture.h }, crop, Math.max(MAX_CROP_ZOOM, crop.zoom));
}

/**
 * Drags crop handle `edge` by (dx, dy) frame px: the new frame (relative to
 * the old one) and the crop that keeps the picture still. The frame stays
 * inside the picture and at least `minimum` px on each side.
 */
export function resizeCropFrame(frame: Size, image: Size, crop: Crop, edge: CropEdge, dx: number, dy: number, minimum = 1): { frame: CropBox; crop: Crop } {
  const picture = pictureRect(frame, image, crop);
  const most = Math.max(MAX_CROP_ZOOM, crop.zoom);
  // The frame may shrink until the picture would need more than the largest zoom to cover it.
  const minW = Math.min(frame.w, Math.max(minimum, picture.w / most));
  const minH = Math.min(frame.h, Math.max(minimum, picture.h / most));
  let left = 0;
  let top = 0;
  let right = frame.w;
  let bottom = frame.h;
  if (edge.includes('w')) left = clamp(dx, picture.x, right - minW);
  if (edge.includes('e')) right = clamp(frame.w + dx, left + minW, picture.x + picture.w);
  if (edge.includes('n')) top = clamp(dy, picture.y, bottom - minH);
  if (edge.includes('s')) bottom = clamp(frame.h + dy, top + minH, picture.y + picture.h);
  const next = { x: left, y: top, w: right - left, h: bottom - top };
  return { frame: next, crop: cropToFrame(frame, image, crop, next) };
}

/** One crop, expressed in the local coordinate system of the original window. */
export interface CropPreview {
  window: CropBox;
  crop: Crop;
}

export const CENTER: Crop = { x: 50, y: 50, zoom: 1 };

/** Resize about a point on the picture, or pan by a distance in slide pixels. */
export function placePicture(
  { window, crop }: CropPreview,
  image: Size,
  dx: number,
  dy: number,
  zoom = crop.zoom,
  anchor = { x: window.w / 2, y: window.h / 2 },
): CropPreview {
  const rect = pictureRect(window, image, crop);
  const k = clamp(zoom, 1, MAX_CROP_ZOOM) / crop.zoom;
  const next = {
    w: rect.w * k,
    h: rect.h * k,
    x: rect.x * k + anchor.x * (1 - k) + dx,
    y: rect.y * k + anchor.y * (1 - k) + dy,
  };
  return { window, crop: cropFromPictureRect(window, image, next, crop) };
}

export function trimPicture(start: CropPreview, image: Size, edge: CropEdge, dx: number, dy: number, min: number): CropPreview {
  const { crop, frame } = resizeCropFrame(start.window, image, start.crop, edge, dx, dy, min);
  return { window: { ...frame, x: frame.x + start.window.x, y: frame.y + start.window.y }, crop };
}

/** An alignment on an axis with no visible overflow must not survive a later change of size. */
export function cleanCrop({ window, crop }: CropPreview, image: Size): Crop {
  const rect = pictureRect(window, image, crop);
  return {
    zoom: round2(crop.zoom),
    x: rect.w - window.w < 0.5 ? 50 : round2(crop.x),
    y: rect.h - window.h < 0.5 ? 50 : round2(crop.y),
  };
}

export function resizedWindow(rect: Rect, window: CropBox, original: Size, degrees: number): Rect {
  const dw = window.w - original.w;
  const dh = window.h - original.h;
  // CSS rotates about the new center. Move that center along the original axes.
  const delta = rotate({ x: window.x + dw / 2, y: window.y + dh / 2 }, degrees);
  return { x: rect.x + delta.x - dw / 2, y: rect.y + delta.y - dh / 2, w: rect.w + dw, h: rect.h + dh };
}

export function cropRefusal(slide: Slide, path: NodePath): string | null {
  const node = nodeAt(slide, path);
  if (node?.kind !== 'image') return uiText('Select one picture to crop.');
  if (!node.src) return node.video ? uiText('Choose a cover before cropping this video.') : uiText('Add a picture before cropping.');
  if (/\.svg(?:[?#]|$)|^data:image\/svg\+xml/i.test(node.src)) return uiText('Use a bitmap image to crop. SVG pictures always fit inside the frame.');
  for (let depth = 1; depth < path.length; depth++) {
    const parent = nodeAt(slide, path.slice(0, depth));
    const transform = parent?.style.transform;
    if (transform && transform !== 'none') return uiText('Move the picture outside the transformed group to crop it.');
    if (depth === path.length - 1 && parent?.style.position === 'relative' && (!node.style.width || !node.style.height)) {
      return uiText('Give this picture a width and height before cropping it inside a layered group.');
    }
  }
  return null;
}

export function handleState(slide: Slide, path: NodePath): Partial<Record<CropEdge, string>> | null {
  const node = nodeAt(slide, path);
  if (node?.kind !== 'image' || /skew|scale/i.test(node.style.transform ?? '')) return null;
  if (path.length === 1 && isPinned(node)) return {};
  if (isPinned(node) || rotationOf(node) || (path.length > 1 && nodeAt(slide, path.slice(0, -1))?.style.position === 'relative')) return null;
  const reason = uiText('This picture follows the layout. Drag its right or bottom edge.');
  return { n: reason, w: reason, nw: reason, ne: reason, sw: reason };
}

/** Keep unrelated edits (including alt text), but never transfer a crop to a replacement or resized frame. */
export function cropTarget(slide: Slide, path: NodePath): string | null {
  const node = nodeAt(slide, path);
  if (node?.kind !== 'image' || !node.src || cropRefusal(slide, path)) return null;
  const chain = path.map((_, i) => {
    const parent = i ? nodeAt(slide, path.slice(0, i)) : slide;
    return parent && 'children' in parent ? [parent.id, parent.children.length] : null;
  });
  const { style, video } = node;
  return JSON.stringify([chain, node.id, node.src, video?.src, video?.link, style.position, style.width, style.height, style.transform, style['object-fit'], node.crop]);
}

export interface PictureEdit {
  slideId: string;
  path: NodePath;
  identity: string;
  natural: Size;
  bounds: Rect;
  start: CropPreview;
  live: CropPreview;
}

/** Commit only the changed fields, against the latest slide. Preview may temporarily fill a contained picture. */
export function applyPictureEdit(slide: Slide, session: PictureEdit, preview = false): Slide | null {
  const { path, identity, natural, live, bounds, start } = session;
  if (slide.id !== session.slideId || cropTarget(slide, path) !== identity) return null;
  const node = nodeAt(slide, path);
  if (node?.kind !== 'image') return null;
  const { window } = live;
  const moved = window.x !== 0 || window.y !== 0 || Math.abs(window.w - start.window.w) >= .005 || Math.abs(window.h - start.window.h) >= .005;
  const crop = cleanCrop(live, natural);
  const before = cleanCrop(start, natural);
  const same = !moved && crop.zoom === before.zoom && crop.x === before.x && crop.y === before.y;
  if (same && !preview) return slide;
  const changed = updateNodeAt(slide, path, () => setImageCrop(setImageFit(node, 'cover'), preview ? live.crop : crop));
  if (same || (!moved && crop.zoom === 1 && crop.x === 50 && crop.y === 50)) return changed;
  if (!moved && [node.style.width, node.style.height].every(v => v && v.endsWith('px'))) return changed;
  const original = isPinned(node) ? pinnedRectOf(node) ?? bounds : bounds;
  const rect = resizedWindow(original, window, start.window, rotationOf(node));
  if (isPinned(node)) return setNodeRect(changed, path, rect);
  return patchNodeStyle(changed, path, { flex: undefined, 'flex-grow': undefined, 'flex-basis': undefined, width: pxValue(rect.w), height: pxValue(rect.h) });
}
