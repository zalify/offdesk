/**
 * The band's drums and hand percussion, synthesized into samples: skins as sines that drop in pitch with a burst of
 * noise, snares and claps as shaped noise, cymbals and bells as clusters of inharmonic partials over high noise, wood
 * as a couple of short partials. Each drum has three takes, so a groove is not one sample over and over.
 */

import type { BandDrumName } from '@openartifactsai/motion-core';
import { Biquad, midiHz } from './dsp.ts';

export interface Hit {
  readonly rate: number;
  /** Loudness layer, 0…1. */
  readonly vel: number;
  readonly random: () => number;
}

/** Seconds every drum's buffer lasts. */
export function drumSeconds(name: BandDrumName): number {
  return name === 'crash' ? 2.7 : name === 'big' ? 1.9 : 1;
}

/** A skin: a sine falling from `from` to `to` Hz, dying over `seconds`, with `click` of noise at the stroke. */
function skin(out: Float32Array, h: Hit, from: number, to: number, drop: number, seconds: number, level: number, click: number, clickHz = 3000): void {
  let phase = 0;
  const noise = new Biquad(h.rate, 'bandpass', clickHz, 0.9);
  for (let i = 0; i < out.length; i++) {
    const t = i / h.rate;
    const hz = to + (from - to) * Math.exp(-t / drop);
    phase += (2 * Math.PI * hz) / h.rate;
    const knock = t < 0.03 ? noise.step(h.random() * 2 - 1) * click * Math.exp(-t / 0.006) : 0;
    out[i] = out[i]! + level * Math.sin(phase) * Math.exp(-t / seconds) + knock;
  }
}

/** Noise through a filter, rising over `attack` and dying over `seconds`, from `start` seconds in. */
function hiss(out: Float32Array, h: Hit, shape: 'lowpass' | 'highpass' | 'bandpass', hz: number, q: number, seconds: number, level: number, start = 0, attack = 0.0005): void {
  const filter = new Biquad(h.rate, shape, hz, q);
  const first = Math.round(start * h.rate);
  for (let i = first; i < out.length; i++) {
    const t = (i - first) / h.rate;
    const rise = attack <= 0 ? 1 : Math.min(1, t / attack);
    out[i] = out[i]! + filter.step(h.random() * 2 - 1) * level * rise * Math.exp(-t / seconds);
  }
}

/** Metal: square-ish partials at inharmonic ratios, high-passed, dying over `seconds`. */
function metal(out: Float32Array, h: Hit, base: number, ratios: readonly number[], seconds: number, level: number, cut: number): void {
  const high = new Biquad(h.rate, 'highpass', cut, 0.7);
  const phases = ratios.map(() => h.random());
  for (let i = 0; i < out.length; i++) {
    const t = i / h.rate;
    let x = 0;
    ratios.forEach((ratio, index) => {
      const phase = phases[index]! + (base * ratio * t);
      x += phase - Math.floor(phase) < 0.5 ? 1 : -1;
    });
    out[i] = out[i]! + high.step(x / ratios.length) * level * Math.exp(-t / seconds);
  }
}

/** Wood: two short partials of a block, at a pitch. */
function wood(out: Float32Array, h: Hit, midi: number, level: number): void {
  const f = midiHz(midi);
  for (let i = 0; i < out.length; i++) {
    const t = i / h.rate;
    out[i] = out[i]! + level * (Math.sin(2 * Math.PI * f * t) * Math.exp(-t / 0.05) + 0.4 * Math.sin(2 * Math.PI * f * 2.92 * t) * Math.exp(-t / 0.018));
  }
}

const CYMBAL = [1, 1.483, 1.932, 2.546, 2.63, 3.897] as const;

