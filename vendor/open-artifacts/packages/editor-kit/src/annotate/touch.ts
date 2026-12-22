/**
 * What the marks touch, for the agent: a box, an ellipse or a drawn ring `covers` what it mostly contains; a line's or
 * an arrow's ends lie `from` and `to` what is under them or nearest within a short reach; a text label or a stamp is
 * `near` what is nearest. And what a freehand stroke `reads` as (a ring, a box, an arrow, a cross, a scribble), by the
 * same reading the drawn comments used before (`@openartifactsai/motion-core/ink`). Pure.
 *
 * These are clues for finding the place; what to change is in the person's words.
 */

import { inkMarks, type InkMark } from '@openartifactsai/motion-core/ink';
import { cornersBox } from './geometry.ts';
import { roughMeasure, textBox, type MeasureText } from './model.ts';
import { ANNOTATE_LIMITS, type AnnotationBox, type AnnotationMark, type AnnotationTarget, type FreehandMark } from './types.ts';

type Pt = { x: number; y: number };
type Reading = NonNullable<FreehandMark['reads']>;

/** A target's box, when it has one. */
const boxOf = (target: AnnotationTarget): AnnotationBox | null => (target.bounds ? { x: target.bounds[0], y: target.bounds[1], w: target.bounds[2], h: target.bounds[3] } : null);

const contains = (box: AnnotationBox, p: Pt): boolean => p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h;

/** How far a point is from a box (0 inside). */
export function distanceToBox(p: Pt, box: AnnotationBox): number {
  const dx = Math.max(box.x - p.x, 0, p.x - (box.x + box.w));
  const dy = Math.max(box.y - p.y, 0, p.y - (box.y + box.h));
  return Math.hypot(dx, dy);
}

/** The share of `inner`'s area inside `outer` (a box without area: 1 when its middle is inside, else 0). */
export function shareInside(inner: AnnotationBox, outer: AnnotationBox): number {
  const area = inner.w * inner.h;
  if (area <= 0) return contains(outer, { x: inner.x + inner.w / 2, y: inner.y + inner.h / 2 }) ? 1 : 0;
  const w = Math.max(0, Math.min(inner.x + inner.w, outer.x + outer.w) - Math.max(inner.x, outer.x));
  const h = Math.max(0, Math.min(inner.y + inner.h, outer.y + outer.h) - Math.max(inner.y, outer.y));
  return (w * h) / area;
}

/** The targets a box mostly contains (more than half of each), in the order given. */
export function coveredBy(box: AnnotationBox, targets: readonly AnnotationTarget[]): number[] {
  const out: number[] = [];
  targets.forEach((target, i) => {
    const b = boxOf(target);
    if (b && shareInside(b, box) > 0.5) out.push(i);
  });
  return out;
}

/**
 * The target at a point: the smallest one holding it, else the nearest within `reach` (`Infinity`: the nearest at
 * any distance); `undefined` when there is none.
 */
export function targetAt(p: Pt, targets: readonly AnnotationTarget[], reach: number): number | undefined {
  let holding: number | undefined;
  let holdingArea = Infinity;
  let nearest: number | undefined;
  let nearestDistance = Infinity;
  targets.forEach((target, i) => {
    const b = boxOf(target);
    if (!b) return;
    if (contains(b, p)) {
      const area = b.w * b.h;
      if (area < holdingArea) {
        holding = i;
        holdingArea = area;
      }
      return;
    }
    const d = distanceToBox(p, b);
    if (d <= reach && d < nearestDistance) {
      nearest = i;
      nearestDistance = d;
    }
  });
  return holding ?? nearest;
}

/** The box a mark encloses, for `covers` (rectangles, ellipses, and freehand rings and boxes). */
function enclosure(mark: AnnotationMark): AnnotationBox | null {
  if (mark.kind === 'rect' || mark.kind === 'ellipse') return cornersBox(mark);
  if (mark.kind === 'freehand' && (mark.reads === 'ring' || mark.reads === 'box')) {
    const xs = mark.points.map((p) => p.x);
    const ys = mark.points.map((p) => p.y);
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  }
  return null;
}

