/**
 * Edits on an SVG drawing: strokes drawn over it (`brushed`), shapes given
 * another fill (`recolored`) and whether both are hidden (`brushedOff`).
 *
 * Strokes are kept by key, twelve base-36 characters that sort in the
 * order they were made (nine for the time, three at random), so the last
 * key is the newest stroke. A board takes a little more than the page
 * makes ({@link DRAWING_EDIT_LIMITS} written, fifteen percent more read),
 * so what one page wrote near the limits reads back whole.
 *
 * A drawing in a painted style takes edits; a plain one only once it has
 * some, in the style of its newest stroke.
 */

import { replaySampleExtent } from './stroke-replay.ts';
import {
  DRAWING_STROKE_STYLES,
  DRAWING_STROKE_TOOLS,
  HEX_COLOR_PATTERN,
  isElementLocked,
  isWetDrawingStyle,
  type DrawingStroke,
  type DrawingStrokeStyle,
  type DrawingStrokeTool,
  type ImageElement,
} from './schema.ts';

/** What the page writes at most: strokes on one drawing, samples in one stroke, and the strokes' size in characters. */
export const DRAWING_EDIT_LIMITS = { strokes: 300, samples: 2000, chars: 80_000 } as const;
/** How much more than the page writes a board reads. */
const READ_ROOM = 1.15;
/** Most shapes the page gives another fill on one drawing. */
export const MAX_RECOLORED_SHAPES = 60;
/** Most refilled shapes a board reads. */
const READ_RECOLORED_SHAPES = 70;
/** Most entries in a drawing's summary of its edits. */
export const MAX_EDIT_SUMMARIES = 12;
/** Longest layer id a stroke keeps. */
export const MAX_STROKE_LAYER_CHARS = 80;
/** Characters a stroke counts for besides its samples and layer. */
const STROKE_BASE_CHARS = 190;
/** Largest time the nine time characters of a key hold. */
const LAST_KEY_TIME = 36 ** 9 - 1;

const BASE36 = '0123456789abcdefghijklmnopqrstuvwxyz';
const DIGITS = BASE36.slice(0, 10);
const HEX_DIGITS = BASE36.slice(0, 16);

/** Whether every character of `text` is one of `allowed`, and there are `fewest` to `most` of them. */
function madeOf(text: string, allowed: string, fewest: number, most: number): boolean {
  return text.length >= fewest && text.length <= most && [...text].every((char) => allowed.includes(char));
}

/** Whether `text` is a stroke's key: twelve base-36 characters. */
export function isDrawingStrokeKey(text: string): boolean {
  return madeOf(text, BASE36, 12, 12);
}

/** Up to eight sample numbers, comma separated. */
function isBehindList(text: string): boolean {
  const parts = text.split(',');
  return parts.length <= 8 && parts.every((part) => madeOf(part, DIGITS, 1, 10));
}

/** A sample number and a count up to 99. */
function isJoinPair(text: string): boolean {
  const [at, count, ...rest] = text.split(',');
  return rest.length === 0 && at !== undefined && count !== undefined && madeOf(at, DIGITS, 1, 10) && madeOf(count, DIGITS, 1, 2);
}

/** Whether `text` is a shape key: the layer's hash (none outside layers), the shape's hash, which of the like shapes it is and how many there are. */
export function isRefillKey(text: string): boolean {
  const [layer, shape, nth, of, ...rest] = text.split('_');
  return rest.length === 0 && layer !== undefined && shape !== undefined && nth !== undefined && of !== undefined && madeOf(layer, BASE36, 0, 7) && madeOf(shape, BASE36, 1, 7) && madeOf(nth, DIGITS, 1, 3) && madeOf(of, DIGITS, 1, 3);
}

/** A fill as it may be written before a refill: a short hex color, a color name or an `rgb()`. */
function isWrittenFill(text: string): boolean {
  const lower = text.toLowerCase();
  if (lower.startsWith('#')) return madeOf(lower.slice(1), HEX_DIGITS, 3, 8);
  if (lower.startsWith('rgb(') && lower.endsWith(')')) return madeOf(lower.slice(4, -1), `${DIGITS} ,`, 5, 20);
  return madeOf(lower, BASE36.slice(10), 1, 20);
}

