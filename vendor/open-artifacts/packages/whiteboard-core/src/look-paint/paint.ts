/**
 * Painting a drawing in one of the raster looks: the frame and its size in
 * pixels, the surface and its paper, each mark's fill and line handed to
 * the medium in turn, the sheet's torn edge, and the pixels out.
 */

import { LOOK_OPAQUE_ALPHA } from '../drawn-svg/look-marks.ts';
import { nearWhite, paintRgb } from './colour.ts';
import type { Medium, PaintContext, Wash } from './context.ts';
import { DRAFT } from './draft.ts';
import { MARKER } from './marker.ts';
import { noiseTile, PaintDice, sampleNoise, seedFromText, textureAt, textureTile } from './noise.ts';
import { ringTwiceArea, shapeWay, shiftRings, wanderOutlines } from './outline.ts';
import { PAPER } from './paper.ts';
import { outlineLength, paintSpan, type PaintMark } from './prepare.ts';
import { clamp, coverPolygon, insideDistance, type Patch, patchAround, type Ring, ringsBox, shapeThickness, smoothstep, washRelief } from './raster.ts';
import { layRim, lineRgb, PALE_PAPER, rimBand, rimsFor, seamPoints } from './rims.ts';
import { blankSurface, openUnder, type Rgb, ScratchPlanes, type Surface, surfaceBytes } from './surface.ts';
import { maskCoverage, type ShownCells, shownParts, visibilityScale } from './visibility.ts';
import { WATERCOLOR } from './watercolor.ts';

/** The looks painted pixel by pixel. */
export type PaintedLook = 'draft' | 'marker' | 'watercolor' | 'paper';

export const PAINT_MEDIA: Readonly<Record<PaintedLook, Medium>> = { draft: DRAFT, marker: MARKER, watercolor: WATERCOLOR, paper: PAPER };

/** Paper of a watercolor sheet on a light board, and on a dark one. */
const LIGHT_SHEET: Rgb = [0.995, 0.99, 0.975];
const WARM_SHEET: Rgb = [0.937, 0.91, 0.855];
/** Color of a wash in the pen's own ink. */
const INK_WASH: Rgb = [0.13, 0.11, 0.12];
/** A screen sketch's bare paper, on a light board and on a dark one. */
const BARE_PAPER: readonly [Rgb, Rgb] = [
  [1, 1, 1],
  [25 / 255, 25 / 255, 25 / 255],
];
/** Lines at least this many paint units wide are walls of paint. */
const WALL_UNITS = 4.5;
/** Most pixels a painting has, a long one (over 3:1), and one with room round the drawing. */
const MOST_PIXELS = 1_080_000;
const MOST_LONG_PIXELS = 1_500_000;
const MOST_FRAMED_PIXELS = 2_400_000;
/** Paint units an opaque wash on a layer hides what is under from, fading in. */
const HIDE_FADE = [4.7, 6.7] as const;

/** A painting's pixels. */
export interface Painting {
  wide: number;
  tall: number;
  rgba: Uint8ClampedArray<ArrayBuffer>;
}

/** Where a painting lies and how big it is. */
export interface PaintFrame {
  /** Pixels per drawing unit. */
  scale: number;
  /** Where the drawing lies in the painting, in pixels. */
  part: Patch;
  wide: number;
  tall: number;
}

/**
 * The size of a painting of a `size` drawing asked `px` pixels across:
 * never past the pixel budgets. `around` is the area painted, in drawing
 * units (the drawing itself by default).
 */
export function paintFrame(size: readonly [number, number], px: number, around: readonly [number, number, number, number] = [0, 0, size[0], size[1]]): PaintFrame {
  const across = Math.min(size[0], paintSpan(size));
  const long = paintSpan(size) < Math.max(size[0], size[1]);
  const scale = Math.min(px / across, Math.sqrt((long ? MOST_LONG_PIXELS : MOST_PIXELS) / (size[0] * size[1])), Math.sqrt(MOST_FRAMED_PIXELS / ((around[2] - around[0]) * (around[3] - around[1]))));
  const pixels = (value: number): number => Math.max(1, Math.round(value * scale));
  const part = { x: Math.round(-around[0] * scale), y: Math.round(-around[1] * scale), wide: pixels(size[0]), tall: pixels(size[1]) };
  return { scale, part, wide: Math.max(part.x + part.wide, pixels(around[2] - around[0])), tall: Math.max(part.y + part.tall, pixels(around[3] - around[1])) };
}

