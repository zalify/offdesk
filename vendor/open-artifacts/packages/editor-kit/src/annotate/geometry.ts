/**
 * Where marks are and what a press hits: curves of bent lines, arrow heads, hit-testing with screen tolerances,
 * selection handles, moving with the mark's centre kept inside, resizing by handles, and the Shift constraints. Pure.
 *
 * Everything here is in the layer's pixels, on marks projected there ({@link markToScreen}): the tolerances, handle
 * sizes and thresholds are the person's (screen) sizes at every zoom.
 */

import { bendFromPoint, bendPointOf, LINE_HEIGHT, roughMeasure, stepSize, textBox, type MeasureText } from './model.ts';
import type { AnnotationBox, AnnotationMark, ShapeMark, StepMark, TextMark } from './types.ts';

export interface Pt {
  x: number;
  y: number;
}

/** Shortest chord or diagonal a drawn shape keeps (px, every pointer). */
export const SHAPE_MIN = 4;
/** Travel before a pen stroke or a shape counts as a gesture that hides the toolbar (px; touch 10). */
export const GESTURE_MIN = 4;
export const GESTURE_MIN_TOUCH = 10;
/** Travel before a press on a selected mark drags it (px; touch 10). */
export const DRAG_MIN = 3;
export const DRAG_MIN_TOUCH = 10;
/** Boxes and chords at least this long (px) get edge handles and a bend handle. */
export const HANDLE_ROOM = 48;
/** A bend dragged this near the chord's middle (px) straightens the line. */
export const BEND_SNAP = 4;
/** Padding of a text's selection box and resize box (px). */
export const TEXT_PAD = 4;
/** Smallest text size or stamp a resize leaves (px), unless already smaller. */
export const SIZE_MIN = 8;
/** A stamp's rim (px). */
export const STEP_RIM = 1.5;

export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'start' | 'end' | 'bend';

const isLine = (mark: AnnotationMark): mark is ShapeMark & { kind: 'line' | 'arrow' } => mark.kind === 'line' || mark.kind === 'arrow';
const isBox = (mark: AnnotationMark): mark is ShapeMark & { kind: 'rect' | 'ellipse' } => mark.kind === 'rect' || mark.kind === 'ellipse';

/* -------------------------------------------------------------------------- */
/* Curves and arrows                                                           */
/* -------------------------------------------------------------------------- */

/** The control point of a bent line's quadratic curve: it passes through the bend point at t = 0.5. */
export function controlPoint(mark: { x1: number; y1: number; x2: number; y2: number; bend?: { u: number; v: number } }): Pt {
  const b = bendPointOf(mark);
  return { x: 2 * b.x - (mark.x1 + mark.x2) / 2, y: 2 * b.y - (mark.y1 + mark.y2) / 2 };
}

export function quadAt(a: Pt, c: Pt, b: Pt, t: number): Pt {
  const s = 1 - t;
  return { x: s * s * a.x + 2 * s * t * c.x + t * t * b.x, y: s * s * a.y + 2 * s * t * c.y + t * t * b.y };
}

/** A bent line as `segments` straight pieces (`segments + 1` points); a straight one as its two ends. */
export function linePoints(mark: ShapeMark, segments = 32): Pt[] {
  const a = { x: mark.x1, y: mark.y1 };
  const b = { x: mark.x2, y: mark.y2 };
  if (!mark.bend) return [a, b];
  const c = controlPoint(mark);
  return Array.from({ length: segments + 1 }, (_, i) => quadAt(a, c, b, i / segments));
}

const distance = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);

/** An arrow: where its shaft stops (and, bent, the control point of the shaft's part of the curve) and its head. */
export interface ArrowShape {
  /** The shaft runs from the start to here. */
  shaftEnd: Pt;
  /** For a bent arrow: the control point of the curve from the start to {@link shaftEnd}. */
  shaftControl?: Pt;
  /** The head: tip, then its two back corners. */
  head: [Pt, Pt, Pt];
  /** The head's length (and the width of its base). */
  length: number;
}

