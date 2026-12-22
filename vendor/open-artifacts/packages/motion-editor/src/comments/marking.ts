/**
 * The rules of marking the film that need no page: which frame a moment is in, when two marking spaces are the same
 * frame, what thing a box of marks is about, and which keys stay the page's in comment mode. Pure.
 */

import { floorToFrame } from '@openartifactsai/motion-core';
import type { AnnotationBox, AnnotationSpace, AnnotationTarget } from '@openartifactsai/editor-kit';

/** A thing on the picture with its box (film px). */
export type Thing = AnnotationTarget & { bounds: [number, number, number, number] };

/** A thing holds marks "clearly" when it is no bigger than this share of the frame (not a backdrop). */
export const HOLDER_MOST_SHARE = 0.6;
/** Slack (film px) when a thing's box is checked to hold the marks. */
const HOLD_SLACK = 2;
/** How closely the marks' box must match what a thing shows (overlap over union) to be about that thing. */
export const AROUND_LEAST_MATCH = 0.4;

/** A film second to the millisecond, never before the moment (so a frame's start stays in its frame). */
export const upToMs = (seconds: number): number => Math.ceil(Math.max(0, seconds) * 1000 - 1e-6) / 1000;

/** The frame a moment (seconds) is in at a whole rate: its number, and when it starts. */
export function frameOf(seconds: number, fps: number): { frame: number; start: number } {
  const start = floorToFrame(seconds, fps);
  return { frame: Math.round(start * fps), start };
}

/**
 * Marks drawn in `a` belong where the surface is in `b`: the same frame of the same scene, cut, shape and size. The
 * timecode text and the second are not compared (the frame number says it), nor the artifact's history version.
 */
export function sameFrame(a: AnnotationSpace, b: AnnotationSpace): boolean {
  const same = (key: string): boolean => (a.at?.[key] ?? null) === (b.at?.[key] ?? null);
  return a.kind === b.kind && a.unit === b.unit && a.width === b.width && a.height === b.height && same('frame') && same('scene') && same('version') && same('ratio');
}

/** How much two boxes overlap, over the area they take together (0 to 1). */
export function overlap(a: AnnotationBox, b: readonly [number, number, number, number]): number {
  const w = Math.max(0, Math.min(a.x + a.w, b[0] + b[2]) - Math.max(a.x, b[0]));
  const h = Math.max(0, Math.min(a.y + a.h, b[1] + b[3]) - Math.max(a.y, b[1]));
  const both = w * h;
  const union = a.w * a.h + b[2] * b[3] - both;
  return union > 0 ? both / union : 0;
}

const holds = (outer: readonly [number, number, number, number], box: AnnotationBox): boolean =>
  box.x >= outer[0] - HOLD_SLACK && box.y >= outer[1] - HOLD_SLACK && box.x + box.w <= outer[0] + outer[2] + HOLD_SLACK && box.y + box.h <= outer[1] + outer[3] + HOLD_SLACK;

/** The thing a box of marks is about: the smallest that holds it (not a backdrop), else the one it is drawn round. */
export function thingOf(box: AnnotationBox, size: { width: number; height: number }, things: readonly Thing[]): Thing | null {
  let holder: { thing: Thing; area: number } | null = null;
  for (const thing of things) {
    const area = thing.bounds[2] * thing.bounds[3];
    if (area <= 0 || area > HOLDER_MOST_SHARE * size.width * size.height || !holds(thing.bounds, box)) continue;
    if (!holder || area < holder.area) holder = { thing, area };
  }
  if (holder) return holder.thing;
  let around: { thing: Thing; match: number } | null = null;
  for (const thing of things) {
    const m = overlap(box, thing.bounds);
    if (m >= AROUND_LEAST_MATCH && (!around || m > around.match)) around = { thing, match: m };
  }
  return around?.thing ?? null;
}

/** The letters that stay the film's in comment mode, whatever tool is in hand (the surface reserves them). */
export const FILM_KEYS: readonly string[] = ['r', 'j', 'k', 'l'];

/**
 * Whether a key in comment mode stays the page's own rather than the annotation tools': R marks the start of a stretch
 * here (the rectangle is in the Shapes menu), J, K and L step back, pause and play (the line too is in the menu), and P
 * with the picture focused from the keyboard puts the point to comment on (the pen is the toolbar's). On the toolbar
 * itself its letters are the tools'. `surfaceFocused`: the picture has the keyboard's focus.
 */
export function keptFromTools(key: string, surfaceFocused: boolean): boolean {
  const letter = key.toLowerCase();
  return FILM_KEYS.includes(letter) || (letter === 'p' && surfaceFocused);
}

/**
 * A comment's heading when it has marks: the frame they were drawn on, as the transport's timecode shows it
 * (`00:01:07`), in place of the moment's second (`0:01`); what follows it (` · Track`, the version, the ratio) stays.
 * Without a timecode the label is as it was.
 */
export function markedLabel(label: string, timecode: string | null | undefined): string {
  if (!timecode) return label;
  const cut = label.indexOf(' · ');
  return cut < 0 ? timecode : timecode + label.slice(cut);
}

/** The timecode of the frame a space of marks names (`at.timecode`), when it names one. */
export function frameTimecodeOf(space: { kind: string; at?: Record<string, unknown> } | null | undefined): string | null {
  const timecode = space?.kind === 'frame' ? space.at?.timecode : undefined;
  return typeof timecode === 'string' && timecode !== '' ? timecode : null;
}
