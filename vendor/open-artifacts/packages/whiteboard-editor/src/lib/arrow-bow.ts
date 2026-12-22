/**
 * The bow of arrows drawn with a shape picked in the arrow tray, and of a
 * bowed arrow curved with Alt and Up or Down: how a curve follows the hand
 * drawing it, how a bow is kept, and what the keys do and say.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { CURVED_ARROW_BOW, MAX_ARROW_BOW, type ArrowRoute } from '@openartifactsai/whiteboard-core';

/** A point, board units. */
interface Spot {
  x: number;
  y: number;
}

/** Least bow a kept curve has. */
const LEAST_KEPT_BOW = 0.05;

/** A bow to two decimals (never -0). */
function inHundredths(bow: number): number {
  return Math.round(bow * 100) / 100 + 0;
}

/** The bow an arrow keeps: straight stays 0, a curve is at least 0.05 either way, to two decimals. */
export function keptBow(bow: number): number {
  if (bow === 0) return 0;
  return Math.abs(bow) < LEAST_KEPT_BOW ? Math.sign(bow) * LEAST_KEPT_BOW : inHundredths(bow);
}

/** The undo label of a new arrow: Connect (it joins two items) or Draw arrow, then its shape unless it is routed. */
export function newArrowLabel(joins: boolean, route: ArrowRoute): string {
  const made = joins ? uiText('Connect') : uiText('Draw arrow');
  return route === 'elbow' ? made : `${made} ${route}`;
}

/** Part of the chord a trail point must lie over, from each end, to count. */
const TRAIL_EDGE = 0.05;
/** How much more a curve bows than the trail drawn along it leans. */
const TRAIL_GAIN = 3;
/** A trail leaning less than this draws the plain curve, on its side. */
const FAINT_LEAN = 0.12;
/** A faint lean past this picks the plain curve's other side. */
const LEAN_SIDE = 0.02;
/** Most a drawn curve bows. */
const MOST_DRAWN_BOW = 0.7;
/** Share of the way to its aim a drawn curve's bow moves per new trail point. */
const DRAWN_BOW_EASE = 0.25;

/** How far, on average, the trail's middle points lie off the chord from its first to its last point, in chords. */
function trailLean(trail: readonly number[]): number {
  const startX = trail[0] ?? 0;
  const startY = trail[1] ?? 0;
  const chord = { x: (trail.at(-2) ?? startX) - startX, y: (trail.at(-1) ?? startY) - startY };
  const squared = chord.x * chord.x + chord.y * chord.y || 1;
  const offsets: number[] = [];
  for (let index = 0; index + 1 < trail.length; index += 2) {
    const point = { x: trail[index]! - startX, y: trail[index + 1]! - startY };
    const along = (point.x * chord.x + point.y * chord.y) / squared;
    if (along > TRAIL_EDGE && along < 1 - TRAIL_EDGE) offsets.push((chord.x * point.y - chord.y * point.x) / squared);
  }
  return offsets.length === 0 ? 0 : offsets.reduce((sum, offset) => sum + offset, 0) / offsets.length;
}

/** The bow a curve drawn along `trail` (x, y pairs from the press) moves to from `bow`. */
export function trailBow(trail: readonly number[], bow: number): number {
  const lean = trailLean(trail) * TRAIL_GAIN;
  const plain = Math.abs(CURVED_ARROW_BOW);
  const aim = Math.abs(lean) < FAINT_LEAN ? (lean > LEAN_SIDE ? plain : -plain) : Math.min(MOST_DRAWN_BOW, Math.max(-MOST_DRAWN_BOW, lean));
  const eased = bow + (aim - bow) * DRAWN_BOW_EASE;
  return eased === 0 ? aim : eased;
}

/** Bow added by one Alt with Up or Down, and with Shift too. */
const BOW_KEY_STEP = { coarse: 0.1, fine: 0.02 } as const;

/** Whether an arrow from `a` to `b` runs more up and down than across. */
function upright(a: Spot, b: Spot): boolean {
  return Math.abs(b.x - a.x) < Math.abs(b.y - a.y);
}

/** Which way Up bows an arrow from `a` to `b`: +1 or -1, so Up curves it up (or left when it runs up and down). */
function upTurn(a: Spot, b: Spot): number {
  const turn = upright(a, b) ? Math.sign(b.y - a.y) : -Math.sign(b.x - a.x);
  return turn === 0 ? 1 : turn;
}

/**
 * The bow after Alt with Up (`up`) or Down on an arrow from `a` to `b`
 * (its ends as drawn straight) bowed `bow`: a step of 0.1 (0.02 with
 * Shift), straight when it crosses over, at most {@link MAX_ARROW_BOW}.
 */
export function keyedBow(bow: number, up: boolean, fine: boolean, a: Spot, b: Spot): number {
  const next = inHundredths(bow + (up ? 1 : -1) * upTurn(a, b) * (fine ? BOW_KEY_STEP.fine : BOW_KEY_STEP.coarse));
  if (next * bow < 0) return 0;
  return Math.min(MAX_ARROW_BOW, Math.max(-MAX_ARROW_BOW, next));
}

/** What is said after the keys curve an arrow from `a` to `b` (`bow` not 0): which way and how much, and when it is at the most. */
export function curvedBowMessage(bow: number, a: Spot, b: Spot): string {
  const onUpSide = Math.sign(bow) === upTurn(a, b);
  const way = upright(a, b) ? (onUpSide ? 'left' : 'right') : onUpSide ? 'up' : 'down';
  const bent = uiFormat`Curved ${way} ${Math.round(Math.abs(bow) * 100).toLocaleString()}%`;
  return Math.abs(bow) === MAX_ARROW_BOW ? uiFormat`${bent}, the most` : bent;
}

/** Estimate the along-chord position from where the pen moved furthest
 * off the straight line. Ignore short trails and nearly straight pulls. */
export function trailPosition(trail: readonly number[]): number | undefined {
  if (trail.length < 6) return undefined;
  const [x, y] = trail;
  const dx = trail.at(-2)! - x, dy = trail.at(-1)! - y;
  const squared = dx * dx + dy * dy;
  if (squared < 24 * 24) return undefined;
  let strongest = 0.045;
  let position: number | undefined;
  for (let i = 2; i < trail.length - 2; i += 2) {
    const rx = trail[i]! - x, ry = trail[i + 1]! - y;
    const across = Math.abs(rx * dy - ry * dx) / squared;
    const t = (rx * dx + ry * dy) / squared;
    if (across <= strongest || t <= TRAIL_EDGE || t >= 1 - TRAIL_EDGE) continue;
    strongest = across;
    position = Math.round(1000 * t) / 1000;
  }
  return position !== undefined && Math.abs(position - 0.5) > 0.04 ? position : undefined;
}