/** The two ends of a mark that points (lines, arrows, freehand arrows). */
function endsOf(mark: AnnotationMark): [Pt, Pt] | null {
  if (mark.kind === 'line' || mark.kind === 'arrow') return [{ x: mark.x1, y: mark.y1 }, { x: mark.x2, y: mark.y2 }];
  if (mark.kind === 'freehand' && mark.reads === 'arrow' && mark.points.length > 1) return [mark.points[0]!, mark.points[mark.points.length - 1]!];
  return null;
}

/**
 * The marks with what they touch filled in, and the targets they name (at most {@link ANNOTATE_LIMITS.targets}, in
 * the order the marks first name them), indexes renumbered into that list. `reach`: how far (space units) a line's end
 * may be from a target it names. Touches a mark already had are replaced.
 */
export function touchTargets(
  marks: readonly AnnotationMark[],
  targets: readonly AnnotationTarget[],
  { reach, measure = roughMeasure }: { reach: number; measure?: MeasureText },
): { marks: AnnotationMark[]; targets: AnnotationTarget[] } {
  const used: number[] = [];
  /** The index in the kept list, adding the target when there is room; `undefined` past the limit. */
  const use = (i: number | undefined): number | undefined => {
    if (i === undefined) return undefined;
    let at = used.indexOf(i);
    if (at < 0) {
      if (used.length >= ANNOTATE_LIMITS.targets) return undefined;
      at = used.push(i) - 1;
    }
    return at;
  };
  const out = marks.map((mark): AnnotationMark => {
    const { covers: _c, from: _f, to: _t, near: _n, ...bare } = mark;
    const plain = bare as AnnotationMark;
    const box = enclosure(mark);
    if (box) {
      const covers = coveredBy(box, targets).map(use).filter((i): i is number => i !== undefined);
      if (covers.length) return { ...plain, covers } as AnnotationMark;
    }
    const ends = endsOf(mark);
    if (ends) {
      const from = use(targetAt(ends[0], targets, reach));
      const to = use(targetAt(ends[1], targets, reach));
      return { ...plain, ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}) } as AnnotationMark;
    }
    if (mark.kind === 'text' || mark.kind === 'step') {
      const b = mark.kind === 'text' ? textBox(mark, measure) : { x: mark.x, y: mark.y, w: 0, h: 0 };
      const near = use(targetAt({ x: b.x + b.w / 2, y: b.y + b.h / 2 }, targets, Infinity));
      return near !== undefined ? ({ ...plain, near } as AnnotationMark) : plain;
    }
    return plain;
  });
  return { marks: out, targets: used.map((i) => targets[i]!) };
}

/* -------------------------------------------------------------------------- */
/* What a freehand stroke reads as                                             */
/* -------------------------------------------------------------------------- */

const READING: Partial<Record<InkMark['kind'], Reading>> = { oval: 'ring', rectangle: 'box', scribble: 'scribble', 'cross-out': 'cross' };

/** What one stroke reads as (its points in screen pixels, as the reading measures), if anything. */
export function readStroke(points: readonly Pt[]): Reading | undefined {
  if (points.length < 2) return undefined;
  const [mark] = inkMarks([points]);
  if (!mark) return undefined;
  if (mark.kind === 'arrow') return mark.headed ? 'arrow' : undefined;
  return READING[mark.kind];
}

/**
 * Freehand marks with `reads` filled in, each read on its own, and two strokes in a row that cross each other read
 * as a cross. `scale`: screen pixels per space unit when they were drawn.
 */
export function readFreehand(marks: readonly AnnotationMark[], scale: number): AnnotationMark[] {
  const onScreen = (mark: FreehandMark): Pt[] => mark.points.map((p) => ({ x: p.x * scale, y: p.y * scale }));
  const out = marks.map((mark) => {
    if (mark.kind !== 'freehand') return mark;
    const reads = readStroke(onScreen(mark));
    const { reads: _, ...rest } = mark;
    return reads ? { ...rest, reads } : (rest as FreehandMark);
  });
  for (let i = 1; i < out.length; i++) {
    const a = out[i - 1]!;
    const b = out[i]!;
    if (a.kind !== 'freehand' || b.kind !== 'freehand' || a.reads || b.reads) continue;
    const read = inkMarks([onScreen(a), onScreen(b)]);
    if (read.length === 1 && read[0]!.kind === 'cross-out') {
      out[i - 1] = { ...a, reads: 'cross' };
      out[i] = { ...b, reads: 'cross' };
    }
  }
  return out;
}
