/**
 * Drawing on a drawing: the words people read and hear, the names of the
 * colors a drawing offers, the palette taken from its own colors, and the
 * line a screen reader says about its edits.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import {
  IDENTITY_MATRIX,
  decodeReplaySamples,
  decodeSvgDataUrl,
  drawingBodyStart,
  drawingLayerHits,
  drawingLayerMatrix,
  drawingLayerShapesOf,
  drawingLayersOf,
  drawingPlacement,
  drawingStrokeWidth,
  drawingViewBox,
  fillShapeAt,
  isLayerEditRefusal,
  joinedBox,
  parseSvgTree,
  replaySampleExtent,
  serializeXml,
  setDrawingLayerHidden,
  svgToBase64DataUrl,
  type DrawingStroke,
  type DrawingStrokeStyle,
  type DrawingStrokeTool,
  type FillShape,
  type ImageElement,
  type SvgMatrix,
} from '@openartifactsai/whiteboard-core';
import { oklch } from './color-names.ts';

/** A `#rrggbb` color's OKLCH lightness, chroma and hue (radians). */
function hexToLch(hex: string): { lightness: number; chroma: number; hue: number } {
  const value = Number.parseInt(hex.slice(1, 7), 16);
  const { l, c, h } = oklch((value >> 16) & 255, (value >> 8) & 255, value & 255);
  return { lightness: l, chroma: c, hue: (h * Math.PI) / 180 };
}

/** What the tools for a drawing say. */
export const PAINT_MESSAGES = {
  paint: uiText('Draw'),
  named: uiText('Draw on this drawing'),
  tray: uiText('Tools for this drawing'),
  notLoaded: uiText('Couldn\u2019t load the drawing tools. Check your connection and try again.'),
  ink: uiText('Ink'),
  anyColor: uiText('Any color'),
  eraseAll: uiText('Clear edits'),
  erased: uiText('Edits cleared'),
  full: uiText('This drawing can\u2019t hold more edits. To clear them, pick the eraser and choose Clear edits.'),
  fullOnLayer: uiText('This drawing can\u2019t hold more edits. To clear them, choose Select, then Draw, pick the eraser, and choose Clear edits.'),
  edits: uiText('Edits'),
  hide: uiText('Hide edits'),
  show: uiText('Show edits'),
  hidden: uiText('Edits hidden'),
  shown: uiText('Edits shown'),
  drew: uiText('Stroke added'),
  rubbed: uiText('Erased part of the drawing'),
  shapes: uiText('Shapes to color'),
  partsErased: uiText('Parts are erased.'),
} as const;

/** What each tool is called in the tray. */
export const PAINT_TOOL_NAMES: Readonly<Record<DrawingStrokeTool, string>> = { line: uiText('Pen'), pencil: uiText('Crayon'), fill: uiText('Marker'), away: uiText('Eraser') };

/** The fill tool on a watercolor drawing is a brush. */
export function paintToolName(tool: DrawingStrokeTool, style: DrawingStrokeStyle | undefined): string {
  return tool === 'fill' && style === 'watercolor' ? uiText('Brush') : PAINT_TOOL_NAMES[tool];
}

/** The undo label of a stroke made with each tool, as the board's own pens. */
export function strokeStepLabel(tool: DrawingStrokeTool, style: DrawingStrokeStyle): string {
  if (tool === 'away') return uiText('Rub out');
  if (tool === 'line') return uiText('Draw');
  return tool === 'pencil' ? uiText('Draw crayon') : style === 'watercolor' ? uiText('Draw brush') : uiText('Draw marker');
}

/** Undo labels of the other edits. */
export const PAINT_STEP_LABELS = { recolor: uiText('Recolor'), clear: uiText('Erase'), restyle: uiText('Restyle') } as const;

export function editsOnLayerMessage(layer: string): string {
  return uiFormat`Edits on ${layer}`;
}

export function strokeAddedMessage(layer?: string): string {
  return layer === undefined ? PAINT_MESSAGES.drew : uiFormat`Stroke added to ${layer}`;
}

export function erasedMessage(layer?: string): string {
  return layer === undefined ? PAINT_MESSAGES.rubbed : uiFormat`Erased from ${layer}`;
}

