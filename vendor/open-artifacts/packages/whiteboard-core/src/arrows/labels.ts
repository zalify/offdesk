/**
 * Arrow heads and labels: the points of arrow heads and circle caps, how a
 * label is measured and wrapped, and where it goes: on the line (with a
 * halo) when the line is long enough, else beside it, clear of the line,
 * the heads and the boxes the arrow joins.
 *
 * Word widths are injectable ({@link measureLabelWords}); the default
 * estimate needs no DOM.
 *
 * Heads, wrapping and placement run in WebAssembly
 * (`crates/open-artifacts-wb-geom/src/labels.rs`): words go in as their widths and
 * come back as ranges. Measuring, the elbow placement cache and the
 * board lookups stay here.
 */

import { wbGeom } from '@openartifactsai/wasm-wb-geom';
import { decodePoints, encodePoints } from '../geom-codec.ts';
import { arrowHeads, type ArrowElement, type ArrowHeadKind } from '../schema.ts';
import { drawArrowsInLines } from '../text/text-arrows.ts';
import { resolveArrowEndGeometry, type ArrowGeometry, type BoardIndex, type ElementLayoutBoxResolver } from './layout.ts';
import { partRouting } from './part-ends.ts';
import { arrowEndNeighbor, arrowLineMiddle, curvePoint } from './bow.ts';
import { pointToBoxDistance } from './end-snap.ts';
import type { RouteBox, RoutePoint } from './routing.ts';

/* -------------------------------------------------------------------------- */
/* Constants                                                                   */
/* -------------------------------------------------------------------------- */

/** Height of a one-line label. */
export const ARROW_LABEL_HEIGHT = 16;
/** Width of the halo behind an on-line label. */
export const ARROW_LABEL_HALO_WIDTH = 10;
/** Halo widths of the label's layered outline. */
export const ARROW_LABEL_HALO_WIDTHS: readonly number[] = [ARROW_LABEL_HALO_WIDTH, 7, 5];
/** Gap between an off-line label and the line. */
export const ARROW_LABEL_GAP = 6;
/** Room a label leaves at a plain end. */
export const ARROW_LABEL_END_MARGIN = 12;
/** Extra room a label leaves after a head. */
export const ARROW_LABEL_HEAD_MARGIN = 5;
/** Vertical padding of a label's hit box. */
export const ARROW_LABEL_PAD_Y = 3.5;
/** How an arrow without a weight is stroked. */
export const ARROW_STROKE = { width: 3, dash: [8, 8] as readonly number[], head: 10, wing: 0.6 } as const;
/** The thin line a weighted arrow's look is scaled from. */
export const THIN_ARROW_STROKE = { width: 1.5, dash: [6, 5] as readonly number[], head: 7, wing: 0.62 } as const;
/**
 * How a flowing arrow moves: its dashes travel one dash period (a dash and
 * a gap) every `seconds`, so every flowing line on a board repeats together.
 */
export const ARROW_FLOW = { period: ARROW_STROKE.dash.reduce((sum, length) => sum + length, 0), seconds: 0.5 } as const;

/**
 * The dash offset of a flowing line at `phase` (0 to 1) of one period. The
 * line is drawn from its `from` end, so a negative offset moves the dashes
 * towards `to`; `backward` moves them the other way.
 */
export function arrowFlowDashOffset(phase: number, backward = false): number {
  const offset = (((phase % 1) + 1) % 1) * ARROW_FLOW.period;
  return offset === 0 ? 0 : backward ? offset : -offset;
}

/** Half the stroke plus antialiasing. */
export const ARROW_LABEL_STROKE_CLEARANCE = 1.75;
/** Length of an arrow head. */
export const ARROW_HEAD_LENGTH = 11;
/** Half-width of an arrow head relative to its length. */
export const ARROW_HEAD_SPREAD = 0.55;
/** Radius of a circle cap. */
export const ARROW_CIRCLE_RADIUS = 5;
/** Line height of a wrapped label. */
export const ARROW_LABEL_LINE_HEIGHT = 18;
/** Most lines a wrapped label may have. */
export const ARROW_LABEL_MAX_LINES = 3;
/** Padding inside the gap a wrapped label sits in. */
export const ARROW_LABEL_GAP_PAD = 2;

/* -------------------------------------------------------------------------- */
/* Types                                                                       */
/* -------------------------------------------------------------------------- */

