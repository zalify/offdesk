/**
 * Which part of each mark still shows once everything drawn over it is
 * laid down. Marks are walked from the front back on a coarse grid; each
 * part keeps the cells nothing opaque in front of it hides (grown a little,
 * so edges are not nibbled), and a part hidden entirely is not painted.
 */

import { LOOK_OPAQUE_ALPHA } from '../drawn-svg/look-marks.ts';
import { paintSpan, type PaintMark, type PaintOutline } from './prepare.ts';
import { clamp, coverPolygon, patchAround, type Patch } from './raster.ts';

/** Cells along the drawing's paint span. */
const GRID_SPAN = 360;
/** How many cells a part's shown cells grow by. */
const GROW_CELLS = 3;
/** Most open lines in one stroke for it to hide anything. */
const MOST_HIDING_LINES = 100;
/** How far past an open line's end (as a share of its first step) its hiding stops. */
const END_CUT = 0.75;

/** The cells of a mark's part that show. */
export interface ShownCells {
  patch: Patch;
  cells: Uint8Array;
  /** Nothing hides any of it. */
  all: boolean;
}

/** What shows of each mark: its fill and its stroke (absent: hidden entirely). */
export interface ShownParts {
  fill?: ShownCells;
  stroke?: ShownCells;
}

/** Grid cells per drawing unit. */
export const visibilityScale = (size: readonly [number, number]): number => GRID_SPAN / paintSpan(size);

/** Marks the cells a round brush of `radius` sweeps along outlines. */
function sweepDisc(outlines: readonly PaintOutline[], patch: Patch, radius: number, out: Float32Array): void {
  let last: [number, number] = [Infinity, Infinity];
  const stamp = (x: number, y: number): void => {
    const near = radius / 4;
    if (Math.abs(x - last[0]) < near && Math.abs(y - last[1]) < near) return;
    last = [x, y];
    const [top, bottom] = [Math.max(patch.y, Math.floor(y - radius)), Math.min(patch.y + patch.tall - 1, Math.floor(y + radius))];
    for (let py = top; py <= bottom; py++) {
      const dy = Math.max(0, Math.abs(py + 0.5 - y) - 0.5);
      const half = Math.sqrt(Math.max(0, radius ** 2 - dy ** 2));
      const line = (py - patch.y) * patch.wide;
      out.fill(1, line + clamp(Math.floor(x - half) - patch.x, 0, patch.wide), line + clamp(Math.floor(x + half) + 1 - patch.x, 0, patch.wide));
    }
  };
  for (const { points, closed } of outlines)
    for (let index = closed ? 0 : 1; index < points.length; index++) {
      const [a, b] = [points[(index + points.length - 1) % points.length]!, points[index]!];
      const steps = Math.max(1, Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) / Math.max(1, radius / 2)));
      for (let step = 0; step <= steps; step++) stamp(a[0] + ((b[0] - a[0]) * step) / steps, a[1] + ((b[1] - a[1]) * step) / steps);
    }
}

/** Takes back the round ends of open lines from what a butt-capped stroke hides. */
function trimEnds(outlines: readonly PaintOutline[], patch: Patch, radius: number, out: Float32Array): void {
  const open = outlines.filter(({ points, closed }) => !closed && points.length > 1);
  if (open.length > MOST_HIDING_LINES) {
    out.fill(0, 0, patch.wide * patch.tall);
    return;
  }
  for (const { points } of open)
    for (const [end, next] of [
      [points[0]!, points[1]!],
      [points[points.length - 1]!, points[points.length - 2]!],
    ] as const) {
      const step = Math.hypot(next[0] - end[0], next[1] - end[1]);
      for (let row = Math.max(0, Math.floor(end[1] - radius - patch.y)); row <= Math.min(patch.tall - 1, Math.ceil(end[1] + radius - patch.y)); row++)
        for (let column = Math.max(0, Math.floor(end[0] - radius - patch.x)); column <= Math.min(patch.wide - 1, Math.ceil(end[0] + radius - patch.x)); column++) {
          const ahead = (patch.x + column + 0.5 - end[0]) * (next[0] - end[0]) + (patch.y + row + 0.5 - end[1]) * (next[1] - end[1]);
          if (ahead < END_CUT * step) out[row * patch.wide + column] = 0;
        }
    }
}

/** Grows shown cells by {@link GROW_CELLS} along rows, then along columns. */
function growCells(cells: Uint8Array, wide: number, tall: number): void {
  const before = new Uint8Array(cells.length);
  const pass = (stride: number, position: (at: number) => number, count: number): void => {
    before.set(cells);
    for (let at = 0; at < cells.length; at++) {
      if (before[at] !== 1) continue;
      const here = position(at);
      for (let shift = -Math.min(GROW_CELLS, here); shift <= Math.min(GROW_CELLS, count - 1 - here); shift++) cells[at + shift * stride] = 1;
    }
  };
  pass(1, (at) => at % wide, wide);
  pass(wide, (at) => Math.floor(at / wide), tall);
}