/** How to color shapes from the keyboard. */
export const SHAPES_HINT = uiText('Use the arrow keys to pick a shape, then \u23ce to color it.');

/**
 * Named colors and the colors that stand for each: a color is called by
 * the nearest of them, measured in OKLab with chroma counted a little more.
 */
const NAMED_COLORS = 'Red #d62828 #c8553d #e0655e|Maroon #7a1f2b|Orange #f08a24 #d97757 #d35400 #f5a300|Peach #f6bd98|Brown #7b4f2c #a0703f #4a3326|Tan #d2b48c|Cream #f5ecd7|Yellow #f2d02e #e8b93e #f7e58a|Olive #7a7a2a|Light green #a5d68f #b9d9c0|Green #3f9a55 #6aa84f #4f7a55|Dark green #1f5132|Teal #1f9a94 #17646a #60bcb0|Light blue #9ccde8|Blue #3f7fbf #2255dd #8096c0 #4f5f85|Navy #1c2b5a|Purple #7a4fb5 #4b2a6b|Lavender #c3b1e1|Pink #f08fb0 #f8c8d4 #d6336c|White #ffffff|Light gray #d0d0d0 #e8e8e8|Gray #8a8a8a|Dark gray #4a4a4a #2c2f3a|Black #121212';
const CHROMA_WEIGHT = 1.6;

function place(hex: string): [number, number, number] {
  const { lightness, chroma, hue } = hexToLch(hex);
  return [lightness, CHROMA_WEIGHT * chroma * Math.cos(hue), CHROMA_WEIGHT * chroma * Math.sin(hue)];
}

let anchors: Array<{ name: string; at: [number, number, number] }> | undefined;

function namedAnchors(): Array<{ name: string; at: [number, number, number] }> {
  anchors ??= NAMED_COLORS.split('|').flatMap((group) => {
    const words = group.split(' ');
    const hexes = words.filter((word) => word.startsWith('#'));
    const name = words.filter((word) => !word.startsWith('#')).join(' ');
    return hexes.map((hex) => ({ name, at: place(hex) }));
  });
  return anchors;
}

/** The name of a color (`ink` is the drawing's own ink). */
export function paintColorName(color: string): string {
  if (color === 'ink') return PAINT_MESSAGES.ink;
  const at = place(color);
  let best = namedAnchors()[0]!;
  let gap = Infinity;
  for (const anchor of namedAnchors()) {
    const distance = Math.hypot(anchor.at[0] - at[0], anchor.at[1] - at[1], anchor.at[2] - at[2]);
    if (distance < gap) [best, gap] = [anchor, distance];
  }
  return best.name;
}

/** The name of a color among a drawing's colors: numbered when an earlier one has the same name ("Blue 2"). */
export function paletteColorName(color: string, palette: readonly string[]): string {
  const name = paintColorName(color);
  const at = palette.indexOf(color);
  const same = at < 0 ? 0 : palette.slice(0, at + 1).filter((each) => paintColorName(each) === name).length;
  return same > 1 ? `${name} ${same}` : name;
}

/** What a shape to color is called: where it is and its color. */
export function shapeLabel(color: string, palette: readonly string[], layer?: string): string {
  const name = paletteColorName(color, palette);
  return layer === undefined ? uiFormat`Shape, ${name}` : uiFormat`Shape in ${layer}, ${name}`;
}

/** What is said once a shape is colored. */
export function shapeColorMessage(color: string, palette: readonly string[]): string {
  return uiFormat`Shape color: ${paletteColorName(color, palette)}`;
}

/** Most colors the tray offers, extras included. */
const MOST_PALETTE = 5;
/** Colors offered when a drawing has few of its own. */
const FALLBACK_COLORS = ['#d97757', '#3f7fbf', '#e8b93e', '#4c9a6a'];

/**
 * The colors the tray offers for a drawing: its own fills, the ones that
 * cover more and are more colorful first, leaving out near-white, dull
 * near-black and ones close to a color already taken; a few stock colors
 * when it has fewer than three; then white and the ink as the style allows.
 */
