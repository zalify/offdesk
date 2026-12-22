/** What changed between two frames of a recording: changed cells, the regions they make, and scrolls. Pure. */

import { type Box, type Gray, type Rgb, grayOf } from './image.ts';

/** A coarse map of where two frames differ: one flag a `cell` by `cell` square. */
export interface ChangeMap {
  readonly cell: number;
  readonly cols: number;
  readonly rows: number;
  /** 1 where the cell changed. */
  readonly on: Uint8Array;
  /** How many pixels changed in each cell. */
  readonly count: Uint16Array;
}

/** Pixels that differ by more than `threshold` in grey; a cell counts as changed from `least` such pixels. */
export function changeMap(a: Gray, b: Gray, cell = 8, threshold = 18, least = 2): ChangeMap {
  const cols = Math.ceil(a.w / cell);
  const rows = Math.ceil(a.h / cell);
  const count = new Uint16Array(cols * rows);
  for (let y = 0; y < a.h; y++) {
    const rowBase = Math.floor(y / cell) * cols;
    for (let x = 0; x < a.w; x++) {
      const i = y * a.w + x;
      if (Math.abs(a.px[i] - b.px[i]) > threshold) count[rowBase + Math.floor(x / cell)]++;
    }
  }
  const on = new Uint8Array(cols * rows);
  for (let i = 0; i < on.length; i++) on[i] = count[i] >= least ? 1 : 0;
  return { cell, cols, rows, on, count };
}

export function changedPixels(map: ChangeMap, box?: Box): number {
  let n = 0;
  for (let r = 0; r < map.rows; r++) {
    for (let c = 0; c < map.cols; c++) {
      if (box && !overlaps([c * map.cell, r * map.cell, map.cell, map.cell], box, 0)) continue;
      n += map.count[r * map.cols + c];
    }
  }
  return n;
}

/** A region of changed cells, with its box in pixels and the pixels that changed in it. */
export interface Region {
  readonly box: Box;
  readonly pixels: number;
}

/** The changed cells joined into regions: cells within `reach` cells of each other belong together. */
export function regions(map: ChangeMap, reach = 1): Region[] {
  const seen = new Uint8Array(map.on.length);
  const out: Region[] = [];
  for (let start = 0; start < map.on.length; start++) {
    if (!map.on[start] || seen[start]) continue;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    let pixels = 0;
    const stack = [start];
    seen[start] = 1;
    while (stack.length > 0) {
      const i = stack.pop() ?? 0;
      const cx = i % map.cols;
      const cy = Math.floor(i / map.cols);
      x0 = Math.min(x0, cx);
      y0 = Math.min(y0, cy);
      x1 = Math.max(x1, cx);
      y1 = Math.max(y1, cy);
      pixels += map.count[i];
      for (let dy = -reach; dy <= reach; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= map.cols || ny >= map.rows) continue;
          const j = ny * map.cols + nx;
          if (map.on[j] && !seen[j]) {
            seen[j] = 1;
            stack.push(j);
          }
        }
      }
    }
    out.push({ box: [x0 * map.cell, y0 * map.cell, (x1 - x0 + 1) * map.cell, (y1 - y0 + 1) * map.cell], pixels });
  }
  return out;
}

export function overlaps(a: Box, b: Box, gap: number): boolean {
  return a[0] < b[0] + b[2] + gap && b[0] < a[0] + a[2] + gap && a[1] < b[1] + b[3] + gap && b[1] < a[1] + a[3] + gap;
}

export function union(a: Box, b: Box): Box {
  const x = Math.min(a[0], b[0]);
  const y = Math.min(a[1], b[1]);
  return [x, y, Math.max(a[0] + a[2], b[0] + b[2]) - x, Math.max(a[1] + a[3], b[1] + b[3]) - y];
}

export function area(b: Box): number {
  return Math.max(0, b[2]) * Math.max(0, b[3]);
}