/** A board point. */
export interface LabelPoint {
  x: number;
  y: number;
}

/** A label's words and their widths. */
export interface LabelMeasure {
  words: string[];
  widths: number[];
  /** Width of a space. */
  space: number;
}

/** One wrapped line of a label. */
export interface LabelLine {
  text: string;
  w: number;
}

/** A placed label. */
export interface PlacedArrowLabel {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Drawn on the line (with a halo) rather than beside it. */
  onLine: boolean;
  lines: readonly string[];
}

/** A label's box (padded for hit testing). */
export interface ArrowLabelBox {
  x: number;
  y: number;
  w: number;
  h: number;
  onLine: boolean;
}

/** A straight piece of a route or cap. */
interface Segment {
  a: RoutePoint;
  b: RoutePoint;
}

/* -------------------------------------------------------------------------- */
/* Heads and caps                                                              */
/* -------------------------------------------------------------------------- */

/** A head kind's code (0 none, 1 arrow, 2 circle). */
function headCode(kind: ArrowHeadKind): number {
  return kind === 'none' ? 0 : kind === 'arrow' ? 1 : 2;
}

function decodeLabelPoints(values: Float64Array): LabelPoint[] {
  const points: LabelPoint[] = [];
  for (let index = 0; index + 1 < values.length; index += 2) points.push({ x: values[index]!, y: values[index + 1]! });
  return points;
}

/** Center of a circle cap at `tip` on a line from `from`. */
export function arrowCircleCenter(tipX: number, tipY: number, fromX: number, fromY: number): LabelPoint {
  const values = wbGeom().arrow_circle_center(tipX, tipY, fromX, fromY);
  return { x: values[0]!, y: values[1]! };
}

/** The two wing tips of an arrow head, then the midpoints of each wing. */
export function arrowHeadPoints(tipX: number, tipY: number, fromX: number, fromY: number): LabelPoint[] {
  return decodeLabelPoints(wbGeom().arrow_head_points(tipX, tipY, fromX, fromY));
}

/** Points outlining an end cap (head wings, or an octagon around a circle). */
export function arrowEndCapPoints(kind: ArrowHeadKind, tipX: number, tipY: number, fromX: number, fromY: number): LabelPoint[] {
  return decodeLabelPoints(wbGeom().arrow_end_cap_points(headCode(kind), tipX, tipY, fromX, fromY));
}

/** Line segments outlining an end cap. */
export function arrowEndCapSegments(kind: ArrowHeadKind, tip: RoutePoint, from: RoutePoint): Segment[] {
  if (kind === 'arrow') {
    const wings = wbGeom().arrow_head_points(tip[0], tip[1], from[0], from[1]);
    return [
      { a: tip, b: [wings[0]!, wings[1]!] },
      { a: tip, b: [wings[2]!, wings[3]!] },
    ];
  }
  const points = decodePoints(wbGeom().arrow_end_cap_points(headCode(kind), tip[0], tip[1], from[0], from[1]));
  return points.map((point, index) => ({ a: point, b: points[(index + 1) % points.length]! }));
}

/* -------------------------------------------------------------------------- */
/* Measuring and wrapping                                                      */
/* -------------------------------------------------------------------------- */

/** A label on one line with typed arrows drawn. */
export function normalizeArrowLabel(label: string): string {
  return drawArrowsInLines(label.replace(/\s+/g, ' ').trim());
}

/** A rough width of a word at the label font (6.5 per character). */
export function estimateLabelWordWidth(word: string): number {
  return [...word].length * 6.5;
}

/** Splits a normalized label into words and measures them. */
export function measureLabelWords(label: string, widthOf: (word: string) => number = estimateLabelWordWidth): LabelMeasure {
  const words = label === '' ? [] : label.split(' ');
  return { words, widths: words.map((word) => widthOf(word)), space: widthOf(' ') };
}

/** Greedy word wrap of a measured label. */
export function wrapLabelWords(measure: LabelMeasure, maxWidth: number): LabelLine[] {
  const values = wbGeom().wrap_label_words(measure.words.length, Float64Array.from(measure.widths), measure.space, maxWidth);
  const lines: LabelLine[] = [];
  for (let index = 0; index + 2 < values.length; index += 3) lines.push({ text: measure.words.slice(values[index]!, values[index + 1]!).join(' '), w: values[index + 2]! });
  return lines;
}

