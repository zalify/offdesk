/**
 * Rubbing out part of a stroke: the eraser passes along a segment with a
 * reach, and every stroke it crosses is cut where it passed. A stroke is cut
 * along the curve it is drawn with (its points are smoothed through their
 * midpoints when it has no widths), with extra points where the eraser's
 * edge crosses it, so the cut ends sit at the edge. Bits shorter than
 * {@link SHORTEST_PIECE} or half the pen's width are dropped.
 */

import {
  MAX_STROKE_POINTS,
  boxCenter,
  chiselHalf,
  decodeWidthCode,
  elementBounds,
  elementLayoutBox,
  elementTurn,
  isElementLocked,
  normalizeStrokePoints,
  recordStrokeReplay,
  resolveStrokeReplay,
  rotatePointAround,
  type BoardElement,
  type ElementId,
  type Point,
  type StrokeElement,
} from '@openartifactsai/whiteboard-core';

/** The shortest piece kept, board pixels. */
export const SHORTEST_PIECE = 1.5;
/** A stroke cut into more pieces than this is left as it was. */
export const MOST_PIECES = 120;
/** How finely a crossed segment is looked at, board pixels. */
const CROSSING_STEP = 2;
/** Most points looked at along one segment. */
const MOST_CROSSING_POINTS = 200;
/** How far a smoothed curve may stray from the points standing in for it, board pixels. */
const CURVE_TOLERANCE = 0.5;
/** Most points one bend of a smoothed curve becomes. */
const MOST_BEND_POINTS = 16;

/** A point of a stroke in board coordinates, with its width digit (`''`: the plain width). */
export interface CutPoint {
  x: number;
  y: number;
  code: string;
  contact?: [pressure: number, time: number, tiltX: number, tiltY: number];
}

/** Interpolate contact along the same segments as the points, even on a line that doubles back. */
function interpolate(a: CutPoint, b: CutPoint, t: number): CutPoint {
  const point: CutPoint = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, code: (t < 0.5 ? a : b).code };
  if (a.contact && b.contact) {
    const start = a.contact;
    const end = b.contact;
    const mix = (slot: number) => start[slot]! + (end[slot]! - start[slot]!) * t;
    point.contact = [mix(0), mix(1), mix(2), mix(3)];
  }
  return point;
}

/** How far `p` is from the segment from `a` to `b`. */
function distanceToSegment(p: Point, a: Point, b: Point): number {
  const run = { x: b.x - a.x, y: b.y - a.y };
  const lengthSquared = run.x ** 2 + run.y ** 2;
  const projected = lengthSquared === 0 ? 0 : ((p.x - a.x) * run.x + (p.y - a.y) * run.y) / lengthSquared;
  const share = projected < 0 ? 0 : projected > 1 ? 1 : projected;
  return Math.hypot(a.x + share * run.x - p.x, a.y + share * run.y - p.y);
}

/** Which side of the line through `a` and `b` the point `p` is on (`0`: on it). */
function sideOf(p: Point, a: Point, b: Point): number {
  return Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
}

/** How far apart the segments `a`–`b` and `c`–`d` are (`0` when they cross). */
function distanceBetweenSegments(a: Point, b: Point, c: Point, d: Point): number {
  if (sideOf(a, c, d) * sideOf(b, c, d) < 0 && sideOf(c, a, b) * sideOf(d, a, b) < 0) return 0;
  return Math.min(distanceToSegment(a, c, d), distanceToSegment(b, c, d), distanceToSegment(c, a, b), distanceToSegment(d, a, b));
}

/** The box a move from `from` to `to` passes over, widened by `margin` all round. */
function sweptBox(from: Point, to: Point, margin: number): { x0: number; y0: number; x1: number; y1: number } {
  return { x0: Math.min(from.x, to.x) - margin, y0: Math.min(from.y, to.y) - margin, x1: Math.max(from.x, to.x) + margin, y1: Math.max(from.y, to.y) + margin };
}

/** The part `[t0, t1]` of the segment from `a` to `b` inside a box, or `undefined` when it misses. */
function insideBox(a: Point, b: Point, box: { x0: number; y0: number; x1: number; y1: number }): [number, number] | undefined {
  let t0 = 0;
  let t1 = 1;
  const clip = (from: number, delta: number, low: number, high: number): boolean => {
    if (delta === 0) return from >= low && from <= high;
    const u = (low - from) / delta;
    const v = (high - from) / delta;
    t0 = Math.max(t0, Math.min(u, v));
    t1 = Math.min(t1, Math.max(u, v));
    return t0 <= t1;
  };
  return clip(a.x, b.x - a.x, box.x0, box.x1) && clip(a.y, b.y - a.y, box.y0, box.y1) ? [t0, t1] : undefined;
}