/** An arrow's shaft and head: the head is min(4 × width, length) long and as wide; the shaft stops 0.7 head back. */
export function arrowShape(mark: ShapeMark): ArrowShape {
  const p1 = { x: mark.x1, y: mark.y1 };
  const tip = { x: mark.x2, y: mark.y2 };
  const chord = distance(p1, tip);
  const c = mark.bend ? controlPoint(mark) : null;
  const arc = c ? (2 * chord + (distance(p1, c) + distance(c, tip))) / 3 : chord;
  const h = Math.min(4 * mark.width, arc);
  const back = Math.min(0.7 * h, arc);
  let t: number;
  let shaftEnd: Pt;
  if (!c) {
    t = chord > 0 ? Math.max(0, 1 - back / chord) : 0;
    shaftEnd = { x: p1.x + (tip.x - p1.x) * t, y: p1.y + (tip.y - p1.y) * t };
  } else {
    // The latest point on the curve at least `back` from the tip: sampled at 32nds, then 12 halvings.
    const far = (s: number): boolean => distance(quadAt(p1, c, tip, s), tip) >= back;
    let found = -1;
    for (let i = 31; i >= 0; i--) {
      if (far(i / 32)) {
        found = i;
        break;
      }
    }
    if (found < 0) t = 0;
    else {
      let lo = found / 32;
      let hi = (found + 1) / 32;
      for (let i = 0; i < 12; i++) {
        const mid = (lo + hi) / 2;
        if (far(mid)) lo = mid;
        else hi = mid;
      }
      t = lo;
    }
    shaftEnd = quadAt(p1, c, tip, t);
  }
  let dx = tip.x - shaftEnd.x;
  let dy = tip.y - shaftEnd.y;
  let length = Math.hypot(dx, dy);
  if (length === 0) {
    dx = tip.x - p1.x;
    dy = tip.y - p1.y;
    length = Math.hypot(dx, dy);
  }
  const dir = length === 0 ? { x: 1, y: 0 } : { x: dx / length, y: dy / length };
  const perp = { x: -dir.y, y: dir.x };
  const base = { x: tip.x - h * dir.x, y: tip.y - h * dir.y };
  const head: [Pt, Pt, Pt] = [tip, { x: base.x + (h / 2) * perp.x, y: base.y + (h / 2) * perp.y }, { x: base.x - (h / 2) * perp.x, y: base.y - (h / 2) * perp.y }];
  return { shaftEnd, ...(c ? { shaftControl: { x: p1.x + (c.x - p1.x) * t, y: p1.y + (c.y - p1.y) * t } } : {}), head, length: h };
}

/* -------------------------------------------------------------------------- */
/* Hit-testing                                                                 */
/* -------------------------------------------------------------------------- */

/** How near a stroke a press must be: max(6, width/2 + 3), or max(14, …) for touch. */
export const tolerance = (width: number, coarse: boolean): number => Math.max(coarse ? 14 : 6, width / 2 + 3);

export function distanceToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  if (length2 === 0) return distance(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2));
  return distance(p, { x: a.x + t * dx, y: a.y + t * dy });
}

function distanceToPath(p: Pt, points: readonly Pt[], closed = false): number {
  let best = Infinity;
  for (let i = 1; i < points.length; i++) best = Math.min(best, distanceToSegment(p, points[i - 1]!, points[i]!));
  if (closed && points.length > 2) best = Math.min(best, distanceToSegment(p, points[points.length - 1]!, points[0]!));
  if (points.length === 1) best = distance(p, points[0]!);
  return best;
}

/** The normalised box of two corners. */
export function cornersBox(mark: { x1: number; y1: number; x2: number; y2: number }): AnnotationBox {
  return { x: Math.min(mark.x1, mark.x2), y: Math.min(mark.y1, mark.y2), w: Math.abs(mark.x2 - mark.x1), h: Math.abs(mark.y2 - mark.y1) };
}

/** An ellipse's outline as a polygon of `segments` sides. */
export function ellipsePoints(box: AnnotationBox, segments = 64): Pt[] {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  return Array.from({ length: segments }, (_, i) => {
    const a = (i / segments) * Math.PI * 2;
    return { x: cx + (box.w / 2) * Math.cos(a), y: cy + (box.h / 2) * Math.sin(a) };
  });
}

const inside = (p: Pt, box: AnnotationBox): boolean => p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h;