export function drawingPalette(fills: ReadonlyArray<{ color: string; area: number }>, style: DrawingStrokeStyle, dark: boolean): string[] {
  const extras = style === 'paper' ? ['#ffffff'] : style === 'watercolor' || style === 'blueprint' || dark ? ['ink'] : ['#ffffff', 'ink'];
  const weight = new Map<string, number>();
  if (style !== 'blueprint') for (const { color, area } of fills) if (color.startsWith('#')) weight.set(color, (weight.get(color) ?? 0) + Math.sqrt(Math.max(0, area)));
  const score = (color: string): number => (weight.get(color) ?? 0) * (0.03 + hexToLch(color).chroma);
  const taken: string[] = [];
  const room = MOST_PALETTE - extras.length;
  for (const color of [...weight.keys()].sort((a, b) => score(b) - score(a))) {
    if (taken.length >= room) break;
    const { lightness, chroma } = hexToLch(color);
    const near = (other: string): boolean => {
      const [a, b] = [place(color), place(other)];
      return Math.hypot(a[0] - b[0], (a[1] - b[1]) / CHROMA_WEIGHT, (a[2] - b[2]) / CHROMA_WEIGHT) < 0.12;
    };
    if (lightness > 0.93 || (lightness < 0.25 && chroma < 0.04) || taken.some(near)) continue;
    taken.push(color);
  }
  for (const color of FALLBACK_COLORS) if (taken.length < 3 && !taken.includes(color)) taken.push(color);
  return [...taken, ...extras];
}

/** The color a tool starts with on a drawing: the ink for a pen line or a blueprint when the palette has it, else the first color. */
export function startingColor(tool: DrawingStrokeTool, style: DrawingStrokeStyle, palette: readonly string[]): string {
  if ((tool === 'line' || style === 'blueprint') && palette.includes('ink')) return 'ink';
  return palette[0] ?? 'ink';
}

/** Where on a drawing something is, from a box in its frame: a third of each side, or across it. */
type Where = 'topLeft' | 'top' | 'topRight' | 'left' | 'middle' | 'right' | 'bottomLeft' | 'bottom' | 'bottomRight';
const WHERE_WORDS: Readonly<Record<Where, string>> = {
  topLeft: uiText('At the top left.'),
  top: uiText('At the top.'),
  topRight: uiText('At the top right.'),
  left: uiText('On the left.'),
  middle: uiText('In the middle.'),
  right: uiText('On the right.'),
  bottomLeft: uiText('At the bottom left.'),
  bottom: uiText('At the bottom.'),
  bottomRight: uiText('At the bottom right.'),
};
const GRID: readonly (readonly Where[])[] = [
  ['topLeft', 'top', 'topRight'],
  ['left', 'middle', 'right'],
  ['bottomLeft', 'bottom', 'bottomRight'],
];

type Box = readonly [number, number, number, number];

