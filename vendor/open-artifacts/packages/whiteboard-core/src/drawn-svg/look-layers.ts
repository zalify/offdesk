/**
 * A drawing's layers as a look reads them: each named top-level group on
 * its own, in its own coordinates, with where it is placed in the drawing.
 * Parts between layers go together as one unnamed layer that stays put.
 * Drawn one by one, a moved or resized layer keeps the look it had where it
 * was drawn (its strokes, hatching and paint texture move with it instead
 * of being drawn afresh at the new place).
 */

import { LookBudget, type LookBox, type LookOutline, type LookPoint } from './look-geometry.ts';
import { drawnWithFillsAlone, outlineBudget, outlineLoneFills } from './look-fill-outlines.ts';
import { MAX_LOOK_MARKS, readLookMarks, type LookMark } from './look-marks.ts';
import { drawingLayerName, drawingLayersOf } from './layers.ts';
import { IDENTITY_MATRIX, matrixAreaScale, parseSvgTransform, type SvgMatrix } from './svg-geometry.ts';
import type { XmlElement } from './xml.ts';

/** Scales a layer may be placed at and still be drawn on its own. */
const LAYER_SCALES = { least: 0.05, most: 8 } as const;
/** Room kept round a layer's marks for its paint, in eight-hundredths of the drawing's larger side. */
export const LAYER_BLEED = 40;
/** How much of the drawing's area the layers may cover in all, and one layer alone, counted with their bleed. */
const LAYER_AREA = { all: 6, one: 3 } as const;

/** Scale beyond which a placed layer is drawn at its own measure (finer when enlarged, coarser when shrunk). */
const MAX_LAYER_GROWTH = 3;

/** How much finer a layer is drawn for where it is placed: its scale when far larger or smaller than drawn, else 1. */
export function layerGrowth(place: SvgMatrix): number {
  const scale = Math.sqrt(matrixAreaScale(place));
  return scale > MAX_LAYER_GROWTH || scale < 1 / MAX_LAYER_GROWTH ? scale : 1;
}

/** The box a layer is drawn over: its marks' box with room for their paint, at its growth. */
export function layerBounds(layer: LookLayer, side: number): LookBox {
  const bleed = (LAYER_BLEED * side) / 800 / layerGrowth(layer.place);
  return [layer.box[0] - bleed, layer.box[1] - bleed, layer.box[2] + bleed, layer.box[3] + bleed];
}

/** One layer of a drawing, read in its own coordinates. */
export interface LookLayer {
  /** Its index among the drawing's named layers; `undefined` for parts between them. */
  n: number | undefined;
  /** Where its coordinates sit in the drawing's. */
  place: SvgMatrix;
  marks: LookMark[];
  /** Its marks' box with their strokes, in its own coordinates (all 0 when it only has kept parts). */
  box: LookBox;
}

/** A drawing read layer by layer. */
export interface LayeredLookDrawing {
  size: [number, number];
  layers: LookLayer[];
}

/**
 * The named layer groups of a parsed drawing, read from `svg` (its text,
 * before ids are dropped). None when the text's layers are not these
 * groups, or something refers to a layer's id: such a drawing is drawn as
 * one picture.
 */
