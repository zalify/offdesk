/**
 * Turning outlines into pixels for the painted looks: exact-area coverage
 * of polygons, how deep each pixel lies inside a shape, how thick a shape
 * is, smooth noise fields and the soft relief a wash's body makes.
 */

import { NOISE_SIDE, sampleNoise } from './noise.ts';

/** A rectangle of pixels on the surface. */
export interface Patch {
  x: number;
  y: number;
  wide: number;
  tall: number;
}

/** A closed or open run of points, in pixels. */
export interface Ring {
  points: readonly (readonly [number, number])[];
  closed: boolean;
}

export const clamp = (value: number, low: number, high: number): number => (value < low ? low : value > high ? high : value);

/** Hermite step from 0 at `low` to 1 at `high`. */
export function smoothstep(low: number, high: number, value: number): number {
  if (value <= low) return 0;
  if (value >= high) return 1;
  const t = (value - low) / (high - low);
  return t * t * (3 - 2 * t);
}

/** The pixels a box covers, grown by `pad` and cut to a `wide` × `tall` surface; `undefined` when nothing is left. */
export function patchAround(box: readonly [number, number, number, number], pad: number, wide: number, tall: number): Patch | undefined {
  const x = Math.max(0, Math.floor(box[0] - pad));
  const y = Math.max(0, Math.floor(box[1] - pad));
  const right = Math.min(wide, Math.ceil(box[2] + pad));
  const bottom = Math.min(tall, Math.ceil(box[3] + pad));
  return right > x && bottom > y ? { x, y, wide: right - x, tall: bottom - y } : undefined;
}

/** The box round some rings. */
export function ringsBox(rings: readonly Ring[]): [number, number, number, number] {
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { points } of rings)
    for (const [x, y] of points) {
      if (x < box[0]) box[0] = x;
      if (y < box[1]) box[1] = y;
      if (x > box[2]) box[2] = x;
      if (y > box[3]) box[3] = y;
    }
  return box;
}

/**
 * Integral over a row of max(0, edge − x(t)), x running evenly from `from`
 * to `to`: what a pixel boundary at `edge` has to the left of the edge line.
 */
function rampIntegral(edge: number, from: number, to: number): number {
  if (edge <= from) return 0;
  if (edge >= to) return edge - (from + to) / 2;
  return (edge - from) ** 2 / (2 * (to - from));
}

/** Share of pixel column `column` that lies right of a row's edge line from `from` to `to`. */
function rightShare(column: number, from: number, to: number): number {
  return to - from < 1e-9 ? clamp(column + 1 - from, 0, 1) : rampIntegral(column + 1, from, to) - rampIntegral(column, from, to);
}

/** Adds one row's crossing of an edge to the running differences of that row. */
function addCrossing(cells: Float32Array, rowStart: number, wide: number, from: number, to: number, height: number): void {
  if (to <= 0) {
    cells[rowStart]! += height;
    return;
  }
  if (from >= wide) return;
  const first = Math.max(0, Math.floor(from));
  const last = Math.min(wide - 1, Math.ceil(to));
  let before = first === 0 ? rightShare(-1, from, to) : 0;
  for (let column = first; column <= last; column++) {
    const share = rightShare(column, from, to);
    cells[rowStart + column]! += height * (share - before);
    before = share;
  }
}

/**
 * Coverage of filled rings over a patch, each pixel the exact share of it
 * the rings cover (nonzero or even-odd), written into `out`.
 */
export function coverPolygon(rings: readonly Ring[], evenOdd: boolean, patch: Patch, out: Float32Array): void {
  const { wide, tall } = patch;
  out.fill(0, 0, wide * tall);
  for (const { points } of rings) {
    const count = points.length;
    for (let index = 0; index < count; index++) {
      const start = points[index]!;
      const end = points[(index + 1) % count]!;
      if (start[1] === end[1]) continue;
      const down = start[1] < end[1];
      const [top, bottom] = down ? [start, end] : [end, start];
      const [x0, y0, x1, y1] = [top[0] - patch.x, top[1] - patch.y, bottom[0] - patch.x, bottom[1] - patch.y];
      if (y1 <= 0 || y0 >= tall) continue;
      const run = (x1 - x0) / (y1 - y0);
      for (let row = Math.max(0, Math.floor(y0)); row < Math.min(tall, Math.ceil(y1)); row++) {
        const enter = Math.max(row, y0);
        const leave = Math.min(row + 1, y1);
        const [a, b] = [x0 + (enter - y0) * run, x0 + (leave - y0) * run];
        addCrossing(out, row * wide, wide, Math.min(a, b), Math.max(a, b), (leave - enter) * (down ? 1 : -1));
      }
    }
  }
  for (let row = 0; row < tall; row++) {
    let winding = 0;
    for (let at = row * wide; at < (row + 1) * wide; at++) {
      winding += out[at]!;
      const turns = Math.abs(winding);
      const cover = evenOdd ? 1 - Math.abs((turns % 2) - 1) : Math.min(1, turns);
      out[at] = cover < 1e-4 ? 0 : cover;
    }
  }
}

