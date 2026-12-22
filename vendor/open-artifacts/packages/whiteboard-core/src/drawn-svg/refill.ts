/**
 * Giving a shape of a drawing another fill. A shape is named by a key that
 * stays put while the drawing is otherwise unchanged: a short hash of its
 * layer's id, a short hash of its tag and geometry, which of the shapes
 * alike in both it is and how many there are. The new fill is written on
 * the shape's own start tag; the fill written there before is kept beside
 * it (see `recolored` on an image) so it can be put back.
 */

import { isRefillKey, refillParts } from '../drawing-edits.ts';
import { drawingLayersOf, paintPartHit, DRAWING_LAYER_CACHE_MAX_CHARS, type DrawingLayer } from './layers.ts';
import { filledDrawingShapes } from './looks.ts';
import type { SvgPolyline } from './svg-geometry.ts';
import { parseSvgTree, type XmlElement } from './xml.ts';

/** A shape that can be given another fill. */
export interface FillShape {
  key: string;
  /** Its fill as drawn: `#rrggbb` or `currentColor`. */
  color: string;
  /** The `fill` written on its start tag, `''` when none. */
  written: string;
  /** The layer it is in, when the drawing has layers. */
  layer?: DrawingLayer;
  /** Its outline in viewBox units. */
  contours: SvgPolyline[];
  /** Where its start tag is in the text. */
  from: number;
  to: number;
}

