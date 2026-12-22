/**
 * Brushes for the painted looks. A stroke is laid as a run of overlapping
 * quads along its line, each pixel taking a share of the brush by how far
 * it lies from the middle of the line, roughened by the brush's hairs and
 * the paper's tooth. The driver breaks an outline into the runs a hand
 * would draw: at sharp corners, between dashes and where it runs along the
 * frame.
 */

import { wbGeom, type WbGeom } from '@openartifactsai/wasm-wb-geom';
import { encodePoints } from '../geom-codec.ts';
import { noiseTile, type PaintDice } from './noise.ts';
import { pathLength, type Patch } from './raster.ts';

/** How a brush lays paint. Lengths are in pixels unless said otherwise. */
export interface Brush {
  /** Half the brush's width, in pixels (each line sets its own). */
  half: number;
  /** Optional pressure multiplier at each point of the run, limited to 0.25–1.4. */
  factors?: readonly number[];
  /** Paint builds up where the brush passes again (a felt tip), instead of settling at its own strength. */
  adds: boolean;
  /** Base strength of the paint the brush leaves. */
  colour: number;
  /** How much of each pass lands. */
  strength: number;
  /** Width of the brush's soft edge. */
  soft: number;
  /** How much the hairs vary the paint. */
  hairs: number;
  /** Hair grain across the line (cells per half width) and along it (cells per pixel). */
  across: number;
  along: number;
  /** How much the brush runs dry towards the end of a run. */
  dry: number;
  /** How much the paper's tooth breaks the paint up. */
  tooth: number;
  /** Length over which a run swells in and thins out. */
  taper: number;
  /** How much the width wobbles along the line, and how fast (cycles per pixel). */
  vary: number;
  pace: number;
  /** How much the width follows the light (wider on the shaded side of a shape). */
  shaded: number;
}

/** A brush that lays plain full-strength paint with a hard edge; each preset changes what it needs. */
const PLAIN_BRUSH: Brush = {
  half: 1,
  soft: 1,
  strength: 1,
  colour: 0,
  adds: false,
  taper: 0,
  vary: 0,
  pace: 0,
  shaded: 0,
  hairs: 0,
  across: 1,
  along: 0,
  tooth: 0,
  dry: 0,
};

/** A brush: the plain round brush with `changes` made to it. */
export function brushOf(changes: Partial<Brush>): Brush {
  return { ...PLAIN_BRUSH, ...changes };
}

/** Where a brush leaves its paint: the strength of the paint and how much of each pixel it covers. */
export interface BrushTarget {
  patch: Patch;
  strength: Float32Array;
  cover: Float32Array;
  /** The paper's tooth texture and where the surface sits on it. */
  tooth: Float32Array;
  grain: readonly [number, number];
}

/** Most dabs one run lays before it gives up. */
const MOST_DABS = 200000;

type BrushRaster = ReturnType<WbGeom['BrushRaster']['create']>;
const textures = new Map<Float32Array, BrushRaster>();
const uniform = new Float64Array(0);

// A texture is immutable. Keep a few scales resident and release older WASM buffers explicitly.
function rasterFor(tooth: Float32Array): BrushRaster {
  const cached = textures.get(tooth);
  if (cached) return cached;
  if (textures.size >= 3) {
    const first = textures.keys().next().value!;
    textures.get(first)!.free();
    textures.delete(first);
  }
  const raster = wbGeom().BrushRaster.create(noiseTile('tooth'), tooth);
  textures.set(tooth, raster);
  return raster;
}

let transfer = new Float32Array(0);

/** Runs share the destination planes, including existing paint where the path crosses itself. */
function paintSpans(raster: BrushRaster, spans: Uint32Array, { strength, cover }: BrushTarget): void {
  const size = spans[0];
  if (!size) return;
  if (spans.length === 3) {
    const start = spans[1]!;
    raster.paint(strength.subarray(start, start + size), cover.subarray(start, start + size));
    return;
  }

  // A long diagonal may touch only a few columns of each row. Gather those ranges in one buffer.
  if (transfer.length < size * 2) transfer = new Float32Array(size * 2);
  const paint = transfer.subarray(0, size);
  const coverage = transfer.subarray(size, size * 2);
  for (let i = 1, at = 0; i < spans.length; i += 2) {
    const start = spans[i]!;
    const count = spans[i + 1]!;
    paint.set(strength.subarray(start, start + count), at);
    coverage.set(cover.subarray(start, start + count), at);
    at += count;
  }
  raster.paint(paint, coverage);
  for (let i = 1, at = 0; i < spans.length; i += 2) {
    const start = spans[i]!;
    const count = spans[i + 1]!;
    strength.set(paint.subarray(at, at + count), start);
    cover.set(coverage.subarray(at, at + count), start);
    at += count;
  }
}