/* -------------------------------------------------------------------------- */
/* Placement                                                                   */
/* -------------------------------------------------------------------------- */

/** `[has, x, y, w, h]` for each end box. */
function encodeEndBoxes(endBoxes?: readonly [RouteBox | undefined, RouteBox | undefined]): Float64Array {
  const out = new Float64Array(10);
  endBoxes?.slice(0, 2).forEach((box, index) => {
    if (box !== undefined) out.set([1, box.x, box.y, box.w, box.h], index * 5);
  });
  return out;
}

/** Places a label in WebAssembly (`elbow`: the elbow placement). */
function placeLabel(
  line: ArrowGeometry,
  heads: readonly [ArrowHeadKind, ArrowHeadKind],
  measure: LabelMeasure,
  endBoxes: readonly [RouteBox | undefined, RouteBox | undefined] | undefined,
  elbow: boolean,
): PlacedArrowLabel {
  const points = line.elbow ?? [];
  const lineValues = new Float64Array(6 + points.length * 2);
  lineValues.set([line.x1, line.y1, line.x2, line.y2, line.bent ? 1 : 0, line.elbow ? 1 : 0]);
  lineValues.set(encodePoints(points), 6);
  const values = wbGeom().place_arrow_label(lineValues, headCode(heads[0]), headCode(heads[1]), measure.words.length, Float64Array.from(measure.widths), measure.space, encodeEndBoxes(endBoxes), elbow);
  if (values.length === 0) throw new TypeError('Reduce of empty array with no initial value');
  const lines: string[] = [];
  for (let index = 0; index < values[5]!; index++) lines.push(measure.words.slice(values[6 + index * 2]!, values[7 + index * 2]!).join(' '));
  return { x: values[0]!, y: values[1]!, w: values[2]!, h: values[3]!, onLine: values[4] === 1, lines };
}

/**
 * Where a label goes. On a straight arrow: centered on the line when the
 * line leaves room for the heads, else beside it (wrapped to fit the gap
 * between the end boxes when that helps), as close as it stays clear.
 * Elbow arrows use {@link placeElbowArrowLabel}.
 */
export function placeArrowLabel(
  line: ArrowGeometry,
  heads: readonly [ArrowHeadKind, ArrowHeadKind],
  measure: LabelMeasure,
  endBoxes?: readonly [RouteBox | undefined, RouteBox | undefined],
): PlacedArrowLabel {
  const placed = placedWhereItFits(line, heads, measure, endBoxes);
  return line.labelAt === undefined ? placed : { ...placed, ...line.labelAt };
}

function placedWhereItFits(
  line: ArrowGeometry,
  heads: readonly [ArrowHeadKind, ArrowHeadKind],
  measure: LabelMeasure,
  endBoxes?: readonly [RouteBox | undefined, RouteBox | undefined],
): PlacedArrowLabel {
  if (line.elbow && line.elbow.length > 2) return placeElbowArrowLabelCached(line, heads, measure, endBoxes);
  if (line.curve) return placeCurvedArrowLabel(line, line.curve.c, heads, measure, endBoxes);
  return placeLabel(line, heads, measure, endBoxes, false);
}

/** A label wrapped to sit in the gap between an arrow's end boxes, under the line, if it needs and has one. */
function wrapIntoGap(
  measure: LabelMeasure,
  textWidth: number,
  endBoxes: readonly [RouteBox | undefined, RouteBox | undefined] | undefined,
  lineY: number,
): { lines: LabelLine[]; centerX: number } | undefined {
  const [one, other] = endBoxes ?? [];
  if (!one || !other || measure.words.length < 2) return undefined;
  const left = Math.min(one.x + one.w, other.x + other.w);
  const room = Math.max(one.x, other.x) - left;
  if (room <= 0) return undefined;
  const fit = Math.max(room - 2 * ARROW_LABEL_GAP_PAD, ...measure.widths);
  if (textWidth <= fit) return undefined;
  const lines = wrapLabelWords(measure, fit);
  const top = lineY + ARROW_LABEL_STROKE_CLEARANCE + ARROW_LABEL_GAP;
  const bottom = Math.min(one.y + one.h, other.y + other.h);
  return lines.length <= ARROW_LABEL_MAX_LINES && top < bottom ? { lines, centerX: left + room / 2 } : undefined;
}