/** Synthesizes one drum hit. `vary` (−1…1) moves its take a little: pitch, length, colour. */
function hit(name: BandDrumName, out: Float32Array, h: Hit, vary: number): void {
  const hard = 0.6 + 0.4 * h.vel;
  switch (name) {
    case 'kick':
      skin(out, h, 150 + 10 * vary, 48, 0.035, 0.32, 0.95, 0.25 * hard, 2500);
      return;
    case 'punch':
      skin(out, h, 180 + 10 * vary, 52, 0.025, 0.22, 0.95, 0.5 * hard, 4000);
      skin(out, h, 95, 70, 0.05, 0.08, 0.3, 0);
      return;
    case 'big':
      skin(out, h, 110 + 6 * vary, 38, 0.12, 0.7, 0.9, 0.3, 1200);
      hiss(out, h, 'lowpass', 500, 0.7, 0.4, 0.25);
      return;
    case 'tom':
      skin(out, h, 140 + 8 * vary, 98, 0.08, 0.3, 0.85, 0.25, 2000);
      hiss(out, h, 'bandpass', 400, 1, 0.08, 0.15);
      return;
    case 'snare':
      skin(out, h, 230, 180, 0.03, 0.08, 0.45, 0);
      skin(out, h, 340, 330, 0.03, 0.05, 0.2, 0);
      hiss(out, h, 'highpass', 1800 + 200 * vary, 0.7, 0.16, 0.55 * hard);
      return;
    case 'smack':
      skin(out, h, 260, 190, 0.02, 0.06, 0.45, 0);
      hiss(out, h, 'bandpass', 2200 + 200 * vary, 0.8, 0.12, 0.8 * hard);
      hiss(out, h, 'highpass', 4000, 0.7, 0.2, 0.25);
      return;
    case 'brush':
      hiss(out, h, 'bandpass', 3500 + 300 * vary, 0.6, 0.12, 0.45, 0, 0.025);
      return;
    case 'rim':
      skin(out, h, 820, 800, 0.01, 0.025, 0.5, 0.6, 1700);
      return;
    case 'clap':
      for (let k = 0; k < 4; k++) hiss(out, h, 'bandpass', 1200 + 80 * vary, 1.2, k < 3 ? 0.008 : 0.15, 0.7, k * 0.011);
      return;
    case 'snap':
      hiss(out, h, 'bandpass', 2600 + 200 * vary, 2, 0.025, 1.2);
      return;
    case 'hat':
      metal(out, h, 330 + 10 * vary, CYMBAL, 0.045, 0.6, 7000);
      hiss(out, h, 'highpass', 8000, 0.7, 0.04, 0.3);
      return;
    case 'pedal':
      metal(out, h, 320, CYMBAL, 0.025, 0.4, 6000);
      hiss(out, h, 'highpass', 7000, 0.7, 0.02, 0.2);
      return;
    case 'open':
      metal(out, h, 330 + 10 * vary, CYMBAL, 0.35, 0.5, 6500);
      hiss(out, h, 'highpass', 8000, 0.7, 0.3, 0.25);
      return;
    case 'ride':
      metal(out, h, 410 + 10 * vary, CYMBAL, 0.9, 0.35, 3000);
      skin(out, h, 3100, 3100, 1, 0.3, 0.06, 0);
      return;
    case 'crash':
      metal(out, h, 300 + 10 * vary, CYMBAL, 1.1, 0.4, 3500);
      hiss(out, h, 'highpass', 5000, 0.7, 0.9, 0.35 * hard, 0, 0.004);
      return;
    case 'shaker':
      hiss(out, h, 'bandpass', 5500 + 300 * vary, 1.5, 0.05, 0.8, 0, 0.02);
      return;
    case 'tamb':
      metal(out, h, 2000 + 40 * vary, [1, 1.31, 1.73, 2.11], 0.12, 0.4, 5000);
      hiss(out, h, 'highpass', 7000, 0.7, 0.12, 0.3);
      return;
    case 'sleigh':
      for (let k = 0; k < 5; k++) metal(out.subarray(Math.round(h.rate * k * 0.018)), h, 2400 + 150 * k, [1, 1.41, 1.87], 0.1, 0.25, 4000);
      return;
    case 'tri':
      for (const [ratio, level, seconds] of [[1, 0.5, 0.9], [2.76, 0.25, 0.6], [5.4, 0.12, 0.35]] as const) {
        for (let i = 0; i < out.length; i++) {
          const t = i / h.rate;
          out[i] = out[i]! + level * Math.sin(2 * Math.PI * 1250 * ratio * t) * Math.exp(-t / seconds);
        }
      }
      return;
    case 'tick':
      wood(out, h, 88 + vary * 0.3, 0.8);
      return;
    case 'tock':
      wood(out, h, 81 + vary * 0.3, 0.8);
      return;
    case 'chuff':
      hiss(out, h, 'lowpass', 900 + 100 * vary, 0.7, 0.07, 0.8, 0, 0.012);
      return;
    default: {
      const never: never = name;
      return never;
    }
  }
}

/** Synthesizes take `variant` (0…2) of a drum, mono. */
export function renderDrum(name: BandDrumName, variant: number, h: Hit): Float32Array[] {
  const out = new Float32Array(Math.round(h.rate * drumSeconds(name)));
  hit(name, out, h, variant - 1);
  // The buffer's end is silent, whatever the drum.
  const fade = Math.round(h.rate * 0.05);
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] = out[out.length - 1 - i]! * (i / fade);
  return [out];
}

/** Drums set apart from the rest in dB: the plain kick sits 3 dB under the club kick (punch) at the same loudness. */
export const DRUM_LEVEL_DB: Readonly<Partial<Record<BandDrumName, number>>> = { kick: -6.5 };

/** The level a drum is played at. */
export const drumGain = (name: BandDrumName, vel: number): number => Math.pow(Math.max(0, Math.min(1, vel)), 1.2) * Math.pow(10, (DRUM_LEVEL_DB[name] ?? 0) / 20);
