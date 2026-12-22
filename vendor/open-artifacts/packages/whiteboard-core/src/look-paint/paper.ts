/**
 * Cut paper. Each solid shape is a sheet laid on the ones before it: it
 * stands a level above the highest sheet under its edge, casts a soft near
 * shadow (and a far one when it is big) on what lies lower, and catches the
 * light on its upper-left edge. Thin pen lines are drawn as creases over
 * the sheets; colored or wide lines are strips of paper of their own.
 */

import { brushOf, brushRun, strokeRuns } from './brush.ts';
import { saturate } from './colour.ts';
import type { Line, Medium, PaintContext, Wash } from './context.ts';
import { textureAt } from './noise.ts';
import { clamp, type Patch, smoothstep } from './raster.ts';
import { PALE_PAPER } from './rims.ts';
import { layLit, layOver, layPale, layShadow, type Rgb } from './surface.ts';

/** The color of paper shadows, and of sheets cut from the pen's own ink. */
const SHADOW_NAVY: Rgb = [0.13, 0.16, 0.28];
/** Sheets stack at most this high. */
const TOP_LEVEL = 63;
/** From this alpha a sheet is solid: it stacks and casts shadows. */
const SOLID_ALPHA = 0.5;
/** Sheets with more glare than this cast a far shadow too. */
const FAR_SHADOW_GLARE = 0.5;
/** Most dots a dashed line may stamp at its tiny pieces. */
const MOST_DOTS = 400;

/** A plain round brush that leaves full cover. */
const CUTTER = brushOf({});

/** A shadow blurred on a coarse grid, to be read back shifted. */
interface SoftShadow {
  plane: Float32Array;
  wide: number;
  tall: number;
  cell: number;
  dx: number;
  dy: number;
}

/** Box blur of `radius`, twice along rows and columns, in place. */
function boxBlur(plane: Float32Array, wide: number, tall: number, radius: number): void {
  const spare = new Float32Array(wide * tall);
  const scale = 1 / (2 * radius + 1);
  for (let pass = 0; pass < 2; pass++) {
    for (let row = 0; row < tall; row++) {
      const line = row * wide;
      let sum = 0;
      for (let column = 0; column < Math.min(radius, wide); column++) sum += plane[line + column]!;
      for (let column = 0; column < wide; column++) {
        if (column + radius < wide) sum += plane[line + column + radius]!;
        spare[line + column] = sum * scale;
        if (column >= radius) sum -= plane[line + column - radius]!;
      }
    }
    const sums = new Float32Array(wide);
    for (let row = 0; row < Math.min(radius, tall); row++) for (let column = 0; column < wide; column++) sums[column]! += spare[row * wide + column]!;
    for (let row = 0; row < tall; row++) {
      if (row + radius < tall) for (let column = 0; column < wide; column++) sums[column]! += spare[(row + radius) * wide + column]!;
      for (let column = 0; column < wide; column++) plane[row * wide + column] = sums[column]! * scale;
      if (row >= radius) for (let column = 0; column < wide; column++) sums[column]! -= spare[(row - radius) * wide + column]!;
    }
  }
}

/** The soft shadow of a sheet's mask, blurred by about `blur` pixels and cast by (`dx`, `dy`). */
function softShadow(mask: Float32Array, patch: Patch, dx: number, dy: number, blur: number): SoftShadow {
  const cell = Math.max(1, Math.round(blur / 1.7));
  const [wide, tall] = [Math.ceil(patch.wide / cell) + 1, Math.ceil(patch.tall / cell) + 1];
  const plane = new Float32Array(wide * tall);
  const skip = cell > 2 ? 2 : 1;
  const weight = (skip * skip) / (cell * cell);
  for (let row = 0; row < patch.tall; row += skip)
    for (let column = 0; column < patch.wide; column += skip) plane[Math.floor(row / cell) * wide + Math.floor(column / cell)]! += mask[row * patch.wide + column]! * weight;
  boxBlur(plane, wide, tall, Math.max(1, Math.round(blur / cell)));
  return { plane, wide, tall, cell, dx: dx + cell / 2 - 0.5, dy: dy + cell / 2 - 0.5 };
}

