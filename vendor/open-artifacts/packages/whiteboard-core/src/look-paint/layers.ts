/**
 * A drawing painted layer by layer: each layer is painted into a picture
 * of its own, at the size it is shown, and the pictures are laid in order
 * where their layers are placed. Besides its colors, a picture keeps per
 * pixel what its layer does to what lies under it (hides it, holds back
 * some of its light, lays paper or pale ink on it), so stacking pictures
 * gives what painting the layers on one sheet would.
 */

import { outlinesBox } from '../drawn-svg/look-geometry.ts';
import { placeOutlines } from '../drawn-svg/look-layers.ts';
import type { LookMark } from '../drawn-svg/look-marks.ts';
import { invertMatrix, type SvgMatrix } from '../drawn-svg/svg-geometry.ts';
import type { Medium } from './context.ts';
import { PAINT_MEDIA, paintFrame, paintSurface, paintUnit, tearStackedSheet, type PaintedLook, type Painting } from './paint.ts';
import { freshBudget, isRigidMatrix, outlinesBounds, paintSpan, prepareMarks, type PaintMark } from './prepare.ts';
import type { Patch } from './raster.ts';
import { PALE_PAPER } from './rims.ts';
import { blankSurface, type Rgb, type Surface, surfaceBytes } from './surface.ts';

/** A layer to paint: its marks in its own coordinates, and where those sit in the drawing. */
export interface PaintLayer {
  marks: ReadonlyArray<LookMark & Pick<PaintMark, 'bare' | 'board'>>;
  place: SvgMatrix;
}

/** What a picture does to what lies under it, one byte each per pixel, at these offsets. */
const UNDER = { paper: 0, hidden: 1, covered: 2, red: 3, green: 4, blue: 5 } as const;
const UNDER_CHANNELS = 6;
/** Most pixels one layer's picture may have. */
const MOST_PICTURE_PIXELS = 4_000_000;
/** Scale beyond which a layer is painted at its own measure, so its paint looks the same size as the rest. */
const MOST_GROWTH = 3;
/** A layer side further than this past the frame is left open. */
const OPEN_SIDE = 1e6;
/** How near the frame a layer side counts as on it, in eight-hundredths of the drawing's span. */
const SIDE_SLACK = 30;
/** Share of the frame a layer spans to keep its torn side where the frame's is. */
const SPANNING = 0.6;
const BYTE = 1 / 255;

/** One layer painted into its picture. */
interface LayerPicture extends Patch {
  /** Premultiplied color. */
  rgba: Uint8ClampedArray;
  /** {@link UNDER_CHANNELS} bytes per pixel (see {@link UNDER}). */
  under: Uint8ClampedArray;
  /** The paper it lays on what lies under. */
  paper: Rgb;
  /** Pale ink to lay where something lies under, and how it turns the color under. */
  pale?: { share: Uint8Array; turn: Rgb };
  /** A light rim to lay where nothing lies under. */
  rim?: { share: Uint8Array; colour: Rgb };
}

/** A layer ready to paint. */
interface ReadyLayer {
  marks: PaintMark[];
  place: SvgMatrix;
  /** Its outlines' box, in its own coordinates. */
  box: readonly [number, number, number, number];
  /** How much larger it is placed than drawn, and the share of that its paint grows by. */
  grown: number;
  coarse: number;
}

const growthOf = ([a, b, c, d]: SvgMatrix): number => Math.sqrt(Math.abs(a * d - b * c));

/** A box moved through a matrix: the box round its moved corners. */
function placedBounds([a, b, c, d, e, f]: SvgMatrix, [left, top, right, bottom]: readonly number[]): [number, number, number, number] {
  const corners = [
    [left!, top!],
    [right!, top!],
    [left!, bottom!],
    [right!, bottom!],
  ].map(([x, y]) => [a * x! + c * y! + e, b * x! + d * y! + f] as const);
  return outlinesBounds([{ points: corners, closed: true }]);
}

