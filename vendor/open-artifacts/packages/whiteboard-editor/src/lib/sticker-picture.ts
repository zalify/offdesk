/**
 * A drawn sticker as marks in a 100 × 100 box, the same for the page (SVG)
 * and for exports (canvas):
 *
 * - lines with fills (a pictogram): per stroke, in the order written, its
 *   area (pale `p`, full `f`, or the colour the stroke names), then the ink line;
 * - lines without fills (a doodle): ink lines, and when it has a hue, a
 *   coloured-pencil hatch over its largest closed loop (or a soft band under
 *   its lines when nothing closes);
 * - pixels: square cells, runs of one colour merged.
 *
 * Lines wobble a little, the same way each time for the same sticker.
 */

import { readPathRuns, pixelGridSide, PIXEL_TINT_ORDER, type StickerDrawing, type StickerHue } from '@openartifactsai/whiteboard-core';

/** A stroked polyline, `[x0, y0, x1, y1, …]`. */
export interface LineMark {
  kind: 'line';
  points: number[];
  color: string;
  width: number;
}

/** A filled outline, nonzero; each ring `[x0, y0, …]`. */
export interface AreaMark {
  kind: 'area';
  rings: number[][];
  color: string;
}

/** Rectangles of one colour, `[x, y, w, h]` each. */
export interface CellsMark {
  kind: 'cells';
  rects: [number, number, number, number][];
  color: string;
}

export type PictureMark = LineMark | AreaMark | CellsMark;

/** What a drawn sticker paints. */
export interface StickerPicture {
  kind: 'pictogram' | 'doodle' | 'pixels';
  marks: PictureMark[];
  /** A pixel sticker's second frame, shown while it moves. */
  pose?: PictureMark[];
}

/** Side of the box marks are in. */
export const PICTURE_BOX = 100;
/** Share of the box a drawing spans, so the rim and the wobble fit. */
const DRAWING_SPAN = 0.8;
const PIXEL_MARGIN = 5;

/** Shades of each hue: the colour, a deeper one, a pale one, and the pencil. */
const HUE_SHADES: Readonly<Record<StickerHue, { base: string; deep: string; pale: string }>> = {
  vermilion: { base: '#DA643A', deep: '#A84824', pale: '#F3B49B' },
  red: { base: '#D14A42', deep: '#A0312B', pale: '#EEA19A' },
  rose: { base: '#D25F8D', deep: '#A2416A', pale: '#F1B0CB' },
  ochre: { base: '#E2A63A', deep: '#AF7A18', pale: '#F5D693' },
  green: { base: '#5F9A5B', deep: '#42733F', pale: '#AAD1A5' },
  blue: { base: '#4187CB', deep: '#2B6398', pale: '#A6C9EB' },
  plum: { base: '#8567C3', deep: '#604797', pale: '#C5B5E5' },
  brown: { base: '#9D6745', deep: '#744629', pale: '#D0A687' },
  grey: { base: '#8F8D87', deep: '#67655F', pale: '#C9C7C0' },
};
const WHITE = { base: '#FFFFFF', deep: '#E7E1D6' };
const PIXEL_INK = '#1D1C1A';
const PICTOGRAM_INK = '#22211F';
const DOODLE_INK = '#58534D';

/** Pixel letters to hues (the tint digits count {@link PIXEL_TINT_ORDER}). */
const PIXEL_HUES: Readonly<Record<string, StickerHue>> = { v: 'vermilion', r: 'red', p: 'rose', o: 'ochre', g: 'green', b: 'blue', m: 'plum', n: 'brown', y: 'grey' };

/** A seeded random in [0, 1), the same sequence for the same seed. */
export function seededRandom(seed: string): () => number {
  // A string hash for the start, then xorshift (its state must not be 0).
  let state = 7;
  for (const char of seed) state = (Math.imul(state, 31) + (char.codePointAt(0) ?? 0)) | 0;
  if (state === 0) state = 0x9e3779b9;
  const next = (): number => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 2 ** 32;
  };
  // A short seed starts small: let it mix first.
  for (let i = 0; i < 6; i++) next();
  return next;
}

function bounds(runs: readonly (readonly number[])[]): [number, number, number, number] {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const run of runs) {
    for (let i = 0; i + 1 < run.length; i += 2) {
      left = Math.min(left, run[i]!);
      right = Math.max(right, run[i]!);
      top = Math.min(top, run[i + 1]!);
      bottom = Math.max(bottom, run[i + 1]!);
    }
  }
  return [left, top, right, bottom];
}

/**
 * Each stroke's runs in the box: scaled and centred (`fit`), or, for a sketch
 * still being drawn in a 100 box, shrunk in place so it does not jump.
 */
