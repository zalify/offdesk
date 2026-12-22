/**
 * The band of `S.scene` as this synthesizer plays it. A band note names an instrument (`bandInstrument` in
 * `@openartifactsai/motion-core`); its sound is synthesized into samples once, kept in a cache with a cap on the samples
 * it holds, and played from a buffer into its track's chain. Live playback, export and the stand-alone player all play
 * these same samples, so the band sounds the same everywhere and twice alike.
 */

import { bandInstrument, isInterfaceSound } from '@openartifactsai/motion-core';
import type { BandInstrument, BandTrack } from '@openartifactsai/motion-core';
import { AIR_FADE_SECONDS, HUM_NOTE, airGain, renderAir } from './band-air.ts';
import { drumGain, renderDrum } from './band-drums.ts';
import { EFFECT_NOTES, PITCHED_EFFECTS, VARIED_EFFECTS, effectDelay, effectGain, effectSeconds, isTimedEffect, renderEffect } from './band-effects.ts';
import { bendsPitch, pitchedGain, pitchedSeconds, renderPitched } from './band-pitched.ts';
import { drumSeconds } from './band-drums.ts';
import { AIR_LOOP_SECONDS } from './band-air.ts';
import { fitPeak, hashText } from './dsp.ts';
import { seededRandom } from './noise.ts';
import type { PatchPreset } from './presets.ts';
import type { Sound } from './voice.ts';

/** A band note's voice: the instrument its track plays it on, and which take of a drum or effect. */
export interface BandPatch {
  readonly kind: 'band';
  readonly track: BandTrack;
  readonly instrument: BandInstrument;
  /** The instrument's name, as the other voices have one. */
  readonly name: string;
  /** Which of three takes a drum or a varied effect plays. */
  readonly variant: number;
  /** The note's film time, which picks where an air bed's loop starts. */
  readonly t: number;
  readonly preset: PatchPreset;
}

const BAND_PRESET: PatchPreset = { gain: 0, pan: 0, rev: 0 };

/** The take a drum at film time `t` plays: three takes, chosen by its time. */
export const takeAt = (t: number): number => ((Math.round(t * 53) % 3) + 3) % 3;

/** The band voice of a note, or null when it plays none (a move, or a name its drum, effect or air track does not know). */
export function resolveBandPatch(track: BandTrack, instrument: string, t = 0): BandPatch | null {
  const found = bandInstrument(track, instrument);
  if (found === null) return null;
  return { kind: 'band', track, instrument: found, name: found.name, variant: takeAt(t), t, preset: BAND_PRESET };
}

/** Bends are cents; past two octaves they are held there. */
export const MAX_BEND_CENTS = 2400;

/** What a band note is synthesized from, all of it in the cache's key. */
export interface BandRender {
  readonly instrument: BandInstrument;
  /** The pitch it plays at. */
  readonly midi: number;
  /** Its layer of loudness, 0…1, in steps. */
  readonly layer: number;
  /** Its length in seconds, to a hundredth, for instruments that hold. */
  readonly dur: number;
  readonly bend: number;
  readonly variant: number;
  readonly rate: number;
  /** A tape stop that catches it: from `after` seconds in, over `length` seconds, then silence. */
  readonly cut: { readonly after: number; readonly length: number } | null;
}

/** The pitched instrument an effect is played as, if it is one of those. */
function pitchedEffect(instrument: BandInstrument): BandInstrument | null {
  return instrument.sort === 'effect' && PITCHED_EFFECTS.some((name) => name === instrument.name) ? { sort: 'pitched', name: instrument.name as (typeof PITCHED_EFFECTS)[number] } : null;
}

/** The pitch a band note plays at: its own, or its instrument's when it names none. */
function pitchOf(instrument: BandInstrument, midi: number): number {
  if (midi > 0) return midi;
  switch (instrument.sort) {
    case 'pitched':
      return 60;
    case 'effect':
      return EFFECT_NOTES[instrument.name] ?? 60;
    case 'air':
      return HUM_NOTE;
    case 'drum':
      return 0;
    default: {
      const never: never = instrument;
      return never;
    }
  }
}

const round = (value: number, step: number): number => Math.round(value / step) * step;