/** Mean grey difference between `a` shifted down by `dy` and `b`, inside the columns and rows of `box`. */
function shiftedGap(a: Gray, b: Gray, box: Box, dy: number): number {
  const [x, y, w, h] = box;
  let sum = 0;
  let n = 0;
  const stepX = Math.max(1, Math.floor(w / 160));
  for (let row = Math.max(y, y + dy); row < Math.min(y + h, y + h + dy); row += 2) {
    const from = row - dy;
    for (let col = x; col < x + w; col += stepX) {
      sum += Math.abs(a.px[from * a.w + col] - b.px[row * b.w + col]);
      n++;
    }
  }
  return n > 0 ? sum / n : Infinity;
}

/**
 * Whether what is inside `box` in `b` is what was inside it in `a`, moved up or down: the shift in pixels (negative:
 * the content moved up, so the page scrolled down) when one fits far better than none, else null.
 */
export function verticalShift(a: Gray, b: Gray, box: Box, most: number): number | null {
  const [x, y, w, h] = box;
  if (w < 16 || h < 32) return null;
  const still = shiftedGap(a, b, box, 0);
  if (still < 1) return null;
  // Row averages first, to find candidates cheaply; then the full comparison on the best few.
  const profile = (g: Gray): Float64Array => {
    const out = new Float64Array(h);
    for (let r = 0; r < h; r++) {
      let s = 0;
      for (let c = x; c < x + w; c += 2) s += g.px[(y + r) * g.w + c];
      out[r] = s / Math.ceil(w / 2);
    }
    return out;
  };
  const pa = profile(a);
  const pb = profile(b);
  const limit = Math.min(most, Math.floor(h * 0.8));
  const tried: { dy: number; gap: number }[] = [];
  for (let dy = -limit; dy <= limit; dy++) {
    if (dy === 0) continue;
    let s = 0;
    let n = 0;
    for (let r = Math.max(0, dy); r < Math.min(h, h + dy); r++) {
      s += Math.abs(pa[r - dy] - pb[r]);
      n++;
    }
    if (n >= h * 0.2) tried.push({ dy, gap: s / n });
  }
  tried.sort((p, q) => p.gap - q.gap);
  let best: { dy: number; gap: number } | null = null;
  for (const t of tried.slice(0, 6)) {
    const gap = shiftedGap(a, b, box, t.dy);
    if (!best || gap < best.gap) best = { dy: t.dy, gap };
  }
  if (!best || best.gap > still * 0.5 || best.gap > 14) return null;
  return best.dy;
}

/** A scroll's frames stacked into one tall picture: each frame adds the rows it shows that none before did. */
export function stitchScroll(crops: readonly Rgb[]): { img: Rgb; startRow: number } | null {
  const first = crops[0];
  if (!first) return null;
  const { w, h } = first;
  let rows: Uint8Array[] = [];
  for (let y = 0; y < h; y++) rows.push(first.px.slice(y * w * 3, (y + 1) * w * 3));
  let view = 0;
  let startRow = 0;
  for (let i = 1; i < crops.length; i++) {
    const a = crops[i - 1];
    const b = crops[i];
    if (!a || !b) continue;
    const dy = verticalShift(grayOf(a), grayOf(b), [0, 0, w, h], Math.floor(h * 0.8));
    if (dy === null) continue;
    view -= dy;
    if (view + h > rows.length) {
      for (let y = h - (view + h - rows.length); y < h; y++) rows.push(b.px.slice(y * w * 3, (y + 1) * w * 3));
    } else if (view < 0) {
      const added: Uint8Array[] = [];
      for (let y = 0; y < -view; y++) added.push(b.px.slice(y * w * 3, (y + 1) * w * 3));
      rows = [...added, ...rows];
      startRow += -view;
      view = 0;
    }
    if (rows.length > 12000) break;
  }
  const px = new Uint8Array(rows.length * w * 3);
  rows.forEach((r, y) => px.set(r, y * w * 3));
  return { img: { w, h: rows.length, px }, startRow };
}
