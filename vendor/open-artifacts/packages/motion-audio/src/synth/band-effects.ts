/**
 * The band's effects, synthesized into samples: transitions (swells, risers, falls, a reversed tail), impacts, weather
 * and water, foley and cartoon sounds. Most are noise shaped by moving filters and envelopes, the rest chirps and
 * clusters of partials. Some last as long as their note; swells and risers peak at its end.
 */

import type { BandEffectName } from '@openartifactsai/motion-core';
import { Biquad, Oscillator, midiHz } from './dsp.ts';

export interface Cue {
  readonly rate: number;
  readonly vel: number;
  /** The note's written length, seconds. */
  readonly dur: number;
  /** The pitch it is played at. */
  readonly midi: number;
  readonly variant: number;
  readonly random: () => number;
}

/** The note an effect plays at when its note names none. */
export const EFFECT_NOTES: Readonly<Partial<Record<BandEffectName, number>>> = {
  bell: 72,
  chime: 84,
  glass: 84,
  ping: 84,
  notify: 72,
  success: 72,
  error: 50,
  drop: 79,
  bubble: 76,
  squeak: 84,
  bird: 96,
  buzz: 50,
  whistle: 79,
  foghorn: 38,
  boing: 57,
  metal: 68,
  china: 98,
  creak: 81,
  gull: 86,
  twang: 49,
  shimmer: 91,
  roll: 43,
};

/** Effects that are played as the pitched instrument of the same name. */
export const PITCHED_EFFECTS = ['bell', 'chime', 'glass'] as const;

/** Effects that last as long as their note. */
const TIMED: ReadonlySet<BandEffectName> = new Set<BandEffectName>([
  'portal', 'swell', 'rain', 'surf', 'drain', 'wind', 'coins', 'snore', 'buzz', 'whistle', 'foghorn', 'whoosh', 'thunder',
  'typing', 'puff', 'creak', 'cloth', 'slurp', 'shimmer', 'roll', 'riser', 'fall', 'reverse',
]);

/** Effects with three takes. */
export const VARIED_EFFECTS: ReadonlySet<BandEffectName> = new Set<BandEffectName>(['click', 'step', 'thump', 'puff', 'typing', 'toggle', 'swipe', 'page']);

/** Seconds an effect rings past its body. */
const TAILS: Readonly<Partial<Record<BandEffectName, number>>> = {
  thunder: 2,
  page: 1,
  notify: 1.4,
  success: 1.6,
  boom: 1.6,
  impact: 1.4,
  ping: 1.9,
  twang: 1.2,
  metal: 1,
  shimmer: 4.6,
  roll: 2.4,
  snore: 0.7,
  buzz: 1.1,
  foghorn: 1.6,
};
const DEFAULT_TAIL = 0.7;

/** How long the body of an effect that ignores its note's length lasts. */
const BODIES: Readonly<Partial<Record<BandEffectName, number>>> = {
  thump: 0.25,
  ping: 0.1,
  drop: 0.18,
  bubble: 0.12,
  squeak: 0.15,
  bird: 0.45,
  boing: 0.6,
  metal: 0.3,
  china: 0.4,
  twang: 0.5,
  gull: 0.7,
  step: 0.15,
  click: 0.04,
  boom: 0.4,
  impact: 0.3,
};

export const isTimedEffect = (name: BandEffectName): boolean => TIMED.has(name);

/** The body of an effect, seconds: its note's length (within bounds) or its own. */
function bodySeconds(name: BandEffectName, dur: number): number {
  if (name === 'typing') return Math.max(0.05, Math.min(8, dur));
  if (name === 'thunder') return Math.max(2, Math.min(8, dur));
  if (name === 'reverse') return Math.max(0.1, Math.min(4, dur));
  if (TIMED.has(name)) return Math.max(0.05, Math.min(30, dur));
  return BODIES[name] ?? 0.3;
}

/** Seconds an effect's buffer lasts. */
export function effectSeconds(name: BandEffectName, dur: number): number {
  // A reversed tail and a riser end at their peak: nothing follows it but a short release.
  if (name === 'reverse' || name === 'riser') return bodySeconds(name, dur) + 0.05;
  return bodySeconds(name, dur) + (TAILS[name] ?? DEFAULT_TAIL);
}