/** Whether a press at `p` hits the mark (freehand never does: it is only undone or cleared). */
export function hitsMark(mark: AnnotationMark, p: Pt, coarse = false, measure: MeasureText = roughMeasure): boolean {
  switch (mark.kind) {
    case 'freehand':
      return false;
    case 'text':
      return inside(p, textBox(mark, measure));
    case 'step':
      return distance(p, mark) <= mark.size / 2 + (coarse ? 14 : 6);
    case 'line':
      return distanceToPath(p, linePoints(mark)) <= tolerance(mark.width, coarse);
    case 'arrow':
      return distanceToPath(p, linePoints(mark)) <= Math.max(tolerance(mark.width, coarse), 2 * mark.width);
    case 'rect': {
      const b = cornersBox(mark);
      const corners = [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x + b.w, y: b.y + b.h }, { x: b.x, y: b.y + b.h }];
      return distanceToPath(p, corners, true) <= tolerance(mark.width, coarse);
    }
    case 'ellipse':
      return distanceToPath(p, ellipsePoints(cornersBox(mark)), true) <= tolerance(mark.width, coarse);
  }
}

/** The top-most mark a press hits (`skip`: the one being edited), or `null`. */
export function markAt<M extends AnnotationMark>(marks: readonly M[], p: Pt, { coarse = false, measure = roughMeasure, skip, only }: { coarse?: boolean; measure?: MeasureText; skip?: AnnotationMark | null; only?: AnnotationMark['kind'] } = {}): M | null {
  for (let i = marks.length - 1; i >= 0; i--) {
    const mark = marks[i]!;
    if (mark === skip || (only && mark.kind !== only)) continue;
    if (hitsMark(mark, p, coarse, measure)) return mark;
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* Handles                                                                     */
/* -------------------------------------------------------------------------- */

/** A text's box padded by {@link TEXT_PAD}: its selection outline and resize box. */
export function paddedTextBox(mark: TextMark, measure: MeasureText = roughMeasure): AnnotationBox {
  const box = textBox(mark, measure);
  return { x: box.x - TEXT_PAD, y: box.y - TEXT_PAD, w: box.w + 2 * TEXT_PAD, h: box.h + 2 * TEXT_PAD };
}

function boxHandles(box: AnnotationBox, edges: boolean): { handle: Handle; x: number; y: number }[] {
  const { x, y, w, h } = box;
  const all: { handle: Handle; x: number; y: number; show: boolean }[] = [
    { handle: 'nw', x, y, show: true },
    { handle: 'n', x: x + w / 2, y, show: edges && w >= HANDLE_ROOM },
    { handle: 'ne', x: x + w, y, show: true },
    { handle: 'e', x: x + w, y: y + h / 2, show: edges && h >= HANDLE_ROOM },
    { handle: 'se', x: x + w, y: y + h, show: true },
    { handle: 's', x: x + w / 2, y: y + h, show: edges && w >= HANDLE_ROOM },
    { handle: 'sw', x, y: y + h, show: true },
    { handle: 'w', x, y: y + h / 2, show: edges && h >= HANDLE_ROOM },
  ];
  return all.filter((h) => h.show).map(({ handle, x, y }) => ({ handle, x, y }));
}

/** Whether a line shows its bend handle: it is bent, or its chord is at least 48 px. */
const showsBend = (mark: ShapeMark): boolean => Boolean(mark.bend) || Math.hypot(mark.x2 - mark.x1, mark.y2 - mark.y1) >= HANDLE_ROOM;

/** A selected mark's handles, in their order (none for stamps and freehand). */
export function handlesOf(mark: AnnotationMark, measure: MeasureText = roughMeasure): { handle: Handle; x: number; y: number }[] {
  if (isBox(mark)) return boxHandles(cornersBox(mark), true);
  if (isLine(mark)) {
    const out: { handle: Handle; x: number; y: number }[] = [
      { handle: 'start', x: mark.x1, y: mark.y1 },
      { handle: 'end', x: mark.x2, y: mark.y2 },
    ];
    if (showsBend(mark)) out.push({ handle: 'bend', ...bendPointOf(mark) });
    return out;
  }
  if (mark.kind === 'text') return boxHandles(paddedTextBox(mark, measure), false);
  return [];
}

/** How near a handle a press must be: max(4.5, min(8 or 16 for touch, a share of the mark's size)). */
export function handleReach(mark: AnnotationMark, coarse = false, measure: MeasureText = roughMeasure): number {
  const cap = coarse ? 16 : 8;
  let s: number;
  if (isLine(mark)) {
    const a = { x: mark.x1, y: mark.y1 };
    const b = { x: mark.x2, y: mark.y2 };
    if (showsBend(mark)) {
      const bend = bendPointOf(mark);
      s = Math.max(distance(bend, a), distance(bend, b)) / 3;
    } else s = distance(a, b) / 4;
  } else {
    const box = mark.kind === 'text' ? paddedTextBox(mark, measure) : isBox(mark) ? cornersBox(mark) : { x: 0, y: 0, w: 0, h: 0 };
    s = Math.min(Math.min(box.w, box.h) / 4, box.w >= HANDLE_ROOM ? box.w / 6 : Infinity, box.h >= HANDLE_ROOM ? box.h / 6 : Infinity);
  }
  return Math.max(4.5, Math.min(cap, s));
}

/** The handle of the selected mark under a press: the bend handle first, else the nearest within reach. */
export function handleAt(mark: AnnotationMark, p: Pt, coarse = false, measure: MeasureText = roughMeasure): { handle: Handle; x: number; y: number } | null {
  const handles = handlesOf(mark, measure);
  if (handles.length === 0) return null;
  const reach = handleReach(mark, coarse, measure);
  const bend = handles.find((h) => h.handle === 'bend');
  if (bend && distance(bend, p) <= reach) return bend;
  let best: { handle: Handle; x: number; y: number } | null = null;
  let bestDistance = Infinity;
  for (const h of handles) {
    const d = distance(h, p);
    if (d <= reach && d < bestDistance) {
      best = h;
      bestDistance = d;
    }
  }
  return best;
}

/** The cursor over a handle. */
export function handleCursor(handle: Handle): string {
  switch (handle) {
    case 'nw':
    case 'se':
      return 'nwse-resize';
    case 'ne':
    case 'sw':
      return 'nesw-resize';
    case 'n':
    case 's':
      return 'ns-resize';
    case 'e':
    case 'w':
      return 'ew-resize';
    default:
      return 'crosshair';
  }
}

/* -------------------------------------------------------------------------- */
/* Constraints                                                                 */
/* -------------------------------------------------------------------------- */

/** `p` turned about `start` to the nearest multiple of 45°, at the same distance. */
export function snap45(start: Pt, p: Pt): Pt {
  const dx = p.x - start.x;
  const dy = p.y - start.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return { ...p };
  const step = Math.PI / 4;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  return { x: start.x + length * Math.cos(angle), y: start.y + length * Math.sin(angle) };
}

/** The corner opposite `start` of the square on the drag: side max(|dx|, |dy|), in the drag's signs (0 counts as +). */
export function squareCorner(start: Pt, p: Pt): Pt {
  const dx = p.x - start.x;
  const dy = p.y - start.y;
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  return { x: start.x + (dx < 0 ? -side : side), y: start.y + (dy < 0 ? -side : side) };
}

/** A shape dragged from `start` to `p` (Shift: 45° for lines, square for boxes). */
export function draggedShape<M extends ShapeMark>(mark: M, start: Pt, p: Pt, shift: boolean): M {
  const end = !shift ? p : isLine(mark) ? snap45(start, p) : squareCorner(start, p);
  return { ...mark, x1: start.x, y1: start.y, x2: end.x, y2: end.y };
}

/** A drawn shape is kept: its chord or diagonal is at least {@link SHAPE_MIN} and its corners differ. */
export const keepsShape = (mark: ShapeMark): boolean => Math.hypot(mark.x2 - mark.x1, mark.y2 - mark.y1) >= SHAPE_MIN && (mark.x1 !== mark.x2 || mark.y1 !== mark.y2);

/* -------------------------------------------------------------------------- */
/* Moving                                                                      */
/* -------------------------------------------------------------------------- */

export function moveMark<M extends AnnotationMark>(mark: M, dx: number, dy: number): M {
  switch (mark.kind) {
    case 'freehand':
      return { ...mark, points: mark.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) };
    case 'step':
    case 'text':
      return { ...mark, x: mark.x + dx, y: mark.y + dy };
    default:
      return { ...mark, x1: mark.x1 + dx, y1: mark.y1 + dy, x2: mark.x2 + dx, y2: mark.y2 + dy };
  }
}

/** The centre a move keeps inside: the text box's, the stamp's, the middle of the defining points (a bend's included). */
export function centerOf(mark: AnnotationMark, measure: MeasureText = roughMeasure): Pt {
  switch (mark.kind) {
    case 'step':
      return { x: mark.x, y: mark.y };
    case 'text': {
      const b = textBox(mark, measure);
      return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    }
    case 'freehand': {
      const xs = mark.points.map((p) => p.x);
      const ys = mark.points.map((p) => p.y);
      return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
    }
    default: {
      const points = [{ x: mark.x1, y: mark.y1 }, { x: mark.x2, y: mark.y2 }];
      if (isLine(mark) && mark.bend) points.push(bendPointOf(mark));
      const xs = points.map((p) => p.x);
      const ys = points.map((p) => p.y);
      return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
    }
  }
}

/**
 * A move's offset, held so the mark's centre stays inside `bounds`: dx within [min(left − cx, 0), max(right − cx, 0)]
 * (a centre already outside is never pulled in). Without bounds the offset stands.
 */
export function clampMove(mark: AnnotationMark, dx: number, dy: number, bounds: AnnotationBox | null, measure: MeasureText = roughMeasure): Pt {
  if (!bounds) return { x: dx, y: dy };
  const c = centerOf(mark, measure);
  const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi);
  return {
    x: clamp(dx, Math.min(bounds.x - c.x, 0), Math.max(bounds.x + bounds.w - c.x, 0)),
    y: clamp(dy, Math.min(bounds.y - c.y, 0), Math.max(bounds.y + bounds.h - c.y, 0)),
  };
}

