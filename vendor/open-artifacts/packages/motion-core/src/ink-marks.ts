/**
 * What a comment's strokes are (a line, an arrow, an oval, a rectangle, a cross-out, a scribble, a sketch) and the
 * words that tell the agent of them: "drawing: oval at 40% across, 30% down; line from oval to 80% across, 20% down".
 * Points are in pixels of the picture as drawn on.
 */

import {
  bendAngle,
  bendCosine,
  between,
  boundsOf,
  evenPoints,
  gap,
  keyPoints,
  minus,
  offLine,
  pathLength,
  plus,
  size,
  times,
  dot,
  type InkPoint,
} from './ink-geometry.ts';
import type { InkArea } from './ink-codec.ts';

export { boundsOf } from './ink-geometry.ts';

interface Ends {
  from: InkPoint;
  to: InkPoint;
}

export type InkMark =
  | { kind: 'oval' | 'rectangle' | 'scribble' | 'sketch' | 'cross-out'; box: InkArea }
  /** A line dragged out from where the comment began. */
  | { kind: 'line'; box: InkArea; drag: Ends }
  | ({ kind: 'line' } & Ends)
  /** `headed`: drawn with a head; `added`: the head was a stroke of its own. */
  | ({ kind: 'arrow'; bend?: InkPoint; headed?: boolean; added?: boolean } & Ends);

/** Pixel sizes the reading goes by. */
const PX = { short: 50, long: 60, touch: 22, shortestLine: 24, tick: 14, endReach: 24 } as const;
const STRAIGHT_SHARE = 0.95;
const MOST_SAID = 6;
const WORDS_MOST_BYTES = 300;

const centerOf = (box: InkArea): InkPoint => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });
const lastOf = (points: readonly InkPoint[]): InkPoint => points[points.length - 1]!;

/** The cosines of the turns at each key point. */
function turnsAt(keys: readonly InkPoint[]): number[] {
  return keys.slice(1, -1).map((key, i) => bendCosine(keys[i]!, key, keys[i + 2]!));
}

/** How far the stroke turns in all (radians), sharp turns back left out. */
function totalTurn(points: readonly InkPoint[]): number {
  const keys = keyPoints(points, 2);
  let sum = 0;
  for (let i = 1; i < keys.length - 1; i += 1) {
    const angle = bendAngle(keys[i - 1]!, keys[i]!, keys[i + 1]!);
    sum += Math.abs(angle) < 1.9 ? angle : 0;
  }
  return Math.abs(sum);
}

/** Where a drawn arrow head begins: a sharp turn back by the end of a long enough stroke. */
function arrowHead(points: readonly InkPoint[]): InkPoint | undefined {
  const keys = keyPoints(points, 4);
  let from = keys.length - 1;
  // Step back over the short pieces of a head at the stroke's end (four at most).
  while (from > 1 && keys.length - from <= 4 && gap(keys[from]!, keys[from - 1]!) < PX.short) from -= 1;
  return keys.slice(Math.max(from, 1), -1).find((key, n) => {
    const i = Math.max(from, 1) + n;
    return gap(points[0]!, key) > PX.long && gap(key, keys[i + 1]!) > 7 && bendCosine(keys[i - 1]!, key, keys[i + 1]!) < -0.3;
  });
}

/** A first stroke pulled out as a line: straight (maybe with a short tick at its end), or with one square corner. */
function pulledLine(points: readonly InkPoint[]): boolean {
  const first = points[0]!;
  const last = lastOf(points);
  const span = minus(last, first);
  const [lo, hi] = [Math.min(Math.abs(span.x), Math.abs(span.y)), Math.max(Math.abs(span.x), Math.abs(span.y))];
  if (hi < PX.shortestLine || lo < 15 + hi / 40) return false;
  const tipAt = points.reduce((best, point, i) => (gap(first, point) > gap(first, points[best]!) ? i : best), 0);
  const tip = points[tipAt]!;
  const reach = gap(first, tip);
  const tail = gap(tip, last);
  if (pathLength(points.slice(tipAt)) > 1.3 * tail + 6) return false;
  const straightOut = reach > STRAIGHT_SHARE * pathLength(points.slice(0, tipAt + 1));
  if (straightOut && tail * 4 < reach && (tail <= PX.tick || offLine(first, tip, last) < 0.3 * tail)) return true;
  const keys = keyPoints(points, Math.max(6, gap(first, last) / 25));
  if (keys.length !== 3) return false;
  const corner = keys[1]!;
  const cos = bendCosine(first, corner, last);
  const squareOn = (a: InkPoint, b: InkPoint): boolean => {
    const d = minus(b, a);
    return Math.min(Math.abs(d.x), Math.abs(d.y)) < size(d) / 5;
  };
  const hooked = gap(corner, last) * 4 < gap(first, corner) && cos > -0.3;
  return hooked || (Math.abs(cos) < 0.3 && squareOn(first, corner) && squareOn(corner, last));
}

