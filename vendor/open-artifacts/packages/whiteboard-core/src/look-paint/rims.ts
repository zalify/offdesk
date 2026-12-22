/**
 * Light rims on a dark board. Dark shapes would sink into a dark board, so
 * a narrow pale band is laid just outside them, where nothing else is
 * painted under.
 */

import { LOOK_OPAQUE_ALPHA } from '../drawn-svg/look-marks.ts';
import { hexLight, lumaOf, paintRgb } from './colour.ts';
import type { Medium, PaintContext } from './context.ts';
import { ringTwiceArea } from './outline.ts';
import type { PaintColor, PaintMark } from './prepare.ts';
import { clamp, insideDistance, pathLength, type Patch, type Ring } from './raster.ts';
import { coverAt, layOver } from './surface.ts';

/** Half opaque: from here a part counts for a rim. */
const RIM_ALPHA = 0.5;
/** How strong a rim is laid. */
const RIM_STRENGTH = 0.8;
/** Below these luminances a color is dark (the stricter one for fills under wide lines). */
const DARK_LIGHT = 0.129;
const DARK_LIGHT_STRICT = 0.17;

/** Width of a rim, in drawing units, for a paint unit of `unit` drawing units. */
const rimWidth = (unit: number): number => Math.min(Math.max(1.3, 2 * unit), 4.5 * unit);

const isDark = (color: string, strict = false): boolean => color !== 'ink' && hexLight(color) < (strict ? DARK_LIGHT_STRICT : DARK_LIGHT);

/** A wide opaque line: a band of color rather than a pen line. */
const isBand = (stroke: { width: number; alpha: number }, unit: number): boolean => stroke.width >= 8 * unit && stroke.alpha >= LOOK_OPAQUE_ALPHA;

/** A line's color, or `undefined` when it is drawn in the pen's ink (dark lines are, unless they are bands on a dark board). */
export function lineRgb(context: PaintContext, stroke: PaintColor & { width: number }, scale: number): readonly [number, number, number] | undefined {
  const rgb = paintRgb(stroke.color);
  const band = context.chalk !== undefined && isBand({ width: stroke.width, alpha: stroke.alpha }, context.unit / scale);
  return rgb !== undefined && lumaOf(rgb) < 0.2 && !band ? undefined : rgb;
}

/** Which parts of a mark get a rim: a dark fill with no closed solid line round it, a dark line. */
function rimmedParts(mark: PaintMark, unit: number, dark: (paint: PaintColor) => boolean, threshold: number): { fill: boolean; stroke: boolean } | undefined {
  const fill = mark.fill !== undefined && mark.fill.alpha >= threshold && mark.board !== true ? mark.fill : undefined;
  const stroke = mark.stroke !== undefined && mark.stroke.alpha >= threshold && mark.stroke.width >= unit / 2 ? mark.stroke : undefined;
  const fillDark = fill !== undefined && dark(fill);
  const strokeDark = stroke !== undefined && dark(stroke) && (fill === undefined || fillDark || isBand(stroke, unit));
  const open = stroke === undefined || stroke.dashes.length > 0 || mark.outlines.some((outline) => !outline.closed);
  return strokeDark || (fillDark && open) ? { fill: fillDark && open, stroke: strokeDark } : undefined;
}

/** Which parts of a mark get a rim on this surface (none off a dark board). */
export function rimsFor(context: PaintContext, medium: Medium, mark: PaintMark, scale: number): { fill: boolean; stroke: boolean } | undefined {
  if (context.chalk === undefined) return undefined;
  const unit = context.unit / scale;
  const { stroke } = mark;
  const inked = stroke !== undefined && lineRgb(context, stroke, scale) === undefined;
  if (inked && medium.stacked && stroke.width * scale < context.wall) return rimmedParts({ ...mark, stroke: undefined }, unit, (paint) => isDark(paint.color), RIM_ALPHA);
  return rimmedParts(
    mark,
    unit,
    (paint) => (inked && paint === stroke ? !medium.stacked && mark.fill !== undefined && mark.fill.alpha >= RIM_ALPHA && isDark(mark.fill.color, true) : isDark(paint.color, !medium.stacked && paint === mark.fill)),
    RIM_ALPHA,
  );
}