/** Pixels per paint unit. */
export const paintUnit = (size: readonly [number, number], scale: number): number => (scale * paintSpan(size)) / 800;

/** How a surface is set up. */
export interface SurfaceSetup {
  size: readonly [number, number];
  scale: number;
  /** The surface's origin and size, in pixels of the whole painting at `scale`. */
  x: number;
  y: number;
  wide: number;
  tall: number;
  /** The frame's sides, in drawing units. */
  sides: readonly [number, number, number, number];
  /** For a layer: how much larger it is shown than painted at its own measure (1 when it is painted at the drawing's). */
  coarse?: number;
}

/** A painting surface keeping a screen sketch's bare paper apart. */
interface FlatContext extends PaintContext {
  bare: Float32Array | undefined;
}

/** A fresh surface with its paper, textures and (for a layer) what it does to the layers under it. */
function startSurface(setup: SurfaceSetup, medium: Medium, dark: boolean, layered: boolean, bare: boolean): FlatContext {
  const { scale, x, y, wide, tall, sides } = setup;
  const unit = paintUnit(setup.size, scale);
  const size = wide * tall;
  const surface: Surface = blankSurface(wide, tall);
  const warm = dark && medium.sheet;
  const tooth = textureTile('tooth', medium.tooth / unit);
  const rough = medium.rough > 0 ? textureTile('rough', medium.rough / unit) : tooth;
  return {
    ...surface,
    ...(layered && { under: openUnder(size, !medium.stacked, dark && !warm) }),
    unit,
    sides: layered ? [sides[0] * scale - x, sides[1] * scale - y, sides[2] * scale - x, sides[3] * scale - y] : [0, 0, wide, tall],
    x,
    y,
    tooth,
    rough,
    paper: warm ? WARM_SHEET : LIGHT_SHEET,
    chalk: dark && !warm ? PALE_PAPER : undefined,
    height: new Uint8Array(medium.stacked ? size : 0),
    wall: WALL_UNITS * unit,
    scratch: new ScratchPlanes(),
    bare: bare ? new Float32Array(size) : undefined,
  };
}

/** Marks a layer's opaque paint as hiding what lies under it (fading in from a wash's edge, measured in `unit`, when `depth` is given). */
function hideUnder(context: PaintContext, patch: Patch, cover: Float32Array, alpha: number, depth: Float32Array | undefined, unit = context.unit): void {
  const hides = context.under?.hides;
  if (hides === undefined) return;
  for (let row = 0; row < patch.tall; row++)
    for (let column = 0; column < patch.wide; column++) {
      const at = row * patch.wide + column;
      const pixel = (patch.y + row) * context.wide + patch.x + column;
      const fade = depth === undefined ? 1 : smoothstep(HIDE_FADE[0] * unit, HIDE_FADE[1] * unit, depth[at]!);
      hides[pixel] = Math.max(hides[pixel]!, Math.min(1, alpha * cover[at]!) * fade);
    }
}

/** Lays a screen sketch's paper part: it clears what is painted under it and is filled with plain paper at the end. */
function layBare(context: FlatContext, cover: Float32Array, patch: Patch): void {
  const bare = context.bare;
  if (bare === undefined) return;
  for (let row = 0; row < patch.tall; row++)
    for (let column = 0; column < patch.wide; column++) {
      const share = cover[row * patch.wide + column]!;
      if (share <= 0) continue;
      const pixel = (patch.y + row) * context.wide + patch.x + column;
      const keep = 1 - share;
      bare[pixel] = Math.max(bare[pixel]!, context.a[pixel]!) * keep + share;
      context.r[pixel]! *= keep;
      context.g[pixel]! *= keep;
      context.b[pixel]! *= keep;
      context.a[pixel]! *= keep;
    }
}

/** Fills a screen sketch's paper parts with plain paper, under everything painted. */
function fillBare(context: FlatContext, [r, g, b]: Rgb): void {
  const bare = context.bare;
  if (bare === undefined) return;
  for (let pixel = 0; pixel < bare.length; pixel++) {
    const missing = bare[pixel]! - context.a[pixel]!;
    if (missing <= 0) continue;
    context.r[pixel]! += r * missing;
    context.g[pixel]! += g * missing;
    context.b[pixel]! += b * missing;
    context.a[pixel]! += missing;
  }
}