export function drawingLayerGroups(root: XmlElement, svg: string): XmlElement[] {
  const all = [root, ...root.descendants()];
  if (all.some((node) => node.attributes.some((attribute) => /href$/i.test(attribute.name)))) return [];
  const groups = root.children.filter((child) => child.localName === 'g' && drawingLayerName(child.getAttribute('id') ?? '') !== '');
  if (groups.length === 0) return [];
  const listed = drawingLayersOf(svg);
  if (listed === undefined || listed.length !== groups.length || listed.some((layer, index) => layer.id !== groups[index]!.getAttribute('id'))) return [];
  const ids = new Set(groups.map((group) => group.getAttribute('id') ?? ''));
  const pointsAtLayer = (node: XmlElement, name: string, value: string): boolean => {
    if (value.includes('\\')) return true;
    if (name === 'id') return value.startsWith('ws-') || (ids.has(value) && !groups.includes(node));
    return /url\(/i.test(value) && [...ids].some((id) => value.includes(id));
  };
  return all.some((node) => node.attributes.some((attribute) => pointsAtLayer(node, attribute.name, attribute.value))) ? [] : groups;
}

/** Outlines moved by a matrix. */
export function placeOutlines(outlines: readonly LookOutline[], [a, b, c, d, e, f]: SvgMatrix): LookOutline[] {
  return outlines.map((outline) => ({ ...outline, points: outline.points.map(([x, y]): LookPoint => [a * x + c * y + e, b * x + d * y + f]) }));
}

/** The root's children gathered into layers: each named layer alone, the parts between them together. */
function layerParts(root: XmlElement, named: readonly XmlElement[]): Array<{ n: number | undefined; children: XmlElement[] }> {
  const parts: Array<{ n: number | undefined; children: XmlElement[] }> = [];
  for (const child of root.children) {
    const n = named.indexOf(child);
    const last = parts.at(-1);
    if (n >= 0) parts.push({ n, children: [child] });
    else if (last !== undefined && last.n === undefined) last.children.push(child);
    else parts.push({ n: undefined, children: [child] });
  }
  return parts;
}

/** The box of marks with their strokes; all 0 for none. */
function strokedBox(marks: readonly LookMark[]): LookBox {
  const drawn = marks.filter((mark) => mark.kept === undefined);
  if (drawn.length === 0) return [0, 0, 0, 0];
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const mark of drawn) {
    const half = (mark.stroke?.width ?? 0) / 2;
    box[0] = Math.min(box[0], mark.box[0] - half);
    box[1] = Math.min(box[1], mark.box[1] - half);
    box[2] = Math.max(box[2], mark.box[2] + half);
    box[3] = Math.max(box[3], mark.box[3] + half);
  }
  return box;
}

/**
 * Reads a drawing layer by layer, `named` being its layer groups
 * ({@link drawingLayerGroups}). `outline` is the measure for line widths
 * when a fills-only drawing's fills are outlined in this look (none when
 * they are not). `undefined` when the drawing is better drawn whole: it
 * has no layers, the root is translucent, a layer is placed in a way that
 * cannot be read or at too small or large a scale, or the layers (with
 * room for their paint) would cover too much more than the drawing.
 */
export function readLookLayers(
  root: XmlElement,
  size: [number, number],
  skip: ReadonlySet<XmlElement>,
  cuts: ReadonlySet<XmlElement>,
  named: readonly XmlElement[],
  outline: number | undefined,
): LayeredLookDrawing | undefined {
  if (named.length === 0 || root.hasAttribute('opacity')) return undefined;
  const side = Math.max(size[0], size[1]);
  const room = (2 * LAYER_BLEED * side) / 800;
  const outlining: LookBudget | undefined = outline === undefined || !drawnWithFillsAlone(root) ? undefined : outlineBudget();
  const layers: LookLayer[] = [];
  let [covered, count] = [0, 0];
  for (const { n, children } of layerParts(root, named)) {
    const group = n === undefined ? undefined : children[0];
    const place = group === undefined ? IDENTITY_MATRIX : parseSvgTransform(IDENTITY_MATRIX, group.getAttribute('transform') ?? '');
    const scale = place === undefined ? 0 : Math.sqrt(matrixAreaScale(place));
    if (place === undefined || !(scale >= LAYER_SCALES.least && scale <= LAYER_SCALES.most)) return undefined;
    const read = readLookMarks(root, size, skip, cuts, { children, ...(group !== undefined && { still: group }), grown: scale });
    if (read === undefined) return undefined;
    const marks = outlining === undefined || outline === undefined ? read.marks : outlineLoneFills(read.marks, outline / scale, outlining);
    count += marks.length;
    if (count > MAX_LOOK_MARKS) return undefined;
    if (marks.length === 0) continue;
    const box = strokedBox(marks);
    const share = (((box[2] - box[0]) * scale + room) * ((box[3] - box[1]) * scale + room) - room * room) / (size[0] * size[1]);
    covered += share;
    if (!(covered <= LAYER_AREA.all && share <= LAYER_AREA.one)) return undefined;
    layers.push({ n, place, marks, box });
  }
  return { size, layers };
}