/** Where a closed line starts and ends on a smooth stretch (its seam): rims leave a gap there. */
export function seamPoints(rings: readonly Ring[], width: number): (readonly [number, number])[] {
  const smooth = (a: readonly [number, number], b: readonly [number, number], c: readonly [number, number]): boolean =>
    (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) > 0.55 * Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.hypot(c[0] - b[0], c[1] - b[1]);
  const seams: (readonly [number, number])[] = [];
  for (const { points, closed } of rings) {
    if (!closed || points.length < 2) continue;
    if (pathLength(points) > 4 * width && smooth(points[points.length - 1]!, points[0]!, points[1]!)) seams.push(points[0]!);
  }
  return seams.slice(0, 8);
}

/** Clears a plane within `gap` of a point (measured to pixel corners). */
function clearAround(plane: Float32Array, patch: Patch, [x, y]: readonly [number, number], gap: number): void {
  const [left, right] = [Math.max(patch.x, Math.floor(x - gap)), Math.min(patch.x + patch.wide - 1, Math.ceil(x + gap))];
  const [top, bottom] = [Math.max(patch.y, Math.floor(y - gap)), Math.min(patch.y + patch.tall - 1, Math.ceil(y + gap))];
  for (let py = top; py <= bottom; py++)
    for (let px = left; px <= right; px++) if ((px - x) ** 2 + (py - y) ** 2 < gap * gap) plane[(py - patch.y) * patch.wide + px - patch.x] = 0;
}

/** The rim band round a part's coverage: just outside it, inside the frame, where nothing is painted under. */
export function rimBand(context: PaintContext, cover: Float32Array, patch: Patch, scale: number, seams: readonly (readonly [number, number])[] = [], gap = 0): Float32Array {
  const size = patch.wide * patch.tall;
  const outside = context.scratch.take(size);
  const band = context.scratch.take(size);
  const width = rimWidth(context.unit / scale) * scale;
  for (let at = 0; at < size; at++) {
    const covered = cover[at]!;
    outside[at] = covered >= 0.8 ? 0 : 1 - covered * 1.25;
  }
  for (const seam of seams) clearAround(outside, patch, seam, gap);
  insideDistance(outside, patch.wide, patch.tall, width + 1, band);
  const [left, top, right, bottom] = [context.sides[0] + 3 * context.unit, context.sides[1] + 3 * context.unit, context.sides[2] - 3 * context.unit, context.sides[3] - 3 * context.unit];
  for (let row = 0; row < patch.tall; row++)
    for (let column = 0; column < patch.wide; column++) {
      const [x, y, at] = [patch.x + column, patch.y + row, row * patch.wide + column];
      band[at] = x < left || x > right || y < top || y > bottom ? 0 : clamp(width + 0.5 - band[at]!, 0, 1) * outside[at]! * (1 - coverAt(context, y * context.wide + x));
    }
  return band;
}

/** Lays a rim band (on a layer, kept aside to be laid over what lies under). */
export function layRim(context: PaintContext, band: Float32Array, patch: Patch): void {
  const rim = context.under?.rim;
  for (let row = 0; row < patch.tall; row++)
    for (let column = 0; column < patch.wide; column++) {
      const share = band[row * patch.wide + column]! * RIM_STRENGTH;
      if (share <= 0.004) continue;
      const pixel = (patch.y + row) * context.wide + patch.x + column;
      if (rim === undefined) layOver(context, pixel, PALE_PAPER, share);
      else rim[pixel]! += share * (1 - rim[pixel]!);
    }
}

/** The pale paper of rims and pale ink. */
export const PALE_PAPER = [0.93, 0.92, 0.9] as const;

/** Twice a ring's area is large next to a line's width times its length: the ring outlines a shape. */
export function outlinesShape(points: readonly (readonly [number, number])[], width: number): boolean {
  let length = 0;
  for (let index = 1; index < points.length; index++) length += Math.hypot(points[index]![0] - points[index - 1]![0], points[index]![1] - points[index - 1]![1]);
  return Math.abs(ringTwiceArea(points)) / 2 > 0.25 * width * length;
}
