/**
 * What the band's tracks do over time, worked out once from the score in play time: which notes a tape stop drops or
 * catches, where each track's tone is swept to, and where the kick pumps the other tracks. The audio graph only follows
 * these plans, so they are the same live and in an export.
 */

import type { BandTrack, PlaySeconds } from '@openartifactsai/motion-core';
import type { BandPatch } from './synth/band.ts';
import { bandDelay, bandSeconds } from './synth/band.ts';
import type { Sound } from './synth/voice.ts';

/** A move on a track in play time: its start, its length and its loudness (0…1). */
export interface BandMoveAt {
  readonly track: BandTrack;
  readonly at: PlaySeconds;
  readonly dur: number;
  readonly level: number;
}

/** A point of a track's tone sweep: from `at` the filter moves to `level` (0 shut … 1 open) over `ramp` seconds and stays. */
export interface SweepPoint {
  readonly at: PlaySeconds;
  readonly ramp: number;
  readonly level: number;
}

/** A kick or punch that pumps the other tracks. */
export interface PumpHit {
  readonly at: PlaySeconds;
  readonly vel: number;
}

export interface BandPlan {
  /** Tracks that play or move. */
  readonly tracks: readonly BandTrack[];
  readonly sweeps: Readonly<Partial<Record<BandTrack, readonly SweepPoint[]>>>;
  readonly hits: readonly PumpHit[];
  /** dB the kick pumps by (0: off). */
  readonly pump: number;
  /** The score's tempo, which times the lead's echo. */
  readonly bpm: number;
}

/** The most moves of each kind a track takes. */
export const MOST_SWEEPS = 200;
export const MOST_STOPS = 100;
export const MOST_PUMP_HITS = 2000;
/** Hits closer than this count once. */
export const PUMP_MERGE_SECONDS = 0.05;

/** How much each track dips at a pumping hit, and the longest it takes to come back. */
export const PUMP_DEPTH: Readonly<Partial<Record<BandTrack, { readonly depth: number; readonly release: number }>>> = {
  lead: { depth: 0.4, release: 0.2 },
  keys: { depth: 0.8, release: 0.28 },
  pad: { depth: 1, release: 0.34 },
  bass: { depth: 1, release: 0.14 },
};

/** A band sound as planned: where it starts and its sound, maybe caught by a stop. */
export interface PlannedBandSound {
  readonly patch: BandPatch;
  readonly sound: Sound;
  readonly at: PlaySeconds;
}

/**
 * Applies the tracks' tape stops to their sounds: a note that starts inside a stop is dropped; one sounding when a stop
 * begins is caught by it; later notes play as written.
 */
export function applyStops<T extends PlannedBandSound>(sounds: readonly T[], moves: readonly BandMoveAt[]): T[] {
  const stops = stopsByTrack(moves);
  const out: T[] = [];
  for (const heard of sounds) {
    const own = stops.get(heard.patch.track);
    if (own === undefined) {
      out.push(heard);
      continue;
    }
    if (own.some((stop) => heard.at >= stop.at && heard.at < stop.at + stop.dur)) continue;
    const begins = heard.at + bandDelay(heard.patch, heard.sound.dur);
    const ends = heard.at + bandSeconds(heard.patch, heard.sound);
    const catching = own.find((stop) => stop.at > heard.at && stop.at < ends);
    if (catching === undefined) {
      out.push(heard);
      continue;
    }
    out.push({ ...heard, sound: { ...heard.sound, cut: { after: Math.max(0, catching.at - begins), length: catching.dur } } });
  }
  return out;
}

function stopsByTrack(moves: readonly BandMoveAt[]): Map<BandTrack, { at: number; dur: number }[]> {
  const stops = new Map<BandTrack, { at: number; dur: number }[]>();
  for (const move of moves) {
    const list = stops.get(move.track) ?? [];
    if (list.length >= MOST_STOPS) continue;
    list.push({ at: move.at, dur: Math.max(0.05, move.dur) });
    stops.set(move.track, list);
  }
  for (const list of stops.values()) list.sort((a, b) => a.at - b.at);
  return stops;
}