const SHAPE_TAG = /<(path|rect|circle|ellipse|line|polyline|polygon)(?=[\s/>])[^>]*>/g;
const GEOMETRY: ReadonlySet<string> = new Set(['d', 'points', 'x', 'y', 'width', 'height', 'rx', 'ry', 'r', 'cx', 'cy']);
const SHAPE_NAMES: ReadonlySet<string> = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);
const FILL_ATTRIBUTE = /\sfill\s*=\s*(["'])(.*?)\1/;

/** A 32-bit FNV-1a hash in base 36. */
export function shortHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

function everyShapeElement(root: XmlElement): XmlElement[] {
  const found: XmlElement[] = [];
  const visit = (element: XmlElement): void => {
    if (SHAPE_NAMES.has(element.localName)) found.push(element);
    for (const child of element.children) visit(child);
  };
  visit(root);
  return found;
}

function signature(element: XmlElement): string {
  const geometry = element.attributes.filter(({ name }) => GEOMETRY.has(name)).map(({ name, value }) => `${name}=${value}`);
  return `${element.localName} ${geometry.sort().join(',')}`;
}

function readFillShapes(svg: string): FillShape[] {
  const root = parseSvgTree(svg);
  if (typeof root === 'string') return [];
  const tags = [...svg.replace(/<!--[\s\S]*?-->/g, (comment) => ' '.repeat(comment.length)).matchAll(SHAPE_TAG)];
  const elements = everyShapeElement(root);
  if (tags.length !== elements.length) return [];
  const textOf = new Map(elements.map((element, index) => [element, tags[index]!]));
  const layers = drawingLayersOf(svg) ?? [];
  const shapes = filledDrawingShapes(root).flatMap(({ element, fill, contours }) => {
    const tag = textOf.get(element);
    if (tag === undefined || tag.index === undefined) return [];
    const layer = layers.find((each) => each.open <= tag.index! && tag.index! < each.to);
    const written = FILL_ATTRIBUTE.exec(tag[0])?.[2] ?? '';
    return [{ element, color: fill.color, written, contours, from: tag.index, to: tag.index + tag[0].length, ...(layer !== undefined ? { layer } : {}) }];
  });
  const alike = new Map<string, number>();
  const named = shapes.map((shape) => {
    const group = `${shape.layer === undefined ? '' : shortHash(shape.layer.id).slice(0, 7)}_${shortHash(signature(shape.element)).slice(0, 7)}`;
    const nth = alike.get(group) ?? 0;
    alike.set(group, nth + 1);
    return { shape, group, nth };
  });
  return named
    .filter(({ nth }) => nth < 1000)
    .map(({ shape: { element: _element, ...shape }, group, nth }) => ({ ...shape, key: `${group}_${nth}_${Math.min(999, alike.get(group) ?? 1)}` }))
    .filter((shape) => isRefillKey(shape.key));
}

const cache = new Map<string, FillShape[]>();
let cachedChars = 0;

/** The shapes of a drawing that can be given another fill, in drawing order (cached by text). */
export function drawingFillShapes(svg: string): FillShape[] {
  const known = cache.get(svg);
  if (known !== undefined) return known;
  if ((cachedChars += svg.length) > DRAWING_LAYER_CACHE_MAX_CHARS) {
    cache.clear();
    cachedChars = svg.length;
  }
  const shapes = readFillShapes(svg);
  cache.set(svg, shapes);
  return shapes;
}

/** The frontmost shape under `x, y` (viewBox units), kept to shapes in the layer `layerId` when given; hidden layers never count. */
export function fillShapeAt(shapes: readonly FillShape[], x: number, y: number, layerId?: string): FillShape | undefined {
  return shapes.findLast(
    (shape) =>
      shape.layer?.hidden !== true &&
      (layerId === undefined || shape.layer?.id === layerId) &&
      paintPartHit({ fill: { color: shape.color, alpha: 1 }, stroke: undefined, contours: shape.contours, closed: true }, x, y, 0) !== undefined,
  );
}

function withFill(tag: string, fill: string): string {
  const bare = tag.replace(FILL_ATTRIBUTE, '');
  if (fill === '') return bare;
  const end = bare.endsWith('/>') ? bare.length - 2 : bare.length - 1;
  return `${bare.slice(0, end).replace(/\s+$/, '')} fill="${fill}"${bare.slice(end)}`;
}

/** The drawing with each shape named in `fills` (key to fill, `''` for none written) given that fill. */
export function refillDrawing(svg: string, fills: Readonly<Record<string, string>>): string {
  const shapes = drawingFillShapes(svg).filter((shape) => Object.hasOwn(fills, shape.key) && shape.written !== fills[shape.key]);
  let out = svg;
  for (const shape of shapes.toReversed()) out = out.slice(0, shape.from) + withFill(out.slice(shape.from, shape.to), fills[shape.key]!) + out.slice(shape.to);
  return out;
}

/** The fills of refilled shapes as they are now (`now`) or as they were written before (`before`). */
export function refillsOf(recolored: Readonly<Record<string, string>>, side: 'before' | 'now'): Record<string, string> {
  return Object.fromEntries(Object.entries(recolored).map(([key, value]) => [key, refillParts(value)[side]]));
}

/** The refill kept for a shape: what was written before it was first refilled, and the fill now. */
export function refillRecord(before: string, now: string): string {
  return `${before} ${now}`;
}

/** Refills kept to one layer (`undefined` keeps all): keys start with the layer's hash. */
export function refillsOnLayer(recolored: Readonly<Record<string, string>> | undefined, layerId: string | undefined): Record<string, string> {
  const prefix = layerId === undefined ? undefined : `${shortHash(layerId).slice(0, 7)}_`;
  return Object.fromEntries(Object.entries(recolored ?? {}).filter(([key]) => prefix === undefined || key.startsWith(prefix)));
}

type Refills = Readonly<Record<string, string>>;

/** Keep only the edits that still describe the SVG. A shape may have been repainted elsewhere. */
export function matchingRefills(svg: string, records: Refills, hidden: boolean): Record<string, string> {
  const written = refillsOf(records, hidden ? 'before' : 'now');
  const matched: Record<string, string> = {};
  for (const shape of drawingFillShapes(svg)) {
    if (shape.written === written[shape.key]) matched[shape.key] = records[shape.key]!;
  }
  return matched;
}

/** A refill that returns a shape to its first color leaves no edit. */
export function refillFor(shape: FillShape, previous: string | undefined, color: string): string | undefined {
  const last = previous === undefined ? undefined : refillParts(previous);
  const original = last?.now === shape.written ? last.before : shape.written;
  return original === color ? undefined : refillRecord(original, color);
}

/** Apply just the part of a fill step that still belongs to it. For undo, swap the two maps. */
export function changeRefills(svg: string, records: Refills, hidden: boolean, from: Refills, to: Refills): { svg: string; recolored: Record<string, string> } {
  const recolored = matchingRefills(svg, records, hidden);
  const fills: Record<string, string> = {};
  for (const shape of drawingFillShapes(svg)) {
    const key = shape.key;
    const before = from[key];
    const after = to[key];
    if (before === after || before !== recolored[key]) continue;
    if (before === undefined && shape.written !== refillParts(after!).before) continue;
    if (after === undefined) {
      delete recolored[key];
      fills[key] = refillParts(before!).before;
    } else {
      recolored[key] = after;
      fills[key] = refillParts(after).now;
    }
  }
  return { svg: hidden ? svg : refillDrawing(svg, fills), recolored };
}
