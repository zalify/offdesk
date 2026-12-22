/**
 * Picture and audio/video presentation options: sound files under `project/sound/`,
 * playback trims (`data-video-trim`), post-build triggers (`data-video-after`),
 * picture flip (`data-flip`), dual-axis fill crop (`data-crop`), reflection
 * (`data-reflection`), contact shadow (`data-contact-shadow`), and shape mask (`data-outline`).
 */

import { LIMITS } from './limits.ts';
import type { Crop, ImageFlip, ImageNode, SlideNode } from './model.ts';

const SOUND_FILE_PATTERN = /^project\/sound\/[a-z0-9_-]{1,64}\.(?:mp3|wav)$/i;
const TRIM_PATTERN = /^(\d{1,5}(?:\.\d{1,3})?)(?:\s+(-?\d{1,5}(?:\.\d{1,3})?))?$/;

/** True for an audio file stored inside `project/sound/`. */
export function isSoundFile(path: string | undefined): boolean {
  return typeof path === 'string' && SOUND_FILE_PATTERN.test(path);
}

/** Parses `data-video-trim="from [to]"` in seconds. */
export function parseClipTrim(raw: string | undefined): { from: number; to?: number } | undefined {
  if (typeof raw !== 'string') return undefined;
  const m = TRIM_PATTERN.exec(raw.trim());
  if (!m) return undefined;
  const from = Number(m[1]);
  const to = m[2] !== undefined ? Number(m[2]) : undefined;
  if (!Number.isFinite(from) || from < 0) return undefined;
  if (to !== undefined && (!Number.isFinite(to) || (to >= 0 && to <= from))) return undefined;
  return to === undefined ? { from } : { from, to };
}

/** Formats a clip trim back to `data-video-trim`. */
export function formatClipTrim(trim: { from: number; to?: number }): string {
  const fmt = (n: number): string => String(Math.round(n * 1000) / 1000);
  return trim.to === undefined ? fmt(trim.from) : `${fmt(trim.from)} ${fmt(trim.to)}`;
}

/** Parses `data-video-after` (`"none"` or a build step `1..50`). */
export function parseVideoAfter(raw: unknown): number | 'none' | undefined {
  if (raw === 'none') return 'none';
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d{1,2}$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= LIMITS.buildOrder ? n : undefined;
}

/** Parses a 0–100 integer strength for `data-reflection` or `data-contact-shadow`. */
export function parsePictureStrength(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!/^\d{1,3}(?:\.\d+)?$/.test(trimmed)) return undefined;
  const n = Math.round(Number(trimmed));
  return n >= 0 && n <= 100 ? n : undefined;
}

/** True when a node is a raster/uploaded picture that supports mirroring. */
export function canFlipPicture(node: SlideNode): node is ImageNode {
  return (
    node.kind === 'image' &&
    node.src !== undefined &&
    !node.src.startsWith('data:image/svg+xml') &&
    node.video === undefined
  );
}

/** True when an image node supports interactive cropping (`cover` or non-video `fill`). */
export function canCropPicture(node: ImageNode): boolean {
  const fit = node.style['object-fit'] ?? 'cover';
  return fit === 'cover' || (fit === 'fill' && node.video === undefined);
}

/** True when a non-video image carries contact shadow or reflection effects. */
export function hasPictureEffects(node: ImageNode): boolean {
  return node.video === undefined && (node.contactShadow !== undefined || node.reflection !== undefined);
}

/** CSS `scale` transform pair for a picture flip. */
export function pictureFlipScale(flip: ImageFlip | undefined): string | undefined {
  if (!flip) return undefined;
  const sx = flip === 'x' || flip === 'xy' ? -1 : 1;
  const sy = flip === 'y' || flip === 'xy' ? -1 : 1;
  return `${sx} ${sy}`;
}

/** Applies a new flip state to an image while mirroring its crop focal point on flipped axes. */
export function withImageFlip(node: ImageNode, next: ImageFlip | undefined): ImageNode {
  const { flip: prev, ...rest } = node;
  const result: ImageNode = next ? { ...rest, flip: next } : rest;
  if (node.crop) {
    const toggledX = (prev ?? '').includes('x') !== (next ?? '').includes('x');
    const toggledY = (prev ?? '').includes('y') !== (next ?? '').includes('y');
    result.crop = {
      ...node.crop,
      x: toggledX ? Math.round((100 - node.crop.x) * 100) / 100 : node.crop.x,
      y: toggledY ? Math.round((100 - node.crop.y) * 100) / 100 : node.crop.y,
    };
  }
  return result;
}

/** Normalized 0..1 visible rectangle of a cropped image. */
export function croppedArea(crop: Crop): { x: number; y: number; w: number; h: number } {
  const zx = Math.max(1, crop.zoom);
  const zy = Math.max(1, crop.down ?? zx);
  return {
    x: ((crop.x / 100) * (zx - 1)) / zx,
    y: ((crop.y / 100) * (zy - 1)) / zy,
    w: 1 / zx,
    h: 1 / zy,
  };
}
