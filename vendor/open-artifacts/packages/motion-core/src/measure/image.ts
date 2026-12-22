/** Plain pictures for measuring a screen recording: grey or RGB pixels in a byte array, with nothing of the page. */

/** One byte a pixel, rows top to bottom. */
export interface Gray {
  readonly w: number;
  readonly h: number;
  readonly px: Uint8Array;
}

/** Three bytes a pixel (red, green, blue), rows top to bottom. */
export interface Rgb {
  readonly w: number;
  readonly h: number;
  readonly px: Uint8Array;
}

/** A rectangle as left, top, width, height. */
export type Box = readonly [number, number, number, number];

export type Color = readonly [number, number, number];

export function rgbImage(w: number, h: number, fill: Color = [255, 255, 255]): Rgb {
  const px = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) px.set(fill, i * 3);
  return { w, h, px };
}

export function grayOf(img: Rgb): Gray {
  const px = new Uint8Array(img.w * img.h);
  for (let i = 0, j = 0; i < px.length; i++, j += 3) {
    px[i] = (img.px[j] * 77 + img.px[j + 1] * 150 + img.px[j + 2] * 29) >> 8;
  }
  return { w: img.w, h: img.h, px };
}

/** The picture at another size: each new pixel averages the old ones it covers (or the nearest, when growing). */
export function resize(img: Rgb, w: number, h: number): Rgb {
  if (w === img.w && h === img.h) return img;
  const out = new Uint8Array(w * h * 3);
  const sx = img.w / w;
  const sy = img.h / h;
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.min(img.h, Math.floor((y + 1) * sy)));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.min(img.w, Math.floor((x + 1) * sx)));
      let r = 0;
      let g = 0;
      let b = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const k = (yy * img.w + xx) * 3;
          r += img.px[k];
          g += img.px[k + 1];
          b += img.px[k + 2];
        }
      }
      const n = (y1 - y0) * (x1 - x0);
      const o = (y * w + x) * 3;
      out[o] = Math.round(r / n);
      out[o + 1] = Math.round(g / n);
      out[o + 2] = Math.round(b / n);
    }
  }
  return { w, h, px: out };
}

export function clampBox(b: Box, w: number, h: number): Box {
  const x = Math.max(0, Math.min(w, Math.round(b[0])));
  const y = Math.max(0, Math.min(h, Math.round(b[1])));
  const r = Math.max(x, Math.min(w, Math.round(b[0] + b[2])));
  const d = Math.max(y, Math.min(h, Math.round(b[1] + b[3])));
  return [x, y, r - x, d - y];
}

export function crop(img: Rgb, box: Box): Rgb {
  const [x, y, w, h] = clampBox(box, img.w, img.h);
  const out = new Uint8Array(Math.max(1, w) * Math.max(1, h) * 3);
  for (let row = 0; row < h; row++) out.set(img.px.subarray(((y + row) * img.w + x) * 3, ((y + row) * img.w + x + w) * 3), row * w * 3);
  return { w: Math.max(1, w), h: Math.max(1, h), px: out };
}

export function paste(into: Rgb, img: Rgb, x: number, y: number): void {
  for (let row = 0; row < img.h; row++) {
    const ty = y + row;
    if (ty < 0 || ty >= into.h) continue;
    const from = Math.max(0, -x);
    const to = Math.min(img.w, into.w - x);
    if (to <= from) continue;
    into.px.set(img.px.subarray((row * img.w + from) * 3, (row * img.w + to) * 3), (ty * into.w + x + from) * 3);
  }
}

/** A rectangle's outline, `width` pixels thick, drawn inside it. */
export function outline(img: Rgb, box: Box, color: Color, width = 2): void {
  const [x, y, w, h] = clampBox(box, img.w, img.h);
  const dot = (px: number, py: number): void => img.px.set(color, (py * img.w + px) * 3);
  for (let t = 0; t < width; t++) {
    for (let i = x; i < x + w; i++) {
      if (y + t < img.h) dot(i, y + t);
      if (y + h - 1 - t >= 0 && y + h - 1 - t < img.h) dot(i, y + h - 1 - t);
    }
    for (let j = y; j < y + h; j++) {
      if (x + t < img.w) dot(x + t, j);
      if (x + w - 1 - t >= 0 && x + w - 1 - t < img.w) dot(x + w - 1 - t, j);
    }
  }
}

// Five by seven letters, a row a string, for the labels under pictures on a sheet: only what labels use.
const LETTERS: Readonly<Record<string, readonly string[]>> = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ',': ['00000', '00000', '00000', '00000', '01100', '00100', '01000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
  s: ['00000', '00000', '01111', '10000', '01110', '00001', '11110'],
  a: ['00000', '00000', '01110', '00001', '01111', '10001', '01111'],
  r: ['00000', '00000', '10110', '11001', '10000', '10000', '10000'],
  o: ['00000', '00000', '01110', '10001', '10001', '10001', '01110'],
  w: ['00000', '00000', '10001', '10001', '10101', '10101', '01010'],
  h: ['10000', '10000', '10110', '11001', '10001', '10001', '10001'],
  n: ['00000', '00000', '10110', '11001', '10001', '10001', '10001'],
  d: ['00001', '00001', '01101', '10011', '10001', '10011', '01101'],
  i: ['00100', '00000', '01100', '00100', '00100', '00100', '01110'],
  b: ['10000', '10000', '10110', '11001', '10001', '11001', '10110'],
  e: ['00000', '00000', '01110', '10001', '11111', '10000', '01110'],
  m: ['00000', '00000', '11010', '10101', '10101', '10101', '10101'],
  x: ['00000', '00000', '10001', '01010', '00100', '01010', '10001'],
  t: ['01000', '01000', '11110', '01000', '01000', '01001', '00110'],
  p: ['00000', '00000', '11110', '10001', '11110', '10000', '10000'],
  l: ['01100', '00100', '00100', '00100', '00100', '00100', '01110'],
  y: ['00000', '00000', '10001', '10001', '01111', '00001', '01110'],
  g: ['00000', '00000', '01111', '10001', '01111', '00001', '01110'],
  u: ['00000', '00000', '10001', '10001', '10001', '10011', '01101'],
  c: ['00000', '00000', '01110', '10000', '10000', '10001', '01110'],
  f: ['00110', '01001', '01000', '11100', '01000', '01000', '01000'],
  k: ['10000', '10000', '10010', '10100', '11000', '10100', '10010'],
  v: ['00000', '00000', '10001', '10001', '10001', '01010', '00100'],
  '#': ['01010', '01010', '11111', '01010', '11111', '01010', '01010'],
  ':': ['00000', '01100', '01100', '00000', '01100', '01100', '00000'],
};

