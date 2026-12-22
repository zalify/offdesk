/**
 * The highlighter's hand: its samples trail the pointer a little, so a
 * shaky line comes out smooth, and a stroke drawn along a line of text is
 * laid onto that line on release (straight, centered on it, as wide as the
 * text is tall within the pen's sizes), then slides there from where it was
 * drawn.
 */

import type { Box } from '@openartifactsai/whiteboard-core';
import type { Point } from './camera.ts';

/** How far a highlighter's next sample goes from its last toward the pointer. */
export const HIGHLIGHT_SMOOTHING = 0.45;

/** A highlight laid onto a line further than this many degrees from level is left as drawn. */
export const MAX_HIGHLIGHT_LINE_TURN = 10;

/** How long a snapped highlight takes to slide onto its line, ms. */
export const HIGHLIGHT_SETTLE_MS = 200;

/** The shortest stroke across (board units) that is laid onto a line. */
const SHORTEST_RUN = 24;
/** How far up and down a stroke may wander and still be laid onto a line: this share of its width, or of its run across. */
const WANDER = { width: 0.9, run: 0.1 };
/** Where the middle of a line of text sits down its box, as a share of its height. */
const LINE_MIDDLE = 0.53;
/** How far a stroke's middle may be from a line's middle, as a share of the line's height. */
const LINE_REACH = 0.6;
/** How far a laid highlight reaches past each end of its line. */
const LINE_OVERHANG = 4;
/** How far past its line's ends a stroke may run and still be laid onto it. */
const LINE_OVERRUN = 48;
/** A stroke end within this of its line's end is pulled out to it. */
const LINE_END_PULL = 14;

/** The point a highlighter's next sample goes to: part of the way from the last one to the pointer. */
export function smoothedHighlightPoint(samples: readonly number[], pointer: Point): Point {
  const lastX = samples.at(-2) ?? pointer.x;
  const lastY = samples.at(-1) ?? pointer.y;
  return { x: lastX + (pointer.x - lastX) * HIGHLIGHT_SMOOTHING, y: lastY + (pointer.y - lastY) * HIGHLIGHT_SMOOTHING };
}

/** A highlight laid onto a line: its points and width. */
export interface LaidHighlight {
  points: number[];
  width: number;
}

/**
 * A highlighter stroke (`points`, board units, drawn `width` wide) laid
 * onto the nearest of `lines` (boxes of lines of text, all turned `turn`
 * degrees) it runs along; `undefined` when it does not run along one. The
 * width follows the line's height, from `width` up to `most`.
 */
export function layHighlightOnLine(points: readonly number[], width: number, lines: readonly Box[], turn: number, most: number): LaidHighlight | undefined {
  const xs = points.filter((_, index) => index % 2 === 0);
  const ys = points.filter((_, index) => index % 2 === 1);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  const run = Math.abs((xs.at(-1) ?? 0) - (xs[0] ?? 0));
  if (run < SHORTEST_RUN || bottom - top > Math.max(width * WANDER.width, run * WANDER.run)) return undefined;
  const slope = Math.tan((turn * Math.PI) / 180);
  const middleAt = (line: Box, x: number): number => line.y + line.h * LINE_MIDDLE + (x - line.x - line.w / 2) * slope;
  const offset = (line: Box): number => Math.abs(middleAt(line, (left + right) / 2) - (top + bottom) / 2);
  const height = (line: Box): number => line.h - Math.abs(line.w * slope);
  const line = lines
    .filter((each) => each.x < right && left < each.x + each.w && offset(each) < height(each) * LINE_REACH)
    .sort((a, b) => offset(a) - offset(b))[0];
  if (line === undefined) return undefined;
  const start = line.x - LINE_OVERHANG;
  const end = line.x + line.w + LINE_OVERHANG;
  if (left < start - LINE_OVERRUN || right > end + LINE_OVERRUN) return undefined;
  const from = left < start + LINE_END_PULL ? start : left;
  const to = right > end - LINE_END_PULL ? end : right;
  return {
    points: xs.flatMap((x) => {
      const at = from + ((to - from) * (x - left)) / (right - left);
      return [at, middleAt(line, at)];
    }),
    width: Math.max(width, Math.min(Math.round(height(line)), most)),
  };
}

/** How far along its slide a snapped highlight is, `elapsed` being the share of the time gone (eased out). */
export function settleShare(elapsed: number): number {
  return 1 - (1 - Math.min(1, Math.max(0, elapsed))) ** 3;
}

/** A stroke's points `share` of the way from `from` (as drawn) to where they are now; as they are when the counts differ. */
export function settlingPoints(points: readonly number[], from: readonly number[], share: number): number[] {
  if (points.length !== from.length) return [...points];
  return points.map((value, index) => value * share + (from[index] ?? value) * (1 - share));
}