/** Seconds after its note's start an effect begins: a riser and a reversed tail are placed so they peak at its end. */
export function effectDelay(name: BandEffectName, dur: number): number {
  if (name === 'riser') return Math.max(0, dur - 30);
  if (name === 'reverse') return Math.max(0, dur - bodySeconds(name, dur));
  return 0;
}

/** A level that rises to its peak at the end of `body` and falls away over its last 8 %. */
export function peakAtEnd(t: number, body: number): number {
  const x = t / body;
  if (x <= 0) return 0;
  if (x <= 0.92) return Math.pow(x / 0.92, 2.4);
  if (x <= 1) return 1 - (x - 0.92) / 0.08;
  return 0;
}

const noise = (c: Cue): number => c.random() * 2 - 1;
const fadeIn = (t: number, seconds: number): number => (t >= seconds ? 1 : t / seconds);

/** A run of noise through a filter whose shape, centre and level follow functions of time. */
function sweep(out: Float32Array, c: Cue, shape: 'lowpass' | 'bandpass' | 'highpass', hz: (t: number) => number, q: number, level: (t: number) => number): void {
  const filter = new Biquad(c.rate, shape, hz(0), q);
  for (let i = 0; i < out.length; i++) {
    const t = i / c.rate;
    if (i % 32 === 0) filter.tune(shape, hz(t), q);
    out[i] = out[i]! + filter.step(noise(c)) * level(t);
  }
}

/** A sine whose pitch and level follow functions of time. */
function chirp(out: Float32Array, c: Cue, hz: (t: number) => number, level: (t: number) => number, from = 0, span = Infinity): void {
  let phase = 0;
  const last = Math.min(out.length, Math.round((from + span) * c.rate));
  for (let i = Math.round(from * c.rate); i < last; i++) {
    const t = i / c.rate - from;
    phase += (2 * Math.PI * hz(t)) / c.rate;
    out[i] = out[i]! + Math.sin(phase) * level(t);
  }
}

/** Short decaying partials at a pitch: a clink of metal or glass. */
function clink(out: Float32Array, c: Cue, hz: number, ratios: readonly number[], seconds: number, level: number, from = 0): void {
  for (const [index, ratio] of ratios.entries()) {
    const f = hz * ratio;
    if (f >= c.rate * 0.45) continue;
    chirp(out, c, () => f, (t) => (level / (1 + index)) * Math.exp(-t / (seconds / (1 + index * 0.4))), from, seconds * 7);
  }
}

/** A brief contact, with a resonating case beneath the noise of the strike. */
function contact(out: Float32Array, c: Cue, at: number, hz: number, gain: number, decay: number): void {
  const start = Math.floor(at * c.rate);
  const stop = Math.min(out.length, start + Math.ceil(decay * 7 * c.rate));
  const ring = new Biquad(c.rate, 'bandpass', hz * 4, 1.4);
  for (let i = start; i < stop; i++) {
    const t = (i - start) / c.rate;
    const grain = ring.step(noise(c)) * Math.exp(-2 * t / decay);
    const shell = Math.sin(Math.PI * 2 * hz * t) + 0.35 * Math.sin(Math.PI * 3.5 * hz * t);
    out[i] = out[i]! + gain * (grain + 0.28 * shell * Math.exp(-t / decay));
  }
}

