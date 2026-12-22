/**
 * The air track's beds: a few seconds of stereo sound that loop without a seam (the end is crossfaded into the start),
 * each made of layers that drift on slow level curves: weather, water, places, creatures, a mains hum.
 */

import type { BandAirName } from '@openartifactsai/motion-core';
import { Biquad, Oscillator, midiHz } from './dsp.ts';

/** Seconds one bed loops over. */
export const AIR_LOOP_SECONDS = 10;
const SEAM_SECONDS = 1;
/** An air note longer than this plays as equal pieces no longer than it, overlapping where one fades and the next comes in. */
export const AIR_PIECE_SECONDS = 30;
/** The most an air note lasts. */
export const AIR_MOST_SECONDS = 400;
/** The fade in and out of an air note. */
export const AIR_FADE_SECONDS = 1.2;
/** The note a hum plays when its note names none. */
export const HUM_NOTE = 35;

export interface Bed {
  readonly rate: number;
  readonly midi: number;
  readonly random: () => number;
}

/** A slow curve in 0…1, from a few sines at rates that fit the loop exactly, so it joins up. */
function drift(random: () => number, speed = 1): (t: number) => number {
  const parts = [1, 2, 3].map((k) => ({ k: k * speed, phase: random() * Math.PI * 2, level: 1 / k }));
  const total = parts.reduce((sum, part) => sum + part.level, 0);
  return (t) => 0.5 + (0.5 * parts.reduce((sum, part) => sum + part.level * Math.sin((2 * Math.PI * part.k * t) / AIR_LOOP_SECONDS + part.phase), 0)) / total;
}

type Channel = 0 | 1;

/** Filtered noise into both channels, each its own noise, on a level curve. */
function wash(out: readonly Float32Array[], b: Bed, shape: 'lowpass' | 'bandpass' | 'highpass', hz: (t: number) => number, q: number, level: (t: number) => number): void {
  for (const channel of [0, 1] as const) {
    const filter = new Biquad(b.rate, shape, hz(0), q);
    const into = out[channel]!;
    for (let i = 0; i < into.length; i++) {
      const t = i / b.rate;
      if (i % 64 === 0) filter.tune(shape, hz(t), q);
      into[i] = into[i]! + filter.step(b.random() * 2 - 1) * level(t);
    }
  }
}

/** Short sounds dropped at random through the bed, each made by `one` at a start time on a channel, `perSecond` of them. */
function scatter(out: readonly Float32Array[], b: Bed, perSecond: number, one: (into: Float32Array, from: number, channel: Channel) => void): void {
  const count = Math.round(perSecond * (out[0]!.length / b.rate));
  for (let k = 0; k < count; k++) {
    const channel: Channel = b.random() < 0.5 ? 0 : 1;
    one(out[channel]!, b.random() * (out[0]!.length / b.rate - 0.3), channel);
  }
}

/** A short sine, its pitch and level following functions of time from `from`. */
function blip(into: Float32Array, rate: number, from: number, seconds: number, hz: (t: number) => number, level: (t: number) => number): void {
  let phase = 0;
  const first = Math.round(from * rate);
  const last = Math.min(into.length, first + Math.round(seconds * rate));
  for (let i = first; i < last; i++) {
    const t = (i - first) / rate;
    phase += (2 * Math.PI * hz(t)) / rate;
    into[i] = into[i]! + Math.sin(phase) * level(t);
  }
}