/** A closed stroke nearer the sides of its box than the ellipse in the box. */
function boxy(points: readonly InkPoint[], box: InkArea): boolean {
  const middle = centerOf(box);
  const half = { x: box.w / 2 || 1, y: box.h / 2 || 1 };
  let fromEllipse = 0;
  let fromBox = 0;
  for (const point of evenPoints(points, 48)) {
    const off = minus(point, middle);
    const unit = { x: Math.abs(off.x) / half.x, y: Math.abs(off.y) / half.y };
    fromEllipse += Math.abs(size(unit) - 1);
    fromBox += Math.abs(Math.max(unit.x, unit.y) - 1);
  }
  return fromBox < 0.8 * fromEllipse;
}

function arrowAlong(points: readonly InkPoint[]): Extract<InkMark, { kind: 'arrow' }> {
  const [from, through, to] = evenPoints(points, 3) as [InkPoint, InkPoint, InkPoint];
  if (offLine(from, to, through) < Math.max(10, 0.06 * gap(from, to))) return { kind: 'arrow', from, to };
  // The control point of a curve from `from` to `to` that passes through `through`.
  return { kind: 'arrow', from, to, bend: minus(times(through, 2), between(from, to)) };
}

function readStroke(points: readonly InkPoint[], first: boolean): InkMark {
  const box = boundsOf(points);
  const extent = Math.max(box.w, box.h);
  const start = points[0]!;
  const end = lastOf(points);
  const opening = gap(start, end);
  const turns = turnsAt(keyPoints(points, Math.max(3, extent * 0.06)));
  const sharp = turns.filter((cos) => cos < -0.5).length;
  const turned = totalTurn(points);
  if (first && pulledLine(points)) return { kind: 'line', box: boundsOf([start, end]), drag: { from: start, to: end } };
  const head = turned > 4.6 ? undefined : arrowHead(points);
  if (head !== undefined && sharp <= 3) return { ...arrowAlong(points.slice(0, points.indexOf(head) + 1)), headed: true };
  if (sharp >= 3) return { kind: 'scribble', box };
  const length = pathLength(points);
  const loops = opening < 0.3 * extent || turned > 4.6 || (turned > 3 && opening < 0.5 * extent);
  if (loops && length > 1.6 * extent && Math.min(box.w, box.h) > 10) return { kind: boxy(points, box) ? 'rectangle' : 'oval', box };
  if (opening < PX.shortestLine || opening < 0.72 * length || turns.some((cos) => cos < 0.45)) return { kind: 'sketch', box };
  const wavy = points.some((point) => offLine(start, end, point) > Math.max(10, 0.06 * box.w));
  if (wavy || box.h >= 0.16 * box.w) return arrowAlong(points);
  const level = box.y + box.h / 2;
  return { kind: 'line', from: { x: start.x, y: level }, to: { x: end.x, y: level } };
}

const endsOf = (mark: InkMark): Ends | undefined => ('drag' in mark ? mark.drag : 'from' in mark ? mark : undefined);
const straight = (mark: InkMark): boolean => !('from' in mark) || (!('headed' in mark && mark.headed) && !('bend' in mark && mark.bend));

/** Two straight marks of about one length crossing near their middles. */
function crossing(a: Ends, b: Ends): boolean {
  const [va, vb] = [minus(a.to, a.from), minus(b.to, b.from)];
  const [la, lb] = [size(va), size(vb)];
  const longer = Math.max(la, lb);
  const lined = Math.abs(dot(va, vb)) / (la * lb || 1);
  return 2 * Math.min(la, lb) > longer && lined < 0.9 && gap(between(a.from, a.to), between(b.from, b.to)) < 0.3 * longer;
}

/** A short stroke touching one end of a long line before it: that line's head. */
function headFor(before: InkMark, line: Ends, points: readonly InkPoint[], mark: InkMark): InkMark | null {
  const box = boundsOf(points);
  if (mark.kind === 'oval' || Math.max(box.w, box.h) >= PX.short || gap(line.from, line.to) <= PX.long) return null;
  const touches = (point: InkPoint): boolean => points.some((each) => gap(each, point) < PX.touch);
  const ends = touches(line.to) ? line : touches(line.from) ? { from: line.to, to: line.from } : null;
  if (ends === null) return null;
  const bend = 'bend' in before && before.bend !== undefined ? { bend: before.bend } : {};
  return { kind: 'arrow', from: ends.from, to: ends.to, ...bend, headed: true, added: true };
}

/** The marks the strokes make: two crossing strokes are a cross-out, a short stroke at a line's end is its head. */
export function inkMarks(strokes: readonly (readonly InkPoint[])[]): InkMark[] {
  const marks: InkMark[] = [];
  for (const points of strokes) {
    const mark = readStroke(points, marks.length === 0);
    const before = marks.at(-1);
    const earlier = before && endsOf(before);
    const now = endsOf(mark);
    if (before && earlier && now && straight(before) && straight(mark) && crossing(earlier, now)) {
      marks[marks.length - 1] = { kind: 'cross-out', box: boundsOf([earlier.from, earlier.to, now.from, now.to]) };
      continue;
    }
    const headed = before && earlier ? headFor(before, earlier, points, mark) : null;
    if (headed !== null) marks[marks.length - 1] = headed;
    else marks.push(mark);
  }
  return marks;
}

