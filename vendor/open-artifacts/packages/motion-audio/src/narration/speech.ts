import type { PlaySeconds } from '@openartifactsai/motion-core';
import type { FilmTimeline } from '../timeline.ts';
import { duckEnvelope } from './duck.ts';
import type { DuckPoint } from './duck.ts';
import { takeKey } from './plan.ts';
import type { NarrationPlan } from './plan.ts';

/**
 * Why a take is silent: over the size limit, past the total, not decodable, or longer than a line (or for what lines
 * cut from, a clip) may be; a cut that starts at or past its asset's end; a clip named by a line with no `from`.
 */
export type TakeIssue = 'big' | 'total' | 'undecodable' | 'long' | 'past' | 'clip';

/**
 * Narration with its takes decoded, each under its `takeKey`. `found` has each take's seconds, or why it is silent; a
 * missing take is not in it. For a cut, `found` has it under its key, and what it is cut from under the asset's name
 * where that is why it is silent.
 */
export interface DecodedNarration {
  readonly plan: NarrationPlan;
  readonly takes: ReadonlyMap<string, AudioBuffer>;
  readonly found: ReadonlyMap<string, TakeIssue | number>;
  /** Each decoded take's waveform for the voiceover lane. */
  readonly peaks: ReadonlyMap<string, readonly number[]>;
  /** The gain that brings the takes to the narration's loudness target. */
  readonly gain: number;
}

export interface SpeechClip {
  readonly at: PlaySeconds;
  readonly buffer: AudioBuffer;
}

/** Narration as the mixer plays it: its takes at their play times, their gain, and the score's duck under them. */
export interface Speech {
  readonly clips: readonly SpeechClip[];
  readonly gain: number;
  readonly duck: readonly DuckPoint[];
}

/**
 * Places the decoded takes in play time. A line starts on the action it speaks of, so its start moves with the picture;
 * its take keeps its own length. A line whose start is cut out is not spoken. Null when nothing is spoken.
 */
export function placeSpeech(narration: DecodedNarration | null, timeline: FilmTimeline, hush: SpeechHush | null = null): Speech | null {
  if (narration === null || hush === 'all') return null;
  const clips: SpeechClip[] = [];
  for (const line of narration.plan.lines) {
    const buffer = narration.takes.get(takeKey(line));
    const at = timeline.toPlay(line.at);
    if (buffer === undefined || at === null) continue;
    clips.push({ at, buffer });
  }
  if (clips.length === 0) return null;
  // The score still ducks where a hushed line would speak: a recorded voice speaks there instead.
  const duck = duckEnvelope(
    clips.map((clip) => ({ at: clip.at, dur: clip.buffer.duration })),
    narration.plan.duckDb,
  );
  const heard = hush === null || hush.length === 0 ? clips : clips.flatMap((clip) => unhushedClips(clip, hush));
  return heard.length === 0 ? null : { clips: heard, gain: narration.gain, duck };
}

/** Where the narration is not heard: everywhere, or in these spans of play time. */
export type SpeechHush = 'all' | readonly (readonly [number, number])[];

/** The stretches of [start, end) outside every hushed span. */
export function unhushedSpans(start: number, end: number, hush: readonly (readonly [number, number])[]): [number, number][] {
  let left: [number, number][] = [[start, end]];
  for (const [from, to] of hush)
    left = left.flatMap(([a, b]): [number, number][] => ([[a, Math.min(b, from)], [Math.max(a, to), b]] as [number, number][]).filter(([x, y]) => y - x > 0.01));
  return left;
}

/** A clip's pieces outside the hushed spans, each a copy of that stretch of its take. */
function unhushedClips(clip: SpeechClip, hush: readonly (readonly [number, number])[]): SpeechClip[] {
  const { buffer } = clip;
  const pieces = unhushedSpans(clip.at, clip.at + buffer.duration, hush);
  if (pieces.length === 1 && pieces[0]![0] === clip.at && pieces[0]![1] === clip.at + buffer.duration) return [clip];
  return pieces.map(([start, end]) => {
    const first = Math.floor((start - clip.at) * buffer.sampleRate);
    const length = Math.max(1, Math.min(buffer.length - first, Math.ceil((end - start) * buffer.sampleRate)));
    const piece = new AudioBuffer({ length, numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate });
    for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) piece.copyToChannel(buffer.getChannelData(channel).subarray(first, first + length), channel);
    return { at: start as PlaySeconds, buffer: piece };
  });
}