/** What `patch` and `sound` are synthesized from at sample rate `rate`, with only what changes the samples kept. */
export function bandRender(patch: BandPatch, sound: Sound, rate: number): BandRender {
  const instrument = pitchedEffect(patch.instrument) ?? patch.instrument;
  const midi = pitchOf(patch.instrument, sound.midi);
  const vel = sound.vel / 127;
  const dur = round(sound.dur, 0.01);
  const bend = Math.max(-MAX_BEND_CENTS, Math.min(MAX_BEND_CENTS, sound.settings.bend ?? 0));
  const cut = sound.cut === undefined ? null : { after: round(sound.cut.after, 0.001), length: round(sound.cut.length, 0.001) };
  const base = { instrument, rate, cut };
  switch (instrument.sort) {
    case 'pitched':
      return { ...base, midi, layer: round(vel, 1 / 8), dur, bend: bendsPitch(instrument.name) ? round(bend, 1) : 0, variant: 0 };
    case 'drum':
      return { ...base, midi: 0, layer: round(vel, 1 / 4), dur: 0, bend: 0, variant: patch.variant };
    case 'effect': {
      const take = VARIED_EFFECTS.has(instrument.name) ? patch.variant : 0;
      const family = isInterfaceSound(instrument.name) ? Math.round(sound.settings.deal ?? 0) % 5 : 0;
      return {
        ...base,
        midi,
        layer: round(vel, 1 / 4),
        dur: isTimedEffect(instrument.name) ? dur : 0,
        bend: 0,
        variant: family * 3 + take,
      };
    }
    case 'air':
      return { ...base, midi: instrument.name === 'hum' ? midi : 0, layer: 1, dur: 0, bend: 0, variant: 0, cut: null };
    default: {
      const never: never = instrument;
      return never;
    }
  }
}

export const renderKey = (r: BandRender): string =>
  [r.instrument.sort, r.instrument.name, r.midi, r.layer, r.dur, r.bend, r.variant, r.rate, r.cut === null ? '' : `${r.cut.after}/${r.cut.length}`].join('|');

/** Seconds the samples of a render last, before any tape stop. */
export function renderSeconds(r: BandRender): number {
  switch (r.instrument.sort) {
    case 'pitched':
      return pitchedSeconds(r.instrument.name, r.midi, r.dur);
    case 'drum':
      return drumSeconds(r.instrument.name);
    case 'effect':
      return effectSeconds(r.instrument.name, r.dur);
    case 'air':
      return AIR_LOOP_SECONDS;
    default: {
      const never: never = r.instrument;
      return never;
    }
  }
}

/** Synthesizes a render without the cache: the same render gives the same samples every time. */
export function synthesize(r: BandRender): Float32Array[] {
  const random = seededRandom(hashText(renderKey({ ...r, cut: null })));
  let channels: Float32Array[];
  switch (r.instrument.sort) {
    case 'pitched':
      channels = renderPitched(r.instrument.name, { rate: r.rate, midi: r.midi, vel: r.layer, dur: r.dur, bend: r.bend, random });
      break;
    case 'drum':
      channels = renderDrum(r.instrument.name, r.variant, { rate: r.rate, vel: r.layer, random });
      break;
    case 'effect':
      channels = renderEffect(r.instrument.name, { rate: r.rate, vel: r.layer, dur: r.dur, midi: r.midi, variant: r.variant, random });
      break;
    case 'air':
      channels = renderAir(r.instrument.name, { rate: r.rate, midi: r.midi, random });
      break;
    default: {
      const never: never = r.instrument;
      return never;
    }
  }
  for (const channel of channels) for (let i = 0; i < channel.length; i++) if (!Number.isFinite(channel[i]!)) channel[i] = 0;
  fitPeak(channels);
  return r.cut === null ? channels : channels.map((channel) => tapeStop(channel, r.rate, r.cut!.after, r.cut!.length));
}

/** Points on a tape stop's speed curve. */
export const TAPE_STOP_POINTS = 32;

/** How fast a stopping tape runs, `x` (0…1) through its stop: (1 − x)^1.4 at 32 points, straight lines between. */
export function tapeSpeed(x: number): number {
  const at = Math.max(0, Math.min(1, x)) * (TAPE_STOP_POINTS - 1);
  const below = Math.floor(at);
  const speed = (i: number): number => Math.pow(1 - Math.min(TAPE_STOP_POINTS - 1, i) / (TAPE_STOP_POINTS - 1), 1.4);
  return speed(below) + (speed(below + 1) - speed(below)) * (at - below);
}

/**
 * A sound caught by a tape stop `after` seconds in: from there it slows to a halt over `length` seconds, fading out over
 * the last quarter, and is silent from then on (its samples end there).
 */