/** The least distance along `normal` (from `least` up) at which `clearAt` holds: halved down while it holds, else stepped up to 48 further. */
function nearestClearDistance(least: number, clearAt: (distance: number) => boolean): number {
  if (!clearAt(least)) {
    let distance = least;
    while (distance < least + 48 && !clearAt(distance)) distance += 0.5;
    return distance;
  }
  let [blocked, clear] = [0, least];
  for (let step = 0; step < 12; step++) {
    const between = (blocked + clear) / 2;
    if (clearAt(between)) clear = between;
    else blocked = between;
  }
  return clear;
}

/**
 * {@link placeArrowLabel} on a curve: as on a straight line, measured along
 * the line between the ends, but centered on the middle of the curve and kept
 * clear of the curve itself.
 */
function placeCurvedArrowLabel(
  line: ArrowGeometry,
  control: LabelPoint,
  heads: readonly [ArrowHeadKind, ArrowHeadKind],
  measure: LabelMeasure,
  endBoxes: readonly [RouteBox | undefined, RouteBox | undefined] | undefined,
): PlacedArrowLabel {
  const text = measure.words.join(' ');
  const gaps = measure.space * Math.max(0, measure.words.length - 1);
  const textWidth = measure.widths.reduce((sum, width) => sum + width, gaps);
  const middle = arrowLineMiddle(line);
  const chord = { x: line.x2 - line.x1, y: line.y2 - line.y1 };
  const length = Math.hypot(chord.x, chord.y) || 1;
  const wide = Math.abs(chord.x) >= Math.abs(chord.y);
  // How much of the line a label laid flat on it covers, across or down.
  const covers = Math.min(
    Math.abs(chord.x) / length > 1e-6 ? ((textWidth + ARROW_LABEL_HALO_WIDTH) * length) / Math.abs(chord.x) : Infinity,
    Math.abs(chord.y) / length > 1e-6 ? ((ARROW_LABEL_HEIGHT + ARROW_LABEL_HALO_WIDTH) * length) / Math.abs(chord.y) : Infinity,
  );
  const bare = heads.every((head) => head === 'none');
  if ((length - covers) / 2 >= (bare ? ARROW_LABEL_END_MARGIN : ARROW_HEAD_LENGTH + ARROW_LABEL_HEAD_MARGIN))
    return { x: middle.x - textWidth / 2, y: middle.y - ARROW_LABEL_HEIGHT / 2, w: textWidth, h: ARROW_LABEL_HEIGHT, onLine: true, lines: [text] };

  const gap = wide ? wrapIntoGap(measure, textWidth, endBoxes, middle.y) : undefined;
  const lines = gap?.lines ?? [{ text, w: textWidth }];
  const w = Math.max(...lines.map((one) => one.w));
  const h = lines.length > 1 ? lines.length * ARROW_LABEL_LINE_HEIGHT : ARROW_LABEL_HEIGHT;
  const tips = [{ x: line.x1, y: line.y1 }, { x: line.x2, y: line.y2 }] as const;
  const caps = (['from', 'to'] as const).flatMap((end, index) => {
    const aim = arrowEndNeighbor(line, end);
    return arrowEndCapPoints(heads[index]!, tips[index].x, tips[index].y, aim.x, aim.y);
  });
  const keepClearOf = [...Array.from({ length: 33 }, (_, step) => curvePoint(tips[0], control, tips[1], step / 32)), ...caps];
  // Beside the line: below a wide line, right of a tall one; straight down when wrapped into the gap or the ends meet.
  const flip = (wide ? chord.x : -chord.y) < 0 ? -1 : 1;
  const down = gap !== undefined || (chord.x === 0 && chord.y === 0);
  const normal = down ? { x: 0, y: 1 } : { x: (-chord.y / length) * flip, y: (chord.x / length) * flip };
  const clearance = ARROW_LABEL_STROKE_CLEARANCE + ARROW_LABEL_GAP;
  const boxAt = (distance: number): RouteBox => ({ x: (gap?.centerX ?? middle.x) + normal.x * distance - w / 2, y: middle.y + normal.y * distance - h / 2, w, h });
  const clearAt = (distance: number): boolean => {
    const box = boxAt(distance);
    return keepClearOf.every((point) => pointToBoxDistance(box, point.x, point.y) >= clearance);
  };
  const distance = nearestClearDistance((h / 2) * Math.abs(normal.y) + (w / 2) * Math.abs(normal.x), clearAt);
  return { ...boxAt(distance), onLine: false, lines: lines.map((one) => one.text) };
}