/** Each track's sweeps, at most {@link MOST_SWEEPS} a track, in order. */
export function planSweeps(moves: readonly BandMoveAt[]): Partial<Record<BandTrack, SweepPoint[]>> {
  const sweeps: Partial<Record<BandTrack, SweepPoint[]>> = {};
  for (const move of moves) {
    const list = sweeps[move.track] ?? [];
    if (list.length >= MOST_SWEEPS) continue;
    list.push({ at: move.at, ramp: Math.max(0.02, move.dur), level: Math.max(0, Math.min(1, move.level)) });
    sweeps[move.track] = list;
  }
  for (const list of Object.values(sweeps)) list.sort((a, b) => a.at - b.at);
  return sweeps;
}

/** The lowest a swept filter goes, and the highest. */
export const SWEEP_LOW_HZ = 150;
export const SWEEP_HIGH_HZ = 20000;

/** A sweep level (0…1) as a cutoff in Hz: evenly in pitch from 150 Hz to 20 kHz, below the context's Nyquist. */
export function sweepHz(level: number, sampleRate: number): number {
  const hz = SWEEP_LOW_HZ * Math.pow(SWEEP_HIGH_HZ / SWEEP_LOW_HZ, Math.max(0, Math.min(1, level)));
  return Math.min(hz, SWEEP_HIGH_HZ, sampleRate * 0.45);
}

/** The level a track's sweep stands at play time `t`: open before its first point, ramping evenly in pitch between. */
export function sweepLevelAt(points: readonly SweepPoint[], t: number): number {
  let level = 1;
  for (const point of points) {
    if (t <= point.at) break;
    const into = Math.min(1, (t - point.at) / point.ramp);
    level = level + (point.level - level) * into;
  }
  return level;
}

/** The kicks and punches on the drums track that pump: merged within 50 ms, at most 2000. */
export function pumpHits(sounds: readonly PlannedBandSound[]): PumpHit[] {
  const hits: PumpHit[] = [];
  const kicks = sounds
    .filter((heard) => heard.patch.track === 'drums' && heard.sound.cut === undefined && (heard.patch.name === 'kick' || heard.patch.name === 'punch'))
    .sort((a, b) => a.at - b.at);
  for (const kick of kicks) {
    if (hits.length >= MOST_PUMP_HITS) break;
    const last = hits.at(-1);
    if (last !== undefined && kick.at - last.at < PUMP_MERGE_SECONDS) continue;
    hits.push({ at: kick.at, vel: kick.sound.vel });
  }
  return hits;
}

/** A point of a pump's gain curve: at play time `t` the gain is `v`, reached in a straight line from the point before. */
export interface PumpPoint {
  readonly t: number;
  readonly v: number;
}

/**
 * A track's gain under the pump: at each hit it dips from 1 (10 ms before) to its depth (at the hit), holds 30 ms, then
 * comes back in a curve over a release that fits before the next hit. Harder hits dip further, up to vel 0.7.
 */
export function pumpCurve(hits: readonly PumpHit[], pumpDb: number, depth: number, longestRelease: number): PumpPoint[] {
  const points: PumpPoint[] = [];
  if (!(pumpDb > 0) || depth <= 0) return points;
  hits.forEach((hit, index) => {
    const next = hits[index + 1]?.at ?? Infinity;
    const dipped = Math.pow(10, (-pumpDb * depth * Math.min(1, hit.vel / 127 / 0.7)) / 20);
    const release = Math.max(0.06, Math.min(longestRelease, (next - hit.at) * 0.75 - 0.03));
    points.push({ t: hit.at - 0.01, v: 1 }, { t: hit.at, v: dipped }, { t: hit.at + 0.03, v: dipped });
    for (const share of [0.25, 0.5, 0.75, 1]) {
      const t = hit.at + 0.03 + release * share;
      if (t >= next - 0.01) break;
      points.push({ t, v: 1 - (1 - dipped) * Math.pow(1 - share, 1.5) });
    }
  });
  return points;
}

/** The gain a pump curve gives at play time `t`. */
export function pumpLevelAt(points: readonly PumpPoint[], t: number): number {
  let before: PumpPoint | null = null;
  for (const point of points) {
    if (point.t > t) {
      if (before === null) return 1;
      return before.v + ((point.v - before.v) * (t - before.t)) / (point.t - before.t);
    }
    before = point;
  }
  return before?.v ?? 1;
}
