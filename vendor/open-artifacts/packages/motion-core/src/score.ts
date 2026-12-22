import type { FilmSeconds } from './units.ts';

export type ScoreEventKind = 'note' | 'drum' | 'fx';

export const PATCH_NAMES = ['marimba', 'vibes', 'glock', 'ep', 'keys', 'pluck', 'bass', 'pad'] as const;
export type PatchName = (typeof PATCH_NAMES)[number];

export const DRUM_NAMES = ['kick', 'snare', 'clap', 'sidestick', 'hat', 'openhat', 'shaker', 'tamb', 'woodblock', 'cowbell', 'tom', 'crash', 'ride'] as const;
export type DrumName = (typeof DRUM_NAMES)[number];

export const FX_NAMES = ['tick', 'click', 'doubleclick', 'pop', 'ding', 'chime', 'sparkle', 'whoosh', 'revswell', 'roll', 'boing', 'thud'] as const;
export type FxName = (typeof FX_NAMES)[number];

/** The band's tracks: what `S.scene` writes on. Each plays notes, drums or effects. */
export const BAND_TRACKS = ['lead', 'keys', 'pad', 'bass', 'drums', 'fx', 'air'] as const;
export type BandTrack = (typeof BAND_TRACKS)[number];
export const BAND_TRACK_KINDS: Readonly<Record<BandTrack, ScoreEventKind>> = {
  lead: 'note',
  keys: 'note',
  pad: 'note',
  bass: 'note',
  drums: 'drum',
  fx: 'fx',
  air: 'fx',
};
export const isBandTrack = (value: unknown): value is BandTrack => typeof value === 'string' && (BAND_TRACKS as readonly string[]).includes(value);
/** A band instrument that is not a sound but a move of its track: a tape stop, or a sweep of its tone. */
export const BAND_MOVES = ['stop', 'filter'] as const;
/** The most a kick or punch may dip the pad and bass, in dB. */
export const MAX_PUMP_DB = 30;

export interface VoiceParameters {
  pan?: number;
  gain?: number;
  rev?: number;
  detune?: number;
  bright?: number;
  /** Whoosh direction: sweeping in (1) or out (0). */
  into?: number;
  /** Boing wobble rate. */
  rate?: number;
  /** Cents a band note slides from into its pitch (a negative bend slides up into it). */
  bend?: number;
  /** A stable choice of timbre for interface sounds within this score. */
  deal?: number;
}

/** One sound of the score, in film time. `patch` names the patch, drum or effect. */
export interface ScoreEvent {
  /** The source of a sound on the timeline, and any changes on the played clock. */
  cue?: import('./records/sound-edits.ts').SoundCue;
  sceneAt?: number;
  level?: number;
  off?: true;
  shift?: number;
  by?: number;
  whole?: number;
  t: FilmSeconds;
  dur: number;
  kind: ScoreEventKind;
  patch: string;
  midi: number;
  vel: number;
  params?: VoiceParameters;
  /** The band track `S.scene` wrote it on; `patch` is then its instrument. */
  track?: BandTrack;
}

export interface ScoreMaster {
  gain: number;
  fadeOut: number;
  loudness?: number | null;
  /** dB the pad and bass dip at each kick or punch (keys and lead by less); above 0, at most {@link MAX_PUMP_DB}. */
  pump?: number;
}

export interface ScoreTempo {
  bpm: number;
  t0: FilmSeconds;
}

/** How loud the music (notes and drums) and the effects (the `fx` and `air` sounds) play, 0 to 1 each. */
export interface ScoreMix {
  music: number;
  effects: number;
}

/** What `kit.score(...)` records: plain data the page synthesizes. */
export interface ScoreData {
  events: ScoreEvent[];
  master: ScoreMaster;
  tempo?: ScoreTempo;
  /** Set by hand in laid.json: the levels of the music and the effects, when either is under 1. */
  mix?: ScoreMix;
  /** The music variation that plays (2 to 9): its notes and drums stand in for score.js's. */
  take?: number;
  /** The variation that was picked but could not be played, so score.js's music plays. */
  failed?: number;
}

/** Whether an event belongs to the effects (an `fx` sound, or the `fx` and `air` tracks) rather than the music. */
export const isEffectsEvent = (event: Pick<ScoreEvent, 'kind'>): boolean => event.kind === 'fx';

/** The level the hand-set mix plays an event at: its group's level, 1 with no mix. */
export const eventMixLevel = (mix: ScoreMix | undefined, event: Pick<ScoreEvent, 'kind'>): number =>
  mix === undefined ? 1 : isEffectsEvent(event) ? mix.effects : mix.music;

/** The score with the events its mix silences left out. */
export function heardScore(score: ScoreData): ScoreData {
  return score.mix === undefined ? score : { ...score, events: score.events.filter((event) => eventMixLevel(score.mix, event) > 0) };
}

/** The most events a score keeps. */
export const MAX_SCORE_EVENTS = 20000;

/** A score whose notes and drums are a variation's: what the film plays when one is picked. */
export interface TakenScore {
  /** Null when the variation has no notes or drums. */
  score: ScoreData | null;
  /** The variation wrote effects too, which are left out. */
  droppedEffects: boolean;
}

/** `main` with variation `take`'s notes and drums in place of its own. Its effects stay, and its master, the pump aside. */
export function withMusicTake(main: ScoreData, variation: ScoreData, take: number): TakenScore {
  const music = variation.events.filter((event) => !isEffectsEvent(event));
  const droppedEffects = music.length < variation.events.length;
  if (music.length === 0) return { score: null, droppedEffects };
  const { pump: _ownPump, ...master } = main.master;
  const events = [...main.events.filter(isEffectsEvent), ...music].slice(0, MAX_SCORE_EVENTS).sort((a, b) => a.t - b.t);
  const pump = variation.master.pump;
  return { score: { ...variation, events, master: pump === undefined ? master : { ...master, pump }, take }, droppedEffects };
}

/**
 * One line of `modules/narration.js`: a take (an audio asset) and its words. With `from`, the line plays `dur` seconds
 * of its asset from that second on: a cut of a clip's own sound (a video asset) or of a longer recording.
 */
export interface NarrationLine {
  at: FilmSeconds;
  dur: number;
  text: string;
  audio: string;
  from?: number;
}

export interface NarrationData {
  lines: NarrationLine[];
  captions?: false | { style?: string };
  duck?: number;
}
