/**
 * Where comments sit on the film. A thread's anchor is a moment and a point (or box) of the frame, or a stretch of
 * the timeline; times in anchors are the film's own seconds, and are shown as played through the clock. Pure.
 */

import {
  anchorPlayTime,
  makePointCommentAnchor,
  playSeconds,
  toFilmAnchorTime,
  toPlaybackAnchorTime,
  type AnchorClock,
  type CommentAnchor,
  type FilmSeconds,
} from '@openartifactsai/motion-core';
import type { Camera, Point } from '@openartifactsai/editor-kit';
import type { PlayerBox } from '../stores/ui.ts';

/** A comment's anchor; `film` is the whole animation (a thread whose anchor did not read). */
export type VideoAnchor = CommentAnchor | { kind: 'film' };

export const FILM_ANCHOR: VideoAnchor = { kind: 'film' };

/** A point comment's pin shows this long either side of its moment. */
export const PIN_WINDOW_SECONDS = 0.5;
/** A dragged box smaller than this (each way, as a fraction of the frame) is a click. */
export const MIN_BOX_FRACTION = 0.01;

export interface FilmSize {
  width: number;
  height: number;
}

/** The camera that maps film pixels onto the player, where the picture sits letterboxed. */
export function stageCamera(box: PlayerBox, film: FilmSize): Camera {
  return { x: box.left, y: box.top, zoom: film.width > 0 ? box.width / film.width : 1 };
}

/** The stretch an anchor covers, in seconds as played; `null` for the whole film. */
export function anchorSpan(anchor: VideoAnchor, clock: AnchorClock): { from: number; to: number } | null {
  switch (anchor.kind) {
    case 'film':
      return null;
    case 'point': {
      const at = toPlaybackAnchorTime(clock, anchor.t);
      return { from: at, to: at };
    }
    case 'range': {
      const a = toPlaybackAnchorTime(clock, anchor.from),
        b = toPlaybackAnchorTime(clock, anchor.to);
      return { from: Math.min(a, b), to: Math.max(a, b) };
    }
    default: {
      const never: never = anchor;
      return never;
    }
  }
}

/** The pin shows at the moment `now` (seconds as played). */
export function anchorShowsAt(anchor: VideoAnchor, now: number, clock: AnchorClock, window: number = PIN_WINDOW_SECONDS): boolean {
  const span = anchorSpan(anchor, clock);
  if (span === null) return false;
  return anchor.kind === 'point' ? Math.abs(now - span.from) <= window : now >= span.from - 1e-6 && now <= span.to + 1e-6;
}

/**
 * Whether an open thread's card closes once the playhead leaves its moment (or its stretch): a comment on the frame
 * shows only there. A comment on a track opens wherever the playhead is, and the whole film has no moment.
 */
export function closesOffMoment(anchor: VideoAnchor): boolean {
  return anchor.kind !== 'film' && anchor.on === undefined;
}

/** Where an anchor's pin sits on the frame, in film pixels: a point (a box's top-left corner); a stretch at the top middle. */
export function pinWorldPoint(anchor: VideoAnchor, film: FilmSize): Point | null {
  switch (anchor.kind) {
    case 'film':
      return null;
    case 'point':
      return { x: anchor.x * film.width, y: anchor.y * film.height };
    case 'range':
      return { x: film.width / 2, y: film.height * 0.06 };
    default: {
      const never: never = anchor;
      return never;
    }
  }
}

const unit = (value: number): number => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.5);

/** A point comment at a film pixel, at the film's moment `t`. */
export function pointAnchorAt(world: Point, film: FilmSize, t: FilmSeconds): CommentAnchor {
  return makePointCommentAnchor(t, { x: unit(world.x / film.width), y: unit(world.y / film.height) });
}

/** A box comment from two dragged corners (film pixels); a tiny box is a point. */
export function boxAnchorAt(a: Point, b: Point, film: FilmSize, t: FilmSeconds): CommentAnchor {
  const left = unit(Math.min(a.x, b.x) / film.width);
  const top = unit(Math.min(a.y, b.y) / film.height);
  const w = unit(Math.abs(a.x - b.x) / film.width);
  const h = unit(Math.abs(a.y - b.y) / film.height);
  if (w < MIN_BOX_FRACTION && h < MIN_BOX_FRACTION) return makePointCommentAnchor(t, { x: left, y: top });
  return makePointCommentAnchor(t, { x: left, y: top, w, h });
}

/**
 * A point comment dragged so its pin lands on `drop` (film pixels): the same moment, moved by how far the pin went,
 * its box kept inside the frame. `null` when it does not move: a stretch or the whole film, a drop outside the frame,
 * or one less than a pixel from where the pin was.
 */
export function movedPointAnchor(anchor: VideoAnchor, drop: Point, film: FilmSize): CommentAnchor | null {
  if (anchor.kind !== 'point' || anchor.on !== undefined || !(film.width > 0 && film.height > 0)) return null;
  if (!(drop.x >= 0 && drop.y >= 0 && drop.x <= film.width && drop.y <= film.height)) return null;
  const dx = drop.x - anchor.x * film.width;
  const dy = drop.y - anchor.y * film.height;
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return null;
  const w = anchor.box?.w ?? 0;
  const h = anchor.box?.h ?? 0;
  const within = (value: number, room: number): number => Math.min(Math.max(0, value), Math.max(0, 1 - room));
  const x = within(anchor.x + dx / film.width, w);
  const y = within(anchor.y + dy / film.height, h);
  const kept = { ...(anchor.box !== undefined ? { box: anchor.box } : {}), ...(anchor.ink !== undefined ? { ink: anchor.ink } : {}), ...(anchor.view !== undefined ? { view: anchor.view } : {}) };
  return { kind: 'point', t: anchor.t, x, y, ...kept };
}

/** The box a point-with-box anchor outlines, in film pixels. */
export function anchorWorldBox(anchor: VideoAnchor, film: FilmSize): { x: number; y: number; w: number; h: number } | null {
  if (anchor.kind !== 'point' || anchor.box === undefined) return null;
  return { x: anchor.x * film.width, y: anchor.y * film.height, w: anchor.box.w * film.width, h: anchor.box.h * film.height };
}

/** A thread's mark on the timeline: where it starts and ends, as fractions of the film's length. */
export interface TimelineMark {
  id: string;
  from: number;
  /** `null`: a moment, not a stretch. */
  to: number | null;
}

export function timelineMark(id: string, anchor: VideoAnchor, clock: AnchorClock, total: number): TimelineMark | null {
  const span = anchorSpan(anchor, clock);
  if (span === null || !(total > 0)) return null;
  const fraction = (t: number): number => Math.min(1, Math.max(0, t / total));
  return { id, from: fraction(span.from), to: anchor.kind === 'range' ? fraction(span.to) : null };
}

/** The moment, as played, a thread opens the film at. */
export function revealTime(anchor: VideoAnchor, clock: AnchorClock): number {
  return anchor.kind === 'film' ? 0 : anchorPlayTime(anchor, clock);
}

/** The film's own moment for a moment as played. */
export const filmMomentOf = (clock: AnchorClock, t: number): FilmSeconds => toFilmAnchorTime(clock, playSeconds(t));
