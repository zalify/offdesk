/**
 * Marks drawn with a comment, kept in its anchor. A stroke is kept as where it starts, one step length, and a run of
 * headings (one of 36, a base-36 character per step), in anchor segments of at most 24 characters:
 *
 * - the first stroke's first segment: `id`, the box's width and height in pixels, then the stroke;
 * - each further stroke's first segment: `is`, then the stroke;
 * - a stroke that runs on: `ic` and more headings.
 *
 * A stroke is its start (two base-36 pairs), its step (one pair) and its headings.
 */

import { between, evenPoints, gap, pathLength, plus, times, type InkPoint } from './ink-geometry.ts';

export type { InkPoint } from './ink-geometry.ts';
export { evenPoints, pathLength as inkLength } from './ink-geometry.ts';

/** A box as fractions of the picture. */
export interface InkArea {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const INK_SEGMENT_LENGTH = 24;
const RUN_ON = INK_SEGMENT_LENGTH - 2;
const PAIR_TOP = 36 * 36 - 1;
const HEADINGS = 36;
const STEPS: Scale = { low: 0.0001, high: 2 };
const SIZES: Scale = { low: 1, high: 10_000 };
/** How far a stroke may leave its box when it is read back, as a share of the box's longer side. */
const SPILL = 0.05;
const CURVE_POINTS = 4;
/** Turns sharper than this keep their corner when a stroke is read back. */
const CORNER = Math.cos(Math.PI / 4);
const FEWEST_TO_EASE = 19;

interface Scale {
  low: number;
  high: number;
}

/** Two base-36 characters for a share 0…1. */
const pairOf = (share: number): string => {
  const kept = Number.isFinite(share) ? Math.min(1, Math.max(0, share)) : 0;
  return Math.round(kept * PAIR_TOP).toString(36).padStart(2, '0');
};
const shareOf = (pair: string): number => parseInt(pair, 36) / PAIR_TOP;
const isCode = (text: string): boolean => text.length > 0 && [...text].every((char) => (char >= '0' && char <= '9') || (char >= 'a' && char <= 'z'));
/** A value on a log scale, as a pair. */
const scaled = (value: number, { low, high }: Scale): string => pairOf(Math.log(Math.max(low, value) / low) / Math.log(high / low));
const unscaled = (pair: string, { low, high }: Scale): number => low * Math.pow(high / low, shareOf(pair));

const headingOf = (code: number): InkPoint => {
  const angle = (2 * Math.PI * code) / HEADINGS;
  return { x: Math.cos(angle), y: Math.sin(angle) };
};

/** Where a reader of the headings is, one step at a time. */
class Pen {
  readonly line: InkPoint[];
  private at: InkPoint;
  private readonly step: number;
  constructor(at: InkPoint, step: number) {
    this.at = at;
    this.step = step;
    this.line = [at];
  }

  /** The heading code nearest to `point`, and the pen moved one step that way. */
  toward(point: InkPoint): string {
    const turns = Math.atan2(point.y - this.at.y, point.x - this.at.x) / (2 * Math.PI);
    const code = (Math.round(turns * HEADINGS) % HEADINGS + HEADINGS) % HEADINGS;
    this.go(code);
    return code.toString(36);
  }

  go(code: number): void {
    this.at = plus(this.at, times(headingOf(code), this.step));
    this.line.push(this.at);
  }
}

/** The stroke as curves through the midpoints of its points. */
function rounded(points: readonly InkPoint[]): InkPoint[] {
  if (points.length < 2) return [...points];
  const out: InkPoint[] = [points[0]!];
  let from = points[0]!;
  for (let i = 1; i < points.length - 1; i += 1) {
    const pull = points[i]!;
    const to = between(pull, points[i + 1]!);
    for (let k = 1; k <= CURVE_POINTS; k += 1) {
      const t = k / CURVE_POINTS;
      out.push(between(between(from, pull, t), between(pull, to, t), t));
    }
    from = to;
  }
  out.push(points[points.length - 1]!);
  return out;
}

/** Takes the stairs out of a read-back stroke (two shrink and swell passes), keeping its corners. */
function eased(points: readonly InkPoint[]): InkPoint[] {
  if (points.length < FEWEST_TO_EASE) return [...points];
  let line = [...points];
  for (const pull of [0.5, -0.53, 0.5, -0.53]) {
    line = line.map((point, i, all) => {
      const prev = all[i - 1];
      const next = all[i + 1];
      if (prev === undefined || next === undefined) return point;
      const inward = plus(times(point, -1), between(prev, next));
      const straightOn = ((point.x - prev.x) * (next.x - point.x) + (point.y - prev.y) * (next.y - point.y)) / (gap(prev, point) * gap(point, next) || 1);
      return straightOn < CORNER ? point : plus(point, times(inward, pull));
    });
  }
  return line;
}

/** Between picture fractions in the box and a frame whose longer side is 1, so strokes keep their shape. */
class BoxFrame {
  private readonly box: InkArea;
  private readonly wide: number;
  private readonly tall: number;
  constructor(box: InkArea, width: number, height: number) {
    this.box = box;
    const long = Math.max(width, height);
    this.wide = width / long;
    this.tall = height / long;
  }