/** Neighbours a distance pass looks back at: column step, row step, cost. */
const LOOK_BACK: readonly (readonly [number, number, number])[] = [
  [-1, 0, 1],
  [0, -1, 1],
  [-1, -1, Math.SQRT2],
  [1, -1, Math.SQRT2],
];

/**
 * How deep each pixel of a coverage lies inside it, in pixels, up to
 * `limit` (a two-pass chamfer). Pixels the coverage does not fill hold their
 * coverage less a half, so edges stay smooth.
 */
export function insideDistance(cover: Float32Array, wide: number, tall: number, limit: number, out: Float32Array): void {
  for (let row = 0; row < tall; row++)
    for (let column = 0; column < wide; column++) {
      const at = row * wide + column;
      const value = cover[at]!;
      if (value < 0.999) {
        out[at] = value <= 0 ? -0.5 : value - 0.5;
        continue;
      }
      let best = limit;
      for (const [dx, dy, cost] of LOOK_BACK) {
        const [x, y] = [column + dx, row + dy];
        if (x >= 0 && x < wide && y >= 0) best = Math.min(best, out[y * wide + x]! + cost);
      }
      out[at] = best;
    }
  for (let row = tall - 1; row >= 0; row--)
    for (let column = wide - 1; column >= 0; column--) {
      const at = row * wide + column;
      let best = out[at]!;
      if (best <= 0.5) continue;
      for (const [dx, dy, cost] of LOOK_BACK) {
        const [x, y] = [column - dx, row - dy];
        if (x >= 0 && x < wide && y < tall) best = Math.min(best, out[y * wide + x]! + cost);
      }
      out[at] = best;
    }
}

/** How thick a shape is: the depth of its deepest point, in pixels, measured on a coarser grid for large patches. */
export function shapeThickness(cover: Float32Array, patch: Patch): number {
  const pixels = patch.wide * patch.tall;
  const step = pixels > 60000 ? 4 : pixels > 6000 ? 2 : 1;
  const [wide, tall] = [Math.ceil(patch.wide / step), Math.ceil(patch.tall / step)];
  const solid = new Float32Array(wide * tall);
  for (let row = 0; row < tall; row++) {
    const y = Math.min(patch.tall - 1, row * step + (step >> 1));
    for (let column = 0; column < wide; column++) {
      const x = Math.min(patch.wide - 1, column * step + (step >> 1));
      solid[row * wide + column] = cover[y * patch.wide + x]! > 0.5 ? 1 : 0;
    }
  }
  const depth = new Float32Array(wide * tall);
  insideDistance(solid, wide, tall, Math.max(0.5, Math.min(wide, tall) / 2), depth);
  const deepest = largest(depth);
  return step * (deepest > 0 ? deepest : largest(cover.subarray(0, pixels)) / 2);
}

/** The largest value of a plane (0 when none is above 0). */
function largest(values: Float32Array): number {
  let top = 0;
  for (let index = values.length; index-- > 0; ) if (values[index]! > top) top = values[index]!;
  return top;
}

/** Length of a polyline. */
export function pathLength(points: readonly (readonly [number, number])[]): number {
  let total = 0;
  for (let index = points.length - 1; index > 0; index--) total += Math.hypot(points[index]![0] - points[index - 1]![0], points[index]![1] - points[index - 1]![1]);
  return total;
}

/**
 * A noise tile laid over a patch at `frequency` cells per pixel, shifted by
 * `shift` cells, into `out`. Low frequencies are sampled on a coarser grid
 * and filled in between.
 */
export function noiseField(tile: Float32Array, patch: Patch, frequency: number, shift: readonly [number, number], out: Float32Array, aspect = 1): void {
  const step = frequency > 1.6 ? 1 : frequency > 0.5 ? 2 : frequency > 0.2 ? 4 : 8;
  const columns = Math.floor(patch.wide / step) + 2;
  const sampleRow = (row: number, into: Float32Array): void => {
    for (let column = 0; column < columns; column++) into[column] = sampleNoise(tile, (patch.x + column * step) * frequency / aspect + shift[0], (patch.y + row) * frequency + shift[1]);
  };
  let upper = new Float32Array(columns);
  let lower = new Float32Array(columns);
  sampleRow(0, lower);
  for (let top = 0; top < patch.tall; top += step) {
    [upper, lower] = [lower, upper];
    sampleRow(top + step, lower);
    for (let row = top; row < Math.min(patch.tall, top + step); row++) {
      const t = (row - top) / step;
      const line = row * patch.wide;
      for (let column = 0; column < patch.wide; column++) {
        const cell = Math.floor(column / step);
        const s = (column - cell * step) / step;
        const left = upper[cell]! + (lower[cell]! - upper[cell]!) * t;
        const right = upper[cell + 1]! + (lower[cell + 1]! - upper[cell + 1]!) * t;
        out[line + column] = left + (right - left) * s;
      }
    }
  }
}