function placedBox(box: Box, [a, b, c, d, e, f]: SvgMatrix): Box {
  const corners = [
    [box[0], box[1]],
    [box[2], box[1]],
    [box[0], box[3]],
    [box[2], box[3]],
  ].map(([x, y]) => [x! * a + y! * c + e, x! * b + y! * d + f] as const);
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** The part of `box` inside `frame` (empty when its far side comes before its near one). */
function clippedBox(box: Box, frame: Box): Box {
  const near = [0, 1].map((index) => Math.max(box[index]!, frame[index]!));
  const far = [2, 3].map((index) => Math.min(box[index]!, frame[index]!));
  return [near[0]!, near[1]!, far[0]!, far[1]!];
}

/** The words for where `box` lies in `frame` (both viewBox units) on a drawing turned by `turn` degrees. */
export function whereOnDrawing(box: Box, frame: Box, turn: number): string {
  const [cos, sin] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
  const rotation: SvgMatrix = [cos, sin, -sin, cos, 0, 0];
  const [b, f] = [placedBox(box, rotation), placedBox(frame, rotation)];
  const [w, h] = [f[2] - f[0], f[3] - f[1]];
  if (w <= 0 || h <= 0 || (b[2] - b[0]) / w > 2 / 3 || (b[3] - b[1]) / h > 2 / 3) return uiText('Across the drawing.');
  const third = (share: number): number => (share < 1 / 3 ? 0 : share < 2 / 3 ? 1 : 2);
  return WHERE_WORDS[GRID[third(((b[1] + b[3]) / 2 - f[1]) / h)]![third(((b[0] + b[2]) / 2 - f[0]) / w)]!];
}

/**
 * What a screen reader hears about a drawing's edits: how many strokes it
 * shows, where they are (or on which layer, when all are on one), and
 * whether parts are rubbed out. `frame` is the part of the drawing the
 * item shows; `layerName` names a layer id, `undefined` for one it no
 * longer has.
 */
export function editsDescription(brushed: Readonly<Record<string, DrawingStroke>>, frame: Box, turn: number, layerName: (id: string) => string | undefined, seats?: ReadonlyMap<string, LayerSeat>): string {
  const seen = Object.values(brushed).flatMap((stroke) => {
    if (seats !== undefined && !strokeSeated(stroke, seats)) return [];
    const extent = replaySampleExtent(stroke.points);
    if (extent === undefined || (stroke.layer !== undefined && layerName(stroke.layer) === undefined)) return [];
    const place = stroke.layer === undefined ? undefined : seats?.get(stroke.layer)?.place;
    const box = clippedBox(place === undefined ? extent : placedBox(extent, place), frame);
    return box[0] <= box[2] && box[1] <= box[3] ? [{ stroke, box }] : [];
  });
  const drawn = seen.filter(({ stroke }) => stroke.tool !== 'away');
  const parts: string[] = [];
  if (drawn.length > 0) {
    parts.push(drawn.length === 1 ? uiText('Edits: 1 stroke.') : uiFormat`Edits: ${drawn.length} strokes.`);
    const layers = new Set(drawn.map(({ stroke }) => stroke.layer));
    const only = layers.size === 1 ? [...layers][0] : undefined;
    const name = only === undefined ? undefined : layerName(only);
    if (name !== undefined) parts.push(uiFormat`On ${name}.`);
    else {
      const union = drawn.slice(1).reduce<Box>((all, { box }) => joinedBox(all, box), drawn[0]!.box);
      parts.push(whereOnDrawing(union, frame, turn));
    }
  }
  const erases = seen.some(({ stroke }) => stroke.tool === 'away' && (stroke.spares !== true || drawn.some((each) => each.stroke.layer === stroke.layer)));
  if (erases) parts.push(PAINT_MESSAGES.partsErased);
  return parts.join(' ');
}

/** The size names said when stepping a tool's size. */
export const PAINT_SIZE_NAMES = [uiText('Thin'), uiText('Medium'), uiText('Thick')] as const;

/** Whether a drawing's edits show now, and how: `all`, only what the eraser took (`cuts`), or not at all. */
export function editsShown(element: { readonly brushed?: Readonly<Record<string, DrawingStroke>> | undefined; readonly brushedOff?: true | undefined }, paused: boolean, engine: boolean, capture: boolean): 'all' | 'cuts' | 'none' {
  if (paused || element.brushedOff === true || element.brushed === undefined || Object.keys(element.brushed).length === 0) return 'none';
  if (capture) return 'cuts';
  return engine ? 'all' : 'none';
}

/** The eraser strokes that take the picture away, in the order they were made. */
export function pictureCutStrokes(brushed: Readonly<Record<string, DrawingStroke>> | undefined): DrawingStroke[] {
  return Object.entries(brushed ?? {})
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([, stroke]) => stroke)
    .filter((stroke) => stroke.tool === 'away' && stroke.spares !== true);
}

/**
 * Part of the picture revealed through a cut: show `src` inside the
 * eraser paths in `reveal`, except for the paths in `remove`.
 */
export interface LayerUnder {
  readonly layer: string;
  readonly src: string;
  readonly reveal: readonly DrawingStroke[];
  readonly remove: readonly DrawingStroke[];
}

/** A layer of a drawing as its edits are laid on it: where it stands (its own transform) and its place among the layers. */
export interface LayerSeat {
  readonly n: number;
  readonly place: SvgMatrix;
}

const seatsBySrc = new Map<string, ReadonlyMap<string, LayerSeat>>();
const NO_SEATS: ReadonlyMap<string, LayerSeat> = new Map();

