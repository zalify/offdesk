/**
 * Where a video's sound is speech, heard from its samples on this computer, and typed words timed to it: each caption
 * starts as its share of the words is reached in the speech, nudged to the start of a nearby phrase. Words that would
 * be said far too fast or too slowly for the speech heard are spread evenly instead.
 */

import { roundToMs } from './form.ts';
import { SAID_LINES_HARD_MAX, splitSaidText, timeSaidLines, type SaidLine } from './said.ts';

/** Seconds of sound in one loudness reading. */
export const SPEECH_STEP_SECONDS = 0.02;
/** The longest the page waits to hear the speech in a part before spreading the words evenly. */
export const SPEECH_LISTEN_MS = 15_000;

const QUIETEST_SHARE = 0.1;
const LOUDEST_SHARE = 0.95;
/** Too little between quiet and loud, or nothing loud at all: no speech to time to. */
const LEAST_RANGE_DB = 10;
const LEAST_LOUD_DB = -75;
/** How far from quiet to loud a reading must be to count as speech. */
const SPEECH_LEVEL = 0.35;
/** Shorter gaps join two stretches; shorter stretches are noise. */
const JOIN_GAP_SECONDS = 0.18;
const SHORTEST_SPAN_SECONDS = 0.12;

/** A stretch of speech, in the sound's seconds. */
export type SpeechSpan = readonly [from: number, to: number];

const percentile = (sorted: readonly number[], share: number): number | undefined => sorted[Math.floor(sorted.length * share)];

/**
 * The stretches of speech in a sound: `channels` of samples at `rate`, the first sample at `offset` seconds. Loudness
 * is read in steps of {@link SPEECH_STEP_SECONDS} from the change between samples (so a steady hum counts little).
 */
export function findSpeechSpans(channels: readonly Float32Array[], rate: number, offset = 0): SpeechSpan[] {
  const length = channels[0]?.length ?? 0;
  const step = Math.max(1, Math.round(rate * SPEECH_STEP_SECONDS));
  const levels: number[] = [];
  for (let first = 0; first + step <= length; first += step) {
    let power = 0;
    for (const samples of channels) {
      for (let at = first + 1; at < first + step; at++) {
        const change = samples[at]! - samples[at - 1]!;
        power += change * change;
      }
    }
    levels.push(10 * Math.log10(power / Math.max(1, (step - 1) * channels.length) + 1e-12));
  }
  const sorted = [...levels].sort((a, b) => a - b);
  const quiet = percentile(sorted, QUIETEST_SHARE);
  const loud = percentile(sorted, LOUDEST_SHARE);
  if (quiet === undefined || loud === undefined || loud - quiet < LEAST_RANGE_DB || loud < LEAST_LOUD_DB) return [];
  const line = quiet + SPEECH_LEVEL * (loud - quiet);
  const spans: Array<[number, number]> = [];
  levels.forEach((level, index) => {
    if (level < line) return;
    const from = offset + (index * step) / rate;
    const to = offset + ((index + 1) * step) / rate;
    const last = spans.at(-1);
    if (last !== undefined && from - last[1] < JOIN_GAP_SECONDS) last[1] = to;
    else spans.push([from, to]);
  });
  return spans.filter(([from, to]) => to - from >= SHORTEST_SPAN_SECONDS);
}

/** Speech said slower or faster than these characters a second is not what was typed: the words go evenly. */
const SLOWEST_CHARS = 5;
const FASTEST_CHARS = 30;
/** How far a caption's start may move to meet the start of a phrase. */
const SNAP_SECONDS = 0.6;
/** A caption shows from a little before its words, stays a little after, and for a second at least. */
const LEAD_SECONDS = 0.1;
const TAIL_SECONDS = 0.5;
const SHORTEST_CAPTION = 1;

/** The speech inside `from`–`to`, in time order, spans that touch joined into one and slivers dropped. */
function speechWithin(spans: readonly SpeechSpan[], from: number, to: number): Array<[number, number]> {
  const clipped = spans
    .map(([start, end]): [number, number] => [Math.max(start, from), Math.min(end, to)])
    .filter(([start, end]) => end - start > SPEECH_STEP_SECONDS)
    .sort((one, two) => one[0] - two[0]);
  return clipped.reduce<Array<[number, number]>>((joined, span) => {
    const prior = joined[joined.length - 1];
    if (prior === undefined || span[0] > prior[1]) return [...joined, [span[0], span[1]]];
    prior[1] = Math.max(prior[1], span[1]);
    return joined;
  }, []);
}

const charsOf = (text: string): number => Math.max(1, [...text.replace(/\s/gu, '')].length);

/**
 * Typed words as captions over the video's seconds `from` to `to`, timed to the `spans` of speech heard there; spread
 * evenly (as {@link timeSaidLines}) when nothing was heard or the words do not fit the speech.
 */
export function timeSaidToSpeech(text: string, from: number, to: number, spans: readonly SpeechSpan[], most: number = SAID_LINES_HARD_MAX): SaidLine[] {
  const lines = splitSaidText(text).slice(0, most);
  const even = (): SaidLine[] => timeSaidLines(lines, from, to, most);
  const heard = speechWithin(spans, from, to);
  const talk = heard.reduce((sum, [a, b]) => sum + (b - a), 0);
  const chars = lines.map(charsOf);
  const total = chars.reduce((sum, count) => sum + count, 0);
  if (lines.length === 0 || talk === 0 || total / talk > FASTEST_CHARS || total / talk < SLOWEST_CHARS) return even();
  /** The clock second at which `said` seconds of speech have gone by. */
  const clockAt = (said: number): number => {
    let left = said;
    for (const [a, b] of heard) {
      if (left <= b - a + 1e-9) return a + left;
      left -= b - a;
    }
    return heard.at(-1)![1];
  };
  /** A start near a phrase's start moves to it; one near a phrase's end waits for the next phrase. */
  const nearestStart = (at: number): number => {
    for (const [index, [a, b]] of heard.entries()) {
      if (Math.abs(a - at) <= SNAP_SECONDS) return a;
      const next = heard[index + 1];
      if (next !== undefined && at <= b && b - at <= SNAP_SECONDS) return next[0];
    }
    return at;
  };
  let said = 0;
  const starts: number[] = [];
  const ends: number[] = [];
  for (const count of chars) {
    const begin = clockAt(said);
    starts.push(starts.length === 0 ? heard[0]![0] : nearestStart(begin));
    said += (count / total) * talk;
    ends.push(clockAt(said));
  }
  const out: SaidLine[] = [];
  lines.forEach((line, index) => {
    const at = roundToMs(Math.max(index === 0 ? from : (out[index - 1]!.at + 0.001), starts[index]! - LEAD_SECONDS));
    const next = index + 1 < lines.length ? Math.max(at + 0.001, starts[index + 1]! - LEAD_SECONDS) : to;
    const end = Math.min(next, to, Math.max(ends[index]! + TAIL_SECONDS, at + SHORTEST_CAPTION));
    out.push({ at, dur: Math.max(0.001, roundToMs(end - at)), text: line });
  });
  return out;
}