/**
 * Where a layer's paint stops: on a side lying along the frame's matching
 * side (and still there once placed, or spanning most of the frame) it
 * stops at the frame, so a torn or lifted edge shows there; elsewhere it
 * runs on. A layer moved straight off the frame keeps the frame's side
 * where it came from.
 */
function paintSides(place: SvgMatrix, box: readonly [number, number, number, number], size: readonly [number, number]): [number, number, number, number] {
  const [width, height] = size;
  const slack = (SIDE_SLACK * paintSpan(size)) / 800;
  const gaps = ([left, top, right, bottom]: readonly number[]): number[] => [left!, top!, width - right!, height - bottom!];
  const own = gaps(box);
  const moved = gaps(placedBounds(place, box)).map((gap) => gap < slack);
  const along = own.map((gap) => gap > -3 * slack && gap < slack);
  const spans = [box[3] - box[1] > SPANNING * height, box[2] - box[0] > SPANNING * width];
  const [a, b, c, d, e, f] = place;
  const straightOff = b === 0 && c === 0 && a > 0 && d > 0 && own.some((gap) => gap <= -3 * slack);
  const cameFrom = [-e / a, -f / d, (width - e) / a, (height - f) / d];
  const frame = [0, 0, width, height];
  const sides = frame.map((edge, side) => {
    const open = side < 2 ? -OPEN_SIDE : OPEN_SIDE;
    if (along[side]) return moved[side] || along[(side + 2) % 4] || spans[side % 2] ? edge : open;
    return straightOff && moved[side] ? cameFrom[side]! : open;
  });
  return [sides[0]!, sides[1]!, sides[2]!, sides[3]!];
}

/** The pixels a layer's picture covers at `scale`: its marks' boxes with the room their paint spills over. */
function pictureBox(marks: readonly PaintMark[], size: readonly [number, number], medium: Medium, scale: number): Patch | undefined {
  const unit = paintUnit(size, scale);
  const spill = (mark: PaintMark): number => 3 + unit * (medium.pad + 4 * (medium.wander[0] + medium.wander[1])) + 1.6 * scale * (mark.stroke?.width ?? 0);
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const mark of marks) {
    const room = spill(mark);
    left = Math.min(left, mark.box[0] * scale - room);
    top = Math.min(top, mark.box[1] * scale - room);
    right = Math.max(right, mark.box[2] * scale + room);
    bottom = Math.max(bottom, mark.box[3] * scale + room);
  }
  const [x, y] = [Math.floor(left), Math.floor(top)];
  const [wide, tall] = [Math.ceil(right) - x, Math.ceil(bottom) - y];
  return wide * tall <= MOST_PICTURE_PIXELS ? { x, y, wide, tall } : undefined;
}

/** True when a share plane is over 0.02 anywhere in its first `size` pixels. */
const anyShare = (plane: Float32Array | undefined, size: number): plane is Float32Array => plane !== undefined && plane.subarray(0, size).some((value) => value > 0.02);

