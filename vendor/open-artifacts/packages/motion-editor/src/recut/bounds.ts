/** How long a scene may play when set by hand: from half to three times its own length, within the 36000 s (10-hour) cap. Pure. */

import {
  MAX_FILM_SECONDS,
  MAX_SCENE_DURATION_SCALE,
  MIN_SCENE_DURATION_SCALE,
  MIN_SHORT_SCENE_SECONDS,
  SCENE_DURATION_STEP,
  SCENE_SPEEDS,
  isAllowedRecutDuration,
  snapSceneDuration,
} from '@openartifactsai/motion-core';

/** What the bounds need of a part: its own length and its length as played. */
export interface LengthPart {
  key: string | null;
  own: string;
  filmDur: number;
  playDur: number;
}

export interface LengthBounds {
  /** The scene's own length, always allowed (it takes the change back). */
  filmDur: number;
  min: number;
  max: number;
}

/** Lengths within this of the scene's own snap to it, so a drag can land back on it. */
const OWN_LENGTH_PULL = SCENE_DURATION_STEP / 2;

const roundMs = (value: number): number => Math.round(value * 1000) / 1000;

/** The lengths the scene at `index` may play over; `null` when there is no such scene. */
export function sceneLengthBounds(parts: readonly LengthPart[], index: number): LengthBounds | null {
  const part = parts[index];
  if (part === undefined) return null;
  const { filmDur } = part;
  const others = parts.reduce((sum, other, at) => (at === index ? sum : sum + other.playDur), 0);
  // A step snapped toward the inside can still fall a hair outside the rule; one more step brings it in.
  const accepted = (value: number, nudge: number): number => (isAllowedRecutDuration(filmDur, value) ? value : roundMs(value + nudge));
  const shortest = Math.max(filmDur * MIN_SCENE_DURATION_SCALE, Math.min(MIN_SHORT_SCENE_SECONDS, filmDur));
  const longest = Math.min(filmDur * MAX_SCENE_DURATION_SCALE, MAX_FILM_SECONDS - others);
  return {
    filmDur,
    min: Math.min(filmDur, accepted(snapSceneDuration(shortest - 1e-6, Math.ceil), SCENE_DURATION_STEP)),
    max: Math.max(filmDur, accepted(snapSceneDuration(longest + 1e-6, Math.floor), -SCENE_DURATION_STEP)),
  };
}

/** A length snapped to the step and kept within bounds; near the scene's own length, its own length. */
export function clampSceneLength(bounds: LengthBounds, seconds: number): number {
  if (Math.abs(seconds - bounds.filmDur) < OWN_LENGTH_PULL) return bounds.filmDur;
  return Math.min(bounds.max, Math.max(bounds.min, snapSceneDuration(seconds)));
}

/**
 * The length that plays the scene at `speed` times its pace now (2: twice as fast, half as long), or `null` when the
 * bounds leave no such length. Landing near the scene's own length takes the change back.
 */
export function scaledSceneLength(bounds: LengthBounds, playDur: number, speed: number): number | null {
  const wanted = playDur / speed;
  if (Math.abs(wanted - bounds.filmDur) < SCENE_DURATION_STEP / Math.min(1, speed) - 1e-9) return bounds.filmDur === playDur ? null : bounds.filmDur;
  const clamped = clampSceneLength(bounds, wanted);
  return Math.abs(clamped - wanted) < SCENE_DURATION_STEP + 1e-9 && clamped !== playDur ? clamped : null;
}

/** A name for a part that survives the film changing round it: its scene id, else its place and own name. */
export function stableSceneKey(part: Pick<LengthPart, 'key' | 'own'>, index: number): string {
  return part.key ?? `${index} ${part.own}`;
}

/** The part a stable key names now, or -1. */
export function findScene(parts: readonly Pick<LengthPart, 'key' | 'own'>[], key: string): number {
  return parts.findIndex((part, index) => stableSceneKey(part, index) === key);
}

/** Seconds as a field shows them: tenths, without a trailing zero. */
export function roundTenths(seconds: number): number {
  return Math.round(seconds * 10) / 10;
}

/** A speed's length draws the edge only where it is at least this far (px) from any other place the edge could stop. */
const STOP_MIN_GAP_PX = 2.5;
/** A length held, or the one the drag began on, keeps the edge this many times as far. */
export const STOP_HOME_REACH = 1.5;

/** The lengths that play a scene at 0.5×, 1× and 2× its own pace, where its bounds allow them. */
/** The offered speed (other than 1) a scene `filmDur` seconds long plays at over `length`, or `null`. */
export function speedAtLength(filmDur: number, length: number): number | null {
  return SCENE_SPEEDS.find((speed) => speed !== 1 && Math.abs(roundMs(filmDur / speed) - length) < 1e-6) ?? null;
}

export function speedStops(bounds: LengthBounds): number[] {
  return SCENE_SPEEDS.map((speed) => roundMs(bounds.filmDur / speed)).filter((length) => length >= bounds.min - 1e-9 && length <= bounds.max + 1e-9);
}

/**
 * The speed's length a dragged edge is drawn to, or `null` to follow the pointer. `asked`: the length under the
 * pointer; `pxPerSecond`: the strip's scale; `held`: the length it is drawn to now, kept a little farther; `home`: the
 * length the drag began on, which draws the edge only once it has left it; `stick`: the pull in pixels. A length's
 * pull never reaches past a quarter of the way to the next place the edge could stop.
 */
export function snapToSpeedStop(bounds: LengthBounds, asked: number, pxPerSecond: number, held: number | null, home: number | null, stick: number): number | null {
  const stops = speedStops(bounds);
  const reach = (stop: number): number =>
    Math.min(
      stick,
      ...[...stops, bounds.min, bounds.max].filter((other) => Math.abs(other - stop) > 1e-9).map((other) => (Math.abs(other - stop) * pxPerSecond) / 4),
    );
  const away = (stop: number): number => Math.abs(asked - stop) * pxPerSecond;
  let best: number | null = null;
  for (const stop of stops) {
    if (stop === home) continue;
    const pull = reach(stop);
    if (pull >= STOP_MIN_GAP_PX && away(stop) <= pull + 1e-6 && (best === null || away(stop) < away(best))) best = stop;
  }
  if (best !== null || held === null || !stops.includes(held)) return best;
  const pull = reach(held);
  return pull >= STOP_MIN_GAP_PX && away(held) <= pull * STOP_HOME_REACH + 1e-6 ? held : null;
}