function within(value: unknown, low: number, high: number): value is number {
  return typeof value === 'number' && value >= low && value <= high;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** What a stroke counts for against {@link DRAWING_EDIT_LIMITS}`.chars`. */
export function drawingStrokeChars(stroke: Pick<DrawingStroke, 'points' | 'behind' | 'layer'>): number {
  return stroke.points.length + (stroke.behind?.length ?? 0) + 3 * (stroke.layer?.length ?? 0) + STROKE_BASE_CHARS;
}

/** A stroke as a board keeps it, or `undefined` when a part it needs is missing or out of range; optional parts that are not well formed are left out. */
export function normalizeDrawingStroke(input: unknown): DrawingStroke | undefined {
  if (!isPlainObject(input)) return undefined;
  const tool = DRAWING_STROKE_TOOLS.find((each) => each === input.tool);
  const style = DRAWING_STROKE_STYLES.find((each) => each === input.style);
  const { size, unit, zoom, seed, color, points } = input;
  if (tool === undefined || style === undefined || (size !== 0 && size !== 1 && size !== 2)) return undefined;
  if (!within(unit, 0.001, 400) || !within(zoom, 0.02, 64) || !within(seed, 0, 2 ** 31) || !Number.isInteger(seed)) return undefined;
  if (typeof color !== 'string' || (color !== 'ink' && !HEX_COLOR_PATTERN.test(color))) return undefined;
  if (typeof points !== 'string' || points.length > DRAWING_EDIT_LIMITS.chars || replaySampleExtent(points) === undefined) return undefined;
  const { behind, joins, layer } = input;
  return {
    tool,
    style,
    size,
    color,
    unit,
    zoom,
    seed,
    points,
    ...(input.pen === true ? { pen: true as const } : {}),
    ...(input.spares === true ? { spares: true as const } : {}),
    ...(typeof behind === 'string' && isBehindList(behind) ? { behind } : {}),
    ...(typeof joins === 'string' && isJoinPair(joins) ? { joins } : {}),
    ...(typeof layer === 'string' && layer !== '' && layer.length <= MAX_STROKE_LAYER_CHARS ? { layer } : {}),
  };
}

/** A drawing's strokes as a board keeps them: well-formed keys and strokes, oldest first, as many as the read limits take. */
export function normalizeDrawingStrokes(input: unknown): Record<string, DrawingStroke> | undefined {
  if (!isPlainObject(input)) return undefined;
  const kept: Array<[string, DrawingStroke]> = [];
  for (const key of Object.keys(input).filter(isDrawingStrokeKey).sort()) {
    const stroke = normalizeDrawingStroke(input[key]);
    if (stroke !== undefined) kept.push([key, stroke]);
  }
  let chars = 0;
  const budget = DRAWING_EDIT_LIMITS.chars * READ_ROOM;
  return Object.fromEntries(kept.slice(0, Math.floor(DRAWING_EDIT_LIMITS.strokes * READ_ROOM)).filter(([, stroke]) => (chars += drawingStrokeChars(stroke)) <= budget));
}

/** A drawing's refilled shapes as a board keeps them: well-formed keys and values, sorted by key, as many as a board reads. */
export function normalizeRecolored(input: unknown): Record<string, string> | undefined {
  if (!isPlainObject(input)) return undefined;
  const kept = Object.entries(input).filter((entry): entry is [string, string] => isRefillKey(entry[0]) && typeof entry[1] === 'string' && isRefillRecord(entry[1]));
  return Object.fromEntries(kept.sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, READ_RECOLORED_SHAPES));
}

/** Whether a refill record reads back: a fill written before (or none), then `#rrggbb` or `currentColor`. */
export function isRefillRecord(value: string): boolean {
  const { before, now } = refillParts(value);
  return value.includes(' ') && (before === '' || isWrittenFill(before)) && (now.toLowerCase() === 'currentcolor' || HEX_COLOR_PATTERN.test(now));
}

/** A refill's two fills: as written before (`''` for none) and now. */
export function refillParts(value: string): { before: string; now: string } {
  const split = value.lastIndexOf(' ');
  return { before: value.slice(0, split), now: value.slice(split + 1) };
}