function layer(name: BandAirName, out: readonly Float32Array[], b: Bed): void {
  const rate = b.rate;
  switch (name) {
    case 'rain': {
      const swell = drift(b.random);
      wash(out, b, 'highpass', () => 1200, 0.7, (t) => 0.16 * (0.7 + 0.3 * swell(t)));
      wash(out, b, 'lowpass', () => 600, 0.7, () => 0.08);
      scatter(out, b, 90, (into, from) => {
        const hz = 2500 + b.random() * 4000;
        blip(into, rate, from, 0.02, () => hz, (t) => 0.12 * Math.exp(-t / 0.004));
      });
      return;
    }
    case 'wind': {
      const gust = drift(b.random, 1);
      wash(out, b, 'bandpass', (t) => 300 + 900 * gust(t), 1.2, (t) => 0.5 * (0.3 + 0.7 * gust(t)));
      wash(out, b, 'lowpass', () => 200, 0.7, () => 0.12);
      return;
    }
    case 'sea': {
      // Two waves a loop, each surging and drawing back.
      const wave = (t: number): number => Math.pow(Math.sin((Math.PI * 2 * t) / AIR_LOOP_SECONDS) * 0.5 + 0.5, 3);
      wash(out, b, 'lowpass', (t) => 400 + 2500 * wave(t), 0.7, (t) => 0.15 + 0.55 * wave(t));
      return;
    }
    case 'stream': {
      wash(out, b, 'bandpass', () => 1800, 0.8, () => 0.18);
      scatter(out, b, 30, (into, from) => {
        const hz = 400 + b.random() * 900;
        blip(into, rate, from, 0.06, (t) => hz * (1 + 4 * t), (t) => 0.1 * Math.sin((Math.PI * t) / 0.06));
      });
      return;
    }
    case 'room': {
      wash(out, b, 'lowpass', () => 300, 0.7, () => 0.1);
      for (const channel of [0, 1] as const) blip(out[channel]!, rate, 0, AIR_LOOP_SECONDS + SEAM_SECONDS, () => 60 * (channel ? 1.003 : 1), () => 0.02);
      return;
    }
    case 'city': {
      const traffic = drift(b.random, 2);
      wash(out, b, 'lowpass', () => 180, 0.7, (t) => 0.3 + 0.2 * traffic(t));
      wash(out, b, 'bandpass', () => 900, 0.6, (t) => 0.06 + 0.08 * traffic(t));
      scatter(out, b, 0.4, (into, from) => blip(into, rate, from, 0.35, () => 420, (t) => 0.04 * Math.sin((Math.PI * t) / 0.35)));
      return;
    }
    case 'crowd': {
      // Babble: many short voiced syllables through vowel filters, too many to follow.
      wash(out, b, 'bandpass', () => 700, 0.7, () => 0.08);
      for (const channel of [0, 1] as const) {
        const into = out[channel]!;
        for (let voice = 0; voice < 8; voice++) {
          const pitch = 100 + b.random() * 160;
          const saw = new Oscillator(rate, 'saw', b.random());
          const vowel = new Biquad(rate, 'bandpass', 600, 4);
          const syllable = 0.15 + b.random() * 0.1;
          const offset = b.random();
          for (let i = 0; i < into.length; i++) {
            const t = i / rate;
            const phase = (t / syllable + offset) % 1;
            if (i % 256 === 0) vowel.tune('bandpass', 500 + 900 * Math.abs(Math.sin(t * 3.1 + voice)), 4);
            into[i] = into[i]! + vowel.step(saw.next(pitch * (1 + 0.05 * Math.sin(t * 2 + voice)))) * 0.05 * Math.pow(Math.sin(Math.PI * phase), 2);
          }
        }
      }
      return;
    }
    case 'birds':
      wash(out, b, 'highpass', () => 3000, 0.7, () => 0.015);
      scatter(out, b, 2.5, (into, from) => {
        const hz = 2500 + b.random() * 2500;
        for (let k = 0; k < 3; k++) blip(into, rate, from + k * 0.09, 0.07, (t) => hz * (1 + 0.3 * Math.sin(2 * Math.PI * 20 * t)), (t) => 0.1 * Math.sin((Math.PI * t) / 0.07));
      });
      return;
    case 'cicadas':
      wash(out, b, 'bandpass', () => 4500, 3, (t) => 0.5 * (0.5 + 0.5 * Math.sin(2 * Math.PI * 32 * t)) * (0.6 + 0.4 * Math.sin((2 * Math.PI * t) / AIR_LOOP_SECONDS)));
      return;
    case 'night':
      wash(out, b, 'lowpass', () => 250, 0.7, () => 0.06);
      scatter(out, b, 3, (into, from) => {
        for (let k = 0; k < 3; k++) blip(into, rate, from + k * 0.05, 0.03, () => 4200, (t) => 0.06 * Math.sin((Math.PI * t) / 0.03));
      });
      return;
    case 'fire':
      wash(out, b, 'lowpass', () => 350, 0.7, () => 0.22);
      scatter(out, b, 25, (into, from) => {
        const filter = new Biquad(rate, 'highpass', 2000 + b.random() * 3000, 0.7);
        const first = Math.round(from * rate);
        const level = 0.2 + b.random() * 0.4;
        for (let i = first; i < Math.min(into.length, first + rate * 0.01); i++) into[i] = into[i]! + filter.step(b.random() * 2 - 1) * level * Math.exp(-(i - first) / (rate * 0.002));
      });
      return;
    case 'hum': {
      const f = midiHz(b.midi);
      for (const channel of [0, 1] as const) {
        for (const [ratio, level] of [[1, 0.25], [2, 0.12], [3, 0.06], [4, 0.03]] as const) {
          blip(out[channel]!, rate, 0, AIR_LOOP_SECONDS + SEAM_SECONDS, () => f * ratio * (channel ? 1.002 : 1), () => level);
        }
      }
      return;
    }
    default: {
      const never: never = name;
      return never;
    }
  }
}

/** Synthesizes a bed's loop: two channels of {@link AIR_LOOP_SECONDS}, whose end runs straight on into its start. */
export function renderAir(name: BandAirName, b: Bed): Float32Array[] {
  const loop = Math.round(b.rate * AIR_LOOP_SECONDS);
  const seam = Math.round(b.rate * SEAM_SECONDS);
  const long = [new Float32Array(loop + seam), new Float32Array(loop + seam)];
  layer(name, long, b);
  return long.map((channel) => {
    const out = channel.slice(0, loop);
    // The sound past the loop's end fades out over its first second as the start fades in: the join is the same sound.
    for (let i = 0; i < seam; i++) {
      const x = i / seam;
      out[i] = channel[i]! * Math.sin((Math.PI / 2) * x) + channel[loop + i]! * Math.cos((Math.PI / 2) * x);
    }
    return out;
  });
}

/** Where in its loop an air note starts, from its time: notes at different times do not start alike. */
export function airOffset(t: number): number {
  const x = Math.sin(t * 12.9898 + 78.233) * 43758.5453;
  return ((x - Math.floor(x)) * 600) % AIR_LOOP_SECONDS;
}

/** The level of an air note: its loudness times 0.9. */
export const airGain = (vel: number): number => Math.max(0, Math.min(1, vel)) * 0.9;

/**
 * The level of an air note `t` seconds after it starts, written `dur` long: it comes in over min(1.2 s, dur), eased,
 * and goes out over 1.2 s after `dur`.
 */
export function airLevelAt(t: number, dur: number): number {
  if (t <= 0) return 0;
  const rise = Math.min(AIR_FADE_SECONDS, dur);
  if (t < rise) return Math.sin((Math.PI / 2) * (t / rise));
  if (t <= dur) return 1;
  if (t >= dur + AIR_FADE_SECONDS) return 0;
  return Math.cos((Math.PI / 2) * ((t - dur) / AIR_FADE_SECONDS));
}