/** The shown layers of a drawing by id (a hidden layer's edits do not show, nor those of a layer that is gone). */
export function drawingLayerSeats(src: string): ReadonlyMap<string, LayerSeat> {
  if (!src) return NO_SEATS;
  const known = seatsBySrc.get(src);
  if (known !== undefined) return known;
  const svg = decodeSvgDataUrl(src);
  const layers = svg === undefined ? undefined : drawingLayersOf(svg);
  const seats = new Map<string, LayerSeat>();
  if (svg !== undefined) for (const layer of layers ?? []) if (!layer.hidden) seats.set(layer.id, { n: layer.n, place: drawingLayerMatrix(svg, layer) ?? IDENTITY_MATRIX });
  const found = seats.size === 0 ? NO_SEATS : seats;
  if (seatsBySrc.size > 64) seatsBySrc.clear();
  seatsBySrc.set(src, found);
  return found;
}

/** Whether a stroke shows on the drawing: drawn on the whole of it, or on a layer that is shown. */
export function strokeSeated(stroke: DrawingStroke, seats: ReadonlyMap<string, LayerSeat>): boolean {
  return stroke.layer === undefined || seats.has(stroke.layer);
}

/** A drawing point (viewBox units) in a layer's own units, where strokes on that layer are kept. */
export function pointOnLayer(point: readonly [number, number], place: SvgMatrix): [number, number] {
  const [a, b, c, d, e, f] = place;
  const det = a * d - b * c;
  if (det === 0) return [point[0], point[1]];
  const [x, y] = [point[0] - e, point[1] - f];
  return [(d * x - c * y) / det, (a * y - b * x) / det];
}

/** A stroke laid on a layer standing at `place`: kept in the layer's units, its width and zoom made to look on screen as drawn. */
export function strokeOnLayer<T extends { readonly unit: number; readonly zoom: number }>(stroke: T, place: SvgMatrix): T {
  const grows = Math.sqrt(Math.abs(place[0] * place[3] - place[1] * place[2]));
  if (!(grows > 0) || grows === 1) return stroke;
  return { ...stroke, unit: Math.max(0.001, Math.round((stroke.unit / grows) * 1000) / 1000), zoom: Math.max(0.02, Math.min(64, Math.round(stroke.zoom * grows * 1000) / 1000)) };
}

/** How far a point lies from a line through flat `x, y` points. */
function reachToLine(points: readonly number[], x: number, y: number): number {
  let nearest = Infinity;
  for (let index = 0; index + 1 < points.length; index += 2) {
    const [ax, ay] = [points[index]!, points[index + 1]!];
    const [bx, by] = index + 3 < points.length ? [points[index + 2]!, points[index + 3]!] : [ax, ay];
    const [dx, dy] = [bx - ax, by - ay];
    const along = dx === 0 && dy === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    nearest = Math.min(nearest, Math.hypot(x - (ax + along * dx), y - (ay + along * dy)));
  }
  return nearest;
}

const sizes = new Map<string, readonly [number, number] | null>();

/** The viewBox size of a drawing (`0 0 W H`), cached by source. */
export function drawingSize(src: string): readonly [number, number] | undefined {
  let size = sizes.get(src);
  if (size === undefined) {
    const svg = decodeSvgDataUrl(src);
    const root = svg === undefined ? undefined : parseSvgTree(svg);
    size = root === undefined || typeof root === 'string' ? null : (drawingViewBox(root) ?? null);
    if (sizes.size > 200) sizes.clear();
    sizes.set(src, size);
  }
  return size ?? undefined;
}

/** A stroke's samples as flat `x, y` points (viewBox units). */
const pointsCache = new WeakMap<DrawingStroke, number[]>();
export function drawingStrokePoints(stroke: DrawingStroke): number[] {
  let points = pointsCache.get(stroke);
  if (points === undefined) {
    points = (decodeReplaySamples(stroke.points) ?? []).flatMap((sample) => [sample[0] ?? 0, sample[1] ?? 0]);
    if (points.length === 2) points.push(points[0]! + 0.01, points[1]! + 0.01);
    pointsCache.set(stroke, points);
  }
  return points;
}