/** A soft shadow read at a pixel of its patch. */
function shadowAt(shadow: SoftShadow, x: number, y: number): number {
  const u = clamp((x - shadow.dx) / shadow.cell, 0, shadow.wide - 1.001);
  const v = clamp((y - shadow.dy) / shadow.cell, 0, shadow.tall - 1.001);
  const [column, row] = [Math.floor(u), Math.floor(v)];
  const at = row * shadow.wide + column;
  const { plane, wide } = shadow;
  const top = plane[at]! + (plane[at + 1]! - plane[at]!) * (u - column);
  const bottom = plane[at + wide]! + (plane[at + wide + 1]! - plane[at + wide]!) * (u - column);
  return top + (bottom - top) * (v - row);
}

/** The level of the sheets under a new sheet's edge: nearly the highest found along it. */
function levelUnder(context: PaintContext, cover: Float32Array, patch: Patch): number {
  const counts = new Uint32Array(TOP_LEVEL + 1);
  const reach = Math.max(3, Math.round(3 * context.unit));
  const solid = (column: number, row: number): boolean => column < 0 || row < 0 || column >= patch.wide || row >= patch.tall || cover[row * patch.wide + column]! > 0.5;
  let edge = 0;
  for (let row = 0; row < patch.tall; row++)
    for (let column = 0; column < patch.wide; column++) {
      if (cover[row * patch.wide + column]! <= 0.5) continue;
      const deepInside = solid(column - reach, row) && solid(column + reach, row) && solid(column, row - reach) && solid(column, row + reach);
      const onBorder = !(solid(column - 1, row) && solid(column + 1, row) && solid(column, row - 1) && solid(column, row + 1));
      if (deepInside || onBorder) continue;
      counts[context.height[(patch.y + row) * context.wide + patch.x + column]!]! += 1;
      edge += 1;
    }
  let above = 0;
  for (let level = TOP_LEVEL; level > 0; level--) {
    above += counts[level]!;
    if (above > 0.01 * edge) return level;
  }
  return 0;
}

/**
 * Lays one sheet of paper: `mask` is where it lies, `body` its coverage
 * before anything hid part of it (its shading follows that), `colour` its
 * color (`undefined`: cut from the pen's ink), `glare` how strongly it is
 * lit and how far it casts.
 */
function laySheet(context: PaintContext, body: Float32Array, mask: Float32Array, patch: Patch, colour: Rgb | undefined, alpha: number, glare: number): void {
  const { unit, height, tooth, chalk } = context;
  const solid = alpha >= SOLID_ALPHA;
  const level = solid ? Math.min(TOP_LEVEL, levelUnder(context, body, patch) + 1) : 0;
  const near = solid ? softShadow(mask, patch, 0.6 * unit * glare, 1.5 * unit * glare, 1.7 * unit * glare) : undefined;
  const far = solid && glare > FAR_SHADOW_GLARE ? softShadow(mask, patch, 3 * unit * glare, 6 * unit * glare, 6 * unit * glare) : undefined;
  const tint = colour ?? SHADOW_NAVY;
  for (let row = 0; row < patch.tall; row++)
    for (let column = 0; column < patch.wide; column++) {
      const at = row * patch.wide + column;
      const pixel = (patch.y + row) * context.wide + patch.x + column;
      const open = 1 - body[at]!;
      if (open > 0.001 && near !== undefined && level > height[pixel]!) {
        const fall = far === undefined ? 0 : (0.27 + 0.15 * smoothstep(1, 4, level - height[pixel]!)) * shadowAt(far, column, row);
        const shade = open * alpha * (0.34 * shadowAt(near, column, row) + fall);
        if (shade > 0.004) layShadow(context, pixel, shade);
      }
      const share = mask[at]!;
      if (share <= 0) continue;
      const bare = colour === undefined && chalk !== undefined ? 1 - context.a[pixel]! : 0;
      const upLeft = row >= 1 && column >= 1 ? body[at - patch.wide - 1]! : 0;
      const light = 1 + 0.1 * (body[at]! - upLeft) + 0.006 * textureAt(tooth, patch.x + column + context.x, patch.y + row + context.y);
      layLit(context, pixel, tint, light, share * alpha * (1 - bare));
      if (bare > 0 && chalk !== undefined) layPale(context, pixel, chalk, share * alpha * bare);
      if (share > 0.5 && solid) height[pixel] = level;
    }
}