/** Where a noise tile is sampled for a seed: an offset inside the tile. */
export const seedShift = (seed: number, a: number, b: number): [number, number] => [(seed * a) % NOISE_SIDE, (seed * b) % NOISE_SIDE];

/**
 * The soft relief of a wash: its coverage pooled into cells, blurred, and
 * lit from the upper left, so the body of a shape swells a little in light
 * and shade. `sides` is the frame on the surface: where the wash runs off
 * it, the relief carries on flat instead of falling off at the cut.
 */
export function washRelief(cover: Float32Array, patch: Patch, thick: number, unit: number, sides: readonly [number, number, number, number], out: Float32Array): void {
  const cell = Math.max(1, 3 * unit, Math.min(thick / 5, 13 * unit));
  const [shiftX, shiftY] = [patch.x / cell - Math.floor(patch.x / cell), patch.y / cell - Math.floor(patch.y / cell)];
  const [wide, tall] = [Math.ceil(patch.wide / cell) + 5, Math.ceil(patch.tall / cell) + 5];
  const pool = new Float32Array(wide * tall);
  const skip = cell > 7 ? 2 : 1;
  const columnCell = Int32Array.from({ length: patch.wide }, (_value, column) => Math.floor(column / cell + shiftX) + 2);
  for (let row = 0; row < patch.tall; row += skip) {
    const line = (Math.floor(row / cell + shiftY) + 2) * wide;
    for (let column = 0; column < patch.wide; column += skip) pool[line + columnCell[column]!]! += cover[row * patch.wide + column]!;
  }
  const weight = (skip * skip) / (cell * cell);
  for (let at = 0; at < pool.length; at++) pool[at]! *= weight;
  const lastColumn = Math.max(0, Math.floor((patch.wide - 1) / cell + shiftX));
  const lastRow = Math.max(0, Math.floor((patch.tall - 1) / cell + shiftY));
  if (patch.x <= sides[0] + 1) for (let row = 0; row < tall; row++) pool.fill(pool[row * wide + 4]!, row * wide, row * wide + 4);
  if (patch.x + patch.wide >= sides[2] - 1) for (let row = 0; row < tall; row++) pool.fill(pool[row * wide + lastColumn]!, row * wide + Math.min(wide, lastColumn + 1), (row + 1) * wide);
  const source = Math.min(tall - 1, 4) * wide;
  if (patch.y <= sides[1] + 1) for (let row = 0; row < 4; row++) pool.copyWithin(row * wide, source, source + wide);
  if (patch.y + patch.tall >= sides[3] - 1) for (let row = lastRow + 1; row < tall; row++) pool.copyWithin(row * wide, lastRow * wide, (lastRow + 1) * wide);
  const spare = new Float32Array(wide * tall);
  const at = (plane: Float32Array, x: number, y: number): number => (x >= 0 && x < wide && y >= 0 && y < tall ? plane[y * wide + x]! : 0);
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < tall; y++) for (let x = 0; x < wide; x++) spare[y * wide + x] = (2 * at(pool, x, y) + at(pool, x - 1, y) + at(pool, x + 1, y)) / 4;
    for (let y = 0; y < tall; y++) for (let x = 0; x < wide; x++) pool[y * wide + x] = (2 * at(spare, x, y) + at(spare, x, y - 1) + at(spare, x, y + 1)) / 4;
  }
  const lift = 2.2 * clamp((42 * unit) / thick, 0.42, 1);
  const slope = spare.fill(0);
  for (let y = 1; y < tall - 1; y++)
    for (let x = 1; x < wide - 1; x++) slope[y * wide + x] = lift * (0.55 * (pool[y * wide + x + 1]! - pool[y * wide + x - 1]!) + 0.83 * (pool[(y + 1) * wide + x]! - pool[(y - 1) * wide + x]!));
  const line = new Float32Array(wide);
  for (let row = 0; row < patch.tall; row++) {
    const y = clamp(row / cell + shiftY + 1.5, 0, tall - 1.01);
    const [above, t] = [Math.floor(y), y - Math.floor(y)];
    for (let x = 0; x < wide; x++) line[x] = slope[above * wide + x]! * (1 - t) + slope[(above + 1) * wide + x]! * t;
    for (let column = 0; column < patch.wide; column++) {
      const x = column / cell + shiftX + 1.5;
      const left = Math.floor(x);
      out[row * patch.wide + column] = line[left]! + (line[left + 1]! - line[left]!) * (x - left);
    }
  }
}