function strokeAt(stroke: DrawingStroke, seats: ReadonlyMap<string, LayerSeat>, point: readonly [number, number]): boolean {
  if (!strokeSeated(stroke, seats)) return false;
  const seat = stroke.layer === undefined ? undefined : seats.get(stroke.layer);
  const [x, y] = seat === undefined ? point : pointOnLayer(point, seat.place);
  const points = drawingStrokePoints(stroke);
  return reachToLine(points, x, y) <= drawingStrokeWidth(stroke.style, stroke.tool, stroke.size, stroke.unit) / 2;
}

/** Hit-test the same groups as the renderer. An eraser over a stroke hides it from the next press. */
export function paintUnder(brushed: ImageElement['brushed'], seats: ReadonlyMap<string, LayerSeat>, point: readonly [number, number], onlyLayer?: string): string | null | undefined {
  const entries = Object.entries(brushed ?? {}).sort(([a], [b]) => (a < b ? -1 : 1));
  for (const group of strokeGroups(entries, seats).reverse()) {
    if (onlyLayer !== undefined && group.layer !== onlyLayer) continue;
    const hit = group.entries.findLast(([, stroke]) => strokeAt(stroke, seats, point));
    if (hit !== undefined && hit[1].tool !== 'away') return group.layer ?? null;
  }
  return undefined;
}

/** A cut in the picture lets presses reach the layer beneath it. */
export function pictureCutAt(brushed: ImageElement['brushed'], seats: ReadonlyMap<string, LayerSeat>, point: readonly [number, number], layer: string | undefined): boolean {
  return Object.values(brushed ?? {}).some((stroke) => stroke.tool === 'away' && !stroke.spares && (stroke.layer === undefined || stroke.layer === layer) && strokeAt(stroke, seats, point));
}

type EditedDrawing = Pick<ImageElement, 'src' | 'brushed'>;

const shapeBounds = new WeakMap<FillShape, Box>();

function fillBounds(shape: FillShape): Box {
  const known = shapeBounds.get(shape);
  if (known !== undefined) return known;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const points of shape.contours) {
    for (let i = 0; i < points.length; i += 2) {
      left = Math.min(left, points[i]!);
      right = Math.max(right, points[i]!);
      top = Math.min(top, points[i + 1]!);
      bottom = Math.max(bottom, points[i + 1]!);
    }
  }
  const bounds: Box = [left, top, right, bottom];
  shapeBounds.set(shape, bounds);
  return bounds;
}

/** Exact pointer hit, also used to check which shape a keyboard pick would reach. */
export function colorShapeAt(element: EditedDrawing, shapes: readonly FillShape[], point: readonly [number, number], start = 0): FillShape | undefined {
  const [x, y] = point;
  const seats = drawingLayerSeats(element.src);
  for (let i = shapes.length - 1; i >= start; i--) {
    const shape = shapes[i]!;
    const [left, top, right, bottom] = fillBounds(shape);
    if (x < left || x > right || y < top || y > bottom) continue;
    if (fillShapeAt([shape], x, y) !== undefined && !pictureCutAt(element.brushed, seats, point, shape.layer?.id)) return shape;
  }
  return undefined;
}

const probeOffsets: [number, number][] = [];
for (let y = -3; y <= 3; y++) for (let x = -3; x <= 3; x++) probeOffsets.push([x, y]);
probeOffsets.sort(([x, y], [a, b]) => x * x + y * y - a * a - b * b);

/** Probe the front shapes first, keeping the drawing order for navigation. Narrow remnants can still be hit directly. */
export function visibleColorShapes(
  element: Pick<ImageElement, 'src' | 'brushed' | 'w' | 'h' | 'crop'>,
  size: readonly [number, number],
  shapes: readonly FillShape[],
  now: () => number = () => performance.now(),
): FillShape[] {
  const deadline = now() + 100;
  const place = drawingPlacement(element.w, element.h, size, element.crop);
  const result: FillShape[] = [];
  for (let i = shapes.length - 1; i >= 0; i--) {
    const shape = shapes[i]!;
    const [left, top, right, bottom] = fillBounds(shape);
    const dx = (right - left) / 7;
    const dy = (bottom - top) / 7;
    for (const [u, v] of probeOffsets) {
      if (now() >= deadline) return result.reverse();
      const x = left + (u + 3.5) * dx;
      const y = top + (v + 3.5) * dy;
      const px = place.x + x * place.scale;
      const py = place.y + y * place.scale;
      if (px < 0 || py < 0 || px > element.w || py > element.h) continue;
      if (colorShapeAt(element, shapes, [x, y], i) !== shape) continue;
      result.push(shape);
      break;
    }
  }
  return result.reverse();
}

