/**
 * What the player does on its own while the agent builds the film: when a scene moves on (made rough, then final), the
 * player plays from where the newly made stretch begins and rests on the last frame before a scene that is behind
 * it. Pure; `autoplay.ts` runs it.
 */

import type { SceneState } from '@openartifactsai/motion-stage';

/** How far along a scene is: not made (or failed), made rough, made final. */
export const BUILD_RANK: Readonly<Record<SceneState, number>> = { todo: 0, failed: 0, rough: 1, final: 2 };

/** A time this close to the place to stop counts as there. */
export const STOP_SLACK_S = 0.1;

export interface SceneBuild {
  id: string;
  state: SceneState;
  /** Where it starts, as played. */
  start: number;
}

/** The first scene of `after` further along than it was in `before` (a scene `before` lacks counts as not made); -1 when none. */
export function firstRaised(before: readonly SceneBuild[], after: readonly SceneBuild[]): number {
  const was = new Map(before.map((build) => [build.id, build.state]));
  return after.findIndex((build) => BUILD_RANK[build.state] > BUILD_RANK[was.get(build.id) ?? 'todo']);
}

/** Where the run of scenes at least as far along as scene `index`, ending at it, begins. */
export function runStart(builds: readonly SceneBuild[], index: number): number {
  const rank = BUILD_RANK[builds[index]!.state];
  let at = index;
  while (at > 0 && BUILD_RANK[builds[at - 1]!.state] >= rank) at -= 1;
  return at;
}

/** The first scene after `index` that is behind it; -1 when none. */
export function nextBehind(builds: readonly SceneBuild[], index: number): number {
  const rank = BUILD_RANK[builds[index]!.state];
  return builds.findIndex((build, at) => at > index && BUILD_RANK[build.state] < rank);
}

const sceneAt = (builds: readonly SceneBuild[], time: number): number => Math.max(0, builds.findLastIndex((build) => build.start <= time));

/** Where playing from `time` should stop: the start of the next scene behind the one there, or `null` (play on). */
export function stopFor(builds: readonly SceneBuild[], time: number): number | null {
  if (builds.length === 0) return null;
  const next = nextBehind(builds, sceneAt(builds, time));
  return next < 0 ? null : builds[next]!.start;
}

export type AutoplayMove =
  | { kind: 'none' }
  /** Seek to `from` and play, stopping at `stop`. */
  | { kind: 'play'; from: number; stop: number | null }
  /** Keep playing, now stopping at `stop`. */
  | { kind: 'stop-at'; stop: number | null }
  /** Show `at` without playing (reduced motion). */
  | { kind: 'rest'; at: number };

export interface BuildsChange {
  before: readonly SceneBuild[];
  after: readonly SceneBuild[];
  /** The film's length, as played. */
  duration: number;
  fps: number;
  time: number;
  playing: boolean;
  /** The player is playing because it started itself. */
  playingOwn: boolean;
  reduceMotion: boolean;
}

/** What to do when the scenes' states change while the player follows the build. */
export function moveForBuilds(change: BuildsChange): AutoplayMove {
  const { after, playing, playingOwn, time } = change;
  const first = firstRaised(change.before, after);
  if (first < 0) return playing && playingOwn ? { kind: 'stop-at', stop: stopFor(after, time) } : { kind: 'none' };
  const end = after[first + 1]?.start ?? change.duration;
  if (change.reduceMotion) return { kind: 'rest', at: Math.max(0, end - 1 / change.fps) };
  if (playing && playingOwn && end <= time) return play(after, after[first]!.start);
  if (playing) return { kind: 'stop-at', stop: stopFor(after, time) };
  return play(after, Math.max(after[runStart(after, first)]!.start, Math.min(after[first]!.start, time)));
}

function play(builds: readonly SceneBuild[], from: number): AutoplayMove {
  return { kind: 'play', from, stop: stopFor(builds, from) };
}

/** True once a playhead at `time` has reached `stop`. */
export const reachedStop = (stop: number | null, time: number): boolean => stop !== null && time >= stop - STOP_SLACK_S;

/** Two lists of builds that say the same. */
export const sameBuilds = (a: readonly SceneBuild[], b: readonly SceneBuild[]): boolean =>
  a.length === b.length && a.every((build, index) => build.id === b[index]!.id && build.state === b[index]!.state && build.start === b[index]!.start);