/** Synthesizes one effect, mono or stereo. */
export function renderEffect(name: BandEffectName, c: Cue): Float32Array[] {
  const length = Math.round(c.rate * effectSeconds(name, c.dur));
  const out = new Float32Array(length);
  const body = bodySeconds(name, c.dur);
  const f = midiHz(c.midi);
  const vary = c.variant % 3 - 1;
  const family = Math.floor(c.variant / 3);
  const color = 0.8 + 0.1 * family;
  const end = (t: number): number => (t <= body ? 1 : Math.exp(-(t - body) / 0.25));
  switch (name) {
    case 'typing': {
      // One down and up per key. Alternate stronger and softer strikes, leaving
      // room for short pauses, even if the note lasts several seconds.
      let at = 0;
      for (let key = 0; at < body; key++) {
        const hz = color * (410 + vary * 32 + c.random() * 170);
        const weight = (key % 4 === 0 ? 1 : 0.68) * (0.9 + c.random() * 0.2);
        contact(out, c, at, hz, weight, 0.008);
        contact(out, c, at + 0.025 + c.random() * 0.015, hz * 1.51, 0.4 * weight, 0.005);
        at += 0.073 + c.random() * 0.06 + (key % 7 === 6 ? 0.052 : 0);
      }
      break;
    }
    case 'toggle': {
      const hz = (800 + 55 * vary) * color;
      contact(out, c, 0, hz * 1.45, 0.64, 0.004);
      contact(out, c, 0.025 + vary * 0.004, hz * 0.48, 1, 0.013);
      break;
    }
    case 'swipe': {
      const length = (0.18 + vary * 0.03) / color;
      sweep(out, c, 'bandpass', (t) => 450 + color * 2100 * Math.exp(-t / length * 2), 0.8,
        (t) => t < length ? Math.sin(Math.PI * t / length) ** 2 : 0);
      const right = new Float32Array(out.length);
      for (let i = 0; i < length * c.rate; i++) {
        const angle = 0.2 + 1.17 * i / (length * c.rate);
        right[i] = out[i]! * Math.sin(angle);
        out[i] = out[i]! * Math.cos(angle);
      }
      return [out, right];
    }
    case 'page': {
      const flip = (0.28 + vary * 0.025) * color;
      sweep(out, c, 'bandpass', (t) => 2400 - 1800 * Math.min(1, t / flip), 0.5, (t) =>
        t < flip ? 0.56 * Math.sin(Math.PI * t / flip) * (0.74 + 0.18 * Math.sin(101 * t) + 0.08 * Math.sin(277 * t)) : 0);
      for (let i = 0; i < 13; i++) {
        contact(out, c, c.random() * flip, 1300 + c.random() * 620, 0.14, 0.003);
      }
      contact(out, c, flip, 192 * color, 0.55, 0.028);
      break;
    }
    case 'notify':
      clink(out, c, f, [1, 2, 3 + color], 0.17 * color, 0.25);
      clink(out, c, f * 1.5, [1, 2.005], 0.22 * color, 0.1, 0.112);
      break;
    case 'success':
      for (const [i, interval] of [0, 4, 7, 12].entries())
        clink(out, c, midiHz(c.midi + interval), [1, 2, 3], color * (i === 3 ? 0.23 : 0.1), 0.17, i * 0.074 / color);
      break;
    case 'error':
      for (const [i, ratio] of [1, 0.75].entries()) {
        const amplitude = (t: number): number => 0.37 * fadeIn(t, 0.008) * Math.exp(-t / (0.054 * color));
        chirp(out, c, (t) => f * ratio * (1 + 0.18 * Math.exp(-t / 0.03)), amplitude, i * 0.15, 0.37);
        chirp(out, c, () => f * ratio * 2.02, (t) => amplitude(t) * 0.25 * color, i * 0.15, 0.37);
      }
      break;
    case 'portal':
      sweep(out, c, 'bandpass', (t) => 300 + 3000 * (t / body) + 600 * Math.sin(2 * Math.PI * 3 * t), 4, (t) => 1.6 * peakAtEnd(t, body));
      chirp(out, c, (t) => 200 + 600 * (t / body), (t) => 0.15 * peakAtEnd(t, body));
      break;
    case 'swell':
      sweep(out, c, 'lowpass', (t) => 300 + 6000 * Math.min(1, t / body), 1.2, (t) => 0.8 * peakAtEnd(t, body));
      chirp(out, c, () => f, (t) => 0.2 * peakAtEnd(t, body));
      break;
    case 'drain':
      sweep(out, c, 'bandpass', (t) => 900 - 500 * Math.min(1, t / body) + 300 * Math.sin(2 * Math.PI * 11 * t), 6, (t) => 2 * peakAtEnd(t, body));
      break;
    case 'riser':
      sweep(out, c, 'highpass', (t) => 400 + 7000 * Math.min(1, t / body), 1, (t) => 0.5 * Math.pow(Math.min(1, t / body), 2) * end(t));
      chirp(out, c, (t) => f * Math.pow(4, Math.min(1, t / body)), (t) => 0.25 * Math.pow(Math.min(1, t / body), 2) * end(t));
      break;
    case 'fall':
      sweep(out, c, 'bandpass', (t) => 6000 * Math.pow(0.08, Math.min(1, t / body)), 2, (t) => 0.9 * fadeIn(t, 0.02) * (1 - 0.7 * Math.min(1, t / body)) * end(t));
      chirp(out, c, (t) => f * 2 * Math.pow(0.25, Math.min(1, t / body)), (t) => 0.25 * fadeIn(t, 0.02) * end(t));
      break;
    case 'reverse': {
      // A tail played backwards: noise dying over the body, read from its end, so it grows to the end.
      sweep(out, c, 'lowpass', (t) => 900 + 5000 * Math.min(1, t / body), 0.8, (t) => (t <= body ? 0.9 * Math.exp(-(body - t) / (body / 4)) : 0));
      const fade = Math.round(c.rate * 0.05);
      for (let i = 0; i < fade && i < out.length; i++) out[out.length - 1 - i] = out[out.length - 1 - i]! * (i / fade);
      break;
    }
    case 'whoosh':
      sweep(out, c, 'bandpass', (t) => 400 + 3500 * Math.sin(Math.PI * Math.min(1, t / body)), 1.5, (t) => 1.4 * Math.pow(Math.sin(Math.PI * Math.min(1, t / body)), 2));
      break;
    case 'impact':
      chirp(out, c, (t) => 40 + 90 * Math.exp(-t / 0.05), (t) => 0.9 * Math.exp(-t / 0.45));
      sweep(out, c, 'lowpass', () => 3000, 0.7, (t) => 0.7 * Math.exp(-t / 0.12));
      break;
    case 'boom':
      chirp(out, c, (t) => 30 + 70 * Math.exp(-t / 0.15), (t) => fadeIn(t, 0.005) * Math.exp(-t / 0.6));
      sweep(out, c, 'lowpass', () => 400, 0.7, (t) => 0.4 * Math.exp(-t / 0.3));
      break;
    case 'thump':
      chirp(out, c, (t) => 70 + 10 * vary + 60 * Math.exp(-t / 0.03), (t) => 0.9 * Math.exp(-t / 0.09));
      sweep(out, c, 'lowpass', () => 700 + 100 * vary, 0.7, (t) => 0.3 * Math.exp(-t / 0.03));
      break;
    case 'thunder': {
      sweep(out, c, 'highpass', () => 2500, 0.7, (t) => 0.5 * Math.exp(-t / 0.15));
      const rolls = [0.2, 0.7, 1.3].map((at) => at * body * 0.5);
      sweep(out, c, 'lowpass', () => 250, 0.8, (t) => {
        let level = 0.25 * Math.exp(-t / body);
        for (const at of rolls) if (t > at) level += 0.6 * Math.exp(-(t - at) / (body * 0.3));
        return Math.min(1.2, level) * fadeIn(t, 0.01);
      });
      break;
    }
    case 'rain':
      sweep(out, c, 'highpass', () => 1500, 0.7, (t) => 0.25 * fadeIn(t, 0.2) * end(t));
      for (let k = 0; k < body * 40; k++) {
        const at = c.random() * body;
        clink(out, c, 2000 + c.random() * 3000, [1], 0.01, 0.3, at);
      }
      break;
    case 'surf':
      sweep(out, c, 'lowpass', (t) => 500 + 2500 * Math.sin(Math.PI * Math.min(1, t / body)), 0.7, (t) => 1.1 * Math.sin(Math.PI * Math.min(1, t / body)));
      break;
    case 'wind': {
      // A ratchet: wooden ticks, quicker as it winds.
      let at = 0;
      for (let k = 0; at < body; k++) {
        clink(out, c, 1500 + (k % 2) * 300, [1, 2.9], 0.012, 0.5, at);
        at += 0.09 * Math.pow(0.97, k) + 0.025;
      }
      break;
    }
    case 'coins':
      for (let k = 0; k < Math.max(3, body * 14); k++) clink(out, c, 2800 + c.random() * 2400, [1, 2.4, 3.9], 0.12, 0.25, c.random() * body);
      break;
    case 'snore': {
      const breaths = Math.max(1, Math.round(body / 2.5));
      sweep(out, c, 'bandpass', () => 350, 3, (t) => {
        const phase = ((t / body) * breaths) % 1;
        return 1.6 * (t <= body ? Math.pow(Math.sin(Math.PI * phase), 2) : 0) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 28 * t));
      });
      break;
    }
    case 'buzz': {
      const saw = new Oscillator(c.rate, 'saw');
      const band = new Biquad(c.rate, 'bandpass', 900, 2);
      for (let i = 0; i < length; i++) {
        const t = i / c.rate;
        out[i] = band.step(saw.next(f * (1 + 0.02 * Math.sin(2 * Math.PI * 7 * t)))) * 0.8 * fadeIn(t, 0.03) * end(t);
      }
      break;
    }
    case 'whistle':
      chirp(out, c, (t) => f * (1 + 0.012 * Math.sin(2 * Math.PI * 6 * t)), (t) => 0.5 * fadeIn(t, 0.04) * end(t));
      sweep(out, c, 'bandpass', () => f, 8, (t) => 0.15 * fadeIn(t, 0.04) * end(t));
      break;
    case 'foghorn': {
      const saw = new Oscillator(c.rate, 'saw');
      const square = new Oscillator(c.rate, 'square');
      const low = new Biquad(c.rate, 'lowpass', 500, 1.5);
      for (let i = 0; i < length; i++) {
        const t = i / c.rate;
        out[i] = low.step(saw.next(f) + 0.6 * square.next(f * 1.005)) * 0.6 * fadeIn(t, 0.3) * (t <= body ? 1 : Math.exp(-(t - body) / 0.4));
      }
      break;
    }
    case 'puff':
      sweep(out, c, 'lowpass', () => 1200 + 300 * vary, 0.7, (t) => fadeIn(t, 0.015) * (t <= body ? Math.exp(-t / Math.max(0.05, body * 0.6)) : 0));
      break;
    case 'creak': {
      // A slow train of clicks through a resonance: a door's hinge.
      const res = new Biquad(c.rate, 'bandpass', f, 12);
      let next = 0;
      for (let i = 0; i < length; i++) {
        const t = i / c.rate;
        let x = 0;
        if (t >= next && t < body) {
          x = 1;
          next = t + 0.012 + 0.02 * (0.5 + 0.5 * Math.sin(2 * Math.PI * 0.8 * t));
        }
        out[i] = res.step(x) * 3;
      }
      break;
    }
    case 'cloth':
      sweep(out, c, 'bandpass', (t) => 2500 + 1500 * Math.sin(2 * Math.PI * 3 * t), 1, (t) => 0.8 * Math.pow(Math.abs(Math.sin(2 * Math.PI * 2.5 * t)), 2) * end(t));
      break;
    case 'slurp':
      sweep(out, c, 'bandpass', (t) => 400 + 1600 * Math.min(1, t / body), 8, (t) => 2.2 * fadeIn(t, 0.03) * end(t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 18 * t)));
      break;
    case 'shimmer':
      for (let k = 0; k < Math.max(4, body * 10); k++) {
        const step = [0, 7, 12, 16, 19, 24][k % 6]!;
        clink(out, c, midiHz(c.midi - 24 + step), [1, 2], 1.2, 0.18, (k / Math.max(4, body * 10)) * body);
      }
      break;
    case 'roll': {
      // A timpani roll: strokes ever faster, swelling to the note's end.
      let at = 0;
      for (let k = 0; at < body; k++) {
        clink(out, c, f, [1, 1.5, 1.98], 0.6, 0.12 * (0.4 + 0.6 * Math.min(1, at / body)), at);
        at += Math.max(0.035, 0.12 * Math.pow(0.93, k));
      }
      break;
    }
    case 'ping':
      clink(out, c, f, [1, 2.76], 0.7, 0.6);
      break;
    case 'drop':
      chirp(out, c, (t) => f * Math.pow(2, -t / 0.08), (t) => 0.7 * fadeIn(t, 0.003) * Math.exp(-t / 0.06));
      break;
    case 'bubble':
      chirp(out, c, (t) => f * Math.pow(2, t / 0.06), (t) => 0.7 * fadeIn(t, 0.003) * Math.exp(-t / 0.05));
      break;
    case 'squeak':
      chirp(out, c, (t) => f * (1 + 0.4 * Math.sin(Math.PI * Math.min(1, t / body))), (t) => 0.5 * Math.sin(Math.PI * Math.min(1, t / body)));
      break;
    case 'bird':
      for (let k = 0; k < 3; k++) chirp(out, c, (t) => f * (1 + 0.25 * Math.sin(2 * Math.PI * 14 * t)) * Math.pow(1.3, -t / 0.06), (t) => (t < 0.09 ? 0.5 * Math.sin((Math.PI * t) / 0.09) : 0), k * 0.13, 0.09);
      break;
    case 'gull':
      for (let k = 0; k < 2; k++) {
        chirp(out, c, (t) => f * (1.2 - 0.35 * Math.min(1, t / 0.3)), (t) => (t < 0.3 ? 0.4 * Math.sin((Math.PI * t) / 0.3) : 0), k * 0.35);
        chirp(out, c, (t) => 2.03 * f * (1.2 - 0.35 * Math.min(1, t / 0.3)), (t) => (t < 0.3 ? 0.15 * Math.sin((Math.PI * t) / 0.3) : 0), k * 0.35);
      }
      break;
    case 'boing':
      chirp(out, c, (t) => f * (1 + 0.3 * Math.sin(2 * Math.PI * 9 * t) * Math.exp(-t / 0.3)), (t) => 0.6 * fadeIn(t, 0.003) * Math.exp(-t / 0.4));
      break;
    case 'twang':
      chirp(out, c, (t) => f * (1 + 0.06 * Math.exp(-t / 0.15)), (t) => 0.6 * Math.exp(-t / 0.6));
      chirp(out, c, (t) => 2 * f * (1 + 0.06 * Math.exp(-t / 0.15)), (t) => 0.25 * Math.exp(-t / 0.3));
      break;
    case 'metal':
      clink(out, c, f, [1, 1.59, 2.14, 2.65, 3.5], 0.6, 0.5);
      sweep(out, c, 'highpass', () => 3000, 0.7, (t) => 0.3 * Math.exp(-t / 0.05));
      break;
    case 'china':
      clink(out, c, f / 4, [1, 1.47, 1.93, 2.55, 3.1, 3.9], 0.5, 0.35);
      sweep(out, c, 'highpass', () => 5000, 0.7, (t) => 0.4 * Math.exp(-t / 0.35));
      break;
    case 'click':
      sweep(out, c, 'bandpass', () => 3000 + 800 * vary, 2, (t) => (t < 0.012 ? 1.4 * Math.exp(-t / 0.003) : 0));
      break;
    case 'step':
      chirp(out, c, () => 90 + 15 * vary, (t) => 0.5 * Math.exp(-t / 0.04));
      sweep(out, c, 'bandpass', () => 1200 + 300 * vary, 1, (t) => fadeIn(t, 0.004) * 0.7 * Math.exp(-t / 0.05));
      break;
    case 'bell':
    case 'chime':
    case 'glass':
      // Played as the pitched instruments (PITCHED_EFFECTS); here only as a plain clink.
      clink(out, c, f, [1, 2.76, 5.4], 1.5, 0.5);
      break;
    default: {
      const never: never = name;
      return never;
    }
  }
  return [out];
}

/** The level an effect is played at. */
export const effectGain = (vel: number): number => Math.pow(Math.max(0, Math.min(1, vel)), 1.2);