function fittedStrokes(strokes: readonly string[], fit: boolean): number[][][] {
  const read = strokes.map((stroke) => readPathRuns(stroke, Infinity)?.runs ?? []);
  if (!fit) return read.map((runs) => runs.map((run) => run.map((value) => PICTURE_BOX / 2 + (value - PICTURE_BOX / 2) * DRAWING_SPAN)));
  const [left, top, right, bottom] = bounds(read.flat());
  if (!Number.isFinite(left)) return read;
  const scale = (PICTURE_BOX * DRAWING_SPAN) / Math.max(right - left, bottom - top, 1);
  const [mx, my] = [(left + right) / 2, (top + bottom) / 2];
  const centre = PICTURE_BOX / 2;
  return read.map((runs) => runs.map((run) => run.map((value, i) => centre + (value - (i % 2 === 0 ? mx : my)) * scale)));
}

/** A run with a slight hand tremor: long pieces get in-between points, every point moves a little. */
function wobble(run: readonly number[], random: () => number): number[] {
  const [left, top, right, bottom] = bounds([run]);
  const reach = Math.min(0.9, Math.hypot(right - left, bottom - top) * 0.03);
  const shake = (): number => (random() * 2 - 1) * reach;
  const out: number[] = [];
  for (let i = 0; i + 1 < run.length; i += 2) {
    const [x, y] = [run[i]!, run[i + 1]!];
    if (i >= 2) {
      const [px, py] = [run[i - 2]!, run[i - 1]!];
      const between = Math.min(20, Math.floor(Math.hypot(x - px, y - py) / 5));
      for (let step = 1; step <= between; step++) {
        const t = step / (between + 1);
        out.push(px + (x - px) * t + shake(), py + (y - py) * t + shake());
      }
    }
    out.push(x + shake() * 0.5, y + shake() * 0.5);
  }
  return out;
}

const round1 = (value: number): number => Math.round(value * 10) / 10;
const rounded = (points: readonly number[]): number[] => points.map(round1);

/** Twice the signed area of a ring. */
function ringArea(ring: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i + 1 < ring.length; i += 2) {
    const j = (i + 2) % ring.length;
    sum += ring[i]! * ring[j + 1]! - ring[j]! * ring[i + 1]!;
  }
  return Math.abs(sum) / 2;
}

function runLength(run: readonly number[]): number {
  let total = 0;
  for (let i = 2; i + 1 < run.length; i += 2) total += Math.hypot(run[i]! - run[i - 2]!, run[i + 1]! - run[i - 1]!);
  return total;
}

const gap = (run: readonly number[]): number => Math.hypot(run[0]! - run.at(-2)!, run[1]! - run.at(-1)!);

/** Smallest loop worth colouring in, box units squared. */
const MIN_FILL_AREA = 60;

/** The loop a doodle's colour fills: its largest closed one, else its largest nearly closed one. */
export function fillLoop(runs: readonly number[][]): number[] | undefined {
  const largest = (keep: (run: number[]) => boolean): number[] | undefined =>
    runs.filter(keep).sort((a, b) => ringArea(b) - ringArea(a))[0];
  const big = (run: number[] | undefined): run is number[] => run !== undefined && ringArea(run) > MIN_FILL_AREA;
  const closed = largest((run) => run.length >= 8 && gap(run) < 2.5);
  if (big(closed)) return closed;
  const nearly = largest((run) => run.length >= 12 && gap(run) < runLength(run) * 0.3);
  return big(nearly) ? nearly : undefined;
}

/** Where a horizontal line at `y` crosses a ring, left to right. */
function crossings(ring: readonly number[], y: number): number[] {
  const xs: number[] = [];
  for (let i = 0; i + 1 < ring.length; i += 2) {
    const j = (i + 2) % ring.length;
    const [ax, ay, bx, by] = [ring[i]!, ring[i + 1]!, ring[j]!, ring[j + 1]!];
    if (ay === by || y < Math.min(ay, by) || y >= Math.max(ay, by)) continue;
    xs.push(ax + ((y - ay) / (by - ay)) * (bx - ax));
  }
  return xs.sort((a, b) => a - b);
}