/** How wide `text` is when written by `writeLabel` at `scale`. */
export function labelWidth(text: string, scale: number): number {
  return text.length * 6 * scale;
}

/** Writes `text` with its top left at x, y, each dot `scale` pixels square; letters it doesn't know are left blank. */
export function writeLabel(img: Rgb, text: string, x: number, y: number, scale: number, color: Color): void {
  [...text].forEach((ch, i) => {
    const rows = LETTERS[ch] ?? LETTERS[ch.toLowerCase()] ?? LETTERS[' '];
    rows.forEach((row, ry) => {
      [...row].forEach((bit, rx) => {
        if (bit !== '1') return;
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            const px = x + (i * 6 + rx) * scale + dx;
            const py = y + ry * scale + dy;
            if (px >= 0 && py >= 0 && px < img.w && py < img.h) img.px.set(color, (py * img.w + px) * 3);
          }
        }
      });
    });
  });
}

/** A picture with a strip under it that says `text`. */
export function captioned(img: Rgb, text: string): Rgb {
  const scale = 3;
  const strip = 7 * scale + 16;
  const out = rgbImage(Math.max(img.w, labelWidth(text, scale) + 16), img.h + strip, [24, 24, 28]);
  paste(out, img, 0, 0);
  writeLabel(out, text, 8, img.h + 8, scale, [240, 240, 240]);
  return out;
}

/** Pictures laid out in rows on sheets at most `width` wide and `height` tall: a new sheet starts when one is full. */
export function sheets(cells: readonly Rgb[], width: number, height: number, gap = 12): Rgb[] {
  const pages: Rgb[][][] = [];
  let page: Rgb[][] = [];
  let row: Rgb[] = [];
  let rowW = 0;
  const rowH = (r: readonly Rgb[]): number => Math.max(0, ...r.map((c) => c.h));
  const pageH = (p: readonly Rgb[][]): number => p.reduce((s, r) => s + rowH(r) + gap, gap);
  const closeRow = (): void => {
    if (row.length === 0) return;
    if (page.length > 0 && pageH(page) + rowH(row) + gap > height) {
      pages.push(page);
      page = [];
    }
    page.push(row);
    row = [];
    rowW = 0;
  };
  for (const cell of cells) {
    const fitted = cell.w > width - 2 * gap ? resize(cell, width - 2 * gap, Math.max(1, Math.round((cell.h * (width - 2 * gap)) / cell.w))) : cell;
    if (row.length > 0 && rowW + fitted.w + gap > width - gap) closeRow();
    row.push(fitted);
    rowW += fitted.w + gap;
  }
  closeRow();
  if (page.length > 0) pages.push(page);
  return pages.map((p) => {
    const out = rgbImage(width, pageH(p), [40, 40, 46]);
    let y = gap;
    for (const r of p) {
      let x = gap;
      for (const c of r) {
        paste(out, c, x, y);
        x += c.w + gap;
      }
      y += rowH(r) + gap;
    }
    return out;
  });
}

export function hexOf(c: Color): string {
  return '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}

export function pixel(img: Rgb, x: number, y: number): Color {
  const k = (Math.max(0, Math.min(img.h - 1, y)) * img.w + Math.max(0, Math.min(img.w - 1, x))) * 3;
  return [img.px[k], img.px[k + 1], img.px[k + 2]];
}

export function colorGap(a: Color, b: Color): number {
  let gap = 0;
  for (const i of [0, 1, 2] as const) gap = Math.max(gap, Math.abs(a[i] - b[i]));
  return gap;
}

/** The color most of the picture is, counted in coarse bins and averaged inside the winning bin. */
export function commonColor(img: Rgb, box?: Box): Color {
  const [x, y, w, h] = box ? clampBox(box, img.w, img.h) : [0, 0, img.w, img.h];
  const bins = new Map<number, [number, number, number, number]>();
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 40000)));
  for (let yy = y; yy < y + h; yy += step) {
    for (let xx = x; xx < x + w; xx += step) {
      const k = (yy * img.w + xx) * 3;
      const r = img.px[k];
      const g = img.px[k + 1];
      const b = img.px[k + 2];
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      const bin = bins.get(key) ?? [0, 0, 0, 0];
      bin[0]++;
      bin[1] += r;
      bin[2] += g;
      bin[3] += b;
      bins.set(key, bin);
    }
  }
  let best: [number, number, number, number] = [0, 0, 0, 0];
  for (const bin of bins.values()) if (bin[0] > best[0]) best = bin;
  if (best[0] === 0) return [255, 255, 255];
  return [best[1] / best[0], best[2] / best[0], best[3] / best[0]];
}
