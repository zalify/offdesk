import { BAND_TRACKS, bandMove, filmSeconds, isBandTrack, playSeconds, soundCueId } from '@openartifactsai/motion-core';
import type { BandTrack, PlaySeconds, ScoreData, ScoreEvent, ScoreMaster, ScoreMix } from '@openartifactsai/motion-core';
import { PUMP_DEPTH, applyStops, planSweeps, pumpHits } from './band-plan.ts';
import type { BandMoveAt, BandPlan } from './band-plan.ts';
import { AIR_PIECE_SECONDS } from './synth/band-air.ts';
import { bandSeconds } from './synth/band.ts';
import type { BandPatch } from './synth/band.ts';
import { soundExtent } from './synth/presets.ts';
import type { ResolvedPatch } from './synth/presets.ts';
import { MAX_SOUND_SECONDS, voiceOf } from './synth/voice.ts';
import type { Sound } from './synth/voice.ts';
import type { FilmTimeline } from './timeline.ts';

/** Score events later than this are not played (3x the 10-hour film limit). */
export const MAX_EVENT_SECONDS = 108_000;

/** A score sound placed in play time: its onset, and the span it is heard over (its ring included). */
export interface PlayedSound {
  /** Unchanged when the editor moves, replaces or retunes this effect. */
  readonly cueId?: string;
  readonly patch: ResolvedPatch;
  readonly sound: Sound;
  readonly at: PlaySeconds;
  readonly start: PlaySeconds;
  readonly end: PlaySeconds;
}

/** A score as it is heard: its sounds in play time, ordered by when they start to be heard. */
export interface PlayedScore {
  readonly sounds: readonly PlayedSound[];
  readonly master: ScoreMaster;
  readonly duration: PlaySeconds;
  /** What the band's tracks do over time; null for a score with no band. */
  readonly band?: BandPlan | null;
  /** The levels the music and the effects play at, when either is set under 1 by hand. */
  readonly mix?: ScoreMix;
  /** Only for a hand-edited cue: how loud the full score was before the cue changed level. */
  readonly gainBasis?: PlayedScore;
}

/** What a film without a score plays: nothing, at the default master. */
export const SILENT_MASTER: ScoreMaster = { gain: -6, fadeOut: 1 };

/** A band track plays at most this much in each two seconds of its time: a note weighs its length (up to 30 s) plus 0.2. */
export const BAND_SLOT_SECONDS = 2;
export const BAND_SLOT_WEIGHT = 300;
/** The most notes one band track plays. */
export const BAND_TRACK_NOTES = 20_000;

const bandWeight = (dur: number): number => Math.max(0, Math.min(30, dur)) + 0.2;

/** Keeps each band track within its budget, in the score's order. */
function withinBudget(events: readonly ScoreEvent[]): Set<ScoreEvent> {
  const kept = new Set<ScoreEvent>();
  // Per track: how many notes it has kept, and the weight in each of its slots so far.
  const spent = new Map<BandTrack, { notes: number; slots: Map<number, number> }>();
  for (const event of events) {
    const track = event.track;
    if (!isBandTrack(track)) continue;
    let own = spent.get(track);
    if (own === undefined) spent.set(track, (own = { notes: 0, slots: new Map() }));
    const slot = Math.floor(event.t / BAND_SLOT_SECONDS);
    const weight = (own.slots.get(slot) ?? 0) + bandWeight(event.dur);
    if (own.notes >= BAND_TRACK_NOTES || weight > BAND_SLOT_WEIGHT) continue;
    own.slots.set(slot, weight);
    own.notes += 1;
    kept.add(event);
  }
  return kept;
}

/**
 * Places the score's events in play time. Starts and lengths both move with the timeline, so a stretched span's sound
 * slows with its picture at the same pitch; an event whose onset is cut out is not played, and one whose end is cut out
 * keeps its written length. A band's moves become its plan, its tape stops drop or catch the notes they meet, and a
 * long air bed plays as pieces that overlap where one fades out and the next comes in.
 */
export function playScore(score: ScoreData | null, timeline: FilmTimeline): PlayedScore {
  const played = placeScore(score, timeline);
  if (!score || !played.sounds.length || score.master.loudness === null) return played;
  if (!score.events.some((event) => event.off || event.level !== undefined)) return played;
  const { mix: _mix, ...source } = score;
  const events = source.events.map(({ level: _level, off: _off, ...cue }) => cue);
  return { ...played, gainBasis: placeScore({ ...source, events }, timeline) };
}