/** The low 16 bits of the seed place the brush hairs. The work budget ends a run between segments. */
export function brushRun(points: readonly (readonly [number, number])[], brush: Brush, seed: number, target: BrushTarget, most: number = MOST_DABS): void {
  const { x, y, wide, tall } = target.patch;
  if (points.length < 2 || !(most > 0) || wide <= 0 || tall <= 0 || wide * tall > Math.min(target.strength.length, target.cover.length)) return;
  const factors = brush.factors?.length === points.length ? Float64Array.from(brush.factors) : uniform;
  const settings = new Float64Array([
    brush.half, Number(brush.adds), brush.colour, brush.strength, brush.soft, brush.hairs,
    brush.across, brush.along, brush.dry, brush.tooth, brush.taper, brush.vary, brush.pace, brush.shaded,
    target.grain[0], target.grain[1],
  ]);
  const raster = rasterFor(target.tooth);
  const spans = raster.plan(encodePoints(points), factors, settings, seed, x, y, wide, tall, most);
  paintSpans(raster, spans, target);
}

/** True when a polyline winds clockwise on screen (y down). */
function clockwise(points: readonly (readonly [number, number])[]): boolean {
  let twice = 0;
  for (let index = 0; index < points.length; index++) {
    const [a, b] = [points[index]!, points[(index + 1) % points.length]!];
    twice += a[0] * b[1] - b[0] * a[1];
  }
  return twice > 0;
}

/** How a stroke is broken into runs. */
export interface StrokePlan {
  /** The line's width in pixels. */
  width: number;
  /** Dash lengths in pixels (none: solid). */
  dashes: readonly number[];
  /** Pixels per paint unit. */
  unit: number;
  /** Segments the brush lifts over (they lie along the frame). */
  lifts?: (from: readonly [number, number], to: readonly [number, number]) => boolean;
}

/** How much shorter the taper of a broad line is (its ends stay full). */
const BROAD_TAPER = 0.12;

/**
 * Walks an outline the way a hand draws it and lays each run with `lay`:
 * runs break at sharp corners, between dashes and where the line runs along
 * the frame; each run's taper scales with its length and the line's width.
 */
export function strokeRuns(
  outline: { points: readonly (readonly [number, number])[]; closed: boolean },
  brush: Brush,
  plan: StrokePlan,
  dice: PaintDice,
  lay: (points: readonly (readonly [number, number])[], brush: Brush, seed: number) => void,
): void {
  const path = outline.closed ? [...outline.points, outline.points[0]!] : outline.points;
  const shaded = outline.closed ? (clockwise(outline.points) ? -brush.shaded : brush.shaded) : 0;
  const { width, dashes, unit } = plan;
  const stride = Math.max(1.5, 2.5 * unit);
  let run: (readonly [number, number])[] = path.length > 0 ? [path[0]!] : [];
  let [drawing, dash, left] = [true, 0, dashes[0] ?? Infinity];
  const finish = (): void => {
    if (run.length > 1) {
      const unbroken = outline.closed && dashes.length === 0;
      const broad = width > 4.5 * unit ? BROAD_TAPER : 1;
      const taper = unbroken ? 0 : broad * Math.min(brush.taper * width, 0.3 * pathLength(run));
      let last = run[0]!;
      const spaced = run.filter((point, index) => {
        if (index !== 0 && index !== run.length - 1 && Math.hypot(point[0] - last[0], point[1] - last[1]) < width / 8) return false;
        last = point;
        return true;
      });
      lay(spaced, { ...brush, taper, shaded }, Math.floor(dice.roll() * 65536));
    }
    run = [];
  };
  for (let index = 1; index < path.length; index++) {
    const [from, to] = [path[index - 1]!, path[index]!];
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    if (length < 1e-4) continue;
    if (plan.lifts?.(from, to) === true) {
      finish();
      run.push(to);
      continue;
    }
    const [dx, dy] = [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
    if (drawing && run.length > 1) {
      const [a, b] = [run[run.length - 2]!, run[run.length - 1]!];
      const turn = ((b[0] - a[0]) * dx + (b[1] - a[1]) * dy) / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1);
      if (turn < 0.55) {
        finish();
        run.push(b);
      }
    }
    for (let gone = 0; gone < length; ) {
      const move = Math.min(stride, length - gone, left);
      gone += move;
      left -= move;
      const point: [number, number] = [from[0] + dx * gone, from[1] + dy * gone];
      if (drawing) run.push(point);
      if (left > 1e-6 || dashes.length === 0) continue;
      if (drawing) finish();
      drawing = !drawing;
      dash = (dash + 1) % dashes.length;
      left = Math.max(0.3 * unit, dashes[dash]!);
      run = drawing ? [point] : [];
    }
  }
  if (drawing) finish();
}