/** How far into a wash its depth is measured, in paint units: thinner washes soften over a longer reach. */
function washReach(alpha: number): number {
  if (alpha >= 0.8) return 16;
  return alpha >= 0.5 ? 27 : 60;
}

/** Paints a mark's fill. */
function paintFill(context: FlatContext, medium: Medium, mark: PaintMark, setup: SurfaceSetup, shown: ShownCells): void {
  const fill = mark.fill;
  if (fill === undefined) return;
  const { size, scale, sides } = setup;
  const { unit } = context;
  const drawingUnit = paintSpan(size) / 800;
  const seed = seedFromText(mark.seed) & 65535;
  const [left, top, right, bottom] = mark.box;
  const area = mark.outlines.reduce((sum, outline) => sum + Math.abs(ringTwiceArea(outline.points)) / 2, 0);
  const boxArea = (right - left) * (bottom - top);
  const reach = Math.max(area, area < 0.001 * boxArea ? boxArea / 2 : 0);
  const pastSide = (value: number, low: number, high: number): number => (value < low + 5 * drawingUnit ? value - 9 * drawingUnit : value > high - 5 * drawingUnit ? value + 9 * drawingUnit : value);
  const closedRings = mark.outlines.map(({ points }) => ({ closed: true, points: medium.sheet ? points.map(([x, y]) => [pastSide(x, sides[0], sides[2]), pastSide(y, sides[1], sides[3])] as const) : points }));
  const rings = shiftRings(wanderOutlines(closedRings, scale, unit, medium.wander[0], medium.wander[1] * clamp(Math.sqrt(reach) / drawingUnit / 60, 0.25, 1), seed), context.x, context.y);
  const box = ringsBox(rings);
  const patch = patchAround(box, medium.pad * unit + 2, context.wide, context.tall);
  if (patch === undefined) return;
  const pixels = patch.wide * patch.tall;
  const covered = context.scratch.take(pixels);
  coverPolygon(rings, mark.evenOdd, patch, covered);
  const thick = shapeThickness(covered, patch);
  if (thick < 0.02) return;
  if (mark.bare === true && context.bare !== undefined) {
    maskCoverage(covered, patch, shown, visibilityScale(size), scale);
    layBare(context, covered, patch);
    return;
  }
  const deep = context.scratch.take(pixels);
  const light = medium.stacked ? deep : context.scratch.take(pixels);
  if (medium.stacked) deep.set(covered.subarray(0, pixels));
  else {
    insideDistance(covered, patch.wide, patch.tall, Math.max(6, unit * washReach(fill.alpha)), deep);
    const [dx, dy] = [context.x, context.y];
    const [left, top, right, bottom] = context.sides;
    washRelief(covered, { ...patch, x: dx + patch.x, y: dy + patch.y }, thick, unit, [dx + left, dy + top, dx + right, dy + bottom], light);
  }
  if (fill.alpha >= LOOK_OPAQUE_ALPHA) hideUnder(context, patch, covered, 1, medium.sheet ? deep : undefined, unit / (setup.coarse ?? 1));
  maskCoverage(covered, patch, shown, visibilityScale(size), scale);
  const nearSide = (area > 0.07 * size[0] * size[1] ? 26 : 1.5) * drawingUnit;
  const rgb = paintRgb(fill.color);
  const wash: Wash = {
    patch,
    covered,
    deep,
    thick,
    colour: rgb ?? INK_WASH,
    ink: rgb === undefined,
    alpha: fill.alpha,
    rings,
    box,
    runsTo: [left < sides[0] + nearSide, top < sides[1] + nearSide, right > sides[2] - nearSide, bottom > sides[3] - nearSide],
    level: left < sides[0] + 3 * drawingUnit && right > sides[2] - 3 * drawingUnit,
    seed,
    dice: new PaintDice(seed),
    way: () => shapeWay(rings, context.sides, 4 * unit),
    light: () => light,
  };
  const rim = rimsFor(context, medium, mark, scale)?.fill === true ? rimBand(context, covered, patch, scale) : undefined;
  medium.area(context, wash);
  if (rim !== undefined) layRim(context, rim, patch);
}

