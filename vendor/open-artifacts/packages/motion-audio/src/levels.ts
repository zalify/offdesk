/**
 * How loud each band track is over stretches of the film, for an agent checking how its music sits. The band is
 * rendered offline with every track on a channel of its own, each through a gentle loudness weighting (a lift of the
 * highs, a cut of the deep lows), in ten-second pieces a few at a time; the power of each tenth of a second is kept,
 * and a stretch's levels are given in dB against the power of the whole band averaged over the film.
 */

import { BAND_TRACKS } from '@openartifactsai/motion-core';
import type { BandTrack, PlaySeconds } from '@openartifactsai/motion-core';
import { createBandMix } from './band-mix.ts';
import type { PlayedScore } from './played-score.ts';
import type { BandInputs, VoiceBus } from './synth/nodes.ts';
import { noiseBuffer } from './synth/noise.ts';
import { scheduleBand } from './synth/band-play.ts';

/** A stretch of the film, in played seconds. */
export interface LevelSpan {
  readonly at: number;
  readonly dur: number;
}

/** A track's level over a stretch: its average, then its loudest {@link LEVEL_PEAK_WINDOWS} windows, in dB. */
export type TrackLevel = readonly [mean: number, loudest: number];

/** A stretch's levels, each in dB against the whole band's average power over the film. */
export interface SpanLevels {
  /** Every track together. */
  readonly all: number;
  /** The tracks heard there (loudest above {@link LEVEL_QUIET_DB}), in the band's order. */
  readonly tracks: Readonly<Partial<Record<BandTrack, TrackLevel>>>;
}

export const LEVEL_SAMPLE_RATE = 48000;
/** Seconds of the film each offline render covers. */
export const LEVEL_CHUNK_SECONDS = 10;
/** Renders running at once. */
export const LEVEL_RENDERS_AT_ONCE = 3;
/** Seconds of sound one power reading covers. */
export const LEVEL_WINDOW_SECONDS = 0.1;
/** Windows a track's loudest moment spans (0.4 s). */
export const LEVEL_PEAK_WINDOWS = 4;
/** A track whose loudest moment is at or under this is not reported. */
export const LEVEL_QUIET_DB = -45;
/** The floor every level is held to. */
export const LEVEL_FLOOR_DB = -60;

/** The weighting each track passes through before it is measured: a high shelf and a low cut. */
const WEIGHTING = { shelfHz: 1500, shelfDb: 4, cutHz: 38, cutQ: 0.5 } as const;

/** Power in each window, per track: one row per entry of `BAND_TRACKS`. */
export type TrackPowers = readonly Float64Array[];

/** dB of `power` against `reference`, rounded and held to the floor. */
function decibels(power: number, reference: number): number {
  if (!(power > 0 && reference > 0)) return LEVEL_FLOOR_DB;
  return Math.max(LEVEL_FLOOR_DB, Math.round(10 * Math.log10(power / reference))) || 0;
}

function average(values: ArrayLike<number>, from: number, to: number): number {
  if (to <= from) return 0;
  let sum = 0;
  for (let i = from; i < to; i++) sum += values[i];
  return sum / (to - from);
}

/**
 * The levels of each span from the tracks' window powers: the whole band's average and, per track heard there, its
 * average and its loudest {@link LEVEL_PEAK_WINDOWS} windows in a row, all against the band's average over every window.
 */
export function spanLevels(powers: TrackPowers, spans: readonly LevelSpan[]): SpanLevels[] {
  const windows = powers.reduce((most, row) => Math.max(most, row.length), 0);
  const all = new Float64Array(windows);
  for (const row of powers) for (let i = 0; i < row.length; i++) all[i] += row[i];
  const reference = average(all, 0, windows);
  return spans.map((span) => {
    const from = Math.max(0, Math.min(windows, Math.round(span.at / LEVEL_WINDOW_SECONDS)));
    const to = Math.max(from, Math.min(windows, Math.round((span.at + span.dur) / LEVEL_WINDOW_SECONDS)));
    const tracks: Partial<Record<BandTrack, TrackLevel>> = {};
    BAND_TRACKS.forEach((track, index) => {
      const row = powers[index];
      if (row === undefined || to <= from) return;
      let loudest = 0;
      for (let start = from; start === from || start + LEVEL_PEAK_WINDOWS <= to; start++) {
        loudest = Math.max(loudest, average(row, start, Math.min(to, start + LEVEL_PEAK_WINDOWS)));
      }
      const peak = decibels(loudest, reference);
      if (peak > LEVEL_QUIET_DB) tracks[track] = [decibels(average(row, from, to), reference), peak];
    });
    return { all: decibels(average(all, from, to), reference), tracks };
  });
}

/** A bus that sends band notes to the given inputs and nothing else. */
function bandBus(context: BaseAudioContext, inputs: BandInputs): VoiceBus {
  const sink = context.createGain();
  return { context, dry: sink, reverb: sink, noise: noiseBuffer(context), band: inputs, track: () => undefined };
}

