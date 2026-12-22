/**
 * Where a video scene's captions sit: the stretch of its video it plays, and how a second of that video maps to the
 * timeline as the scene plays (its length set by hand changes the rate). Pure, for the panel, the lane and the picture.
 */

import { captionTimeInSource, captionTimeOnTimeline, type CaptionSpan, type SaidLine } from '@openartifactsai/motion-core';

/** A clip scene's video: the second it starts at, and its seconds per film second. */
export interface ClipPlace {
  from: number;
  speed: number;
}

/** The scene's place on the timeline, as the clock plays it. */
export interface PartPlace {
  playStart: number;
  playDur: number;
  filmDur: number;
}

export interface CaptionClock {
  span: CaptionSpan;
  /** For `captionTimeOnTimeline` / `captionTimeInSource`: the scene's start and the video's seconds per second played. */
  clip: { start: number; from: number; speed: number };
}

/** The video stretch a scene plays and how its seconds land on the timeline; `null` for a part with no length. */
export function captionClock(place: ClipPlace, part: PartPlace): CaptionClock | null {
  if (!(part.playDur > 0) || !(part.filmDur > 0) || !(place.speed > 0)) return null;
  const to = place.from + part.filmDur * place.speed;
  return {
    span: { from: place.from, to: Math.round(to * 1000) / 1000 },
    clip: { start: part.playStart, from: place.from, speed: (place.speed * part.filmDur) / part.playDur },
  };
}

export const onTimeline = (clock: CaptionClock, second: number): number => captionTimeOnTimeline(second, clock.clip);
export const inSource = (clock: CaptionClock, time: number): number => captionTimeInSource(time, clock.clip);

/** A caption on the timeline: its start and length as played, cut to its scene. */
export interface TimelineCaption {
  at: number;
  dur: number;
  text: string;
  lang?: string;
}

/** The captions a scene shows, placed on the timeline and cut to the part it plays. */
export function placedCaptions(lines: readonly SaidLine[], clock: CaptionClock, lang?: string): TimelineCaption[] {
  const { span } = clock;
  return lines.flatMap((line) => {
    const from = Math.max(line.at, span.from);
    const to = Math.min(line.at + line.dur, span.to);
    if (!(to > from) || line.text.trim() === '') return [];
    const at = onTimeline(clock, from);
    return [{ at, dur: onTimeline(clock, to) - at, text: line.text, ...(lang === undefined ? {} : { lang }) }];
  });
}

/** The caption playing at `t`, else the next one, else the last; -1 when there are none. */
export function nearestCaption(lines: readonly { at: number; dur: number }[], t: number): number {
  let playing = -1;
  lines.forEach((line, index) => {
    if (line.at <= t && t < line.at + line.dur) playing = index;
  });
  if (playing >= 0) return playing;
  const next = lines.findIndex((line) => line.at > t);
  return next >= 0 ? next : lines.length - 1;
}

/** Where a key moves in a row of `count` captions from `index`: arrows step, Home and End go to the ends. */
export function captionKeyStep(key: string, index: number, count: number): number | null {
  if (count === 0) return null;
  switch (key) {
    case 'ArrowRight':
      return Math.min(count - 1, index + 1);
    case 'ArrowLeft':
      return Math.max(0, index - 1);
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

/** A caption's words as kept: invisible characters gone, spaces run together. */
export const captionWords = (text: string): string => text.replace(/[​⁠﻿]/gu, '').replace(/\s+/gu, ' ').trim();

/** Where `line` is in `lines` now: the same words at the same time, else the same words nearest it; -1 when gone. */
export function findCaption(lines: readonly SaidLine[], line: { at: number; text: string }): number {
  const exact = lines.findIndex((each) => each.at === line.at && each.text === line.text);
  if (exact >= 0) return exact;
  let best = -1;
  lines.forEach((each, index) => {
    if (each.text !== line.text) return;
    if (best < 0 || Math.abs(each.at - line.at) < Math.abs(lines[best]!.at - line.at)) best = index;
  });
  return best;
}

/** Tenths of a second, as a caption's start shows. */
export const tenths = (seconds: number): number => Math.round(seconds * 10) / 10;