function placeScore(score: ScoreData | null, timeline: FilmTimeline): PlayedScore {
  const sounds: PlayedSound[] = [];
  const events = (score?.events ?? []).filter(
    (event) => Number.isFinite(event.t) && Number.isFinite(event.dur) && event.t >= 0 && event.t < MAX_EVENT_SECONDS,
  );
  const budget = withinBudget([...events].sort((a, b) => a.t - b.t));
  const moves: { stop: BandMoveAt[]; filter: BandMoveAt[] } = { stop: [], filter: [] };
  const band: { cueId?: string; patch: BandPatch; sound: Sound; at: PlaySeconds }[] = [];
  const tracks = new Set<BandTrack>();
  const place = (t: number, dur: number): { at: PlaySeconds; dur: number } | null => {
    const at = timeline.toPlay(filmSeconds(t));
    if (at === null) return null;
    const endAt = timeline.toPlay(filmSeconds(t + dur));
    return { at, dur: Math.max(0.01, endAt === null ? dur : endAt - at) };
  };
  for (const event of events) {
    if (isBandTrack(event.track)) {
      if (!budget.has(event)) continue;
      const move = bandMove(String(event.patch));
      if (move !== null) {
        const placed = place(event.t, Math.max(0, event.dur));
        if (placed === null) continue;
        tracks.add(event.track);
        moves[move].push({ track: event.track, at: placed.at, dur: placed.dur, level: Math.max(0, Math.min(127, event.vel)) / 127 });
        continue;
      }
    }
    const voice = voiceOf(event);
    if (voice === null) continue;
    const { patch } = voice;
    const identity = event.cue ? { cueId: soundCueId(event.cue) } : {};
    if (patch.kind === 'band') {
      const pieces = patch.instrument.sort === 'air' ? Math.max(1, Math.ceil(voice.sound.dur / AIR_PIECE_SECONDS - 1e-9)) : 1;
      const each = voice.sound.dur / pieces;
      for (let piece = 0; piece < pieces; piece++) {
        const t = voice.t + piece * each;
        const placed = place(t, each);
        if (placed === null) continue;
        tracks.add(patch.track);
        const longest = patch.instrument.sort === 'air' ? AIR_PIECE_SECONDS : MAX_SOUND_SECONDS;
        band.push({ ...identity, patch: piece === 0 ? patch : { ...patch, t }, sound: { ...voice.sound, dur: Math.min(longest, placed.dur) }, at: placed.at });
      }
      continue;
    }
    const placed = place(voice.t, voice.sound.dur);
    if (placed === null) continue;
    const dur = Math.min(MAX_SOUND_SECONDS, placed.dur);
    const [start, end] = soundExtent(patch, placed.at, dur);
    sounds.push({ ...identity, patch, sound: { ...voice.sound, dur }, at: placed.at, start: playSeconds(start), end: playSeconds(end) });
  }
  const played = applyStops(band, moves.stop);
  for (const heard of played) {
    // A band note is heard for as long as its samples last (a caught one until its stop ends), from its onset.
    sounds.push({ ...heard, start: heard.at, end: playSeconds(heard.at + bandSeconds(heard.patch, heard.sound)) });
  }
  sounds.sort((first, second) => first.start - second.start);
  const master = score?.master ?? SILENT_MASTER;
  const plan: BandPlan | null =
    tracks.size === 0
      ? null
      : {
          tracks: [...tracks],
          sweeps: planSweeps(moves.filter),
          hits: (master.pump ?? 0) > 0 && BAND_TRACKS.some((track) => PUMP_DEPTH[track] !== undefined && tracks.has(track)) ? pumpHits(played) : [],
          pump: Math.max(0, master.pump ?? 0),
          bpm: score?.tempo?.bpm ?? 120,
        };
  const mix = score?.mix;
  return { sounds, master, duration: timeline.playDuration, ...(plan === null ? {} : { band: plan }), ...(mix !== undefined && (mix.music < 1 || mix.effects < 1) ? { mix } : {}) };
}