/** Renders the band from `from` for `seconds`, one channel per track, and gives each track's window powers. */
async function renderPiece(score: PlayedScore, from: number, seconds: number, detail: boolean): Promise<Float64Array[]> {
  const plan = score.band;
  const windowFrames = Math.round(LEVEL_WINDOW_SECONDS * LEVEL_SAMPLE_RATE);
  const windows = Math.floor(seconds / LEVEL_WINDOW_SECONDS + 1e-6);
  const channels = BAND_TRACKS.length * (detail ? 2 : 1);
  const powers = Array.from({ length: channels }, () => new Float64Array(windows));
  if (plan === undefined || plan === null || windows === 0) return powers;
  const context = new OfflineAudioContext(channels, windows * windowFrames, LEVEL_SAMPLE_RATE);
  const merger = context.createChannelMerger(channels);
  merger.connect(context.destination);
  const inputs = new Map<BandTrack, AudioNode>();
  BAND_TRACKS.forEach((track, index) => {
    if (!plan.tracks.includes(track)) return;
    const shelf = context.createBiquadFilter();
    shelf.type = 'highshelf';
    shelf.frequency.value = WEIGHTING.shelfHz;
    shelf.gain.value = WEIGHTING.shelfDb;
    const cut = context.createBiquadFilter();
    cut.type = 'highpass';
    cut.frequency.value = WEIGHTING.cutHz;
    cut.Q.value = WEIGHTING.cutQ;
    cut.channelCount = 1;
    cut.channelCountMode = 'explicit';
    shelf.connect(cut);
    cut.connect(merger, 0, index);
    if (detail) {
      // A separate meter listens to the 2–6 kHz band, without touching the main mix.
      const low = context.createBiquadFilter();
      low.type = 'highpass';
      low.frequency.value = 2000;
      const high = context.createBiquadFilter();
      high.type = 'lowpass';
      high.frequency.value = 6000;
      cut
        .connect(low)
        .connect(high)
        .connect(merger, 0, index + BAND_TRACKS.length);
    }
    // Each track gets a mix of its own, rooms and echo included, so nothing of another track reaches its channel.
    const mix = createBandMix(context, shelf, {
      plan: { ...plan, tracks: [track] },
      master: score.master,
      duration: score.duration,
      origin: -from,
      rate: 1,
      from: from as PlaySeconds,
    });
    const input = mix.inputs.input(track);
    if (input !== null) inputs.set(track, input);
  });
  const bus = bandBus(context, { input: (track) => inputs.get(track) ?? null });
  const until = from + seconds;
  for (const heard of score.sounds) {
    if (heard.patch.kind !== 'band' || heard.start >= until || heard.end <= from) continue;
    scheduleBand(bus, heard.patch, heard.sound, heard.at - from);
  }
  const rendered = await context.startRendering();
  powers.forEach((_, index) => {
    const samples = rendered.getChannelData(index);
    const row = powers[index];
    for (let w = 0; w < windows; w++) {
      let sum = 0;
      for (let i = w * windowFrames, end = i + windowFrames; i < end; i++) sum += samples[i] * samples[i];
      row[w] = sum / windowFrames;
    }
  });
  return powers;
}

/**
 * Each span's band levels (see {@link SpanLevels}). Null for a score with no band, or where offline rendering is not
 * available.
 */
export async function measureSoundLevels(
  score: PlayedScore,
  spans: readonly LevelSpan[],
  listen?: (power: TrackPowers, presence: TrackPowers) => void,
): Promise<SpanLevels[] | null> {
  if (score.band === undefined || score.band === null || typeof OfflineAudioContext === 'undefined') return null;
  if (!score.sounds.some((heard) => heard.patch.kind === 'band')) return null;
  const pieces: number[] = [];
  for (let from = 0; from < score.duration; from += LEVEL_CHUNK_SECONDS) pieces.push(from);
  const rendered: Float64Array[][] = new Array<Float64Array[]>(pieces.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < pieces.length) {
      const index = next++;
      const from = pieces[index];
      rendered[index] = await renderPiece(score, from, Math.min(LEVEL_CHUNK_SECONDS, score.duration - from), !!listen);
    }
  };
  await Promise.all(Array.from({ length: Math.min(LEVEL_RENDERS_AT_ONCE, pieces.length) }, worker));
  const powers = Array.from({ length: BAND_TRACKS.length * (listen ? 2 : 1) }, (_, index) => {
    const rows = rendered.map((piece) => piece[index]);
    const joined = new Float64Array(rows.reduce((sum, row) => sum + row.length, 0));
    let at = 0;
    for (const row of rows) {
      joined.set(row, at);
      at += row.length;
    }
    return joined;
  });
  const full = powers.slice(0, BAND_TRACKS.length);
  listen?.(full, powers.slice(BAND_TRACKS.length));
  return spanLevels(full, spans);
}