/** Whether a drawing's strokes plus `more` stay within what the page writes. */
export function drawingStrokesFit(brushed: Readonly<Record<string, Pick<DrawingStroke, 'points' | 'behind' | 'layer'>>> | undefined, ...more: readonly Pick<DrawingStroke, 'points' | 'behind' | 'layer'>[]): boolean {
  const all = [...Object.values(brushed ?? {}), ...more];
  return all.length <= DRAWING_EDIT_LIMITS.strokes && all.reduce((total, stroke) => total + drawingStrokeChars(stroke), 0) <= DRAWING_EDIT_LIMITS.chars;
}

/** The key of a new stroke: the time now, or just after the newest key when that is later, then three random characters. */
export function nextDrawingStrokeKey(brushed: Readonly<Record<string, unknown>> | undefined, now: number = Date.now(), random: () => number = Math.random): string {
  const newest = Object.keys(brushed ?? {}).sort().at(-1);
  const after = newest === undefined ? 0 : parseInt(newest.slice(0, 9), 36) + 1;
  const time = Math.min(LAST_KEY_TIME, Math.max(Math.floor(now), after));
  return time.toString(36).padStart(9, '0') + Math.floor(random() * 36 ** 3).toString(36).padStart(3, '0');
}

/** The key next to a stroke's, for the stroke made with it (rubbing out a layer under it): its last character changed. */
export function pairedDrawingStrokeKey(key: string): string {
  return key.slice(0, -1) + (key.endsWith('z') ? 'y' : 'z');
}

/** The style a drawing's edits are drawn in: the drawing's own when it is painted, else its newest stroke's. */
export function editedDrawingStyle(image: Pick<ImageElement, 'brushed'>, look: string | undefined): DrawingStrokeStyle | undefined {
  const own = DRAWING_STROKE_STYLES.find((style) => style === look);
  if (own !== undefined) return own;
  const brushed = image.brushed ?? {};
  const newest = Object.keys(brushed).sort().at(-1);
  return newest === undefined ? undefined : brushed[newest]?.style;
}

/**
 * The style a drawing is edited in, or `undefined` when it cannot be: a
 * screen sketch, a locked item, or while pictures are paused after an
 * interrupted load.
 */
export function drawingEditStyle(image: ImageElement | undefined, look: string | undefined, paused: boolean): DrawingStrokeStyle | undefined {
  if (image === undefined || image.sketch !== undefined || isElementLocked(image) || paused) return undefined;
  return editedDrawingStyle(image, look);
}

/** The stroke medium. On a painted drawing the pen uses that medium's fine tip. */
export function drawingStrokePen(style: DrawingStrokeStyle, tool: DrawingStrokeTool): 'pen' | 'pencil' | 'marker' | 'watercolor' | 'eraser' {
  if (tool === 'line' && !isWetDrawingStyle(style)) return 'pen';
  if (tool === 'pencil') return 'pencil';
  if (tool === 'away') return 'eraser';
  return style === 'watercolor' ? 'watercolor' : 'marker';
}

/**
 * Width of each tool at its three size steps, in units of the drawing's
 * longer side over 800: what most styles use, then where a style differs.
 */
type SizeSteps = readonly [number, number, number];

/** Rows of `[tool, thin, medium, thick]`: first what most styles use, then each style's own. */
const USUAL_WIDTH_ROWS: readonly (readonly [DrawingStrokeTool, ...SizeSteps])[] = [
  ['away', 24, 44, 80],
  ['fill', 28, 46, 76],
  ['pencil', 8, 13, 22],
  ['line', 5, 9, 15],
];
const STYLE_WIDTH_ROWS: readonly (readonly [DrawingStrokeStyle, DrawingStrokeTool, ...SizeSteps])[] = [
  ['blueprint', 'pencil', 1.8, 3, 5],
  ['blueprint', 'line', 2.4, 4, 7],
  ['paper', 'fill', 40, 68, 110],
  ['paper', 'line', 12, 20, 34],
  ['comic', 'pencil', 26, 44, 72],
  ['draft', 'line', 4, 7, 12],
  ['watercolor', 'fill', 34, 58, 96],
];

function widthSteps(style: DrawingStrokeStyle, tool: DrawingStrokeTool): SizeSteps {
  const own = tool === 'away' ? undefined : STYLE_WIDTH_ROWS.find((row) => row[0] === style && row[1] === tool);
  if (own !== undefined) return [own[2], own[3], own[4]];
  const usual = USUAL_WIDTH_ROWS.find((row) => row[0] === tool) ?? USUAL_WIDTH_ROWS[0]!;
  return [usual[1], usual[2], usual[3]];
}

