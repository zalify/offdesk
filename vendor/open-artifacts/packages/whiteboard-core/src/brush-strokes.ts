/**
 * How a brush stroke is drawn as plain vector paint: the layers the board,
 * live previews and the picture export all draw.
 *
 * - marker and watercolor: the line in the brush color, see-through;
 * - pencil: a grainy line (the paper tooth shows through it) over a thin,
 *   faint lead line, scaled so thin pencils get finer grain;
 * - highlighter: a filled outline swept by a chisel tip held at a slant,
 *   strong on a light board and faint on a dark one.
 *
 * Points are a stroke's flat `[x0, y0, …]`, relative to its position.
 */

import { thinPoints, type LookPoint } from './drawn-svg/look-geometry.ts';
import { strokePointsToPath } from './ink.ts';
import { NOISE_SIDE, noiseTile, sampleNoise } from './look-paint/noise.ts';
import type { StrokeBrush } from './schema.ts';
import { brushInkColor, type ColorScheme } from './theme.ts';

/** How strong each brush layer is. */
export const BRUSH_LAYER_OPACITY = {
  marker: 0.85,
  watercolor: 0.5,
  /** A pencil's grainy line. */
  grain: 0.95,
  /** A pencil's lead line. */
  lead: 0.3,
  highlighter: { light: 0.9, dark: 0.3 },
} as const;

/** A pencil's lead line, as a share of its width. */
const PENCIL_LEAD_SHARE = 0.5;
/** A pencil's grain scale at full size, and the width it reaches full size at. */
const PENCIL_GRAIN = { scale: 0.55, fullWidth: 8 };
/** The chisel tip's slant, degrees. */
const CHISEL_SLANT = 15.5;
/** Spacing of a highlighter's smoothed line, and how far a curve may stray from its chords. */
const HIGHLIGHTER_LINE = { step: 4, stray: 0.1, mostSteps: 16, budget: 8000 };
/** How far a highlighter's line may be thinned before it is swept. */
const HIGHLIGHTER_THINNING = 0.25;

/** One layer of a brush stroke: a line or a filled outline. */
export type BrushLayer =
  | { kind: 'line'; d: string; color: string; width: number; opacity: number; grain?: true }
  | { kind: 'fill'; d: string; color: string; opacity: number };

/** A brush stroke's layers, drawn scaled by `scale` about the stroke's origin. */
export interface BrushDrawing {
  scale: number;
  layers: BrushLayer[];
}

/** Side of the pencil grain tile, in units of the grain's own scale. */
export const PENCIL_GRAIN_TILE = 64;
/** A pencil's cover over the paper tooth: its mean and how much the tooth breaks it up. */
const PENCIL_COVER = { mean: 0.6, tooth: 0.5 };

let grainCover: Uint8ClampedArray | undefined;

/**
 * How much a pencil covers each pixel of the grain tile (0–255, row by
 * row): the paper's tooth, so the line breaks up where the tooth is high.
 * The tile wraps.
 */
export function pencilGrainCover(): Uint8ClampedArray {
  if (grainCover !== undefined) return grainCover;
  const tooth = noiseTile('tooth');
  const cells = NOISE_SIDE / PENCIL_GRAIN_TILE;
  const cover = new Uint8ClampedArray(PENCIL_GRAIN_TILE * PENCIL_GRAIN_TILE);
  for (let y = 0; y < PENCIL_GRAIN_TILE; y++)
    for (let x = 0; x < PENCIL_GRAIN_TILE; x++) cover[y * PENCIL_GRAIN_TILE + x] = Math.round(255 * (PENCIL_COVER.mean - PENCIL_COVER.tooth * sampleNoise(tooth, x * cells, y * cells)));
  return (grainCover = cover);
}

/** How much a pencil of this width scales its grain. */
export function pencilGrainScale(width: number): number {
  return PENCIL_GRAIN.scale * Math.min(1, width / PENCIL_GRAIN.fullWidth);
}

/**
 * A stroke's line smoothed the way a highlighter draws it: quadratic
 * curves through the midpoints, each cut into steps about `step` apart
 * (more where it bends), with points closer than a quarter step dropped.
 */
export function smoothStrokeLine(points: readonly number[], step: number = HIGHLIGHTER_LINE.step): LookPoint[] {
  const pairs: LookPoint[] = [];
  for (let index = 0; index + 1 < points.length; index += 2) pairs.push([points[index]!, points[index + 1]!]);
  const first = pairs[0];
  const last = pairs[pairs.length - 1];
  if (first === undefined || last === undefined) return [];
  const line: LookPoint[] = [first];
  const mostSteps = Math.max(1, Math.min(HIGHLIGHTER_LINE.mostSteps, Math.floor(HIGHLIGHTER_LINE.budget / pairs.length)));
  let start: LookPoint = first;
  const follow = (bend: LookPoint, end: LookPoint): void => {
    const sag = Math.hypot(start[0] - 2 * bend[0] + end[0], start[1] - 2 * bend[1] + end[1]);
    const reach = Math.hypot(bend[0] - start[0], bend[1] - start[1]) + Math.hypot(end[0] - bend[0], end[1] - bend[1]);
    const steps = Math.max(1, Math.min(mostSteps, Math.ceil(Math.sqrt(sag / (4 * HIGHLIGHTER_LINE.stray))), Math.ceil(reach / step)));
    for (let index = 1; index <= steps; index++) {
      const t = index / steps;
      const u = 1 - t;
      const at: LookPoint = [u * u * start[0] + 2 * u * t * bend[0] + t * t * end[0], u * u * start[1] + 2 * u * t * bend[1] + t * t * end[1]];
      const previous = line[line.length - 1]!;
      if (Math.hypot(at[0] - previous[0], at[1] - previous[1]) >= step / 4) line.push(at);
    }
    start = end;
  };
  for (let index = 1; index + 1 < pairs.length; index++) {
    const here = pairs[index]!;
    const next = pairs[index + 1]!;
    follow(here, [(here[0] + next[0]) / 2, (here[1] + next[1]) / 2]);
  }
  follow([(start[0] + last[0]) / 2, (start[1] + last[1]) / 2], last);
  return line;
}