/** Paints one layer into its picture: `size` and `scale` are its own measure and pixels per unit, `sides` where its paint stops. */
function paintPicture(marks: readonly PaintMark[], size: readonly [number, number], sides: readonly [number, number, number, number], medium: Medium, scale: number, coarse: number, dark: boolean): LayerPicture | undefined {
  const box = pictureBox(marks, size, medium, scale);
  if (box === undefined) return undefined;
  const context = paintSurface(marks, { size, scale, coarse, sides, ...box }, medium, dark, true);
  const under = context.under!;
  const pixels = box.wide * box.tall;
  const rgba = new Uint8ClampedArray(pixels * 4);
  const kept = new Uint8ClampedArray(pixels * UNDER_CHANNELS);
  const pale = anyShare(under.pale, pixels) ? new Uint8Array(pixels) : undefined;
  for (let pixel = 0; pixel < pixels; pixel++) {
    const rest = under.rest[pixel]!;
    const hides = under.hides[pixel]!;
    const untouched = rest === 1 && hides === 0 && under.r[pixel] === 1 && under.g[pixel] === 1 && under.b[pixel] === 1 && (under.paper === undefined || under.paper[pixel] === 0);
    if (untouched) continue;
    rgba.set([context.r[pixel]! * 255, context.g[pixel]! * 255, context.b[pixel]! * 255, context.a[pixel]! * 255], pixel * 4);
    if (pale !== undefined) pale[pixel] = Math.round(255 * under.pale![pixel]!);
    const at = pixel * UNDER_CHANNELS;
    kept[at + UNDER.covered] = 255 * (1 - rest);
    if (rest < 0.002) continue;
    if (under.paper !== undefined) kept[at + UNDER.paper] = 255 * under.paper[pixel]!;
    if (rest > 1 - hides) kept[at + UNDER.hidden] = 255 * (1 - (1 - hides) / rest);
    kept[at + UNDER.red] = 255 * (1 - under.r[pixel]!);
    kept[at + UNDER.green] = 255 * (1 - under.g[pixel]!);
    kept[at + UNDER.blue] = 255 * (1 - under.b[pixel]!);
  }
  const rim = anyShare(under.rim, pixels) ? Uint8Array.from(under.rim.subarray(0, pixels), (value) => Math.round(255 * value)) : undefined;
  return {
    ...box,
    rgba,
    under: kept,
    paper: context.paper,
    ...(pale !== undefined && { pale: { share: pale, turn: [medium.ink[0] - PALE_PAPER[0], medium.ink[1] - PALE_PAPER[1], medium.ink[2] - PALE_PAPER[2]] } }),
    ...(rim !== undefined && { rim: { share: rim, colour: PALE_PAPER } }),
  };
}

/** One pixel of a picture, its channels in bytes (whole or blended from neighbors). */
interface PicturePixel {
  colour: ArrayLike<number>;
  at: number;
  under: ArrayLike<number>;
  from: number;
  pale: number;
  rim: number;
}

/** Lays one pixel of a picture over the surface at `pixel`. */
function layPicturePixel(surface: Surface, pixel: number, picture: LayerPicture, { colour, at, under, from, pale, rim }: PicturePixel): void {
  let [r, g, b, a] = [colour[at]! * BYTE, colour[at + 1]! * BYTE, colour[at + 2]! * BYTE, colour[at + 3]! * BYTE];
  const covered = under[from + UNDER.covered]!;
  if (covered < 255 || pale > 0) {
    const open = 1 - under[from + UNDER.hidden]! * BYTE;
    const showing = surface.a[pixel]! * open;
    const rest = 1 - covered * BYTE;
    const paper = Math.max(0, under[from + UNDER.paper]! * BYTE - showing);
    const inked = pale * BYTE * showing;
    const turn = picture.pale?.turn ?? [0, 0, 0];
    r += (surface.r[pixel]! * open + picture.paper[0] * paper) * rest * (1 - under[from + UNDER.red]! * BYTE) + inked * turn[0];
    g += (surface.g[pixel]! * open + picture.paper[1] * paper) * rest * (1 - under[from + UNDER.green]! * BYTE) + inked * turn[1];
    b += (surface.b[pixel]! * open + picture.paper[2] * paper) * rest * (1 - under[from + UNDER.blue]! * BYTE) + inked * turn[2];
    a += (showing + paper) * rest;
  }
  const rimmed = rim === 0 ? 0 : rim * BYTE * Math.max(0, 1 - surface.a[pixel]!);
  const colourOfRim = picture.rim?.colour ?? [0, 0, 0];
  surface.r[pixel] = r + rimmed * (colourOfRim[0] - r);
  surface.g[pixel] = g + rimmed * (colourOfRim[1] - g);
  surface.b[pixel] = b + rimmed * (colourOfRim[2] - b);
  surface.a[pixel] = a + rimmed * (1 - a);
}