/** Paints a mark's line. */
function paintStroke(context: FlatContext, medium: Medium, mark: PaintMark, setup: SurfaceSetup, shown: ShownCells): void {
  const stroke = mark.stroke;
  if (stroke === undefined) return;
  const { size, scale } = setup;
  const { unit, sides } = context;
  const seed = seedFromText(`${mark.seed} line`) & 65535;
  const rings: Ring[] = shiftRings(wanderOutlines(mark.outlines, scale, unit, medium.wander[0], medium.wander[1] * 0.6, seed), context.x, context.y);
  const patch = patchAround(ringsBox(rings), stroke.width * scale * 1.6 + medium.pad * unit + 2, context.wide, context.tall);
  if (patch === undefined) return;
  const touches = mark.box.map((value, side) => {
    const at = value * scale - (side % 2 === 0 ? context.x : context.y);
    return side < 2 ? at < sides[side]! + 1.5 * unit : at > sides[side]! - 1.5 * unit;
  });
  const alongSide = (a: number, b: number, low: number, high: number, nearLow: boolean, nearHigh: boolean): boolean => (nearLow && a < low + 4 * unit && b < low + 4 * unit) || (nearHigh && a > high - 4 * unit && b > high - 4 * unit);
  const width = stroke.width * scale;
  let rim: Float32Array | undefined;
  medium.line(context, {
    patch,
    rings,
    width,
    dashes: stroke.dashes.map((dash) => dash * scale),
    colour: lineRgb(context, stroke, scale),
    alpha: stroke.alpha,
    round: mark.outlines.map((outline) => mark.fill !== undefined && Math.abs(ringTwiceArea(outline.points)) / 2 > 0.25 * stroke.width * outlineLength({ points: outline.points, closed: false })),
    leaf: mark.fill !== undefined && mark.fill.alpha >= 0.5,
    rounded: stroke.round,
    shows: mark.fill !== undefined && mark.fill.alpha >= 0.3 && !nearWhite(paintRgb(mark.fill.color) ?? INK_WASH),
    dice: new PaintDice(seed),
    lifts: (from, to) => alongSide(from[0], to[0], sides[0], sides[2], touches[0]!, touches[2]!) || alongSide(from[1], to[1], sides[1], sides[3], touches[1]!, touches[3]!),
    shown: (cover) => {
      if (stroke.alpha >= LOOK_OPAQUE_ALPHA && stroke.dashes.length === 0 && width * (setup.coarse ?? 1) >= context.wall) hideUnder(context, patch, cover, 4, undefined);
      maskCoverage(cover, patch, shown, visibilityScale(size), scale);
      if (rimsFor(context, medium, mark, scale)?.stroke === true) rim = rimBand(context, cover, patch, scale, stroke.dashes.length > 0 || touches.includes(true) ? [] : seamPoints(rings, width), 0.4 * width);
    },
  });
  if (rim !== undefined) layRim(context, rim, patch);
}

/** Paints marks (drawing units; for a layer, already moved to its own picture) onto a fresh surface. */
export function paintSurface(marks: readonly PaintMark[], setup: SurfaceSetup, medium: Medium, dark: boolean, layered: boolean): FlatContext {
  const context = startSurface(setup, medium, dark, layered, medium === MARKER && !layered && marks.some((mark) => mark.bare === true));
  const grid = visibilityScale(setup.size);
  const shown = layered
    ? shownParts(
        marks.map((mark) => ({ ...mark, outlines: mark.outlines.map(({ points, closed }) => ({ closed, points: points.map(([x, y]) => [x - setup.x / setup.scale, y - setup.y / setup.scale] as const) })), box: [mark.box[0] - setup.x / setup.scale, mark.box[1] - setup.y / setup.scale, mark.box[2] - setup.x / setup.scale, mark.box[3] - setup.y / setup.scale] as const })),
        [setup.wide / setup.scale, setup.tall / setup.scale],
        grid,
      )
    : shownParts(marks, setup.size, grid);
  marks.forEach((mark, index) => {
    const parts = shown[index]!;
    const mark0 = context.scratch.mark;
    if (parts.fill !== undefined) paintFill(context, medium, mark, setup, parts.fill);
    context.scratch.release(mark0);
    if (parts.stroke !== undefined) paintStroke(context, medium, mark, setup, parts.stroke);
    context.scratch.release(mark0);
  });
  fillBare(context, BARE_PAPER[dark ? 1 : 0]);
  return context;
}

