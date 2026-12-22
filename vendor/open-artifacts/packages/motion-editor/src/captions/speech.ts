/**
 * Where people seem to talk in a clip's sound: stretches of its file loud enough against the loudest moment of the
 * whole file, short gaps closed and short bursts left out. Drawn on the Captions row while the agent captions.
 */

import type { ClipSoundUse } from '@openartifactsai/motion-core';

/** How finely the file is measured, per second. */
export const SPEECH_STEPS_PER_SECOND = 100;
/** A step at least this share of the file's loudest counts as speech. */
export const SPEECH_SHARE = 0.2;
/** Stretches closer than this join; ones shorter than this are dropped. */
export const SPEECH_JOIN_S = 0.35;
export const SPEECH_SHORTEST_S = 0.25;

interface Wave {
  samples: Float32Array;
  rate: number;
}

/** The loudest sample of each step of the file. */
export function stepPeaks(wave: Wave): Float32Array {
  const size = Math.max(1, Math.round(wave.rate / SPEECH_STEPS_PER_SECOND));
  const peaks = new Float32Array(Math.ceil(wave.samples.length / size));
  for (let index = 0; index < wave.samples.length; index += 1) {
    const step = Math.floor(index / size);
    const level = Math.abs(wave.samples[index] ?? 0);
    if (level > (peaks[step] ?? 0)) peaks[step] = level;
  }
  return peaks;
}

/** The stretches of speech between `from` and `to`, in seconds of the file. */
export function speechSpans(peaks: Float32Array, from: number, to: number): [number, number][] {
  let loudest = 0;
  for (const peak of peaks) loudest = Math.max(loudest, peak);
  if (!(loudest > 0) || !(to > from)) return [];
  const first = Math.max(0, Math.floor(from * SPEECH_STEPS_PER_SECOND));
  const last = Math.min(peaks.length, Math.ceil(to * SPEECH_STEPS_PER_SECOND));
  const spans: [number, number][] = [];
  for (let step = first; step < last; step += 1) {
    if ((peaks[step] ?? 0) < SPEECH_SHARE * loudest) continue;
    const start = Math.max(from, step / SPEECH_STEPS_PER_SECOND);
    const end = Math.min(to, (step + 1) / SPEECH_STEPS_PER_SECOND);
    const open = spans[spans.length - 1];
    if (open !== undefined && start - open[1] < SPEECH_JOIN_S) open[1] = end;
    else spans.push([start, end]);
  }
  return spans.filter(([start, end]) => end - start >= SPEECH_SHORTEST_S);
}

/** The speech of one clip's sound, on the play clock. */
export function speechOnClock(peaks: Float32Array, use: ClipSoundUse): [number, number][] {
  const rate = use.rate > 0 ? use.rate : 1;
  return speechSpans(peaks, use.second, use.second + use.dur * rate).map(([start, end]) => [use.at + (start - use.second) / rate, use.at + (end - use.second) / rate]);
}