/** Lays a picture whose layer is only moved (its pixels line up with the surface's). */
function layUnturned(surface: Surface, picture: LayerPicture, dx: number, dy: number): void {
  const [left, top] = [picture.x + dx, picture.y + dy];
  const [firstColumn, endColumn] = [Math.max(0, -left), Math.min(picture.wide, surface.wide - left)];
  const [firstRow, endRow] = [Math.max(0, -top), Math.min(picture.tall, surface.tall - top)];
  for (let row = firstRow; row < endRow; row++)
    for (let column = firstColumn; column < endColumn; column++) {
      const own = row * picture.wide + column;
      const pixel = (top + row) * surface.wide + left + column;
      const from = own * UNDER_CHANNELS;
      const rim = picture.rim?.share[own] ?? 0;
      if (picture.under[from + UNDER.covered] === 255 && picture.pale === undefined) {
        surface.r[pixel] = picture.rgba[own * 4]! * BYTE;
        surface.g[pixel] = picture.rgba[own * 4 + 1]! * BYTE;
        surface.b[pixel] = picture.rgba[own * 4 + 2]! * BYTE;
        surface.a[pixel] = picture.rgba[own * 4 + 3]! * BYTE;
        continue;
      }
      let marked = rim;
      for (let channel = 0; channel < UNDER_CHANNELS; channel++) marked |= picture.under[from + channel]!;
      if (marked !== 0) layPicturePixel(surface, pixel, picture, { colour: picture.rgba, at: own * 4, under: picture.under, from, pale: picture.pale?.share[own] ?? 0, rim });
    }
}

/** Where the pale and rim shares sit in a blend of picture channels (after colour and the under channels). */
const BLEND_PALE = 4 + UNDER_CHANNELS;
const BLEND_RIM = BLEND_PALE + 1;

/** Adds `weight` of one picture pixel to a blend of all its channels. */
function addTexel(blend: Float32Array, picture: LayerPicture, own: number, weight: number): void {
  if (weight === 0) return;
  for (let channel = 0; channel < 4; channel++) blend[channel] += weight * picture.rgba[own * 4 + channel]!;
  for (let channel = 0; channel < UNDER_CHANNELS; channel++) blend[4 + channel] += weight * picture.under[own * UNDER_CHANNELS + channel]!;
  if (picture.pale !== undefined) blend[BLEND_PALE] += weight * picture.pale.share[own]!;
  if (picture.rim !== undefined) blend[BLEND_RIM] += weight * picture.rim.share[own]!;
}

/** Blends the picture at `(u, v)` of its pixel grid (pixel centers on whole numbers) into `blend`; false when no pixel of it is near. */
function samplePicture(picture: LayerPicture, u: number, v: number, blend: Float32Array): boolean {
  const [column, row] = [Math.floor(u), Math.floor(v)];
  if (column < -1 || row < -1 || column >= picture.wide || row >= picture.tall) return false;
  blend.fill(0);
  const [across, down] = [u - column, v - row];
  for (const [y, rowWeight] of [[row, 1 - down], [row + 1, down]] as const) {
    if (y < 0 || y >= picture.tall) continue;
    for (const [x, columnWeight] of [[column, 1 - across], [column + 1, across]] as const)
      if (x >= 0 && x < picture.wide) addTexel(blend, picture, y * picture.wide + x, columnWeight * rowWeight);
  }
  return true;
}

/** Lays a picture turned, scaled or skewed: each surface pixel blends the picture pixels round the point it maps back to. */
function layTurned(surface: Surface, picture: LayerPicture, place: SvgMatrix): void {
  if (!(Math.abs(place[0] * place[3] - place[1] * place[2]) > 1e-9)) return;
  const [ux, vx, uy, vy, u0, v0] = invertMatrix(place);
  const [left, top, right, bottom] = placedBounds(place, [picture.x, picture.y, picture.x + picture.wide, picture.y + picture.tall]);
  const [x0, x1] = [Math.max(0, Math.floor(left)), Math.min(surface.wide, Math.ceil(right))];
  const [y0, y1] = [Math.max(0, Math.floor(top)), Math.min(surface.tall, Math.ceil(bottom))];
  const blend = new Float32Array(BLEND_RIM + 1);
  for (let y = y0; y < y1; y++) {
    let u = ux * (x0 + 0.5) + uy * (y + 0.5) + u0 - picture.x - 0.5;
    let v = vx * (x0 + 0.5) + vy * (y + 0.5) + v0 - picture.y - 0.5;
    for (let x = x0; x < x1; x++, u += ux, v += vx)
      if (samplePicture(picture, u, v, blend)) layPicturePixel(surface, y * surface.wide + x, picture, { colour: blend, at: 0, under: blend, from: 4, pale: blend[BLEND_PALE]!, rim: blend[BLEND_RIM]! });
  }
}