/**
 * The highlighter's chisel tip for a width: a block `2·thick` across and
 * nearly the width long, its corners cut, turned to its slant.
 */
export function chiselTip(width: number): LookPoint[] {
  const thick = Math.min(width / 3, Math.max(1.2, 0.11 * width));
  const long = Math.sqrt((width / 2) ** 2 - (thick / 2) ** 2);
  const cut = thick / 2;
  const angle = (CHISEL_SLANT * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const half: LookPoint[] = [
    [thick, cut - long],
    [thick, long - cut],
    [thick - cut, long],
    [cut - thick, long],
  ];
  return [...half, ...half.map(([x, y]): LookPoint => [-x, -y])].map(([x, y]): LookPoint => [x * cos - y * sin, x * sin + y * cos]);
}

/** Half the chisel tip's long side as it lies for a highlighter `width` wide drawn at `turn` degrees: from the middle of the tip to one end. */
export function chiselHalf(width: number, turn: number): { x: number; y: number } {
  const angle = ((CHISEL_SLANT + turn) * Math.PI) / 180;
  return { x: (-Math.sin(angle) * width) / 2, y: (Math.cos(angle) * width) / 2 };
}

/** The convex hull of some points, counter-clockwise (monotone chain). */
function convexHull(points: readonly LookPoint[]): LookPoint[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (sorted.length < 3) return sorted;
  const turn = (o: LookPoint, a: LookPoint, b: LookPoint): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const chain = (list: readonly LookPoint[]): LookPoint[] => {
    const kept: LookPoint[] = [];
    for (const point of list) {
      while (kept.length >= 2 && turn(kept[kept.length - 2]!, kept[kept.length - 1]!, point) <= 0) kept.pop();
      kept.push(point);
    }
    kept.pop();
    return kept;
  };
  return [...chain(sorted), ...chain([...sorted].reverse())];
}

const tenth = (value: number): number => Math.round(value * 10) / 10;

function ringPath(ring: readonly LookPoint[]): string {
  return `M${ring.map(([x, y]) => `${tenth(x)} ${tenth(y)}`).join('L')}Z`;
}

/** The line a highlighter's chisel tip is swept along: smoothed, then thinned. */
export function highlighterLine(points: readonly number[]): LookPoint[] {
  return thinPoints(smoothStrokeLine(points), HIGHLIGHTER_THINNING);
}

/**
 * The filled outline a highlighter of `width` leaves along `points`: the
 * chisel tip swept along the smoothed line, as one ring per stretch (all
 * wound the same way, so they fill as one shape).
 */
export function highlighterOutline(points: readonly number[], width: number): string {
  return sweptHighlighterLine(highlighterLine(points), width);
}

/** The chisel tip of `width` swept along a highlighter's `line` (see {@link highlighterOutline}). */
export function sweptHighlighterLine(line: readonly LookPoint[], width: number): string {
  const tip = chiselTip(width);
  const placed = (at: LookPoint): LookPoint[] => tip.map(([x, y]): LookPoint => [at[0] + x, at[1] + y]);
  if (line.length === 1) return ringPath(convexHull(placed(line[0]!)));
  let d = '';
  for (let index = 1; index < line.length; index++) d += ringPath(convexHull([...placed(line[index - 1]!), ...placed(line[index]!)]));
  return d;
}

/** The layers of a stroke drawn with `brush`, in `scheme`. */
export function brushStrokeDrawing(stroke: { points: readonly number[]; width: number; color: string; brush: StrokeBrush }, scheme: ColorScheme): BrushDrawing {
  const { points, width, brush } = stroke;
  const color = brushInkColor(brush, stroke.color, scheme);
  if (brush === 'highlighter') return { scale: 1, layers: [{ kind: 'fill', d: highlighterOutline(points, width), color, opacity: BRUSH_LAYER_OPACITY.highlighter[scheme] }] };
  if (brush !== 'pencil') return { scale: 1, layers: [{ kind: 'line', d: strokePointsToPath(points), color, width, opacity: BRUSH_LAYER_OPACITY[brush] }] };
  const scale = pencilGrainScale(width);
  const d = strokePointsToPath(points.map((value) => value / scale));
  return {
    scale,
    layers: [
      { kind: 'line', d, color, width: width / scale, opacity: BRUSH_LAYER_OPACITY.grain, grain: true },
      { kind: 'line', d, color, width: (width * PENCIL_LEAD_SHARE) / scale, opacity: BRUSH_LAYER_OPACITY.lead },
    ],
  };
}

const drawingCache = new WeakMap<readonly number[], { key: string; drawing: BrushDrawing }>();

/** {@link brushStrokeDrawing}, cached per points array. */
export function cachedBrushStrokeDrawing(stroke: { points: readonly number[]; width: number; color: string; brush: StrokeBrush }, scheme: ColorScheme): BrushDrawing {
  const key = `${stroke.brush} ${stroke.width} ${stroke.color} ${scheme}`;
  const cached = drawingCache.get(stroke.points);
  if (cached?.key === key) return cached.drawing;
  const drawing = brushStrokeDrawing(stroke, scheme);
  drawingCache.set(stroke.points, { key, drawing });
  return drawing;
}
