/**
 * Changing hand titles as a person does in the page: a change applied to a title (kept only when the result still
 * reads), a new title's place and look, and a title kept inside the frame while it is moved. Pure.
 */

import { cleanHandTitleText, parseHandTitles, serializeHandTitles, titleEdge, type HandTitle } from './hand-titles.ts';

/** A change to a title; `null` for `from` or `to` takes the time away (the scene's start or end). */
export interface TitleChange {
  scene?: string;
  text?: string;
  x?: number;
  y?: number;
  size?: number;
  ink?: string;
  label?: boolean;
  from?: number | null;
  to?: number | null;
  hidden?: boolean;
  locked?: boolean;
}

/** What a new title starts as: its words, its middle across, the heights it takes in turn on one scene, its size. */
export const NEW_TITLE = { text: 'Title', x: 0.5, ys: [0.5, 0.36, 0.64, 0.22, 0.78], size: 0.07 } as const;

const round = (value: number, per: number): number => Math.round(value * per) / per;

/** Whether two titles are the same as written. */
export const sameTitle = (a: HandTitle | undefined, b: HandTitle | undefined): boolean =>
  serializeHandTitles(a === undefined ? [] : [a]) === serializeHandTitles(b === undefined ? [] : [b]);

/**
 * The title with `change` made: places rounded to thousandths, the size to ten-thousandths, the words cleaned (none
 * left keeps the old ones). A change that would not read leaves the title as it was.
 */
export function changedTitle(title: HandTitle, change: TitleChange): HandTitle {
  const time = (next: number | null | undefined, was: number | undefined): number | undefined =>
    next === undefined ? was : next === null ? undefined : round(next, 1000);
  const next: HandTitle = {
    id: title.id,
    scene: change.scene ?? title.scene,
    text: cleanHandTitleText(change.text ?? '') || title.text,
    x: round(change.x ?? title.x, 1000),
    y: round(change.y ?? title.y, 1000),
    size: round(change.size ?? title.size, 10000),
    ink: change.ink ?? title.ink,
  };
  const label = change.label ?? title.label === true;
  if (label) next.label = true;
  const from = time(change.from, title.from);
  const to = time(change.to, title.to);
  if (from !== undefined) next.from = from;
  if (to !== undefined) next.to = to;
  if (change.hidden ?? title.hidden === true) next.hidden = true;
  if (change.locked ?? title.locked === true) next.locked = true;
  return parseHandTitles(serializeHandTitles([next]))[0] ?? title;
}

/** A new title on `scene`, below the ones it has already, in `ink`; `times` from the playhead when given. */
export function newHandTitle(id: string, scene: string, onScene: number, ink: string, times?: { from: number; to: number }): HandTitle {
  const title: HandTitle = { id, scene, text: NEW_TITLE.text, x: NEW_TITLE.x, y: NEW_TITLE.ys[onScene % NEW_TITLE.ys.length]!, size: NEW_TITLE.size, ink, label: true };
  if (times !== undefined) {
    title.from = times.from;
    title.to = times.to;
  }
  return title;
}

/** An id none of `titles` has: eight of `a-z0-9`, from `random` (0–1). */
export function freshTitleId(titles: readonly HandTitle[], random: () => number = Math.random): string {
  let id = '';
  while (id === '' || titles.some((title) => title.id === id)) id = random().toString(36).slice(2, 10);
  return id;
}

/** A title's middle moved to (x, y), kept so its box (`w`×`h` film pixels) stays inside the frame's margin. */
export function keepTitleInFrame(at: { x: number; y: number }, box: { w: number; h: number }, frame: { width: number; height: number }): { x: number; y: number } {
  const edge = titleEdge(frame.width, frame.height);
  const keep = (value: number, size: number, room: number): number => Math.max((edge + size / 2) / room, Math.min(value, 1 - (edge + size / 2) / room));
  return { x: Math.min(1, keep(at.x, box.w, frame.width)), y: Math.min(1, keep(at.y, box.h, frame.height)) };
}

/** How near the middle (in player pixels) a dragged title snaps to it. */
export const TITLE_SNAP_PX = 6;

/** A fraction across a `length` of pixels, put on the middle when within {@link TITLE_SNAP_PX} of it. */
export const snapToMiddle = (fraction: number, length: number): number => (Math.abs(fraction - 0.5) * length <= TITLE_SNAP_PX ? 0.5 : fraction);