const elbowLabelCache = new Map<string, PlacedArrowLabel>();

/** {@link placeElbowArrowLabel}, memoized (512 most recent placements). */
export function placeElbowArrowLabelCached(
  line: ArrowGeometry,
  heads: readonly [ArrowHeadKind, ArrowHeadKind],
  measure: LabelMeasure,
  endBoxes?: readonly [RouteBox | undefined, RouteBox | undefined],
): PlacedArrowLabel {
  const key = JSON.stringify([line.elbow, line.bent, heads, measure, endBoxes]);
  const cached = elbowLabelCache.get(key);
  if (cached) {
    elbowLabelCache.delete(key);
    elbowLabelCache.set(key, cached);
    return cached;
  }
  const placed = placeElbowArrowLabel(line, heads, measure, endBoxes);
  const frozen = Object.freeze({ ...placed, lines: Object.freeze([...placed.lines]) });
  if (elbowLabelCache.size >= 512)
    for (const oldest of elbowLabelCache.keys()) {
      elbowLabelCache.delete(oldest);
      break;
    }
  elbowLabelCache.set(key, frozen);
  return frozen;
}

/**
 * Where an elbow arrow's label goes: on its label leg when it fits there
 * with room for the heads (on a manual route, the longest leg that fits
 * strictly), else the nearest clear spot around the leg's middle, else
 * above (or below) the whole arrow.
 */
export function placeElbowArrowLabel(
  line: ArrowGeometry,
  heads: readonly [ArrowHeadKind, ArrowHeadKind],
  measure: LabelMeasure,
  endBoxes?: readonly [RouteBox | undefined, RouteBox | undefined],
): PlacedArrowLabel {
  return placeLabel(line, heads, measure, endBoxes, true);
}

/** The boxes an arrow's ends attach to (`undefined` for free points). */
export function arrowEndBoxes(arrow: Pick<ArrowElement, 'from' | 'to' | 'fromSide' | 'toSide'>, board: BoardIndex, layoutBox: ElementLayoutBoxResolver): [RouteBox | undefined, RouteBox | undefined] {
  const parts = partRouting(arrow, board, layoutBox);
  const [ends, on] = parts === undefined ? [arrow, board] : [parts.arrow, parts.board];
  const boxOf = (ref: ArrowElement['from']): RouteBox | undefined => {
    const end = resolveArrowEndGeometry(ref, on, layoutBox);
    return end !== undefined && 'w' in end ? end : undefined;
  };
  return [boxOf(ends.from), boxOf(ends.to)];
}

/**
 * The box of an arrow's label (padded vertically), or `undefined` without a
 * label. `measure` is the label measured by the page (falls back to an
 * estimate).
 */
export function arrowLabelBox(
  arrow: Pick<ArrowElement, 'from' | 'to' | 'label' | 'head' | 'heads'>,
  line: ArrowGeometry,
  board: BoardIndex,
  layoutBox: ElementLayoutBoxResolver,
  measure?: LabelMeasure,
): ArrowLabelBox | undefined {
  const label = normalizeArrowLabel(arrow.label ?? '');
  if (label === '') return undefined;
  const placed = placeArrowLabel(line, arrowHeads(arrow), measure ?? measureLabelWords(label), arrowEndBoxes(arrow, board, layoutBox));
  return { x: placed.x, y: placed.y - ARROW_LABEL_PAD_Y, w: placed.w, h: placed.h + 2 * ARROW_LABEL_PAD_Y, onLine: placed.onLine };
}

/** {@link arrowLabelBox} when the label sits beside the line, else `undefined`. */
export function offLineArrowLabelBox(
  arrow: Pick<ArrowElement, 'from' | 'to' | 'label' | 'head' | 'heads'>,
  line: ArrowGeometry,
  board: BoardIndex,
  layoutBox: ElementLayoutBoxResolver,
  measure?: LabelMeasure,
): ArrowLabelBox | undefined {
  const box = arrowLabelBox(arrow, line, board, layoutBox, measure);
  return box === undefined || box.onLine ? undefined : box;
}
