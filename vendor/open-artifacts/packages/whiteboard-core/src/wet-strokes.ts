/**
 * Wet ink follows the same tip trajectory on the drawing layer and in
 * a saved picture. Geometry, pigment and paper are evaluated in WASM.
 * A crop uses the origin of the stroke, so a seam cannot appear between
 * tiles, and moving a stroke leaves its grain in place.
 */

import { wbGeom } from '@openartifactsai/wasm-wb-geom';
import { drawingStrokeReplay, resolveStrokeReplay } from './stroke-replay.ts';
import type { LookPoint } from './drawn-svg/look-geometry.ts';
import { noiseTile, seedFromText } from './look-paint/noise.ts';
import type { Patch } from './look-paint/raster.ts';
import type { BoxGeometry, DrawingStroke, StrokeBrush, StrokeReplay } from './schema.ts';
import { brushInkColor, type ColorScheme } from './theme.ts';

/** The brushes painted wet. */
export const WET_BRUSHES = ['pencil', 'marker', 'watercolor'] as const;
export type WetBrush = (typeof WET_BRUSHES)[number];

/** True for a brush painted wet (the highlighter and the plain pen are not). */
export function isWetBrush(brush: StrokeBrush | undefined): brush is WetBrush {
  return brush === 'pencil' || brush === 'marker' || brush === 'watercolor';
}

/** A stroke's paint seed: its id hashed to 16 bits. */
export function wetStrokeSeed(id: string): number {
  return seedFromText(id) & 0xffff;
}

/** Side of a tile paint is laid in, pixels. */
const TILE = 256;
/** Longest side of a painting, pixels; a bigger one is painted at a coarser scale. */
export const MAX_WET_PX = 2048;
/** Position, pressure, velocity, both tilt axes, chisel angle and distance from the start. */
const CONTACT_SIZE = 8;

/** Everything needed to lay one stroke's paint on a grid of pixels. */
export interface WetLayout {
  /** The run, in pixels. */
  run: LookPoint[];
  brush: { half: number; taper: number; factors?: number[] };
  /** Packed contacts and per-stroke values used for every tile. */
  contacts: Float64Array;
  settings: Float64Array;
  /** Picks the hair grain and the wobble (16 bits). */
  seed: number;
  /** How far paint reaches past the run, pixels. */
  reach: number;
  rgb: readonly [number, number, number];
  dark: boolean;
  look: WetBrush;
  /** Pixels per board unit. */
  scale: number;
}

/** What a stroke's paint is laid from. Points are flat `[x0, y0, x1, y1, ...]`. */
export interface WetStroke {
  points: readonly number[];
  width: number;
  color: string;
  brush: WetBrush;
  wet?: StrokeReplay;
  edit?: DrawingStroke;
}

/** Where the pixel grid sits: the board point at its pixel (0, 0) and its pixels per board unit. */
export interface WetGrid {
  x: number;
  y: number;
  scale: number;
}

/** A `#rgb` or `#rrggbb` color as channels from 0 to 255 (black for anything else). */
function hexChannels(color: string): [number, number, number] {
  const hex = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(color.trim())?.[1];
  if (hex === undefined) return [0, 0, 0];
  const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join('') : hex;
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
}

let paperReady = false;

/** Each worker keeps a single copy of the wash texture across strokes and zooms. */
export function warmPigmentPaper(): void {
  if (!paperReady) paperReady = wbGeom().pigment_paper(noiseTile('cloud'));
}

/** Load the module and its shared paper before the first pointer event. */
export function warmWetPaint(scale: number): void {
  if (!(scale > 0)) return;
  wbGeom().prepare_nibs();
  warmPigmentPaper();
}

/** Prepare one set of contacts in pixels, for both live painting and file replay. */
export function wetLayout(stroke: WetStroke, grid: WetGrid, seed: number, scheme: ColorScheme): WetLayout {
  const record = stroke.edit ? drawingStrokeReplay(stroke.edit, stroke.width) : resolveStrokeReplay(stroke);
  const points = record?.points ?? stroke.points;
  const { scale } = grid;
  const look = stroke.brush;
  const dark = scheme === 'dark';
  const pen = record?.pen === true;
  const rgb = hexChannels(brushInkColor(look, stroke.color, scheme));
  seed = record?.seed ?? seed;
  const size = (record?.width ?? stroke.width) * scale * (look === 'pencil' && !stroke.edit ? 1.15 : 1);
  // A broad nib can travel farther per impression without showing scallops.
  const spacing = Math.min(32, Math.max(0.65, size * (size > 52 ? 0.113 : 0.075)));
  const contacts = wbGeom().wb_tip_path(
    Float64Array.from(points), Float64Array.from(record?.samples ?? []),
    Float64Array.of(grid.x, grid.y, scale, spacing, record?.zoom ?? 1, Number(pen), Number(look === 'watercolor')),
  );
  const run: LookPoint[] = [];
  const factors: number[] | undefined = record ? [] : undefined;
  for (let i = 0; i < contacts.length; i += CONTACT_SIZE) {
    run.push([contacts[i]!, contacts[i + 1]!]);
    factors?.push(contacts[i + 2]!);
  }
  const settings = Float64Array.of(
    scale, size, WET_BRUSHES.indexOf(look), seed, ...rgb, Number(dark), Number(pen), Number(!!stroke.edit),
    Number(stroke.edit?.tool === 'line'), Number(stroke.edit?.tool === 'fill' && stroke.edit.size === 2),
  );
  const brush = { half: size / 2, taper: size * (look === 'marker' ? 3 : 2), factors };
  const extended = look === 'watercolor' && (contacts.at(-1) ?? 0) > size * 0.38;
  const side = look === 'pencil' && pen && record?.samples.some((value, index) => index % 6 >= 4 && Math.abs(value) >= 35);
  const reach = size * (side ? 1.87 : extended ? 1.32 : 0.82) + 2;
  return { run, brush, seed, rgb, dark, look, scale, settings, contacts, reach };
}