/** The uppermost layer still visible at a drawing point, including outlines without a fill. */
export function layerIdAt(element: EditedDrawing, at: readonly [number, number]): string | undefined {
  const svg = decodeSvgDataUrl(element.src);
  const shapes = svg === undefined ? undefined : drawingLayerShapesOf(svg);
  const layers = svg === undefined ? undefined : drawingLayersOf(svg);
  if (shapes === undefined || layers === undefined) return undefined;
  const seats = drawingLayerSeats(element.src);
  for (const hit of drawingLayerHits(shapes, at[0], at[1], 0)) {
    const layer = layers[hit.n];
    if (layer !== undefined && !layer.hidden && !pictureCutAt(element.brushed, seats, at, layer.id)) return layer.id;
  }
  return undefined;
}

export interface EraserAim {
  /** A layer targeted from the whole drawing. */
  layer: string | undefined;
  /** A press on fresh paint rubs out just that paint, leaving the picture intact. */
  spares: boolean;
}

export function eraserAimAt(element: EditedDrawing, seats: ReadonlyMap<string, LayerSeat>, at: readonly [number, number], onlyLayer?: string): EraserAim | undefined {
  const painted = paintUnder(element.brushed, seats, at, onlyLayer);
  if (onlyLayer !== undefined || seats.size === 0 || painted === null) return { layer: undefined, spares: painted !== undefined };
  const layer = painted ?? layerIdAt(element, at);
  return layer === undefined ? undefined : { layer, spares: painted !== undefined };
}

/** A drawing with only the layers above layer `n` showing (what covers edits on that layer), or `undefined` when nothing is above it. */
export function layersAbove(src: string, n: number): string | undefined {
  const svg = decodeSvgDataUrl(src);
  const layers = svg === undefined ? undefined : drawingLayersOf(svg);
  if (svg === undefined || layers === undefined || !layers.some((layer) => layer.n > n && !layer.hidden)) return undefined;
  let out = svg;
  for (const layer of layers) {
    if (layer.n > n || layer.hidden) continue;
    const next = setDrawingLayerHidden(out, layer, true);
    if (isLayerEditRefusal(next)) return undefined;
    out = next;
  }
  return svgToBase64DataUrl(out);
}

/** The layers above each layer that has strokes on it (what covers those strokes), by layer id. */
export function layerCovers(element: { readonly src: string; readonly brushed?: Readonly<Record<string, DrawingStroke>> | undefined }): { layer: string; src: string }[] {
  const seats = drawingLayerSeats(element.src);
  const layers = new Set(Object.values(element.brushed ?? {}).flatMap((stroke) => (stroke.tool !== 'away' && stroke.layer !== undefined ? [stroke.layer] : [])));
  return [...layers].flatMap((layer) => {
    const seat = seats.get(layer);
    const src = seat === undefined ? undefined : layersAbove(element.src, seat.n);
    return src === undefined ? [] : [{ layer, src }];
  });
}

/** The key the layers covering a layer's edits are loaded by for a picture of the board. */
export function layerCoverKey(id: string, layer: string): string {
  return `${id}\n^${layer}`;
}

/** Strokes laid together: those on the whole drawing, or on one layer (where the layer stands, under the layers above it). */
export interface StrokeGroup {
  layer: string | undefined;
  seat: LayerSeat | undefined;
  entries: (readonly [string, DrawingStroke])[];
}