  into(point: InkPoint): InkPoint {
    const { box } = this;
    return { x: box.w > 0 ? ((point.x - box.x) / box.w) * this.wide : 0, y: box.h > 0 ? ((point.y - box.y) / box.h) * this.tall : 0 };
  }

  out(point: InkPoint): InkPoint {
    const { box } = this;
    const hold = (value: number, most: number): number => Math.max(-SPILL, Math.min(most + SPILL, value)) / most;
    return { x: box.x + hold(point.x, this.wide) * box.w, y: box.y + hold(point.y, this.tall) * box.h };
  }
}

/** One stroke as `count` segments, the first starting with `lead`. */
function writeStroke(lead: string, points: readonly InkPoint[], count: number): string[] {
  const firstRoom = INK_SEGMENT_LENGTH - lead.length - 6;
  const steps = firstRoom + RUN_ON * (count - 1);
  const path = evenPoints(rounded(points), steps + 1);
  const start = pairOf(points[0]!.x) + pairOf(points[0]!.y);
  const step = scaled(pathLength(path) / steps, STEPS);
  // The pen moves as a reader will move it, so each heading makes up for the ones before.
  const pen = new Pen({ x: shareOf(start.slice(0, 2)), y: shareOf(start.slice(2, 4)) }, unscaled(step, STEPS));
  const headings = path
    .slice(1)
    .map((point) => pen.toward(point))
    .join('');
  const runs = Array.from({ length: count - 1 }, (_, n) => 'ic' + headings.slice(firstRoom + n * RUN_ON, firstRoom + (n + 1) * RUN_ON));
  return [lead + start + step + headings.slice(0, firstRoom), ...runs];
}

/**
 * The strokes (picture fractions) in `box` as at most `most` segments, without the `:nth-of-type(1)` ending; the
 * longest strokes get the spare segments. `picture` is the picture's size in pixels as drawn on.
 */
export function encodeInk(strokes: readonly (readonly InkPoint[])[], box: InkArea, most: number, picture: { width: number; height: number }): string[] {
  const sizes = scaled(box.w * picture.width, SIZES) + scaled(box.h * picture.height, SIZES);
  const frame = new BoxFrame(box, unscaled(sizes.slice(0, 2), SIZES), unscaled(sizes.slice(2), SIZES));
  const kept = strokes
    .filter((stroke) => stroke.length >= 2)
    .slice(0, Math.max(0, most))
    .map((stroke) => stroke.map((point) => frame.into(point)));
  const counts = kept.map(() => 1);
  const lengths = kept.map((stroke) => pathLength(stroke));
  // Characters for headings each stroke has now.
  const room = (i: number): number => (i === 0 ? 12 : 16) + RUN_ON * (counts[i]! - 1);
  for (let spare = most - kept.length; spare > 0; spare -= 1) {
    const needs = lengths.map((length, i) => length / room(i));
    counts[needs.indexOf(Math.max(...needs))] += 1;
  }
  return kept.flatMap((stroke, i) => writeStroke(i === 0 ? `id${sizes}` : 'is', stroke, counts[i]!));
}

/** The strokes the segments draw in `box` (picture fractions), and the size in pixels of the picture they were drawn on. */
export function decodeInk(segments: readonly string[], box: InkArea): { strokes: InkPoint[][]; picture: { width: number; height: number } } | null {
  const head = segments[0] ?? '';
  if (!head.startsWith('id') || head.length < 6 || !isCode(head.slice(2, 6))) return null;
  const width = unscaled(head.slice(2, 4), SIZES);
  const height = unscaled(head.slice(4, 6), SIZES);
  const frame = new BoxFrame(box, width, height);
  const pens: Pen[] = [];
  let pen: Pen | null = null;
  segments.forEach((segment, i) => {
    const body = i === 0 ? segment.slice(6) : segment.slice(2);
    const kind = i === 0 ? 'is' : segment.slice(0, 2);
    let headings = '';
    if (kind === 'is' && body.length >= 6 && isCode(body)) {
      pen = new Pen({ x: shareOf(body.slice(0, 2)), y: shareOf(body.slice(2, 4)) }, unscaled(body.slice(4, 6), STEPS));
      pens.push(pen);
      headings = body.slice(6);
    } else if (kind === 'ic' && pen !== null && isCode(body)) headings = body;
    else pen = null;
    for (const char of headings) (pen as Pen | null)?.go(parseInt(char, 36));
  });
  return {
    strokes: pens.filter((one) => one.line.length > 1).map((one) => eased(one.line).map((point) => frame.out(point))),
    picture: { width: width / Math.max(box.w, 1e-6), height: height / Math.max(box.h, 1e-6) },
  };
}

/** An SVG path through the points: curves through their midpoints. */
export function inkPath(points: readonly InkPoint[]): string {
  if (points.length === 0) return '';
  const xy = (point: InkPoint): string => `${point.x.toFixed(1)} ${point.y.toFixed(1)}`;
  const curves = points.slice(1, -1).map((point, i) => `Q${xy(point)} ${xy(between(point, points[i + 2]!))}`);
  return `M${xy(points[0]!)}${curves.join('')}L${xy(points[points.length - 1]!)}`;
}