/** A pen line pressed into paper: light where it runs over dark paper, a shadow crease elsewhere, ink where nothing lies under. */
function layCrease(context: PaintContext, mask: Float32Array, patch: Patch, alpha: number): void {
  const ink = context.chalk ?? SHADOW_NAVY;
  for (let row = 0; row < patch.tall; row++)
    for (let column = 0; column < patch.wide; column++) {
      const share = mask[row * patch.wide + column]! * alpha;
      if (share <= 0.004) continue;
      const pixel = (patch.y + row) * context.wide + patch.x + column;
      const under = context.a[pixel]!;
      if (under > 0 && 0.3 * context.r[pixel]! + 0.59 * context.g[pixel]! + 0.11 * context.b[pixel]! < 0.3 * under) layOver(context, pixel, PALE_PAPER, share * 0.35 * under);
      else layShadow(context, pixel, share * 0.45 * under);
      if (under < 1) layOver(context, pixel, ink, share * (1 - under));
    }
}

/** Raises a plane to a round dot of `radius` at a point. */
function stampDot(plane: Float32Array, patch: Patch, [x, y]: readonly [number, number], radius: number): void {
  const [left, right] = [Math.max(patch.x, Math.floor(x - radius)), Math.min(patch.x + patch.wide, Math.ceil(x + radius + 1))];
  const [top, bottom] = [Math.max(patch.y, Math.floor(y - radius)), Math.min(patch.y + patch.tall, Math.ceil(y + radius + 1))];
  for (let py = top; py < bottom; py++) {
    const dy = py + 0.5 - y;
    for (let px = left; px < right; px++) {
      const edge = Math.min(1, radius + 0.5 - Math.hypot(px + 0.5 - x, dy));
      const at = (py - patch.y) * patch.wide + px - patch.x;
      if (edge > plane[at]!) plane[at] = edge;
    }
  }
}

function paperArea(context: PaintContext, wash: Wash): void {
  laySheet(context, wash.deep, wash.covered, wash.patch, wash.ink ? undefined : saturate(wash.colour, 1.06), wash.alpha, clamp(wash.thick / (12 * context.unit), 0.4, 1));
}

function paperLine(context: PaintContext, line: Line): void {
  const { unit } = context;
  const { patch, width, dashes, colour, alpha, rounded } = line;
  const crease = colour === undefined && width < context.wall;
  const rings = line.rings.filter((_ring, index) => !(crease && line.leaf && line.round[index] === true));
  if (rings.length === 0) return;
  const size = patch.wide * patch.tall;
  const [strength, cover] = [context.scratch.takeClear(size), context.scratch.takeClear(size)];
  const half = Math.max(0.5, width / 2);
  const target = { patch, strength, cover, tooth: context.tooth, grain: [context.x, context.y] as const };
  let dots = 0;
  for (const ring of rings) {
    const ends = ring.closed ? [] : [ring.points[0]!, ring.points[ring.points.length - 1]!];
    const butt = (point: readonly [number, number]): boolean => !rounded && (dashes.length > 0 || ends.some((end) => Math.hypot(point[0] - end[0], point[1] - end[1]) < 0.01));
    strokeRuns(ring, { ...CUTTER, half }, { width, dashes, unit }, line.dice, (points, brush, seed) => {
      const [first, last] = [points[0]!, points[points.length - 1]!];
      if (width > 2 * unit && width < 24 * unit) {
        const apart = Math.hypot(last[0] - first[0], last[1] - first[1]);
        if (apart >= half) for (const end of [first, last]) if (!butt(end)) stampDot(cover, patch, end, half);
        if (apart < half && rounded && dashes.length > 0 && dots++ < MOST_DOTS) stampDot(cover, patch, [(first[0] + last[0]) / 2, (first[1] + last[1]) / 2], half);
      }
      brushRun(points, brush, seed, target);
    });
  }
  const body = crease ? cover : Float32Array.from(cover.subarray(0, size));
  line.shown(cover);
  if (crease) layCrease(context, cover, patch, alpha);
  else laySheet(context, body, cover, patch, colour, alpha, clamp(width / (14 * unit), 0.15, 0.5));
}

export const PAPER: Medium = { wander: [0, 0], pad: 18, ink: SHADOW_NAVY, tooth: 3, rough: 0, sheet: false, stacked: true, area: paperArea, line: paperLine };