/**
 * The torn edge of a watercolor sheet: paint fades out raggedly near the
 * frame's edge. On a dark board the sheet itself shows, warm paper with a
 * deckled edge filling the frame round the washes. `past` is how much of
 * each pixel was painted on the layers under (a picture stacked from
 * layers), kept from fading on a light board.
 */
export function tearSheetEdge(context: Pick<PaintContext, 'r' | 'g' | 'b' | 'a' | 'unit' | 'rough' | 'paper'>, wide: number, part: Patch, dark: boolean, past?: Float32Array): void {
  const { unit, r, g, b, a, rough, paper } = context;
  const [cloud, fibre] = [noiseTile('cloud'), noiseTile('fibre')];
  const fade = (pixel: number, keep: number): void => {
    const kept = past === undefined || a[pixel] === 0 ? keep : keep + (1 - keep) * Math.min(1, past[pixel]! / a[pixel]!);
    r[pixel]! *= kept;
    g[pixel]! *= kept;
    b[pixel]! *= kept;
    a[pixel]! *= kept;
  };
  const firstColumn = Math.max(0, -part.x);
  const lastColumn = Math.min(part.wide, wide - part.x);
  for (let row = Math.max(0, -part.y); row < part.tall; row++)
    for (let column = firstColumn; column < lastColumn; column++) {
      const pixel = (part.y + row) * wide + part.x + column;
      const inset = Math.min(column, row, part.wide - 1 - column, part.tall - 1 - row) + 0.5;
      const torn = inset <= 14 * unit && a[pixel]! > 0 ? clamp((inset - unit * (3.4 + 2.2 * sampleNoise(cloud, (column / unit) * 0.6, (row / unit) * 0.6))) / (1.6 * unit) + 0.5, 0, 1) : 1;
      if (torn < 1 && (past === undefined || !dark)) fade(pixel, torn);
      if (!dark) continue;
      const deckle = inset < 9 * unit ? clamp(inset - unit * (4 + sampleNoise(cloud, (column / unit) * 0.55, (row / unit) * 0.55) + 0.35 * sampleNoise(fibre, (column / unit) * 0.9, (row / unit) * 0.9)) + 0.5, 0, 1) : 1;
      if (past !== undefined && torn * deckle < 1) fade(pixel, torn * deckle);
      else if (deckle < 1) fade(pixel, deckle);
      const open = (1 - a[pixel]!) * deckle;
      const laid = open * (deckle < 1 ? 0.92 : 1) * (1 + 0.012 * textureAt(rough, column, row));
      r[pixel]! += paper[0] * laid;
      g[pixel]! += paper[1] * laid;
      b[pixel]! += paper[2] * laid;
      a[pixel]! += open;
    }
}

/** Tears the edge of a sheet medium's painting, laid on planes stacked from layer pictures. */
export function tearStackedSheet(surface: Surface, part: Patch, unit: number, medium: Medium, dark: boolean): void {
  if (!medium.sheet) return;
  tearSheetEdge({ ...surface, unit, rough: textureTile('rough', medium.rough / unit), paper: dark ? WARM_SHEET : LIGHT_SHEET }, surface.wide, part, dark);
}

/**
 * Paints a whole drawing flat in a look, about `px` pixels across, or
 * `undefined` when it is not one to paint (see `prepareMarks`).
 */
export function paintDrawing(marks: readonly PaintMark[], size: readonly [number, number], look: PaintedLook, px: number, dark: boolean): Painting {
  const medium = PAINT_MEDIA[look];
  const { scale, wide, tall } = paintFrame(size, px);
  const context = paintSurface(marks, { size, scale, x: 0, y: 0, wide, tall, sides: [0, 0, size[0], size[1]] }, medium, dark, false);
  if (medium.sheet) tearSheetEdge(context, wide, { x: 0, y: 0, wide, tall }, dark);
  return { wide, tall, rgba: surfaceBytes(context) };
}
