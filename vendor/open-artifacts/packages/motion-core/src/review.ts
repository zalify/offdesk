/**
 * What the review tools work out: a film's time as a frame timecode, links to a moment (`#t12.5`, or
 * `#watch-t12.5` to watch from there), the speeds L steps through, and the safe zones drawn over a frame of a size.
 */

import { wholeRatio, type FilmSize } from './shape-ratio.ts';

const HAIR = 1e-6;

/** Frames a second, rounded; 60 when the film gives none. */
const wholeRate = (fps: number): number => (Number.isFinite(fps) && fps > 0 ? Math.round(fps) : 60);

/** The start of the frame `seconds` is in. */
export function floorToFrame(seconds: number, fps: number): number {
  const rate = wholeRate(fps);
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  return Math.floor(safe * rate + HAIR) / rate;
}

/** `mm:ss:ff`, with hours in front from an hour on. */
export function frameTimecode(seconds: number, fps: number): string {
  const rate = wholeRate(fps);
  const frames = Math.round(floorToFrame(seconds, rate) * rate);
  const whole = Math.floor(frames / rate);
  const parts = [Math.floor(whole / 60) % 60, whole % 60, frames % rate];
  if (whole >= 3600) parts.unshift(Math.floor(whole / 3600));
  return parts.map((part) => String(part).padStart(2, '0')).join(':');
}

/** A moment a link names. */
export interface Moment {
  t: number;
  /** Open Watch at it. */
  watch: boolean;
}

const MOMENT = /^#?(watch-)?t(\d{1,6}(?:\.\d{1,3})?)$/;

/** The moment an address's fragment names, or null. */
export function readMoment(fragment: string): Moment | null {
  const found = MOMENT.exec(fragment);
  return found === null ? null : { t: Number(found[2]), watch: found[1] !== undefined };
}

/** The fragment naming the frame `seconds` is in, to the thousandth. */
export function momentFragment(seconds: number, fps: number, watch: boolean): string {
  const at = Math.round(floorToFrame(seconds, fps) * 1000) / 1000;
  const fragment = `#${watch ? 'watch-' : ''}t${at}`;
  return readMoment(fragment) === null ? `#${watch ? 'watch-' : ''}t0` : fragment;
}

/** The speeds L plays at while the film plays, slowest first. */
export const FASTER_RATES: readonly number[] = [1, 1.5, 2];

/** The next speed up from `rate`, or null at the top. */
export const fasterRate = (rate: number): number | null => FASTER_RATES.find((step) => step > rate + HAIR) ?? null;

/** Sides in percent of the frame. */
export interface SafeBox {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export type SafeZones =
  /** 9:16: what the app's own buttons and caption leave clear. */
  | { kind: 'social'; box: SafeBox }
  /** 4:5 and 1:1: the 3:4 middle a profile grid shows. */
  | { kind: 'grid'; box: SafeBox }
  /** Anything else: title safe inside action safe. */
  | { kind: 'tv'; title: SafeBox; action: SafeBox };

const around = (percent: number): SafeBox => ({ top: percent, right: percent, bottom: percent, left: percent });

/** Clear of the top bar (250 of 1920 down), the buttons on the right (120 of 1080), the left edge (80) and the caption (670). */
const SOCIAL_BOX: SafeBox = { top: (250 / 1920) * 100, right: (120 / 1080) * 100, bottom: (670 / 1920) * 100, left: (80 / 1080) * 100 };

/** The safe zones to draw over a frame of this size. */
export function safeZonesFor(size: FilmSize): SafeZones {
  const pair = wholeRatio(size);
  switch (pair === null ? '' : pair.join(':')) {
    case '9:16':
      return { kind: 'social', box: SOCIAL_BOX };
    case '4:5':
    case '1:1': {
      // The grid shows a 3:4 window across the middle, as tall as the frame.
      const window = (300 * size.height) / (4 * size.width);
      const margin = (100 - window) / 2;
      return { kind: 'grid', box: { top: 0, right: margin, bottom: 0, left: margin } };
    }
    default:
      return { kind: 'tv', title: around(5), action: around(3.5) };
  }
}
