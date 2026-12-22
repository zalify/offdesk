/**
 * The marks of an annotation draft: the document (an ordered list, later on top), its undo history, the numbers of
 * step stamps, thinning and rounding when a mark is kept, bounds, and moving marks between boxes and between the
 * artifact's space and the layer's pixels. Pure.
 *
 * Marks are stored in the artifact's space (a slide's pixels, a board's world units). What the person perceives as
 * screen sized (the toolbar's widths, a new label's 16px, a stamp's size) is converted through the camera when the
 * mark is drawn; interaction (hit tolerances, handles) works on marks projected to the layer's pixels
 * ({@link markToScreen}).
 */

import type { Camera } from '../collab/pins.ts';
import { ANNOTATE_LIMITS, type AnnotationBox, type AnnotationMark, type AnnotationSpace, type FreehandMark, type StepMark, type TextMark } from './types.ts';

/** Font size of a new text label, and the base of a step stamp's size, in screen pixels. */
export const TEXT_SIZE = 16;
/** Line height of text, in sizes. */
export const LINE_HEIGHT = 1.2;
/** Width of a character when nothing can measure text, in sizes. */
const FALLBACK_GLYPH = 0.6;
/** Snapshots the history keeps. */
export const HISTORY_LIMIT = 100;

/** The widest line of `text` at font size `size` (px), as a canvas measures it. */
export type MeasureText = (text: string, size: number) => number;

/** Text width without a canvas: the longest line's characters × 0.6 × size. */
export const roughMeasure: MeasureText = (text, size) => Math.max(0, ...text.split('\n').map((line) => [...line].length)) * FALLBACK_GLYPH * size;

/** A stamp's diameter for a stroke width (both screen px): 20, 24, 32, 40 for 2, 4, 8, 12. */
export const stepSize = (width: number): number => Math.round(TEXT_SIZE + 2 * width);

/** The number of the `index`th stamp (from 0): 1, 2, 3, … */
export const stepNumber = (index: number): string => String(Math.max(0, Math.floor(index)) + 1);

/** The stamps numbered 1, 2, … in z-order; marks that already carry their number are kept as they are. */
export function renumberSteps(marks: readonly AnnotationMark[]): AnnotationMark[] {
  let index = 0;
  let changed = false;
  const out = marks.map((mark) => {
    if (mark.kind !== 'step') return mark;
    const value = stepNumber(index++);
    if (mark.value === value) return mark;
    changed = true;
    return { ...mark, value };
  });
  return changed ? out : (marks as AnnotationMark[]);
}

/** The number the next stamp gets. */
export const nextStepNumber = (marks: readonly AnnotationMark[]): string => stepNumber(marks.filter((mark) => mark.kind === 'step').length);

/* -------------------------------------------------------------------------- */
/* History                                                                     */
/* -------------------------------------------------------------------------- */

/** Whole-document snapshots: past, present and future. Snapshots are never changed; edits make new marks. */
export interface MarkHistory {
  past: readonly (readonly AnnotationMark[])[];
  present: readonly AnnotationMark[];
  future: readonly (readonly AnnotationMark[])[];
}

export const EMPTY_HISTORY: MarkHistory = Object.freeze({ past: [], present: [], future: [] });

/** One undo step: stamps numbered again, the present pushed (the newest 100 kept), the future dropped. */
export function commitMarks(history: MarkHistory, next: readonly AnnotationMark[]): MarkHistory {
  const present = renumberSteps(next);
  return { past: [...history.past, history.present].slice(-HISTORY_LIMIT), present, future: [] };
}

/** Puts `next` in place of the present without a new step (a key held down keeps acting on its own step). */
export function replaceMarks(history: MarkHistory, next: readonly AnnotationMark[]): MarkHistory {
  return { ...history, present: renumberSteps(next) };
}

/**
 * Back one step. With the past used up but marks left (the history was cut at 100), the last mark goes. Snapshots
 * come back exactly (no renumbering).
 */
export function undoMarks(history: MarkHistory): MarkHistory {
  if (history.past.length > 0) {
    return { past: history.past.slice(0, -1), present: history.past[history.past.length - 1]!, future: [history.present, ...history.future] };
  }
  if (history.present.length > 0) return { past: [], present: history.present.slice(0, -1), future: [history.present, ...history.future] };
  return history;
}