/** The stroke's points on the board (its turn applied), each with its width digit. */
function boardPoints(stroke: StrokeElement): CutPoint[] {
  const turn = elementTurn(stroke);
  const box = turn !== 0 ? elementLayoutBox(stroke) : undefined;
  const center = box ? boxCenter(box) : undefined;
  const replay = resolveStrokeReplay(stroke);
  const out: CutPoint[] = [];
  for (let at = 0; at + 1 < stroke.points.length; at += 2) {
    const point = { x: stroke.x + stroke.points[at]!, y: stroke.y + stroke.points[at + 1]! };
    const cut: CutPoint = { ...(center ? rotatePointAround(point, center, turn) : point), code: stroke.widths?.[at / 2] ?? '' };
    if (replay) {
      const start = (at / 2) * 6 + 2;
      const { samples } = replay;
      cut.contact = [samples[start]!, samples[start + 1]!, samples[start + 2]!, samples[start + 3]!];
    }
    out.push(cut);
  }
  return out;
}

/**
 * The curve a stroke without widths is drawn with, as points: each bend
 * (from one midpoint to the next, around a point) becomes as many points as
 * keep it within {@link CURVE_TOLERANCE}; nearly straight bends stay one point.
 */
function smoothedPoints(points: readonly CutPoint[]): CutPoint[] {
  if (points.length < 3) return [...points];
  const most = Math.max(1, Math.min(MOST_BEND_POINTS, Math.floor(MAX_STROKE_POINTS / points.length) - 1));
  const mid = (a: CutPoint, b: CutPoint): CutPoint => interpolate(a, b, 0.5);
  const out: CutPoint[] = [points[0]!];
  for (let at = 1; at + 1 < points.length; at++) {
    const bend = points[at]!;
    const start = at === 1 ? points[0]! : mid(points[at - 1]!, bend);
    const end = mid(bend, points[at + 1]!);
    const stray = distanceToSegment(bend, start, end);
    const steps = Math.min(most, Math.ceil(Math.sqrt(stray / CURVE_TOLERANCE)));
    if (steps < 2 || stray <= 2 * CURVE_TOLERANCE) {
      out.push(bend);
      continue;
    }
    for (let step = 1; step <= steps; step++) {
      const t = step / steps;
      out.push(interpolate(interpolate(start, bend, t), interpolate(bend, end, t), t));
    }
  }
  out.push(points.at(-1)!);
  return out;
}

/** A piece's length along its points. */
function pieceLength(piece: readonly CutPoint[]): number {
  let length = 0;
  for (let at = 1; at < piece.length; at++) length += Math.hypot(piece[at]!.x - piece[at - 1]!.x, piece[at]!.y - piece[at - 1]!.y);
  return length;
}

/**
 * What is left of a stroke after the eraser passes from `from` to `to`,
 * reaching `reach` (board units): its pieces as board points, or
 * `undefined` when the eraser did not touch it.
 */
export function rubbedPieces(stroke: StrokeElement, from: Point, to: Point, reach: number): CutPoint[][] | undefined {
  const bounds = elementBounds(stroke);
  if (bounds === undefined) return undefined;
  const swept = sweptBox(from, to, reach);
  if (bounds.x > swept.x1 || bounds.y > swept.y1 || bounds.x + bounds.w < swept.x0 || bounds.y + bounds.h < swept.y0) return undefined;
  const plain = boardPoints(stroke);
  const points = stroke.widths === undefined ? smoothedPoints(plain) : plain;
  const halfWidth = (code: string): number => (stroke.width * (code === '' ? 1 : decodeWidthCode(code))) / 2;
  const widest = Math.max(...points.map((point) => halfWidth(point.code)));
  const near = reach + widest + CROSSING_STEP;
  const box = sweptBox(from, to, near + CROSSING_STEP);
  // A highlighter's mark is its chisel tip's long side: what the eraser misses of that is kept.
  const chisel = stroke.brush === 'highlighter' ? chiselHalf(stroke.width, elementTurn(stroke)) : undefined;
  const kept = (point: CutPoint): boolean =>
    chisel === undefined
      ? distanceToSegment(point, from, to) >= reach + halfWidth(point.code)
      : distanceBetweenSegments({ x: point.x - chisel.x, y: point.y - chisel.y }, { x: point.x + chisel.x, y: point.y + chisel.y }, from, to) >= reach + CROSSING_STEP;
  const pieces: CutPoint[][] = [[]];
  let rubbed = false;
  const take = (point: CutPoint): void => {
    if (kept(point)) {
      pieces.at(-1)!.push(point);
      return;
    }
    rubbed = true;
    if (pieces.at(-1)!.length > 0) pieces.push([]);
  };
  points.forEach((point, at) => {
    const before = points[at - 1];
    if (before !== undefined) {
      const length = Math.hypot(point.x - before.x, point.y - before.y);
      const inside = length > CROSSING_STEP ? insideBox(before, point, box) : undefined;
      if (inside !== undefined) {
        const [t0, t1] = inside;
        const count = Math.min(MOST_CROSSING_POINTS, Math.ceil(((t1 - t0) * length) / CROSSING_STEP));
        for (let step = 0; step <= count; step++) {
          const t = t0 + ((t1 - t0) * step) / Math.max(1, count);
          if (t <= 0 || t >= 1) continue;
          const between = interpolate(before, point, t);
          if (distanceToSegment(between, from, to) < near + ((t1 - t0) * length) / Math.max(1, count)) take(between);
        }
      }
    }
    take(point);
  });
  if (!rubbed) return undefined;
  const first = points[0];
  return pieces
    .filter((piece) => pieceLength(piece) >= Math.max(SHORTEST_PIECE, stroke.width / 2))
    .map((piece) => (piece[0] === first ? piece.slice(0, MAX_STROKE_POINTS) : piece.slice(-MAX_STROKE_POINTS)));
}

