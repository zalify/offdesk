/** What one screen of a recording holds: its ground, its boxes and its lines of words, measured from pixels. Pure. */

import { type Box, type Color, type Gray, type Rgb, colorGap, commonColor, grayOf } from './image.ts';

/** A line of words: where it is, the type size it was set in (about), whether it is bold, its color, and its words when read. */
export interface TextLine {
  readonly box: Box;
  readonly size: number;
  readonly bold: boolean;
  readonly color: Color;
  readonly words: string | null;
}

/** A filled or outlined rectangle of the interface. */
export interface UiBox {
  readonly box: Box;
  readonly fill: Color | null;
  readonly border: Color | null;
  readonly radius: number;
}

export interface ScreenLook {
  readonly ground: Color;
  readonly boxes: readonly UiBox[];
  readonly lines: readonly TextLine[];
}

interface Blob {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Connected groups of set pixels (four neighbours) and their bounds. */
function blobs(mask: Uint8Array, w: number, h: number): Blob[] {
  const seen = new Uint8Array(w * h);
  const out: Blob[] = [];
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    const b: Blob = { x0: w, y0: h, x1: -1, y1: -1 };
    seen[start] = 1;
    stack.push(start);
    while (stack.length > 0) {
      const i = stack.pop() ?? 0;
      const x = i % w;
      const y = (i - x) / w;
      if (x < b.x0) b.x0 = x;
      if (x > b.x1) b.x1 = x;
      if (y < b.y0) b.y0 = y;
      if (y > b.y1) b.y1 = y;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j >= 0 && mask[j] && !seen[j]) {
          seen[j] = 1;
          stack.push(j);
        }
      }
    }
    out.push(b);
  }
  return out;
}

/**
 * Pixels on an edge of anything: where the grey within one pixel around changes by more than a little. Long straight
 * runs of them along a row that hardly vary (the top and bottom of a box, a divider) are taken out: words never make one.
 */
function edges(g: Gray, run: number): Uint8Array {
  const { w, h, px } = g;
  const out = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let lo = 255;
      let hi = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const v = px[(y + dy) * w + x + dx];
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
      if (hi - lo > 24) out[y * w + x] = 1;
    }
  }
  for (let y = 0; y < h; y++) {
    let x = 0;
    while (x < w) {
      if (!out[y * w + x]) {
        x++;
        continue;
      }
      let end = x;
      let turns = 0;
      while (end < w && out[y * w + end]) {
        if (end > x && Math.abs(px[y * w + end] - px[y * w + end - 1]) > 18) turns++;
        end++;
      }
      if (end - x >= run && turns < (end - x) / 24) out.fill(0, y * w + x, y * w + end);
      x = end;
    }
  }
  return out;
}

/** Rows of `b` with no set pixel break it into bands, each a line of its own. */
function splitRows(mask: Uint8Array, w: number, b: Blob): Blob[] {
  const bands: Blob[] = [];
  let top = -1;
  for (let y = b.y0; y <= b.y1 + 1; y++) {
    let any = false;
    if (y <= b.y1) for (let x = b.x0; x <= b.x1 && !any; x++) any = mask[y * w + x] === 1;
    if (any && top < 0) top = y;
    if (!any && top >= 0) {
      let x0 = b.x1;
      let x1 = b.x0;
      for (let yy = top; yy < y; yy++) {
        for (let x = b.x0; x <= b.x1; x++) {
          if (!mask[yy * w + x]) continue;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
        }
      }
      bands.push({ x0, y0: top, x1, y1: y - 1 });
      top = -1;
    }
  }
  return bands;
}

/**
 * The lines of words on a screen, found without reading them. `scale` is what to multiply the picture's pixels by to
 * get the page's (one half for a frame recorded at twice the page's size).
 */