/**
 * What shows of each mark over an `area` (drawing units; the marks in the
 * same units, back to front) on a grid of `scale` cells per unit. Opaque
 * fills hide fills and strokes behind them; opaque solid strokes hide
 * strokes behind them.
 */
export function shownParts(marks: readonly PaintMark[], area: readonly [number, number], scale: number): ShownParts[] {
  const [wide, tall] = [Math.ceil(area[0] * scale), Math.ceil(area[1] * scale)];
  const fillsHidden = new Float32Array(wide * tall);
  const linesHidden = new Float32Array(wide * tall);
  const part = (outlines: readonly PaintOutline[], box: readonly [number, number, number, number], evenOdd: boolean, radius: number | undefined, hides: boolean, rounded: boolean): ShownCells | undefined => {
    const patch = patchAround(box, (radius ?? 0) + GROW_CELLS + 1, wide, tall);
    if (patch === undefined) return undefined;
    const area = patch.wide * patch.tall;
    const covered = new Float32Array(area);
    if (radius === undefined) coverPolygon(outlines, evenOdd, patch, covered);
    else sweepDisc(outlines, patch, radius, covered);
    const cells = new Uint8Array(area);
    let [seen, all] = [false, true];
    for (let row = 0; row < patch.tall; row++)
      for (let column = 0; column < patch.wide; column++) {
        const at = row * patch.wide + column;
        if (covered[at]! <= 0.02) continue;
        const grid = (patch.y + row) * wide + patch.x + column;
        if (linesHidden[grid]! <= 0.98) seen = true;
        if (fillsHidden[grid]! > 0.98) all = false;
        else cells[at] = 1;
      }
    if (seen && !all) growCells(cells, patch.wide, patch.tall);
    if (hides && radius !== undefined) {
      covered.fill(0);
      if (radius > 2) {
        sweepDisc(outlines, patch, radius - 1.5, covered);
        if (!rounded) trimEnds(outlines, patch, radius, covered);
      }
    }
    if (hides && seen)
      for (let row = 0; row < patch.tall; row++)
        for (let column = 0; column < patch.wide; column++) {
          const [at, grid] = [row * patch.wide + column, (patch.y + row) * wide + patch.x + column];
          linesHidden[grid] = Math.min(1, linesHidden[grid]! + covered[at]!);
          if (radius === undefined) fillsHidden[grid] = Math.min(1, fillsHidden[grid]! + covered[at]!);
        }
    return seen ? { patch, cells, all } : undefined;
  };
  const shown: ShownParts[] = [];
  for (let index = marks.length - 1; index >= 0; index--) {
    const mark = marks[index]!;
    const outlines = mark.outlines.map(({ points, closed }) => ({ closed, points: points.map(([x, y]) => [x * scale, y * scale] as const) }));
    const box = [mark.box[0] * scale, mark.box[1] * scale, mark.box[2] * scale, mark.box[3] * scale] as const;
    const stroke = mark.stroke && part(outlines, box, false, (mark.stroke.width * scale) / 2, mark.stroke.alpha >= LOOK_OPAQUE_ALPHA && mark.stroke.dashes.length === 0, mark.stroke.round);
    const fill = mark.fill && part(outlines, box, mark.evenOdd, undefined, mark.fill.alpha >= LOOK_OPAQUE_ALPHA, false);
    shown[index] = { ...(fill && { fill }), ...(stroke && { stroke }) };
  }
  return shown;
}

/**
 * Clears coverage a part may not show: pixels of `patch` (on a surface
 * painted at `scale` pixels per drawing unit) whose grid cell is not shown.
 */
export function maskCoverage(cover: Float32Array, patch: Patch, shown: ShownCells, gridScale: number, scale: number): void {
  if (shown.all) return;
  const step = gridScale / scale;
  const { patch: grid, cells } = shown;
  const columns = Int32Array.from({ length: patch.wide }, (_value, column) => Math.floor((patch.x + column) * step) - grid.x);
  for (let row = 0; row < patch.tall; row++) {
    const line = (Math.floor((patch.y + row) * step) - grid.y) * grid.wide;
    const inside = line >= 0 && line < cells.length;
    for (let column = 0; column < patch.wide; column++) {
      const at = row * patch.wide + column;
      if (cover[at]! <= 0) continue;
      const cell = columns[column]!;
      if (!(inside && cell >= 0 && cell < grid.wide && cells[line + cell] === 1)) cover[at] = 0;
    }
  }
}