/** A mark that closes the drawing at once: a ring, a box, a cross-out, or an arrow drawn with its head. */
export const marksSomething = (mark: InkMark): boolean =>
  mark.kind === 'oval' || mark.kind === 'rectangle' || mark.kind === 'cross-out' || (mark.kind === 'arrow' && mark.headed === true && mark.added !== true);

/** An arrow drawn without a head: another stroke may still give it one. */
export const awaitsHead = (mark: InkMark): boolean => mark.kind === 'arrow' && mark.headed !== true;

const percentOf = (fraction: number): string => `${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%`;
const utf8 = new TextEncoder();
const bytes = (text: string): number => utf8.encode(text).length;

/** The text cut to `most` bytes, with an ellipsis when cut. */
export function cutToBytes(text: string, most: number): string {
  if (bytes(text) <= most) return text;
  const chars = Array.from(text);
  let keep = chars.length;
  while (keep > 0 && bytes(`${chars.slice(0, keep).join('').trimEnd()}…`) > most) keep -= 1;
  return `${chars.slice(0, keep).join('').trimEnd()}…`;
}

/** "drawing: a; b; +n more": as many of the parts as `fits` allows, the rest counted. */
function drawingText(parts: readonly string[], hidden: number, fits: (text: string) => boolean): string | null {
  for (let count = parts.length; count > 0; count -= 1) {
    const left = hidden + parts.length - count;
    const text = `drawing: ${parts.slice(0, count).join('; ')}${left > 0 ? `; +${left} more` : ''}`;
    if (fits(text)) return text;
  }
  return null;
}

/** The words for the marks on the bare picture (`picture`: its size in pixels), at most six marks and 300 bytes. */
export function inkWords(marks: readonly InkMark[], picture: { width: number; height: number }): string {
  const place = (point: InkPoint): string => `${percentOf(point.x / picture.width)} across, ${percentOf(point.y / picture.height)} down`;
  // An end inside (or just by) an oval or a rectangle is said to be at it.
  const ringed = (point: InkPoint): string | undefined =>
    marks.find((other) => {
      if (other.kind !== 'oval' && other.kind !== 'rectangle') return false;
      const off = minus(point, centerOf(other.box));
      return Math.abs(off.x) < other.box.w / 2 + PX.endReach && Math.abs(off.y) < other.box.h / 2 + PX.endReach;
    })?.kind;
  const at = (point: InkPoint): string => ringed(point) ?? place(point);
  const say = (mark: InkMark): string => {
    if ('drag' in mark) return `line from ${at(mark.drag.from)} to ${at(mark.drag.to)}`;
    if ('box' in mark) return `${mark.kind} at ${place(centerOf(mark.box))}`;
    return `${mark.kind === 'arrow' && mark.headed ? 'arrow' : 'line'} from ${at(mark.from)} to ${at(mark.to)}`;
  };
  const said = marks.slice(0, MOST_SAID).map(say);
  const fits = (text: string): boolean => bytes(text) <= WORDS_MOST_BYTES;
  return drawingText(said, marks.length - said.length, fits) ?? cutToBytes(drawingText(said.slice(0, 1), marks.length - 1, () => true) ?? '', WORDS_MOST_BYTES);
}

/** The drawing's words put before a comment's detail, as many marks as fit in `most` bytes with it. */
export function withInkWords(detail: string, words: string, most: number): string {
  const parts = words.replace(/^drawing: /, '').split('; ');
  const tail = parts.at(-1) ?? '';
  const hidden = tail.startsWith('+') && tail.endsWith(' more') ? Number(tail.slice(1, -5)) : NaN;
  if (Number.isInteger(hidden)) parts.pop();
  const room = most - bytes(`; ${detail}`);
  const text = drawingText(parts, Number.isInteger(hidden) ? hidden : 0, (candidate) => bytes(candidate) <= room);
  return text === null ? detail : `${text}; ${detail}`;
}

/** The mark with every point moved by `move`. */
export function moveMark(mark: InkMark, move: (point: InkPoint) => InkPoint): InkMark {
  if (mark.kind === 'arrow') return { ...mark, from: move(mark.from), to: move(mark.to), ...(mark.bend !== undefined ? { bend: move(mark.bend) } : {}) };
  if ('from' in mark) return { ...mark, from: move(mark.from), to: move(mark.to) };
  const corner = plus({ x: mark.box.x, y: mark.box.y }, { x: mark.box.w, y: mark.box.h });
  const box = boundsOf([move(mark.box), move(corner)]);
  return 'drag' in mark ? { ...mark, box, drag: { from: move(mark.drag.from), to: move(mark.drag.to) } } : { ...mark, box };
}
