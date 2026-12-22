/** The mouse pointer in a screen recording: its shape, learned from frames where it moves, then found frame by frame. Pure. */

import type { Box, Gray } from './image.ts';

export type PointerKind = 'arrow' | 'hand' | 'text';

/** A pointer's picture: its grey pixels, which of them are the pointer, and where its tip is inside it. */
export interface PointerShape {
  readonly w: number;
  readonly h: number;
  readonly px: Uint8Array;
  readonly mask: Uint8Array;
  /** The mask without its outer ring: what is matched, so a pointer between two pixels still fits. */
  readonly core: Uint8Array;
  readonly tip: readonly [number, number];
  readonly kind: PointerKind;
  /** How many pixels the mask holds. */
  readonly size: number;
  /** Where its picture was cut from, in the frame it was learned in. */
  readonly at: readonly [number, number];
}

/** Where a shape was found, by the left top of its picture, and how far its pixels were from the frame's (0: exactly). */
export interface Found {
  readonly x: number;
  readonly y: number;
  readonly gap: number;
}

const DIFF = 28;

/** The kind of pointer a mask looks like: tall and thin is a text cursor; a tip at the far left is an arrow; else a hand. */
export function kindOf(mask: Uint8Array, w: number, h: number): { kind: PointerKind; tip: [number, number] } {
  let top = -1;
  let left = w;
  let right = -1;
  for (let y = 0; y < h && top < 0; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      if (top < 0) top = y;
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
  }
  if (top < 0) return { kind: 'arrow', tip: [0, 0] };
  if (h >= w * 2.2 && w <= 14) return { kind: 'text', tip: [Math.round(w / 2), Math.round(h / 2)] };
  const tipX = Math.round((left + right) / 2);
  return tipX <= w * 0.25 ? { kind: 'arrow', tip: [tipX, top] } : { kind: 'hand', tip: [tipX, top] };
}

/**
 * The pointer's shape from three frames in a row, at a spot where `cur` differs from the frames on both sides (the
 * pointer is there only in `cur`). Null when the spot holds too few or too many such pixels to be a pointer.
 */
export function learnShape(prev: Gray, cur: Gray, next: Gray, spot: Box, largest = 64): PointerShape | null {
  const [sx, sy, sw, sh] = spot;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -1;
  let y1 = -1;
  for (let y = Math.max(0, sy); y < Math.min(cur.h, sy + sh); y++) {
    for (let x = Math.max(0, sx); x < Math.min(cur.w, sx + sw); x++) {
      const i = y * cur.w + x;
      if (Math.abs(cur.px[i] - prev.px[i]) > DIFF && Math.abs(cur.px[i] - next.px[i]) > DIFF) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
    }
  }
  if (x1 < 0) return null;
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  if (w < 3 || h < 6 || w > largest || h > largest) return null;
  const px = new Uint8Array(w * h);
  const mask = new Uint8Array(w * h);
  let size = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y0 + y) * cur.w + x0 + x;
      px[y * w + x] = cur.px[i];
      if (Math.abs(cur.px[i] - prev.px[i]) > DIFF && Math.abs(cur.px[i] - next.px[i]) > DIFF) {
        mask[y * w + x] = 1;
        size++;
      }
    }
  }
  if (size < 12 || size > w * h * 0.85) return null;
  const core = new Uint8Array(w * h);
  let inner = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (mask[i] && mask[i - 1] && mask[i + 1] && mask[i - w] && mask[i + w]) {
        core[i] = 1;
        inner++;
      }
    }
  }
  const { kind, tip } = kindOf(mask, w, h);
  return { w, h, px, mask, core: inner >= 8 ? core : mask, tip, kind, size, at: [x0, y0] };
}

/** How far the shape's pointer pixels are from the frame's when its picture's left top is at x, y (mean grey gap). */
export function gapAt(img: Gray, shape: PointerShape, x: number, y: number): number {
  if (x < 0 || y < 0 || x + shape.w > img.w || y + shape.h > img.h) return Infinity;
  let sum = 0;
  let n = 0;
  for (let r = 0; r < shape.h; r++) {
    for (let c = 0; c < shape.w; c++) {
      const k = r * shape.w + c;
      if (!shape.core[k]) continue;
      sum += Math.abs(img.px[(y + r) * img.w + x + c] - shape.px[k]);
      n++;
    }
  }
  return n > 0 ? sum / n : Infinity;
}

/** The best place for the shape among the given areas (each tried at every pixel), when it fits well enough. */
export function findShape(img: Gray, shape: PointerShape, areas: readonly Box[], fits = 20): Found | null {
  let best: Found | null = null;
  for (const [ax, ay, aw, ah] of areas) {
    for (let y = Math.max(0, ay); y <= Math.min(img.h - shape.h, ay + ah); y++) {
      for (let x = Math.max(0, ax); x <= Math.min(img.w - shape.w, ax + aw); x++) {
        const gap = gapAt(img, shape, x, y);
        if (gap < (best?.gap ?? fits)) best = { x, y, gap };
      }
    }
  }
  return best;
}

/** A path with the points dropped that lie within `eps` of the straight line between their neighbours kept. */
export function simplifyPath(points: readonly (readonly [number, number, number])[], eps: number): [number, number, number][] {
  if (points.length <= 2) return points.map((p) => [p[0], p[1], p[2]]);
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const spans: [number, number][] = [[0, points.length - 1]];
  while (spans.length > 0) {
    const [a, b] = spans.pop() ?? [0, 0];
    const pa = points[a];
    const pb = points[b];
    if (!pa || !pb) continue;
    let far = -1;
    let farGap = eps;
    for (let i = a + 1; i < b; i++) {
      const p = points[i];
      if (!p) continue;
      // Distance in place, with time as a third axis scaled so a pause shows as a corner.
      const k = (p[0] - pa[0]) / Math.max(1e-6, pb[0] - pa[0]);
      const gx = p[1] - (pa[1] + (pb[1] - pa[1]) * k);
      const gy = p[2] - (pa[2] + (pb[2] - pa[2]) * k);
      const gap = Math.hypot(gx, gy);
      if (gap > farGap) {
        far = i;
        farGap = gap;
      }
    }
    if (far > 0) {
      keep[far] = 1;
      spans.push([a, far], [far, b]);
    }
  }
  return points.filter((_, i) => keep[i]).map((p) => [p[0], p[1], p[2]]);
}