/** Forward one step. */
export function redoMarks(history: MarkHistory): MarkHistory {
  if (history.future.length === 0) return history;
  return { past: [...history.past, history.present].slice(-HISTORY_LIMIT), present: history.future[0]!, future: history.future.slice(1) };
}

/** What the toolbar shows of a history. */
export function historyReport(history: MarkHistory): { count: number; canUndo: boolean; canRedo: boolean } {
  return { count: history.present.length, canUndo: history.past.length > 0 || history.present.length > 0, canRedo: history.future.length > 0 };
}

/* -------------------------------------------------------------------------- */
/* Keeping a mark                                                              */
/* -------------------------------------------------------------------------- */

/** One decimal. */
export const tenth = (value: number): number => Math.round(value * 10) / 10 || 0;

/** How far `p` is from the line through `a` and `b` (from `a` when they meet). */
function offLine(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  return Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / length;
}

/** The points Douglas–Peucker keeps at tolerance `epsilon`. */
function simplify(points: readonly { x: number; y: number }[], epsilon: number): { x: number; y: number }[] {
  if (points.length < 3) return [...points];
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [from, to] = stack.pop()!;
    let far = -1;
    let most = epsilon;
    for (let i = from + 1; i < to; i++) {
      const d = offLine(points[i]!, points[from]!, points[to]!);
      if (d > most) {
        most = d;
        far = i;
      }
    }
    if (far >= 0) {
      keep[far] = 1;
      stack.push([from, far], [far, to]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/**
 * A stroke's points, at most `most`: repeated points dropped, then the fewest that stay within a growing tolerance
 * of the stroke (Douglas–Peucker), and evenly picked when even that keeps too many. First and last stay.
 */
export function thinPoints<P extends { x: number; y: number }>(points: readonly P[], most: number = ANNOTATE_LIMITS.points): { x: number; y: number }[] {
  const distinct: { x: number; y: number }[] = [];
  for (const point of points) {
    const last = distinct[distinct.length - 1];
    if (!last || last.x !== point.x || last.y !== point.y) distinct.push({ x: point.x, y: point.y });
  }
  if (distinct.length <= most) return distinct;
  const box = boundsOfPoints(distinct);
  let epsilon = Math.max(box.w, box.h, 1) / 2000;
  let kept = simplify(distinct, epsilon);
  for (let tries = 0; kept.length > most && tries < 40; tries++) {
    epsilon *= 1.5;
    kept = simplify(distinct, epsilon);
  }
  if (kept.length <= most) return kept;
  const step = (kept.length - 1) / (most - 1);
  return Array.from({ length: most }, (_, i) => kept[Math.round(i * step)]!);
}

/** A freehand stroke as it is kept: thinned to the limit and rounded to one decimal. */
export function keptFreehand(mark: FreehandMark): FreehandMark {
  const points = thinPoints(mark.points).map((p) => ({ x: tenth(p.x), y: tenth(p.y) }));
  return { ...mark, points: points.length ? points : [{ x: 0, y: 0 }], width: tenth(mark.width) };
}

/** Every number of a mark rounded to one decimal (sizes and widths at least 0.1), as it is sent. */
export function roundMark(mark: AnnotationMark): AnnotationMark {
  const positive = (v: number): number => Math.max(0.1, tenth(v));
  switch (mark.kind) {
    case 'freehand':
      return keptFreehand(mark);
    case 'step':
    case 'text':
      return { ...mark, x: tenth(mark.x), y: tenth(mark.y), size: positive(mark.size) };
    default: {
      const out = { ...mark, x1: tenth(mark.x1), y1: tenth(mark.y1), x2: tenth(mark.x2), y2: tenth(mark.y2), width: positive(mark.width) };
      if (out.bend) out.bend = { u: Math.round(out.bend.u * 1000) / 1000, v: Math.round(out.bend.v * 1000) / 1000 };
      return out;
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Bounds                                                                      */
/* -------------------------------------------------------------------------- */

export function boundsOfPoints(points: readonly { x: number; y: number }[]): AnnotationBox {
  if (points.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of points) {
    left = Math.min(left, p.x);
    top = Math.min(top, p.y);
    right = Math.max(right, p.x);
    bottom = Math.max(bottom, p.y);
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** The box a text label takes: its widest line by its lines × 1.2 × size. */
export function textBox(mark: Pick<TextMark, 'x' | 'y' | 'size' | 'text'>, measure: MeasureText = roughMeasure): AnnotationBox {
  const lines = mark.text.split('\n').length;
  return { x: mark.x, y: mark.y, w: measure(mark.text, mark.size), h: lines * LINE_HEIGHT * mark.size };
}

/** The point a bend puts on a line: start + u·(end − start) + v·(its left-hand perpendicular). */
export function bendPointOf(mark: { x1: number; y1: number; x2: number; y2: number; bend?: { u: number; v: number } }): { x: number; y: number } {
  const { u, v } = mark.bend ?? { u: 0.5, v: 0 };
  const dx = mark.x2 - mark.x1;
  const dy = mark.y2 - mark.y1;
  return { x: mark.x1 + u * dx - v * dy, y: mark.y1 + u * dy + v * dx };
}

/** The box a mark covers, its stroke width included (half on each side). */
export function markBounds(mark: AnnotationMark, measure: MeasureText = roughMeasure): AnnotationBox {
  const pad = (box: AnnotationBox, by: number): AnnotationBox => ({ x: box.x - by, y: box.y - by, w: box.w + 2 * by, h: box.h + 2 * by });
  switch (mark.kind) {
    case 'freehand':
      return pad(boundsOfPoints(mark.points), mark.width / 2);
    case 'step':
      return { x: mark.x - mark.size / 2, y: mark.y - mark.size / 2, w: mark.size, h: mark.size };
    case 'text':
      return textBox(mark, measure);
    default: {
      const points = [{ x: mark.x1, y: mark.y1 }, { x: mark.x2, y: mark.y2 }];
      if ((mark.kind === 'line' || mark.kind === 'arrow') && mark.bend) points.push(bendPointOf(mark));
      // An arrow's head is four widths long and as wide.
      return pad(boundsOfPoints(points), mark.kind === 'arrow' ? mark.width * 2 : mark.width / 2);
    }
  }
}

/** The box all the marks cover, or `null` for none. */
export function marksBounds(marks: readonly AnnotationMark[], measure: MeasureText = roughMeasure): AnnotationBox | null {
  if (marks.length === 0) return null;
  const boxes = marks.map((mark) => markBounds(mark, measure));
  const left = Math.min(...boxes.map((b) => b.x));
  const top = Math.min(...boxes.map((b) => b.y));
  const right = Math.max(...boxes.map((b) => b.x + b.w));
  const bottom = Math.max(...boxes.map((b) => b.y + b.h));
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** The smallest box holding both. */
export function unionBox(a: AnnotationBox, b: AnnotationBox): AnnotationBox {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/* -------------------------------------------------------------------------- */
/* Moving marks between boxes and spaces                                       */
/* -------------------------------------------------------------------------- */

/**
 * Every point of every mark mapped as by `map`, which also gives the vertical scale texts and stamps grow by. A bend
 * is kept as its point on the curve (mapped too), so a curve stays a curve under uneven scaling. Stroke widths stay.
 */
function mapMark(mark: AnnotationMark, point: (p: { x: number; y: number }) => { x: number; y: number }, sizeBy: number, widthBy = 1): AnnotationMark {
  switch (mark.kind) {
    case 'freehand':
      return { ...mark, points: mark.points.map(point), width: mark.width * widthBy };
    case 'step':
    case 'text': {
      const at = point(mark);
      return { ...mark, x: at.x, y: at.y, size: mark.size * sizeBy };
    }
    default: {
      const a = point({ x: mark.x1, y: mark.y1 });
      const b = point({ x: mark.x2, y: mark.y2 });
      const out = { ...mark, x1: a.x, y1: a.y, x2: b.x, y2: b.y, width: mark.width * widthBy };
      if ((mark.kind === 'line' || mark.kind === 'arrow') && mark.bend) {
        const bent = bendFromPoint(a, b, point(bendPointOf(mark)));
        if (bent) out.bend = bent;
        else delete out.bend;
      }
      return out;
    }
  }
}

/** The bend `{u, v}` that puts the curve through `q`, or `null` when the ends meet. */
export function bendFromPoint(a: { x: number; y: number }, b: { x: number; y: number }, q: { x: number; y: number }): { u: number; v: number } | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  if (length2 === 0) return null;
  const wx = q.x - a.x;
  const wy = q.y - a.y;
  return { u: (wx * dx + wy * dy) / length2, v: (wy * dx - wx * dy) / length2 };
}

/**
 * Marks drawn on the box `from` moved and scaled onto the box `to` (the anchor's box when drawn, and now). Each axis
 * scales by its own ratio (1 where `from` has no extent on it); texts and stamps grow with the vertical ratio; stroke
 * widths stay. The same identical mark maps to the same result.
 */
export function scaleMarks(marks: readonly AnnotationMark[], from: AnnotationBox, to: AnnotationBox): AnnotationMark[] {
  const sx = from.w > 0 && to.w > 0 ? to.w / from.w : 1;
  const sy = from.h > 0 && to.h > 0 ? to.h / from.h : 1;
  if (sx === 1 && sy === 1 && from.x === to.x && from.y === to.y) return [...marks];
  const point = (p: { x: number; y: number }) => ({ x: to.x + (p.x - from.x) * sx, y: to.y + (p.y - from.y) * sy });
  const seen = new Map<AnnotationMark, AnnotationMark>();
  return marks.map((mark) => {
    let out = seen.get(mark);
    if (!out) seen.set(mark, (out = mapMark(mark, point, sy)));
    return out;
  });
}

/**
 * Whether a box now has about the shape it had (`frame`): the ratio of their aspect ratios is within 1.25 either way.
 * Boxes without width or height (a point) always match.
 */
export function aspectMatches(frame: AnnotationBox, now: AnnotationBox, tolerance = 1.25): boolean {
  if (!(frame.w > 0 && frame.h > 0 && now.w > 0 && now.h > 0)) return true;
  const ratio = now.w / now.h / (frame.w / frame.h);
  return Math.max(ratio, 1 / ratio) <= tolerance;
}

/** A mark of the space projected to the layer's pixels (`screen = space × zoom + offset`), widths and sizes too. */
export function markToScreen(mark: AnnotationMark, camera: Camera): AnnotationMark {
  const z = camera.zoom || 1;
  return mapMark(mark, (p) => ({ x: p.x * z + camera.x, y: p.y * z + camera.y }), z, z);
}

/** A mark in the layer's pixels taken back to the space. */
export function markToSpace(mark: AnnotationMark, camera: Camera): AnnotationMark {
  const z = camera.zoom || 1;
  return mapMark(mark, (p) => ({ x: (p.x - camera.x) / z, y: (p.y - camera.y) / z }), 1 / z, 1 / z);
}

/** A box of the space on the layer (px). */
export function boxToScreen(box: AnnotationBox, camera: Camera): AnnotationBox {
  const z = camera.zoom || 1;
  return { x: box.x * z + camera.x, y: box.y * z + camera.y, w: box.w * z, h: box.h * z };
}

/** A box of the layer (px) in the space. */
export function boxToSpace(box: AnnotationBox, camera: Camera): AnnotationBox {
  const z = camera.zoom || 1;
  return { x: (box.x - camera.x) / z, y: (box.y - camera.y) / z, w: box.w / z, h: box.h / z };
}

/** The same space: its kind, unit and which one (`at`), whatever the key order. */
export function sameSpace(a: AnnotationSpace | null | undefined, b: AnnotationSpace | null | undefined): boolean {
  if (!a || !b) return false;
  if (a.kind !== b.kind || a.unit !== b.unit) return false;
  const keys = (at: AnnotationSpace['at']) => Object.entries(at ?? {}).filter(([, v]) => v !== undefined).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0));
  return JSON.stringify(keys(a.at)) === JSON.stringify(keys(b.at));
}

/** A stamp or a text label (the marks whose size is a font's or a diameter). */
export const isSized = (mark: AnnotationMark): mark is StepMark | TextMark => mark.kind === 'step' || mark.kind === 'text';
