import { BAND_TRACKS, eventMixLevel, type BandTrack } from '@openartifactsai/motion-core';
import { LEVEL_WINDOW_SECONDS, type TrackPowers } from '@openartifactsai/motion-audio';
import type { PlayedScore, PlayedScoreEvent, StageMeta } from '../protocol.ts';
import { scoreReport } from './score.ts';

type Cut = Pick<StageMeta, 'duration' | 'parts'>;
const time = (t: number): string => t.toFixed(1) + 's';
const db = (value: number, base: number): number => 10 * Math.log10(Math.max(1e-9, value / (base || 1)));
const active = (score: PlayedScore) =>
  score.events.filter((event) => event.vel > 0 && eventMixLevel(score.mix, event) > 0 && event.off !== true).sort((a, b) => a.t - b.t);
const inBand = (track: BandTrack) => !['fx', 'air'].includes(track);
const conflict = (a: PlayedScoreEvent, b: PlayedScoreEvent) => {
  const interval = Math.abs(Math.round(a.midi) - Math.round(b.midi)) % 12;
  return interval === 1 || interval === 11 || interval === 6;
};

/** Checks that only need the note list, also available when the browser has no offline mixer. */
export function scoreFindings(meta: Cut, score: PlayedScore): string[] {
  const issues = scoreReport(score, null).unknown.map((name) => `No instrument plays ${name}.`);
  const events = active(score);
  const tones = events.filter((e) => e.kind === 'note' && e.midi > 0 && e.dur > 0);
  let overlap: PlayedScoreEvent | undefined;
  let cue: PlayedScoreEvent | undefined;
  let ringing: PlayedScoreEvent[] = [];
  const accents = new Set(['notify', 'success', 'error', 'ping', 'shimmer', 'bell', 'chime', 'glass', 'china', 'metal', 'twang', 'roll']);
  for (const event of events) {
    if (event.t >= meta.duration) break;
    ringing = ringing.filter((other) => other.t + other.dur > event.t);
    if (event.kind === 'note' && event.midi > 0 && event.vel >= 19) {
      if (
        !overlap &&
        ringing.some(
          (other) => other.track !== event.track && conflict(other, event) && Math.min(event.dur, other.t + other.dur - event.t) >= 0.4,
        )
      )
        overlap = event;
      if (event.dur > 0.4) ringing.push(event);
    }
    if (!cue && event.kind === 'fx' && event.midi > 0 && accents.has(event.patch)) {
      const chord = tones.filter((n) => n.t <= event.t + 0.1 && n.t + n.dur > event.t + 0.1);
      if (!chord.some((n) => (n.midi - event.midi) % 12 === 0) && chord.some((n) => conflict(n, event))) cue = event;
    }
  }
  if (overlap) issues.push(`Check the sustained interval at ${time(overlap.t)} between ${overlap.track ?? overlap.patch} and another part.`);
  if (cue) issues.push(`Check the pitch of ${cue.patch} against the chord at ${time(cue.t)}.`);
  const chords = tones.filter((n) => n.track === 'keys' || n.track === 'pad');
  const last = chords.at(-1);
  if (last && chords[0]!.t < last.t - 0.2 && meta.duration - last.t < 0.9)
    issues.push(`The final chord enters with ${time(meta.duration - last.t)} left to ring.`);
  if (score.tempo && score.tempo.bpm > 0) {
    const beat = 60 / score.tempo.bpm;
    const off = meta.parts.slice(1).filter((p) => {
      const bars = (p.p0 - score.tempo!.t0) / (4 * beat);
      return (
        Math.abs(bars - Math.round(bars)) * 4 > 0.18 &&
        chords.some((n) => Math.abs(n.t - p.p0) < 0.035) &&
        chords.some((n) => n.t < p.p0 && n.t >= p.p0 - beat * 5)
      );
    });
    if (off.length)
      issues.push(
        `The chord pattern restarts between downbeats at ${off
          .slice(0, 4)
          .map((p) => time(p.p0))
          .join(', ')}.`,
      );
  }
  return issues;
}

/** Measurements here are relative to this score. In particular, an actual gap is bracketed by audible music. */
export function mixFindings(
  score: PlayedScore,
  power: TrackPowers,
  bright: TrackPowers,
  clips: readonly { at: number; dur: number }[] = [],
): string[] {
  const dt = LEVEL_WINDOW_SECONDS;
  const n = power[0]?.length ?? 0;
  if (!score || score.mix?.music === 0 || n < 30) return [];
  const music = new Float64Array(n);
  const effects = new Float64Array(n);
  let high = 0,
    peak = 0,
    source = '';
  for (const [i, track] of BAND_TRACKS.entries()) {
    const row = power[i];
    if (!row) continue;
    const isMusic = inBand(track);
    const target = isMusic ? music : effects;
    for (const [j, v] of row.entries()) target[j] = target[j]! + v;
    if (!isMusic) continue;
    const part = bright[i]?.reduce((sum, v) => sum + v, 0) ?? 0;
    high += part;
    if (part > peak) {
      source = track;
      peak = part;
    }
  }
  const total = music.reduce((sum, x) => sum + x, 0);
  if (!total) return [];
  const avg = total / n,
    notes: string[] = [];
  const end = (music[n - 1]! + music[n - 2]!) * 0.5;
  const tail = db(end * Math.min(1, dt / Math.max(dt, score.master.fadeOut)) ** 2, avg);
  if (tail > -12) notes.push(`Music ends abruptly at ${Math.round(tail)} dB relative to its average. Listen to the last beat.`);
  let start = -1;
  for (let i = music.findIndex((v) => db(v, avg) >= -30); i >= 0 && i < n; i++) {
    const quiet = db(music[i]!, avg) < -30 && !clips.some((c) => i * dt >= c.at && i * dt < c.at + c.dur);
    if (quiet) {
      if (start < 0) start = i;
      continue;
    }
    if (start >= 0 && (i - start) * dt >= 1.5) {
      notes.push(`Music drops below \u221230 dB between ${time(start * dt)} and ${time(i * dt)}.`);
      break;
    }
    start = -1;
  }
  if (high / total >= 0.07)
    notes.push(`The 2\u20136 kHz band carries ${Math.round((100 * high) / total)}% of this mix\u2019s energy. Check ${source} first.`);
  for (const event of active(score)) {
    if (event.kind !== 'fx' || !event.track) continue;
    const first = Math.max(0, Math.floor(event.t / dt));
    const last = Math.min(n, first + Math.ceil(Math.min(2, Math.max(0.15, event.dur)) / dt));
    const ratio = (score.mix?.effects ?? 1) / (score.mix?.music ?? 1);
    let loudest = -Infinity;
    for (let i = first; i < last; i++) if (effects[i]! > 0) loudest = Math.max(loudest, db(effects[i]! * ratio * ratio, music[i]!));
    if (Number.isFinite(loudest) && loudest < -5) {
      notes.push(`${event.patch} peaks ${Math.round(-loudest)} dB below the music near ${time(event.t)}.`);
      break;
    }
  }
  return notes;
}