export function tapeStop(samples: Float32Array, rate: number, after: number, length: number): Float32Array {
  const start = Math.max(0, Math.round(after * rate));
  const frames = Math.max(1, Math.round(length * rate));
  const out = new Float32Array(Math.min(samples.length, start) + frames);
  out.set(samples.subarray(0, Math.min(samples.length, start)));
  let read = start;
  for (let i = 0; i < frames; i++) {
    const x = i / frames;
    const whole = Math.floor(read);
    const part = read - whole;
    const a = whole < samples.length ? samples[whole]! : 0;
    const b = whole + 1 < samples.length ? samples[whole + 1]! : 0;
    const fade = x < 0.75 ? 1 : (1 - x) / 0.25;
    out[start + i] = (a + (b - a) * part) * fade;
    read += tapeSpeed(x);
  }
  return out;
}

/** The most samples the band's cache holds (80 MB of 32-bit samples). */
export const BAND_CACHE_SAMPLES = 20_000_000;

/** Synthesized samples by render, the least recently used dropped first once they pass `most` samples in all. */
export class SampleCache {
  readonly most: number;
  #entries = new Map<string, Float32Array[]>();
  #samples = 0;

  constructor(most = BAND_CACHE_SAMPLES) {
    this.most = most;
  }

  /** Samples held now. */
  get samples(): number {
    return this.#samples;
  }

  get size(): number {
    return this.#entries.size;
  }

  has(key: string): boolean {
    return this.#entries.has(key);
  }

  /** The samples kept for `key`, or those `make` gives (kept when they fit). */
  get(key: string, make: () => Float32Array[]): Float32Array[] {
    const kept = this.#entries.get(key);
    if (kept !== undefined) {
      this.#entries.delete(key);
      this.#entries.set(key, kept);
      return kept;
    }
    const made = make();
    const count = made.reduce((sum, channel) => sum + channel.length, 0);
    if (count > this.most) return made;
    this.#entries.set(key, made);
    this.#samples += count;
    for (const [oldest, channels] of this.#entries) {
      if (this.#samples <= this.most) break;
      this.#entries.delete(oldest);
      this.#samples -= channels.reduce((sum, channel) => sum + channel.length, 0);
    }
    return made;
  }

  clear(): void {
    this.#entries.clear();
    this.#samples = 0;
  }
}

/** The cache every band render goes through. */
export const bandCache = new SampleCache();

/** The samples of a render, from the cache. */
export const bandSamples = (r: BandRender, cache: SampleCache = bandCache): Float32Array[] => cache.get(renderKey(r), () => synthesize(r));

/** The rate band sounds are synthesized at for a context: its own, up to 48 kHz. */
export const renderRateFor = (sampleRate: number): number => Math.min(sampleRate, 48000);

/** The level a band note is played at. */
export function bandGain(patch: BandPatch, vel: number): number {
  const loud = vel / 127;
  const instrument = pitchedEffect(patch.instrument) ?? patch.instrument;
  switch (instrument.sort) {
    case 'pitched':
      return pitchedGain(instrument.name, loud);
    case 'drum':
      return drumGain(instrument.name, loud);
    case 'effect':
      return effectGain(loud);
    case 'air':
      return airGain(loud);
    default: {
      const never: never = instrument;
      return never;
    }
  }
}

/** Where a band note sits left to right: chords on keys and pad spread by their notes, the rest in the middle. */
export function bandPan(track: BandTrack, midi: number): number {
  if (track === 'keys') return Math.sin(midi * 1.7) * 0.45;
  if (track === 'pad') return Math.sin(midi * 2.3) * 0.6;
  return 0;
}

/** Seconds after its onset a band note starts to sound (a riser or a reversed tail is placed to peak at its end). */
export function bandDelay(patch: BandPatch, dur: number): number {
  return patch.instrument.sort === 'effect' ? effectDelay(patch.instrument.name, dur) : 0;
}

/** Seconds a band note is heard for from its onset, its ring included. */
export function bandSeconds(patch: BandPatch, sound: Sound): number {
  if (patch.instrument.sort === 'air') return sound.dur + AIR_FADE_SECONDS;
  const delay = bandDelay(patch, sound.dur);
  const seconds = delay + renderSeconds(bandRender(patch, { ...sound, cut: undefined }, 48000));
  return sound.cut === undefined ? seconds : Math.min(seconds, delay + sound.cut.after + sound.cut.length);
}