/** Pencil strokes slanting across a loop: the loop is turned, cut by level lines, and the pieces turned back. */
export function hatchLines(loop: readonly number[], random: () => number, spacing = 3): number[][] {
  const turn = (-35 * Math.PI) / 180;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const turned = loop.map((_, i) => (i % 2 === 0 ? loop[i]! * cos - loop[i + 1]! * sin : loop[i - 1]! * sin + loop[i]! * cos));
  const [, top, , bottom] = bounds([turned]);
  const lines: number[][] = [];
  for (let y = top + spacing / 2; y < bottom; y += spacing) {
    const xs = crossings(turned, y);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const [from, to] = [xs[k]! + random() * 0.8, xs[k + 1]! - random() * 0.8];
      if (to - from < 1) continue;
      const lean = (random() - 0.5) * 0.8;
      const back = (x: number, yy: number): [number, number] => [x * cos + yy * sin, -x * sin + yy * cos];
      lines.push([...back(from, y - lean), ...back(to, y + lean)]);
    }
  }
  return lines;
}

function linesPicture(drawing: Extract<StickerDrawing, { kind: 'lines' }>, seed: string, fit: boolean): StickerPicture {
  const random = seededRandom(seed);
  const strokes = fittedStrokes(drawing.strokes, fit).map((runs) => runs.map((run) => wobble(run, random)));
  if (drawing.fills !== undefined) {
    const shades = HUE_SHADES[drawing.hue ?? 'grey'];
    const marks: PictureMark[] = [];
    strokes.forEach((runs, index) => {
      const color = strokeFillColor(drawing.fills![index]!, shades);
      if (color !== undefined) marks.push({ kind: 'area', rings: runs.map(rounded), color });
      for (const run of runs) marks.push({ kind: 'line', points: rounded(run), color: PICTOGRAM_INK, width: 4.2 });
    });
    return { kind: 'pictogram', marks };
  }
  const runs = strokes.flat();
  const marks: PictureMark[] = [];
  if (drawing.hue !== undefined) {
    const shades = HUE_SHADES[drawing.hue];
    const loop = fillLoop(runs);
    if (loop !== undefined) {
      marks.push({ kind: 'area', rings: [rounded(loop)], color: shades.pale });
      for (const line of hatchLines(loop, random)) marks.push({ kind: 'line', points: rounded(line), color: shades.base, width: 1.5 });
    } else {
      for (const run of runs) if (runLength(run) > 12) marks.push({ kind: 'line', points: rounded(run), color: shades.pale, width: 7 });
    }
  }
  for (const run of runs) marks.push({ kind: 'line', points: rounded(run), color: DOODLE_INK, width: 3 });
  return { kind: 'doodle', marks };
}

/** The fill of one pictogram stroke: the drawing's own colour or pale tint, or a colour the stroke names (`undefined`: a bare line). */
function strokeFillColor(mark: string, shades: { base: string; pale: string }): string | undefined {
  if (mark === 'f') return shades.base;
  if (mark === 'p') return shades.pale;
  if (mark === 'K') return PICTOGRAM_INK;
  if (mark === 'W') return WHITE.base;
  if (mark >= '2' && mark <= '9') return HUE_SHADES[PIXEL_HUES[PIXEL_TINT_ORDER[Number(mark) - 1]!]!].pale;
  const hue = PIXEL_HUES[mark.toLowerCase()];
  return hue === undefined || mark === mark.toLowerCase() ? undefined : HUE_SHADES[hue].base;
}

/** The colour of one pixel letter (`undefined` for an empty cell). */
function pixelColor(cell: string, creamWhite: boolean): string | undefined {
  if (cell === '.') return undefined;
  if (cell === '#' || cell === 'k') return PIXEL_INK;
  if (cell === 'W') return WHITE.deep;
  if (cell === 'w') return creamWhite ? WHITE.deep : WHITE.base;
  if (cell >= '1' && cell <= '9') return HUE_SHADES[PIXEL_HUES[PIXEL_TINT_ORDER[Number(cell) - 1]!]!].pale;
  const hue = PIXEL_HUES[cell];
  return hue === undefined ? undefined : HUE_SHADES[hue].base;
}

/** White cells read cream when any of them borders empty space, so the outline shows on white. */
function whiteMeetsEmpty(grid: string, side: number): boolean {
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] !== 'w') continue;
    const [x, y] = [i % side, Math.floor(i / side)];
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const [nx, ny] = [x + dx, y + dy];
      if (nx < 0 || ny < 0 || nx >= side || ny >= side || grid[ny * side + nx] === '.') return true;
    }
  }
  return false;
}