/**
 * A piece of `stroke` (board points) as a stroke of its own with `id`: the
 * same pen, its points' widths when the stroke had them, and the stroke's
 * turn, placed so it stays where it was drawn. Record only the remaining contacts.
 */
export function pieceStroke(stroke: StrokeElement, piece: readonly CutPoint[], id: ElementId): StrokeElement {
  const rest: StrokeElement = { ...stroke };
  delete rest.wet;
  delete rest.widths;
  const widths = stroke.widths !== undefined ? piece.map((point) => point.code || 'c').join('') : undefined;
  const turn = elementTurn(stroke);
  const origin = { x: 0, y: 0 };
  const points = turn === 0 ? piece : piece.map((point) => rotatePointAround(point, origin, -turn));
  const local = normalizeStrokePoints(points.flatMap((point) => [point.x, point.y]));
  const placed: StrokeElement = { ...rest, ...local, ...(widths !== undefined ? { widths } : {}), id };
  if (stroke.wet && piece[0]?.contact) {
    const wet = recordStrokeReplay(local.points, piece.flatMap((point) => point.contact ?? []), { ...stroke.wet, size: stroke.width });
    if (wet) placed.wet = wet;
  }
  if (turn === 0) return placed;
  const box = elementLayoutBox(placed);
  if (box === undefined) return placed;
  const center = boxCenter(box);
  const turned = rotatePointAround(center, origin, turn);
  return { ...placed, x: local.x + turned.x - center.x, y: local.y + turned.y - center.y };
}

/** A stroke being rubbed out: the stroke as it was and the pieces left of it so far. */
export interface RubbedStroke {
  was: StrokeElement;
  left: readonly StrokeElement[];
}

/**
 * The strokes after one pass of the eraser: each unlocked stroke it crosses
 * (or the pieces left of one it crossed before) is cut again. A piece's
 * first part keeps its id, the others get new ones. A stroke that would be
 * cut into more than {@link MOST_PIECES} is left as it was.
 */
export function rubPass(elements: readonly BoardElement[], from: Point, to: Point, reach: number, cuts: ReadonlyMap<ElementId, RubbedStroke>, newId: () => ElementId): ReadonlyMap<ElementId, RubbedStroke> {
  const next = new Map(cuts);
  for (const element of elements) {
    if (element.type !== 'stroke' || isElementLocked(element)) continue;
    const record = cuts.get(element.id) ?? { was: element, left: [element] };
    let changed = false;
    const left = record.left.flatMap((piece) => {
      const parts = rubbedPieces(piece, from, to, reach);
      if (parts === undefined) return [piece];
      changed = true;
      return parts.map((part, index) => pieceStroke(piece, part, index === 0 ? piece.id : newId()));
    });
    if (changed && left.length <= MOST_PIECES) next.set(element.id, { was: record.was, left });
  }
  return next;
}

/** The pieces in board order, the largest (by its box's width plus height) taking the stroke's own id. */
export function settledPieces(record: RubbedStroke): StrokeElement[] {
  const size = (piece: StrokeElement): number => {
    const box = elementLayoutBox(piece);
    return box === undefined ? 0 : box.w + box.h;
  };
  const largest = [...record.left].sort((a, b) => size(b) - size(a))[0];
  if (largest === undefined || largest.id === record.was.id) return [...record.left];
  return record.left.map((piece) => (piece.id === largest.id ? { ...piece, id: record.was.id } : piece.id === record.was.id ? { ...piece, id: largest.id } : piece));
}
