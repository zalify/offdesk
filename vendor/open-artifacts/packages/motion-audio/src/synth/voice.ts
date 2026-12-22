import { filmSeconds } from '@openartifactsai/motion-core';
import type { FilmSeconds, ScoreEvent } from '@openartifactsai/motion-core';
import { isBandTrack } from '@openartifactsai/motion-core';
import { resolveBandPatch } from './band.ts';
import { resolvePatch } from './presets.ts';
import type { ResolvedPatch } from './presets.ts';

/** A sound's own settings, each within its bounds. `into` turns a whoosh around; `rate` is a boing's wobble per second. */
export interface VoiceSettings {
  pan?: number;
  gain?: number;
  rev?: number;
  detune?: number;
  bright?: number;
  into?: number;
  rate?: number;
  /** Cents a band note starts away from its pitch, gliding home. */
  bend?: number;
  /** A stable choice of timbre for interface sounds within this score. */
  deal?: number;
}

/** Each setting's bounds, by name. A bend reaches two octaves either way. */
const BOUNDS: Readonly<Record<keyof VoiceSettings, readonly [number, number]>> = {
  bend: [-2400, 2400],
  deal: [0, 9999],
  bright: [0, 2],
  detune: [-2400, 2400],
  gain: [-60, 12],
  into: [0, 1],
  pan: [-1, 1],
  rate: [0.5, 40],
  rev: [0, 1],
};
const SETTING_KEYS = Object.keys(BOUNDS) as (keyof VoiceSettings)[];

/** What a patch needs to sound: its length in seconds as heard, its MIDI pitch and velocity, its settings. */
export interface Sound {
  readonly level?: number;
  readonly shift?: number;
  readonly dur: number;
  readonly midi: number;
  readonly vel: number;
  readonly settings: VoiceSettings;
  /** A band note caught by its track's tape stop: from `after` seconds into the sound, over `length` seconds. */
  readonly cut?: { readonly after: number; readonly length: number };
}

/** A score event made safe to synthesize: its patch resolved, every number within bounds. */
export interface Voice {
  readonly t: FilmSeconds;
  readonly patch: ResolvedPatch;
  readonly sound: Sound;
}

export const MAX_SOUND_SECONDS = 30;
/** The longest an air bed is written for (it plays as pieces of at most {@link MAX_SOUND_SECONDS}). */
export const MAX_AIR_SECONDS = 400;

export const midiToFrequency = (midi: number): number => 440 * Math.pow(2, (midi - 69) / 12);
export const velocityToGain = (velocity: number): number => Math.pow(Math.max(1, Math.min(127, velocity)) / 127, 1.5);
export const decibelsToGain = (decibels: number): number => Math.pow(10, decibels / 20);

export function bounded(input: unknown, fallback: number, least: number, most: number): number {
  return typeof input === 'number' && Number.isFinite(input) ? Math.max(least, Math.min(most, input)) : fallback;
}

export function readVoiceSettings(params: ScoreEvent['params']): VoiceSettings {
  const settings: VoiceSettings = {};
  if (params === undefined || params === null || typeof params !== 'object') return settings;
  const raw: Readonly<Record<string, unknown>> = { ...params };
  for (const key of SETTING_KEYS) {
    const value = raw[key];
    const [least, most] = BOUNDS[key];
    if (typeof value === 'number' && Number.isFinite(value)) settings[key] = Math.max(least, Math.min(most, value));
  }
  return settings;
}

/** Null for a drum or effect nobody knows. */
export function voiceOf(event: ScoreEvent): Voice | null {
  if (event.off || event.level === 0 || (event.kind === 'fx' && event.patch.startsWith('@'))) return null;
  const t = filmSeconds(bounded(event.t, 0, 0, 108_000));
  const patch = isBandTrack(event.track) ? resolveBandPatch(event.track, String(event.patch), t) : resolvePatch(event.kind, event.patch);
  if (patch === null) return null;
  const longest = patch.kind === 'band' && patch.instrument.sort === 'air' ? MAX_AIR_SECONDS : MAX_SOUND_SECONDS;
  return {
    t,
    patch,
    sound: {
      dur: bounded(event.dur, 0.25, 0.01, longest),
      midi: Math.round(bounded(event.midi, 60, 0, 127)),
      vel: bounded(event.vel, 64, 1, 127),
      settings: readVoiceSettings(event.params),
      ...(event.level !== undefined ? { level: bounded(event.level, 1, 0, 1) } : {}),
      ...(event.shift !== undefined ? { shift: bounded(event.shift, 0, -12, 12) } : {}),
    },
  };
}

/** The gain a sound enters the mix at: its velocity on a curve, its patch's level and its own. */
export function voiceGain(sound: Sound, presetGainDb: number): number {
  return velocityToGain(sound.vel) * decibelsToGain(presetGainDb + (sound.settings.gain ?? 0));
}