/** The strokes of a drawing by where they are laid, back to front: each shown layer's in layer order, then those on the whole drawing. An eraser stroke on the whole drawing rubs out every group. */
export function strokeGroups(entries: readonly (readonly [string, DrawingStroke])[], seats: ReadonlyMap<string, LayerSeat>): StrokeGroup[] {
  const groups = new Map<string | undefined, StrokeGroup>();
  for (const entry of entries) {
    const layer = entry[1].layer;
    if (layer === undefined || groups.has(layer)) continue;
    const seat = seats.get(layer);
    if (seat !== undefined) groups.set(layer, { layer, seat, entries: [] });
  }
  const whole: StrokeGroup = { layer: undefined, seat: undefined, entries: [] };
  for (const entry of entries) {
    const stroke = entry[1];
    if (stroke.layer !== undefined) groups.get(stroke.layer)?.entries.push(entry);
    else {
      whole.entries.push(entry);
      if (stroke.tool === 'away' && !stroke.spares) for (const group of groups.values()) group.entries.push(entry);
    }
  }
  return [...[...groups.values()].sort((a, b) => (a.seat?.n ?? 0) - (b.seat?.n ?? 0)), whole].filter((group) => group.entries.some(([, stroke]) => stroke.tool !== 'away'));
}

/** Watercolor washes tint the paper. Opaque marks, including white crayon, sit above the wash. */
export function drawingPaintPasses(entries: readonly (readonly [string, DrawingStroke])[], seats: ReadonlyMap<string, LayerSeat>) {
  return strokeGroups(entries, seats).flatMap(group => {
    const tinted = (stroke: DrawingStroke) => stroke.style === 'watercolor' && stroke.tool !== 'pencil';
    return ([true, false] as const).flatMap(multiply => {
      const strokes = group.entries.filter(([, stroke]) => stroke.tool === 'away' || tinted(stroke) === multiply);
      return strokes.some(([, stroke]) => stroke.tool !== 'away') ? [{ ...group, entries: strokes, multiply }] : [];
    });
  });
}

/** The picture inside layer cuts, back to front. */
export function layerUnders(element: EditedDrawing): LayerUnder[] {
  const seats = drawingLayerSeats(element.src);
  const cuts = pictureCutStrokes(element.brushed).filter((stroke) => strokeSeated(stroke, seats));
  const reveal = cuts.filter((stroke) => stroke.layer !== undefined);
  if (reveal.length === 0) return [];
  const svg = decodeSvgDataUrl(element.src);
  const layers = svg === undefined ? undefined : drawingLayersOf(svg);
  if (svg === undefined || layers === undefined) return [];
  const through = cuts.filter((stroke) => stroke.layer === undefined);
  const rubbed = new Set(reveal.map((stroke) => stroke.layer));
  if (rubbed.size === 1) {
    const layer = layers.find((each) => rubbed.has(each.id));
    if (layer === undefined) return [];
    const without = setDrawingLayerHidden(svg, layer, true);
    return isLayerEditRefusal(without) ? [] : [{ layer: layer.id, src: svgToBase64DataUrl(without), reveal, remove: through }];
  }

  // A picture with one layer missing would put another erased layer back
  // at an intersection. Split only at layers with cuts, keeping uncut
  // neighbors together. Each cut adds at most two pictures.
  const root = parseSvgTree(svg);
  if (typeof root === 'string') return [];
  const defs = root.children.filter((child) => child.localName === 'defs').map(serializeXml).join('');
  const prefix = svg.slice(0, drawingBodyStart(svg)) + defs;
  const pieces: LayerUnder[] = [];
  const append = (body: string, remove: readonly DrawingStroke[]): void => {
    if (body.length === 0) return;
    const src = svgToBase64DataUrl(prefix + body + '</svg>');
    pieces.push({ layer: `~${pieces.length}`, src, reveal, remove });
  };
  let uncut = '';
  for (const child of root.children) {
    if (child.localName === 'defs') continue;
    const id = child.localName === 'g' ? child.getAttribute('id') : null;
    if (id === null || !rubbed.has(id)) {
      uncut += serializeXml(child);
      continue;
    }
    append(uncut, through);
    uncut = '';
    append(serializeXml(child), cuts.filter((stroke) => stroke.layer === undefined || stroke.layer === id));
  }
  append(uncut, through);
  return pieces;
}

/** The key a layer's under picture is loaded by for a picture of the board. */
export function layerUnderKey(id: string, layer: string): string {
  return `${id}\n${layer}`;
}