/** A stamp's centre kept so the whole stamp and its rim stay inside `bounds` (an axis narrower than it is left). */
export function clampStep<M extends Pick<StepMark, 'x' | 'y' | 'size'>>(mark: M, bounds: AnnotationBox | null): M {
  if (!bounds) return mark;
  const r = mark.size / 2 + STEP_RIM;
  const axis = (v: number, lo: number, size: number): number => (size < 2 * r ? v : Math.min(Math.max(v, lo + r), lo + size - r));
  return { ...mark, x: axis(mark.x, bounds.x, bounds.w), y: axis(mark.y, bounds.y, bounds.h) };
}

/**
 * A text label's corner kept so the label (`w` by `h`) stays inside `bounds`: pulled back from the right and bottom
 * edges first, then the left and top win when it is wider or taller than they are. Without bounds it stands.
 */
export function clampText(at: Pt, w: number, h: number, bounds: AnnotationBox | null): Pt {
  if (!bounds) return at;
  const axis = (v: number, lo: number, room: number, size: number): number => Math.max(lo, Math.min(v, lo + room - size));
  return { x: axis(at.x, bounds.x, bounds.w, w), y: axis(at.y, bounds.y, bounds.h, h) };
}

/* -------------------------------------------------------------------------- */
/* Resizing                                                                    */
/* -------------------------------------------------------------------------- */