/** A grid as cells, runs of one colour along a row merged. */
export function pixelMarks(grid: string): CellsMark[] {
  const side = pixelGridSide(grid) ?? Math.round(Math.sqrt(grid.length));
  const cell = (PICTURE_BOX - 2 * PIXEL_MARGIN) / side;
  const cream = whiteMeetsEmpty(grid, side);
  const byColor = new Map<string, [number, number, number, number][]>();
  for (let y = 0; y < side; y++) {
    let x = 0;
    while (x < side) {
      const color = pixelColor(grid[y * side + x]!, cream);
      let end = x + 1;
      while (end < side && pixelColor(grid[y * side + end]!, cream) === color) end++;
      if (color !== undefined) {
        const rects = byColor.get(color) ?? [];
        rects.push([round1(PIXEL_MARGIN + x * cell), round1(PIXEL_MARGIN + y * cell), round1((end - x) * cell), round1(cell)]);
        byColor.set(color, rects);
      }
      x = end;
    }
  }
  return [...byColor].map(([color, rects]) => ({ kind: 'cells', rects, color }));
}

/** Pictures by drawing key: each drawing is worked out once. */
const pictures = new Map<string, StickerPicture>();

/**
 * The marks of a drawn sticker; `seed` keeps its wobble the same each time.
 * `fit: false` keeps lines where a 100 box puts them (a sketch still coming).
 */
/**
 * How a drawn sticker moves when it plays: as its drawing says, else a hop;
 * pixels named `still` (or nothing) flip to their pose when they have one,
 * and hop when they have none.
 */
export function drawnStickerMove(drawing: StickerDrawing): string {
  if (drawing.kind === 'lines') return drawing.move ?? 'hop';
  if (drawing.move !== undefined && drawing.move !== 'still') return drawing.move;
  return drawing.pose !== undefined ? 'still' : 'hop';
}

export function stickerPicture(drawing: StickerDrawing, seed: string, fit = true): StickerPicture {
  const key = `${fit ? 'fit' : 'box'}\n${seed}\n${JSON.stringify(drawing)}`;
  const known = pictures.get(key);
  if (known !== undefined) return known;
  const picture: StickerPicture =
    drawing.kind === 'pixels'
      ? { kind: 'pixels', marks: pixelMarks(drawing.grid), ...(drawing.pose !== undefined ? { pose: pixelMarks(drawing.pose) } : {}) }
      : linesPicture(drawing, seed, fit);
  if (pictures.size > 400) pictures.clear();
  pictures.set(key, picture);
  return picture;
}

/** SVG path data of a mark. */
export function markPathData(mark: PictureMark): string {
  const polyline = (points: readonly number[], close: boolean): string => {
    let d = '';
    for (let i = 0; i + 1 < points.length; i += 2) d += `${i === 0 ? 'M' : 'L'}${points[i]} ${points[i + 1]}`;
    return close ? `${d}Z` : d;
  };
  if (mark.kind === 'line') return polyline(mark.points, false);
  if (mark.kind === 'area') return mark.rings.map((ring) => polyline(ring, true)).join('');
  return mark.rects.map(([x, y, w, h]) => `M${x} ${y}h${w}v${h}h${-w}Z`).join('');
}

/** Paints marks into a 2D context, the box scaled to `size` at (`x`, `y`). */
/** What {@link paintPictureMarks} draws with: a 2D canvas context. */
export type PictureCanvas = Pick<
  CanvasRenderingContext2D,
  'save' | 'restore' | 'beginPath' | 'moveTo' | 'lineTo' | 'closePath' | 'rect' | 'stroke' | 'fill' | 'lineCap' | 'lineJoin' | 'strokeStyle' | 'fillStyle' | 'lineWidth'
>;

export function paintPictureMarks(ctx: PictureCanvas, marks: readonly PictureMark[], x: number, y: number, size: number): void {
  const scale = size / PICTURE_BOX;
  const at = (value: number, offset: number): number => offset + value * scale;
  const trace = (points: readonly number[], close: boolean): void => {
    for (let i = 0; i + 1 < points.length; i += 2) {
      if (i === 0) ctx.moveTo(at(points[i]!, x), at(points[i + 1]!, y));
      else ctx.lineTo(at(points[i]!, x), at(points[i + 1]!, y));
    }
    if (close) ctx.closePath();
  };
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const mark of marks) {
    ctx.beginPath();
    if (mark.kind === 'line') {
      trace(mark.points, false);
      ctx.strokeStyle = mark.color;
      ctx.lineWidth = mark.width * scale;
      ctx.stroke();
    } else if (mark.kind === 'area') {
      for (const ring of mark.rings) trace(ring, true);
      ctx.fillStyle = mark.color;
      ctx.fill('nonzero');
    } else {
      for (const [rx, ry, rw, rh] of mark.rects) ctx.rect(at(rx, x), at(ry, y), rw * scale, rh * scale);
      ctx.fillStyle = mark.color;
      ctx.fill();
    }
  }
  ctx.restore();
}
