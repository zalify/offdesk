/** The timeline's geometry: seconds as played across a strip of pixels. Pure. */

import { snapToFrame } from '../transport/time-format.ts';

/** A scene's card on the strip. */
export interface PartSpan {
  index: number;
  key: string | null;
  label: string;
  /** Where it starts and how long it plays, in seconds as played. */
  start: number;
  dur: number;
  /** Left edge and width, in strip pixels. */
  left: number;
  width: number;
}

export interface SpanInput {
  key: string | null;
  label: string;
  playStart: number;
  playDur: number;
}

export function timeToX(t: number, total: number, width: number): number {
  if (!(total > 0) || !(width > 0)) return 0;
  return (Math.min(total, Math.max(0, t)) / total) * width;
}

export function xToTime(x: number, total: number, width: number): number {
  if (!(total > 0) || !(width > 0)) return 0;
  return (Math.min(width, Math.max(0, x)) / width) * total;
}

/** The editor keeps a single card when its scene is editable, including a cut with hidden neighbors. */
export function partSpans(parts: readonly SpanInput[], total: number, width: number, includeSingle = false): PartSpan[] {
  if (parts.length < 2 && (!includeSingle || !parts[0]?.key)) return [];
  return parts.map((part, index) => {
    const left = timeToX(part.playStart, total, width);
    const right = timeToX(part.playStart + part.playDur, total, width);
    return { index, key: part.key, label: part.label, start: part.playStart, dur: part.playDur, left, width: Math.max(0, right - left) };
  });
}

/** The moment a pointer at `x` scrubs to: on a frame, and never past the last frame's start. */
export function scrubTime(x: number, total: number, width: number, fps: number): number {
  const t = snapToFrame(xToTime(x, total, width), fps);
  const last = Math.max(0, total - 1 / (fps > 0 ? fps : 60));
  return Math.min(t, last);
}

/** The span under a moment, or `null`. */
export function spanAt(spans: readonly PartSpan[], t: number): PartSpan | null {
  for (const span of spans) if (t >= span.start - 1e-6 && t < span.start + span.dur - 1e-6) return span;
  return spans.at(-1) ?? null;
}

/** Thumbnails along a card: how many fit, and the moment each one shows (its middle). */
export function thumbnailTimes(span: { start: number; dur: number; width: number }, thumbWidth: number): number[] {
  if (!(thumbWidth > 0) || span.width <= 0 || span.dur <= 0) return [];
  const count = Math.max(1, Math.floor(span.width / thumbWidth));
  const step = span.dur / count;
  return Array.from({ length: count }, (_, i) => span.start + step * (i + 0.5));
}

const SCENE_SECONDS = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });

/** A scene's length as cards and the storyboard show it: `4s`, `2.5s`. */
export function formatSceneSeconds(seconds: number): string {
  return `${SCENE_SECONDS.format(Math.round(seconds * 10) / 10 + 0)}s`;
}

/** What moving a scene needs of a part: its scene, and for a part cut from one by hand, that scene. */
export interface MovePart {
  key: string | null;
  piece?: { of: string };
}

const sceneOfPart = (part: MovePart): string | null => part.piece?.of ?? part.key;

/**
 * Where a scene goes in `scenes.json`'s list when the part at `from` moves to place `to` among the other parts:
 * before the scene the part at that place shows, or at the end. A scene cut in parts stays whole: a move that would land
 * between two of them lands before the first going earlier, after the last going later. Hidden scenes are not among the parts, so the list's places are not the film's. -1 when it can't.
 */
export function listPlaceAfterMove(parts: readonly MovePart[], from: number, to: number, listed: readonly { id: string }[]): number {
  const moving = parts[from];
  const id = moving === undefined ? null : sceneOfPart(moving);
  if (id === null || to < 0) return -1;
  const without = listed.filter((scene) => scene.id !== id);
  const others = parts.filter((_, index) => index !== from);
  const landing = others[to];
  if (landing === undefined) return to === others.length ? without.length : -1;
  const there = sceneOfPart(landing);
  if (there === null) return -1;
  const place = without.findIndex((scene) => scene.id === there);
  // Dropped between two parts of one scene: to the near edge of that scene, after it when moving later.
  const inside = to > 0 && sceneOfPart(others[to - 1]!) === there;
  return inside && to >= from && place >= 0 ? place + 1 : place;
}

/** Where the part at `from`, its middle dragged to second `at`, lands among the other parts. */
export function dropPlace(spans: readonly Pick<PartSpan, 'start' | 'dur'>[], from: number, at: number): number {
  const half = (spans[from]?.dur ?? 0) / 2;
  return spans.filter((span, index) => index !== from && (index > from ? span.start + span.dur / 2 - half : span.start + span.dur / 2 + half) < at).length;
}

/** Each part's start, in seconds as played, once the part at `from` moves to place `to`. */
export function startsAfterMove(spans: readonly Pick<PartSpan, 'dur'>[], from: number, to: number): number[] {
  const order = spans.map((_, index) => index).filter((index) => index !== from);
  order.splice(to, 0, from);
  const starts = new Array<number>(spans.length).fill(0);
  let at = 0;
  for (const index of order) {
    starts[index] = at;
    at += spans[index]!.dur;
  }
  return starts;
}

/**
 * The cards a hidden scene's button sits on the end of, given the scene each hidden one plays before (`null` for the
 * end of the film): the card before that scene, or the last card.
 */
export function cardsEndingOnMarks(befores: readonly (string | null)[], spans: readonly { key: string | null }[]): Set<number> {
  const ends = new Set<number>();
  for (const before of befores) {
    const next = before === null ? spans.length : spans.findIndex((span) => span.key === before);
    if (next > 0) ends.add(next - 1);
  }
  return ends;
}

/** How far across `box` (0 at its left edge, 1 at its right) the pointer at `x` is, kept within the box. */
export function shareAcross(x: number, box: { left: number; width: number }): number {
  if (!(box.width > 0)) return 0;
  const share = (x - box.left) / box.width;
  return share < 0 ? 0 : share > 1 ? 1 : share;
}

/** A scene counts as done unless the stage reports it still being made (`builds`: its report, `null` for none). */
export const sceneDone = (builds: readonly { id: string; state: string }[] | null, key: string | null): boolean =>
  key === null || builds === null || (builds.find((build) => build.id === key)?.state ?? 'final') === 'final';

/** An entrance of `dur` film seconds, in seconds as played in a scene of `filmDur` played over `playDur`. */
export const playedEntrance = (dur: number, filmDur: number, playDur: number): number => (filmDur > 0 ? (dur * playDur) / filmDur : dur);