const OPPOSITE: Partial<Record<Handle, Handle>> = { nw: 'se', ne: 'sw', se: 'nw', sw: 'ne' };

/**
 * A rectangle or an ellipse with a handle dragged to `t`: an edge moves its side only (and may cross the opposite
 * one); a corner moves against the opposite corner, squared with Shift.
 */
export function resizeBox<M extends ShapeMark>(mark: M, handle: Handle, t: Pt, shift: boolean): M {
  const b = cornersBox(mark);
  let [left, top, right, bottom] = [b.x, b.y, b.x + b.w, b.y + b.h];
  switch (handle) {
    case 'n':
      top = t.y;
      break;
    case 's':
      bottom = t.y;
      break;
    case 'w':
      left = t.x;
      break;
    case 'e':
      right = t.x;
      break;
    default: {
      const fixed = OPPOSITE[handle];
      if (!fixed) return mark;
      const anchor = { x: fixed.includes('w') ? left : right, y: fixed.includes('n') ? top : bottom };
      const corner = shift ? squareCorner(anchor, t) : t;
      return { ...mark, x1: anchor.x, y1: anchor.y, x2: corner.x, y2: corner.y };
    }
  }
  return { ...mark, x1: left, y1: top, x2: right, y2: bottom };
}

/**
 * A text label with a corner dragged to `t`: its size scales evenly by the larger reach (never under 8 px, or its
 * size when already smaller), and the opposite corner of its padded box stays put.
 */
