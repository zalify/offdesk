/** Rectangles on the stage, and how to split one between words and pictures or fill one with a grid. */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const rectCss = (r: Rect): string => `position:absolute;left:${r.x.toFixed(1)}px;top:${r.y.toFixed(1)}px;width:${r.w.toFixed(1)}px;height:${r.h.toFixed(1)}px;`;
export const shrink = (r: Rect, dx: number, dy = dx): Rect => ({ x: r.x + dx, y: r.y + dy, w: Math.max(0, r.w - 2 * dx), h: Math.max(0, r.h - 2 * dy) });
export const centre = (r: Rect): [number, number] => [r.x + r.w / 2, r.y + r.h / 2];
export const area = (r: Rect): number => Math.max(0, r.w) * Math.max(0, r.h);

/** The overlap of two rectangles, or null. */
export function overlap(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const r = Math.min(a.x + a.w, b.x + b.w);
  const d = Math.min(a.y + a.h, b.y + b.h);
  return r > x && d > y ? { x, y, w: r - x, h: d - y } : null;
}

export type Side = 'left' | 'right' | 'top' | 'bottom' | 'middle';

/**
 * The words' region and the pictures' region of a frame `W` by `H`, the words on `side`. `share` is how much of the
 * frame the words take; in the middle they sit over the pictures, which take the whole frame.
 */
export function splitFrame(W: number, H: number, side: Side, share: number): { words: Rect; pictures: Rect } {
  const full: Rect = { x: 0, y: 0, w: W, h: H };
  if (side === 'middle') return { words: shrink(full, W * 0.16, H * 0.22), pictures: full };
  if (side === 'left' || side === 'right') {
    const ww = W * share;
    const words: Rect = { x: side === 'left' ? 0 : W - ww, y: 0, w: ww, h: H };
    const pictures: Rect = { x: side === 'left' ? ww : 0, y: 0, w: W - ww, h: H };
    return { words: shrink(words, Math.min(96, W * 0.05), H * 0.12), pictures };
  }
  const wh = H * share;
  const words: Rect = { x: 0, y: side === 'top' ? 0 : H - wh, w: W, h: wh };
  const pictures: Rect = { x: 0, y: side === 'top' ? wh : 0, w: W, h: H - wh };
  return { words: shrink(words, Math.min(120, W * 0.07), Math.min(48, wh * 0.14)), pictures };
}

/** `n` cells of the shape `aspect` (width over height) that fill `r` as fully as a grid can, row by row. */
export function grid(r: Rect, n: number, aspect = 1, gap = 0.12): Rect[] {
  if (n <= 0) return [];
  let best = { cols: 1, rows: n, size: 0 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const cw = r.w / (cols + (cols - 1) * gap);
    const ch = r.h / (rows + (rows - 1) * gap);
    const w = Math.min(cw, ch * aspect);
    if (w > best.size) best = { cols, rows, size: w };
  }
  const w = best.size;
  const h = w / aspect;
  const gx = w * gap;
  const gy = h * gap;
  const totalW = best.cols * w + (best.cols - 1) * gx;
  const totalH = best.rows * h + (best.rows - 1) * gy;
  const x0 = r.x + (r.w - totalW) / 2;
  const y0 = r.y + (r.h - totalH) / 2;
  return Array.from({ length: n }, (_, i) => {
    const row = Math.floor(i / best.cols);
    const inRow = row === best.rows - 1 ? n - row * best.cols : best.cols;
    const shift = ((best.cols - inRow) * (w + gx)) / 2;
    return { x: x0 + shift + (i % best.cols) * (w + gx), y: y0 + row * (h + gy), w, h };
  });
}

/** The largest rectangle of the shape `aspect` that fits in `r`, centred. */
export function fitted(r: Rect, aspect: number): Rect {
  const w = Math.min(r.w, r.h * aspect);
  const h = w / aspect;
  return { x: r.x + (r.w - w) / 2, y: r.y + (r.h - h) / 2, w, h };
}