/** A redraw must account for a change of pressure, speed or tilt even on the same path. */
export function sameWetContact(before: WetLayout, after: WetLayout, index: number): boolean {
  const offset = index * CONTACT_SIZE;
  for (let k = 2; k < CONTACT_SIZE; k++) {
    if (before.contacts[offset + k] !== after.contacts[offset + k]) return false;
  }
  return true;
}

/** The pixel box paint can reach from run points `from` on (`[x0, y0, x1, y1]`, not cut to anything). */
export function wetLayoutBox(layout: WetLayout, from = 0): [number, number, number, number] {
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let index = Math.max(0, from); index < layout.run.length; index++) {
    const [x, y] = layout.run[index]!;
    box[0] = Math.min(box[0], x);
    box[1] = Math.min(box[1], y);
    box[2] = Math.max(box[2], x);
    box[3] = Math.max(box[3], y);
  }
  return [Math.floor(box[0] - layout.reach), Math.floor(box[1] - layout.reach), Math.ceil(box[2] + layout.reach), Math.ceil(box[3] + layout.reach)];
}

/**
 * Render the requested part of a trajectory into straight RGBA rows. Adjacent
 * and overlapping tiles use the same pen samples and paper coordinates.
 */
export function layWetPaint(layout: WetLayout, patch: Patch): Uint8ClampedArray<ArrayBuffer> {
  const rgba = new Uint8ClampedArray(patch.wide * patch.tall * 4);
  const kernel = wbGeom();
  const bounds = new Float64Array(4);
  for (let ty = 0; ty < patch.tall; ty += TILE)
    for (let tx = 0; tx < patch.wide; tx += TILE) {
      const tile: Patch = { x: patch.x + tx, y: patch.y + ty, wide: Math.min(TILE, patch.wide - tx), tall: Math.min(TILE, patch.tall - ty) };
      bounds.set([tile.x, tile.y, tile.wide, tile.tall]);
      const pixels = kernel.paint_nib(layout.contacts, bounds, layout.settings);
      const stride = tile.wide * 4;
      if (tile.wide === patch.wide) rgba.set(pixels, ty * stride);
      else for (let row = 0; row < tile.tall; row++) rgba.set(pixels.subarray(row * stride, (row + 1) * stride), ((ty + row) * patch.wide + tx) * 4);
    }
  return rgba;
}

/** A stroke's wet painting: where it sits (board units from the stroke's position) and its pixels (RGBA rows). */
export interface WetPainting {
  left: number;
  top: number;
  w: number;
  h: number;
  wide: number;
  tall: number;
  rgba: Uint8ClampedArray<ArrayBuffer>;
}

/**
 * Paints a stroke at `scale` pixels per board unit (coarser when it would
 * be over {@link MAX_WET_PX} across); `undefined` when it has no points.
 */
export function paintWetStroke(stroke: WetStroke, seed: number, scale: number, scheme: ColorScheme): WetPainting | undefined {
  if (stroke.points.length < 2 || !(scale > 0) || !Number.isFinite(scale)) return undefined;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i + 1 < stroke.points.length; i += 2) {
    const x = stroke.points[i]!, y = stroke.points[i + 1]!;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  // A long line can span several boards. Fit before resampling it, then account for the tip and its feathering.
  const span = Math.max(maxX - minX, maxY - minY, stroke.width);
  if (!Number.isFinite(span)) return undefined;
  let fitted = scale;
  while (span * fitted > MAX_WET_PX) fitted /= 2;
  while (fitted > 0) {
    const layout = wetLayout(stroke, { x: 0, y: 0, scale: fitted }, seed, scheme);
    if (!layout.run.length) return undefined;
    const [x0, y0, x1, y1] = wetLayoutBox(layout);
    const [wide, tall] = [x1 - x0, y1 - y0];
    if (!(wide > 0 && tall > 0) || !Number.isFinite(wide + tall + wide / fitted + tall / fitted)) return undefined;
    if (Math.max(wide, tall) > MAX_WET_PX) {
      fitted *= (MAX_WET_PX - 3) / Math.max(wide, tall);
      continue;
    }
    const rgba = layWetPaint(layout, { x: x0, y: y0, wide, tall });
    return { left: x0 / fitted, top: y0 / fitted, w: wide / fitted, h: tall / fitted, wide, tall, rgba };
  }
  return undefined;
}

/** A small raster over a rectangle in board coordinates. */
export interface WatercolorArea extends BoxGeometry {
  wide: number;
  tall: number;
}

export interface WatercolorWash {
  area: WatercolorArea;
  rgb: readonly [number, number, number];
  moisture: Float32Array;
}

function washDescriptor(area: WatercolorArea, rgb: WatercolorWash['rgb']): Float64Array {
  return Float64Array.of(area.x, area.y, area.w, area.h, area.wide, area.tall, ...rgb);
}

/** Draw the bloom into a copy of the stroke and return its dampness for the next brush pass. */
export function watercolorBloom(pixels: Uint8ClampedArray, area: WatercolorArea, rgb: WatercolorWash['rgb'], halfWidth: number, previous?: WatercolorWash): WatercolorWash {
  const bytes = new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
  const under = previous ? washDescriptor(previous.area, previous.rgb) : new Float64Array();
  const moisture = wbGeom().watercolor_bloom(bytes, washDescriptor(area, rgb), under, previous?.moisture ?? new Float32Array(), halfWidth);
  return { area, rgb, moisture };
}