/** True when a matrix leaves sizes and directions as they are (it may move). */
const unturned = ([a, b, c, d]: SvgMatrix): boolean => Math.abs(a - 1) < 1e-6 && Math.abs(b) < 1e-6 && Math.abs(c) < 1e-6 && Math.abs(d - 1) < 1e-6;

/** A mark moved through a matrix, as read (before it is made ready to paint): its line width and dashes scale with it. */
function placedLookMark<T extends LookMark>(mark: T, place: SvgMatrix): T {
  const outlines = placeOutlines(mark.outlines, place);
  const grows = growthOf(place);
  return { ...mark, outlines, box: outlinesBox(outlines), stroke: mark.stroke && { ...mark.stroke, width: mark.stroke.width * grows, dashes: mark.stroke.dashes.map((dash) => dash * grows) } };
}

/** All of a drawing's layers' marks, moved to where the layers are placed. */
export function placedLayerMarks(layers: readonly PaintLayer[]): Array<LookMark & Pick<PaintMark, 'bare' | 'board'>> {
  return layers.flatMap((layer) => layer.marks.map((mark) => placedLookMark(mark, layer.place)));
}

/** The layers made ready to paint, sharing one budget; `undefined` when the drawing is not one to paint. */
function readyLayers(layers: readonly PaintLayer[], size: readonly [number, number]): ReadyLayer[] | undefined {
  if (prepareMarks(placedLayerMarks(layers), size) === undefined) return undefined;
  const budget = freshBudget();
  const ready: ReadyLayer[] = [];
  for (const { marks, place } of layers) {
    const grown = growthOf(place);
    const coarse = grown > MOST_GROWTH || grown < 1 / MOST_GROWTH ? 1 : grown;
    const box = outlinesBounds(marks.flatMap((mark) => mark.outlines));
    const painted = prepareMarks(marks, [(size[0] * coarse) / grown, (size[1] * coarse) / grown], box, budget);
    if (painted === undefined) return undefined;
    if (painted.length > 0) ready.push({ marks: painted, place, box, grown, coarse });
  }
  return ready;
}

/**
 * Paints a drawing layer by layer in a look, about `px` pixels across its
 * paint span (as `paintDrawing`), each layer where it is placed.
 * `undefined` when it cannot be: then, if every layer is only turned,
 * scaled evenly and moved, its marks can be painted flat where they lie.
 */
export function paintLayers(layers: readonly PaintLayer[], size: readonly [number, number], look: PaintedLook, px: number, dark: boolean): Painting | undefined {
  const ready = readyLayers(layers, size);
  if (ready === undefined) return undefined;
  const medium = PAINT_MEDIA[look];
  const { scale, wide, tall, part } = paintFrame(size, px);
  const surface = blankSurface(wide, tall);
  for (const { marks, place, box, grown, coarse } of ready) {
    const own: [number, number] = [(size[0] * coarse) / grown, (size[1] * coarse) / grown];
    const picture = paintPicture(marks, own, paintSides(place, box, size), medium, scale * grown, coarse, dark);
    if (picture === undefined) return undefined;
    const [a, b, c, d, e, f] = place;
    const shown: SvgMatrix = [a / grown, b / grown, c / grown, d / grown, e * scale + part.x, f * scale + part.y];
    if (unturned(shown)) layUnturned(surface, picture, Math.round(shown[4]), Math.round(shown[5]));
    else layTurned(surface, picture, shown);
  }
  tearStackedSheet(surface, part, paintUnit(size, scale), medium, dark);
  return { wide, tall, rgba: surfaceBytes(surface) };
}

/** True when every layer is only turned, scaled evenly and moved, so its marks can be painted flat where they lie. */
export const layersPaintFlat = (layers: readonly PaintLayer[]): boolean => layers.every((layer) => isRigidMatrix(layer.place));