export function findLines(img: Rgb, scale = 1): TextLine[] {
  const g = grayOf(img);
  const unit = 1 / scale;
  const edge = edges(g, Math.round(36 * unit));
  // Letters of a word, and close words, join along the row.
  const reach = Math.max(2, Math.round(3 * unit));
  const joined = new Uint8Array(edge.length);
  for (let y = 0; y < g.h; y++) {
    let last = -Infinity;
    for (let x = 0; x < g.w; x++) {
      const i = y * g.w + x;
      if (!edge[i]) continue;
      if (x - last <= reach) joined.fill(1, y * g.w + last, i);
      joined[i] = 1;
      last = x;
    }
  }
  const marks = blobs(joined, g.w, g.h)
    .flatMap((b) => splitRows(joined, g.w, b))
    .filter((b) => {
      const w = b.x1 - b.x0 + 1;
      const h = b.y1 - b.y0 + 1;
      return h >= 6 * unit && h <= 110 * unit && w >= 3 * unit && w <= g.w * 0.9;
    });
  marks.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  // Marks side by side on one baseline make a line: joined until no two lines would join.
  const lines: Blob[] = marks.map((m) => ({ ...m }));
  const together = (l: Blob, m: Blob): boolean => {
    const h = m.y1 - m.y0 + 1;
    const lh = l.y1 - l.y0 + 1;
    const shared = Math.min(l.y1, m.y1) - Math.max(l.y0, m.y0) + 1;
    const gap = m.x0 > l.x1 ? m.x0 - l.x1 : l.x0 > m.x1 ? l.x0 - m.x1 : 0;
    // A thin upright piece (the side of a box, most often) joins only a line it spans nearly the height of.
    const thin = (b: Blob): boolean => b.x1 - b.x0 + 1 < (b.y1 - b.y0 + 1) * 0.35;
    if (thin(l) && thin(m)) return false;
    if ((thin(l) || thin(m)) && shared < Math.max(h, lh) * 0.85) return false;
    return shared >= Math.min(h, lh) * 0.6 && Math.max(h, lh) <= Math.min(h, lh) * 1.8 && gap <= Math.max(h, lh) * 0.8;
  };
  for (let joined = true; joined; ) {
    joined = false;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (!l) continue;
      for (let j = lines.length - 1; j > i; j--) {
        const m = lines[j];
        if (!m || !together(l, m)) continue;
        l.x0 = Math.min(l.x0, m.x0);
        l.y0 = Math.min(l.y0, m.y0);
        l.x1 = Math.max(l.x1, m.x1);
        l.y1 = Math.max(l.y1, m.y1);
        lines.splice(j, 1);
        joined = true;
      }
    }
  }
  const found = lines
    .slice(0, 600)
    .map((l) => describeLine(img, l, scale))
    .filter((l): l is TextLine => l !== null);
  // One that holds another whole is the box around words, not words.
  const holds = (a: Box, b: Box): boolean => a !== b && a[0] <= b[0] && a[1] <= b[1] && a[0] + a[2] >= b[0] + b[2] && a[1] + a[3] >= b[1] + b[3] && a[3] > b[3] + 2;
  return found
    .filter((l) => !found.some((o) => holds(l.box, o.box)))
    .sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0])
    .slice(0, 240);
}

/** A line's own pixels, measured against the color most of its box is: where it is, its size, weight and color. */
function describeLine(img: Rgb, l: Blob, scale: number): TextLine | null {
  const pad = 2;
  const x0 = Math.max(0, l.x0 - pad);
  const y0 = Math.max(0, l.y0 - pad);
  const x1 = Math.min(img.w - 1, l.x1 + pad);
  const y1 = Math.min(img.h - 1, l.y1 + pad);
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const ground = commonColor(img, [x0, y0, w, h]);
  const far = new Float32Array(w * h);
  let most = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = ((y0 + y) * img.w + x0 + x) * 3;
      const d = Math.max(Math.abs(img.px[k] - ground[0]), Math.abs(img.px[k + 1] - ground[1]), Math.abs(img.px[k + 2] - ground[2]));
      far[y * w + x] = d;
      if (d > most) most = d;
    }
  }
  if (most < 40) return null;
  const perRow = new Uint32Array(h);
  const perColumn = new Uint32Array(w);
  far.forEach((d, i) => {
    if (d < most * 0.5) return;
    perRow[Math.floor(i / w)]++;
    perColumn[i % w]++;
  });
  const rows = [...perRow];
  const count = rows.reduce((sum, n) => sum + n, 0);
  if (count === 0) return null;
  const firstOf = (list: Uint32Array): number => list.findIndex((n) => n > 0);
  const lastOf = (list: Uint32Array): number => list.length - 1 - firstOf(list.slice().reverse());
  const top = firstOf(perRow);
  const bottom = lastOf(perRow);
  const left = firstOf(perColumn);
  const right = lastOf(perColumn);
  const tall = bottom - top + 1;
  const wide = right - left + 1;
  // A thin upright piece is the side of a box.
  if (wide < tall * 0.4) return null;
  // A filled shape, not words: most of its bounds are its own color.
  if (count > tall * wide * 0.62) return null;
  const peak = Math.max(...rows);
  // The rows most of the ink is in, as one block: the x-height, or the capitals' height.
  let band: { n: number; y: number }[] = [];
  let block: { n: number; y: number }[] = [];
  rows.forEach((n, y) => {
    if (n >= peak * 0.45) block.push({ n, y });
    else block = [];
    if (block.length > band.length) band = [...block];
  });
  const core = band.length;
  // Small letters' band well short of the whole height: its height is the x-height; else capitals or figures.
  const size = core < tall * 0.85 ? core / 0.53 : tall / 0.71;
  // The strokes' thickness: runs along the rows of that band, each as wide as the ink it holds (an edge pixel half
  // covered counts half). Upright stems are the thinnest strokes letters share, so the thinner half is what counts.
  const runs: number[] = [];
  for (const { y } of band) {
    let width = 0;
    for (let x = 0; x <= w; x++) {
      const cover = x < w ? Math.min(1, far[y * w + x] / most) : 0;
      if (cover >= 0.2) width += cover;
      else if (width > 0) {
        runs.push(width);
        width = 0;
      }
    }
  }
  runs.sort((a, b) => a - b);
  const thin = runs.slice(Math.floor(runs.length * 0.1), Math.max(1, Math.ceil(runs.length * 0.6)));
  const stroke = thin.length > 0 ? thin.reduce((sum, v) => sum + v, 0) / thin.length : 0;
  // Its color: the mean of the pixels furthest from the ground, where no edge blends it.
  const inked = new Float64Array(4);
  far.forEach((d, i) => {
    if (d < most * 0.85) return;
    const k = ((y0 + Math.floor(i / w)) * img.w + x0 + (i % w)) * 3;
    inked[0] += img.px[k];
    inked[1] += img.px[k + 1];
    inked[2] += img.px[k + 2];
    inked[3] += 1;
  });
  const n = inked[3];
  const px = size * scale;
  if (px < 6 || wide * scale < 4) return null;
  const at = (v: number): number => Math.round(v * scale);
  return {
    box: [at(x0 + left), at(y0 + top), Math.max(1, at(wide)), Math.max(1, at(tall))],
    size: Math.round(px),
    bold: stroke >= size * 0.115,
    color: n > 0 ? [inked[0] / n, inked[1] / n, inked[2] / n] : [0, 0, 0],
    words: null,
  };
}