export function resizeText<M extends TextMark>(mark: M, handle: Handle, t: Pt, measure: MeasureText = roughMeasure): M {
  const box = textBox(mark, measure);
  if (box.h <= 0 || mark.size <= 0) return mark;
  const padded = { x: box.x - TEXT_PAD, y: box.y - TEXT_PAD, w: box.w + 2 * TEXT_PAD, h: box.h + 2 * TEXT_PAD };
  const fixed = OPPOSITE[handle];
  if (!fixed) return mark;
  const anchor = { x: fixed.includes('w') ? padded.x : padded.x + padded.w, y: fixed.includes('n') ? padded.y : padded.y + padded.h };
  const sx = handle.includes('e') ? 1 : -1;
  const sy = handle.includes('s') ? 1 : -1;
  const reachX = (t.x - anchor.x) * sx - 2 * TEXT_PAD;
  const reachY = (t.y - anchor.y) * sy - 2 * TEXT_PAD;
  const k = Math.max(box.w > 0 ? reachX / box.w : -Infinity, reachY / box.h);
  const size = Math.max(Math.min(SIZE_MIN, mark.size), mark.size * k);
  const w = measure(mark.text, size);
  const h = mark.text.split('\n').length * LINE_HEIGHT * size;
  const x = sx > 0 ? anchor.x + TEXT_PAD : anchor.x - TEXT_PAD - w;
  const y = sy > 0 ? anchor.y + TEXT_PAD : anchor.y - TEXT_PAD - h;
  return { ...mark, size, x, y };
}

/** A line's end (start or end) dragged to `t` (Shift: 45° about the other end); its bend is kept. */
export function moveLineEnd<M extends ShapeMark>(mark: M, handle: 'start' | 'end', t: Pt, shift: boolean): M {
  const other = handle === 'start' ? { x: mark.x2, y: mark.y2 } : { x: mark.x1, y: mark.y1 };
  const p = shift ? snap45(other, t) : t;
  return handle === 'start' ? { ...mark, x1: p.x, y1: p.y } : { ...mark, x2: p.x, y2: p.y };
}

/** A line bent through `t`; within 4 px of the chord's middle it straightens. */
export function bendLine<M extends ShapeMark>(mark: M, t: Pt): M {
  const middle = { x: (mark.x1 + mark.x2) / 2, y: (mark.y1 + mark.y2) / 2 };
  const { bend: _, ...straight } = mark;
  if (distance(middle, t) <= BEND_SNAP) return straight as M;
  const bend = bendFromPoint({ x: mark.x1, y: mark.y1 }, { x: mark.x2, y: mark.y2 }, t);
  return bend ? { ...mark, bend } : mark;
}

/** A selected mark with one of its handles dragged to `t`. */
export function dragHandle<M extends AnnotationMark>(mark: M, handle: Handle, t: Pt, shift: boolean, measure: MeasureText = roughMeasure): M {
  if (mark.kind === 'text') return resizeText(mark, handle, t, measure) as M;
  if (isBox(mark)) return resizeBox(mark, handle, t, shift) as M;
  if (isLine(mark)) {
    if (handle === 'bend') return bendLine(mark, t) as M;
    if (handle === 'start' || handle === 'end') return moveLineEnd(mark, handle, t, shift) as M;
  }
  return mark;
}

/** Whether a resized shape still has two different corners. */
export const degenerate = (mark: AnnotationMark): boolean => (isBox(mark) || isLine(mark)) && mark.x1 === mark.x2 && mark.y1 === mark.y2;

/**
 * A selected mark resized from the keyboard by `by` px (Ctrl/Cmd + arrows): a text's or stamp's size by dx + dy, a
 * line's end moved, a box's width and height from its top-left; never below 8 (or the current size, when smaller).
 */
export function keyResize<M extends AnnotationMark>(mark: M, dx: number, dy: number, bounds: AnnotationBox | null): M {
  switch (mark.kind) {
    case 'text':
      return { ...mark, size: Math.max(Math.min(SIZE_MIN, mark.size), mark.size + dx + dy) };
    case 'step': {
      const size = Math.max(Math.min(SIZE_MIN, mark.size), mark.size + dx + dy);
      return clampStep({ ...mark, size }, bounds) as M;
    }
    case 'line':
    case 'arrow':
      return { ...mark, x2: mark.x2 + dx, y2: mark.y2 + dy };
    case 'rect':
    case 'ellipse': {
      const b = cornersBox(mark);
      const w = Math.max(Math.min(SIZE_MIN, b.w), b.w + dx);
      const h = Math.max(Math.min(SIZE_MIN, b.h), b.h + dy);
      return { ...mark, x1: b.x, y1: b.y, x2: b.x + w, y2: b.y + h };
    }
    default:
      return mark;
  }
}

/** A stamp at a new stroke width: its size follows (round(16 + 2 × width)), kept inside. */
export function restampSize<M extends StepMark>(mark: M, widthPx: number, bounds: AnnotationBox | null): M {
  return clampStep({ ...mark, size: stepSize(widthPx) }, bounds);
}