/** A stroke's width in viewBox units. */
export function drawingStrokeWidth(style: DrawingStrokeStyle, tool: DrawingStrokeTool, size: 0 | 1 | 2, unit: number): number {
  const steps = widthSteps(style, tool);
  return Math.max(0.1, Math.min(500, Math.round(steps[size] * unit * 100) / 100));
}

/** The unit of a drawing whose viewBox is `w × h`: its longer side over 800. */
export function drawingStrokeUnit(size: readonly [number, number]): number {
  return Math.max(size[0], size[1]) / 800;
}

/** One entry of a drawing's summary of its edits: what was done, on which layer, and around where (viewBox units). */
export interface DrawingEditSummary {
  did: 'drew' | 'erased';
  layer?: string;
  box: [number, number, number, number];
}

/** How far past its samples each size step reaches in the summary, in units. */
const SUMMARY_REACH = [12, 22, 40] as const;

/** The box around two boxes. */
export function joinedBox(a: readonly number[], b: readonly number[]): [number, number, number, number] {
  const lows = [0, 1].map((index) => Math.min(a[index] ?? 0, b[index] ?? 0));
  const highs = [2, 3].map((index) => Math.max(a[index] ?? 0, b[index] ?? 0));
  return [lows[0]!, lows[1]!, highs[0]!, highs[1]!];
}

function boxesMeet(a: readonly number[], b: readonly number[]): boolean {
  return (a[0] ?? 0) <= (b[2] ?? 0) && (b[0] ?? 0) <= (a[2] ?? 0) && (a[1] ?? 0) <= (b[3] ?? 0) && (b[1] ?? 0) <= (a[3] ?? 0);
}

function gathered(entries: readonly DrawingEditSummary[], join: (a: DrawingEditSummary['box'], b: DrawingEditSummary['box']) => boolean): DrawingEditSummary[] {
  const out: DrawingEditSummary[] = [];
  for (const entry of entries) {
    const at = out.findIndex((each) => each.did === entry.did && each.layer === entry.layer && join(each.box, entry.box));
    if (at < 0) {
      out.push(entry);
      continue;
    }
    out[at] = { ...entry, box: joinedBox(out[at]!.box, entry.box) };
  }
  return out;
}

/**
 * What the agent reads of a drawing's strokes: where it was drawn on and
 * rubbed out, per layer (`layerIds` are the drawing's). Strokes that rub
 * out only other strokes, and ones kept to a layer the drawing no longer
 * has, are left out. Strokes that meet are told together; more than
 * {@link MAX_EDIT_SUMMARIES} are told one per kind and layer.
 */
export function drawingEditSummaries(brushed: Readonly<Record<string, DrawingStroke>>, layerIds: readonly string[]): DrawingEditSummary[] {
  const entries = Object.values(brushed).flatMap((stroke): DrawingEditSummary[] => {
    const extent = replaySampleExtent(stroke.points);
    const onLayer = stroke.layer !== undefined && layerIds.includes(stroke.layer);
    if (extent === undefined || stroke.spares === true || (stroke.tool === 'away' && stroke.layer !== undefined && !onLayer)) return [];
    const reach = SUMMARY_REACH[stroke.size] * stroke.unit;
    const [left, top, right, bottom] = extent;
    const did = stroke.tool === 'away' ? 'erased' : 'drew';
    return [{ did, ...(onLayer ? { layer: stroke.layer } : {}), box: [Math.round(left - reach), Math.round(top - reach), Math.round(right + reach), Math.round(bottom + reach)] }];
  });
  const met = gathered(entries, boxesMeet);
  return (met.length > MAX_EDIT_SUMMARIES ? gathered(met, () => true) : met).slice(0, MAX_EDIT_SUMMARIES);
}

/** Whether a drawing carries edits that show: strokes or refills, not hidden. */
export function hasShownDrawingEdits(image: Pick<ImageElement, 'brushed' | 'recolored' | 'brushedOff'>): boolean {
  return image.brushedOff !== true && Object.keys({ ...image.brushed, ...image.recolored }).length > 0;
}