/**
 * The rectangles of the interface: areas of one color that fill most of their own bounds, and outlines. `scale` is
 * what to multiply the picture's pixels by to get the page's, as for `findLines`.
 */
export function findBoxes(img: Rgb, ground: Color, scale = 1): UiBox[] {
  const { w, h, px } = img;
  const seen = new Uint8Array(w * h);
  const found: UiBox[] = [];
  const stack: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (seen[start]) continue;
    const seed: Color = [px[start * 3], px[start * 3 + 1], px[start * 3 + 2]];
    let x0 = w;
    let y0 = h;
    let x1 = -1;
    let y1 = -1;
    let count = 0;
    let edge = 0;
    const members: number[] = [];
    seen[start] = 1;
    stack.push(start);
    while (stack.length > 0) {
      const i = stack.pop() ?? 0;
      members.push(i);
      count++;
      const x = i % w;
      const y = (i - x) / w;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      const near = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
      for (const j of near) {
        if (j < 0 || seen[j]) continue;
        if (Math.abs(px[j * 3] - seed[0]) <= 9 && Math.abs(px[j * 3 + 1] - seed[1]) <= 9 && Math.abs(px[j * 3 + 2] - seed[2]) <= 9) {
          seen[j] = 1;
          stack.push(j);
        }
      }
    }
    if ((x1 - x0 + 1) * scale < 12 || (y1 - y0 + 1) * scale < 10 || count * scale * scale < 200) continue;
    // Its bounds without the stray rows and columns that video color bleeds past an edge.
    const rowsIn = new Uint32Array(y1 - y0 + 1);
    const colsIn = new Uint32Array(x1 - x0 + 1);
    for (const i of members) {
      rowsIn[Math.floor(i / w) - y0]++;
      colsIn[(i % w) - x0]++;
    }
    const rowMost = Math.max(...rowsIn);
    const colMost = Math.max(...colsIn);
    let top = 0;
    let bottom = rowsIn.length - 1;
    while (top < bottom && (rowsIn[top] ?? 0) < rowMost * 0.2) top++;
    while (bottom > top && (rowsIn[bottom] ?? 0) < rowMost * 0.2) bottom--;
    let left = 0;
    let right = colsIn.length - 1;
    while (left < right && (colsIn[left] ?? 0) < colMost * 0.2) left++;
    while (right > left && (colsIn[right] ?? 0) < colMost * 0.2) right--;
    y1 = y0 + bottom;
    y0 += top;
    x1 = x0 + right;
    x0 += left;
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    if (bw * scale < 12 || bh * scale < 10) continue;
    // Its color: the mean of the area, not of the pixel it was grown from (often an edge's blend).
    let sr = 0;
    let sg = 0;
    let sb = 0;
    for (const i of members) {
      sr += px[i * 3];
      sg += px[i * 3 + 1];
      sb += px[i * 3 + 2];
    }
    const own: Color = [sr / count, sg / count, sb / count];
    if (bw * scale < 12 || bh * scale < 10 || count * scale * scale < 200) continue;
    if (bw >= w * 0.98 && bh >= h * 0.98) continue;
    // How much of the bounds' own edge the area covers: high for a rectangle, rounded corners or not.
    const inside = new Set(members);
    for (let x = x0; x <= x1; x++) edge += (inside.has(y0 * w + x) ? 1 : 0) + (inside.has(y1 * w + x) ? 1 : 0);
    for (let y = y0 + 1; y < y1; y++) edge += (inside.has(y * w + x0) ? 1 : 0) + (inside.has(y * w + x1) ? 1 : 0);
    const perimeter = 2 * (bw + bh) - 4;
    if (edge < perimeter * 0.75) continue;
    const ring = count <= perimeter * 3.2 / scale && bw * scale >= 24 && bh * scale >= 16;
    if (!ring && count < bw * bh * 0.55) continue;
    if (!ring && colorGap(own, ground) < 4) continue;
    // Rounded corners: how far in along the diagonal from the top left the fill begins (the arc crosses the diagonal
    // at 0.29 of the radius), the last pixel before it counted by how much of it is already fill.
    let steps = 0;
    while (steps < Math.min(bw, bh) / 2 && !inside.has((y0 + steps) * w + x0 + steps)) steps++;
    let way = steps;
    if (steps >= 2) {
      const at = (d: number): Color => {
        const k = ((y0 + d) * w + x0 + d) * 3;
        return [px[k], px[k + 1], px[k + 2]];
      };
      const span = colorGap(at(steps - 2), own);
      if (span > 8) way = steps - Math.min(1, Math.max(0, 1 - colorGap(at(steps - 1), own) / span));
    }
    const radius = Math.min(Math.round((way * scale) / 0.29), Math.floor((Math.min(bw, bh) * scale) / 2));
    const at = (v: number): number => Math.round(v * scale);
    found.push({ box: [at(x0), at(y0), Math.max(1, at(bw)), Math.max(1, at(bh))], fill: ring ? null : own, border: ring ? own : null, radius });
  }
  // A filled box with a ring right around it is one box with a border.
  const merged: UiBox[] = [];
  for (const b of found.sort((p, q) => q.box[2] * q.box[3] - p.box[2] * p.box[3])) {
    if (b.fill) {
      const ring = found.find((r) => !r.fill && Math.abs(r.box[0] - b.box[0] + 1) <= 2 && Math.abs(r.box[1] - b.box[1] + 1) <= 2 && Math.abs(r.box[2] - b.box[2] - 2) <= 3 && Math.abs(r.box[3] - b.box[3] - 2) <= 3);
      merged.push(ring ? { box: ring.box, fill: b.fill, border: ring.border, radius: Math.max(ring.radius, b.radius) } : b);
    } else if (!found.some((f) => f.fill && Math.abs(b.box[0] - f.box[0] + 1) <= 2 && Math.abs(b.box[1] - f.box[1] + 1) <= 2 && Math.abs(b.box[2] - f.box[2] - 2) <= 3)) merged.push(b);
  }
  return merged.slice(0, 60);
}

/** A screen at the page's size; its lines are measured on `full` when given (the frame as recorded, larger). */
export function describeScreen(img: Rgb, full?: Rgb): ScreenLook {
  const ground = commonColor(img);
  if (!full) return { ground, boxes: findBoxes(img, ground), lines: findLines(img) };
  const scale = img.w / full.w;
  return { ground, boxes: findBoxes(full, ground, scale), lines: findLines(full, scale) };
}

/**
 * Recording pixels to one pixel of the page: 2 for a large recording whose ordinary words are twice the usual size
 * (a high-density screen), else 1. `sizes` are the type sizes of the lines found on a full-size frame.
 */
export function guessDensity(w: number, h: number, sizes: readonly number[]): number {
  if (w < 2000 && h < 1300) return 1;
  if (sizes.length === 0) return 2;
  const sorted = [...sizes].sort((a, b) => a - b);
  const middle = sorted[Math.floor(sorted.length / 2)] ?? 0;
  return middle >= 20 ? 2 : 1;
}
