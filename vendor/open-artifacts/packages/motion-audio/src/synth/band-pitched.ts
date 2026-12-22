/**
 * The band's pitched instruments, each synthesized into samples by one of a few methods: struck bars, bells and strings
 * as sums of decaying partials; plucked strings as a delay line that feeds back through a loss filter; the electric
 * piano and the FM keys by phase modulation; winds, brass, strings, organ and the analog synths subtractively, from
 * band-limited oscillators through a filter; the "ooh" voice through formant filters.
 */

import type { BandPitchedName } from '@openartifactsai/motion-core';
import { Biquad, Oscillator, attackAt, bendCents, centsToRatio, midiHz, releaseAt, type Wave } from './dsp.ts';

/** What one note is synthesized from: the sample rate, its pitch, its layer of loudness (0…1), its length and bend. */
export interface Voicing {
  readonly rate: number;
  readonly midi: number;
  readonly vel: number;
  readonly dur: number;
  /** Cents the note starts away from its pitch. */
  readonly bend: number;
  readonly random: () => number;
}

type Mode = readonly [ratio: number, level: number, seconds: number];

interface Struck {
  readonly partials: readonly Mode[];
  /** Seconds the note is held before its release, or null when it rings out. */
  readonly hold: ((dur: number) => number) | null;
  readonly release: number;
  /** A mallet's knock: its level and how fast it dies. */
  readonly knock?: number;
  readonly tremolo?: number;
  /** How much longer low notes ring. */
  readonly lowRing?: number;
}

const held = (extra: number) => (dur: number) => dur + extra;
const atLeast = (least: number, extra: number) => (dur: number) => Math.max(dur, least) + extra;

const STRUCK: Readonly<Partial<Record<BandPitchedName, Struck>>> = {
  vibes: { partials: [[1, 1, 2.4], [4, 0.22, 0.55], [10, 0.05, 0.14]], hold: held(0.25), release: 0.25, knock: 0.04, tremolo: 5.5 },
  celesta: { partials: [[1, 1, 1.1], [3, 0.28, 0.3], [6.2, 0.1, 0.09]], hold: atLeast(0.12, 0.35), release: 0.25, knock: 0.03 },
  glock: { partials: [[1, 1, 1.7], [2.76, 0.32, 0.5], [5.4, 0.14, 0.2], [8.93, 0.05, 0.08]], hold: atLeast(0.12, 0.35), release: 0.25, knock: 0.05 },
  box: { partials: [[1, 1, 0.9], [3.9, 0.36, 0.24], [8.1, 0.14, 0.08], [13.2, 0.05, 0.035]], hold: atLeast(0.12, 0.35), release: 0.25, knock: 0.06 },
  marimba: { partials: [[1, 1, 0.5], [3.93, 0.26, 0.13], [9.2, 0.07, 0.04]], hold: atLeast(0.12, 0.35), release: 0.25, knock: 0.12, lowRing: 0.4 },
  pan: { partials: [[1, 1, 1.1], [2, 0.5, 0.75], [3.01, 0.22, 0.42], [4.18, 0.12, 0.25], [5.3, 0.05, 0.1]], hold: atLeast(0.12, 0.35), release: 0.25, knock: 0.03 },
  bell: {
    partials: [[0.5, 0.55, 3.6], [1, 1, 2.6], [1.19, 0.5, 2.1], [1.5, 0.34, 1.6], [2, 0.4, 1.2], [2.74, 0.24, 0.8], [3.01, 0.18, 0.6], [4.07, 0.1, 0.4]],
    hold: null,
    release: 0.25,
    knock: 0.05,
  },
  chime: { partials: [[1, 1, 2.3], [2.76, 0.5, 1.3], [5.4, 0.3, 0.6], [8.93, 0.14, 0.3], [13.34, 0.06, 0.15]], hold: null, release: 0.25, knock: 0.04 },
  glass: { partials: [[1, 1, 2.6], [2.32, 0.3, 1.2], [4.25, 0.12, 0.55]], hold: held(0.25), release: 0.25 },
  timpani: { partials: [[1, 1, 1.3], [1.5, 0.6, 1.0], [1.98, 0.4, 0.75], [2.44, 0.25, 0.55], [2.9, 0.14, 0.35]], hold: atLeast(0.12, 0.35), release: 0.25, knock: 0.35, lowRing: 0.2 },
};

/** Seconds a struck note sounds: its hold and release, or its partials dying away. */
function struckSeconds(shape: Struck, midi: number, dur: number): number {
  if (shape.hold === null) {
    const longest = Math.max(...shape.partials.map(([, , seconds]) => seconds));
    return Math.min(8, longest * ringScale(shape, midi) * 3.2);
  }
  return shape.hold(dur) + 2.5 * shape.release;
}

const ringScale = (shape: Pick<Struck, 'lowRing'>, midi: number): number => Math.pow(2, ((60 - midi) / 12) * (shape.lowRing ?? 0.25));

function struck(shape: Struck, v: Voicing): Float32Array[] {
  const length = Math.round(v.rate * struckSeconds(shape, v.midi, v.dur));
  const out = new Float32Array(length);
  const f = midiHz(v.midi);
  const scale = ringScale(shape, v.midi);
  // Harder hits bring the upper partials up.
  const tilt = 0.45 + 0.75 * v.vel;
  let total = 0;
  for (const [index, [ratio, level, seconds]] of shape.partials.entries()) {
    const hz = f * ratio;
    if (hz >= v.rate * 0.45) continue;
    const amp = level * (index === 0 ? 1 : Math.pow(tilt, Math.min(3, index)));
    total += amp;
    const step = (2 * Math.PI * hz) / v.rate;
    const fall = Math.exp(-1 / (v.rate * seconds * scale));
    let a = amp;
    let phase = v.random() * 0.2;
    for (let i = 0; i < length; i++) {
      out[i] = out[i]! + a * Math.sin(phase);
      phase += step;
      a *= fall;
    }
  }
  if (shape.knock !== undefined) {
    const knock = new Biquad(v.rate, 'bandpass', Math.min(f * 2.5, 6000), 1.2);
    const fall = Math.exp(-1 / (v.rate * 0.012));
    let a = shape.knock * (0.5 + v.vel);
    for (let i = 0; i < Math.min(length, v.rate * 0.08); i++) {
      out[i] = out[i]! + knock.step((v.random() * 2 - 1) * a);
      a *= fall;
    }
  }
  const gain = 0.8 / Math.max(0.3, total);
  for (let i = 0; i < length; i++) {
    const t = i / v.rate;
    const tremolo = shape.tremolo === undefined ? 1 : 1 - 0.22 * (0.5 - 0.5 * Math.cos(2 * Math.PI * shape.tremolo * t));
    const release = shape.hold === null ? 1 : releaseAt(t, shape.hold(v.dur), shape.release);
    out[i] = out[i]! * gain * tremolo * release * attackAt(t, 0.002);
  }
  return [out];
}

/** The piano: two slightly detuned strings per note, their partials stretched by the strings' stiffness. */
function piano(v: Voicing, soft: boolean): Float32Array[] {
  const hold = soft ? v.dur + 0.1 : Math.max(v.dur, 0.12) + 0.35;
  const release = soft ? 0.22 : 0.25;
  const f = midiHz(v.midi);
  const seconds = Math.min(10, hold + 2.5 * release);
  const length = Math.round(v.rate * seconds);
  const out = new Float32Array(length);
  const stiffness = 0.00035 * Math.pow(2, (v.midi - 60) / 24);
  const ring = 3.2 * Math.pow(2, (60 - v.midi) / 24);
  const bright = soft ? 0.25 + 0.2 * v.vel : 0.4 + 0.6 * v.vel;
  for (let n = 1; n <= 10; n++) {
    const hz = f * n * Math.sqrt(1 + stiffness * n * n);
    if (hz >= v.rate * 0.45) break;
    const amp = Math.pow(bright, n - 1) / Math.pow(n, 0.7);
    const fall = Math.exp(-1 / (v.rate * ring / Math.pow(n, 0.65)));
    for (const cents of [-0.9, 0.9]) {
      const step = (2 * Math.PI * hz * centsToRatio(cents)) / v.rate;
      let a = amp * 0.5;
      let phase = v.random();
      for (let i = 0; i < length; i++) {
        out[i] = out[i]! + a * Math.sin(phase);
        phase += step;
        a *= fall;
      }
    }
  }
  const hammer = new Biquad(v.rate, 'lowpass', soft ? 900 : 2500 + 2500 * v.vel, 0.8);
  let knock = soft ? 0.12 : 0.25 * v.vel;
  const knockFall = Math.exp(-1 / (v.rate * 0.006));
  for (let i = 0; i < Math.min(length, v.rate * 0.05); i++) {
    out[i] = out[i]! + hammer.step((v.random() * 2 - 1) * knock);
    knock *= knockFall;
  }
  const tone = soft ? new Biquad(v.rate, 'lowpass', 1400 + 900 * v.vel, 0.6) : null;
  for (let i = 0; i < length; i++) {
    const t = i / v.rate;
    const x = out[i]! * 0.55 * releaseAt(t, hold, release) * attackAt(t, 0.002);
    out[i] = tone === null ? x : tone.step(x);
  }
  return [out];
}

interface Plucked {
  readonly bright: number;
  /** Seconds to fade by 60 dB at middle C. */
  readonly decay: number;
  /** Where along the string it is plucked (0…0.5). */
  readonly position: number;
  readonly extra: number;
  readonly release: number;
  /** A sine under the string, for the body of a double bass. */
  readonly body?: number;
  readonly resonance?: number;
}

const PLUCKED: Readonly<Partial<Record<BandPitchedName, Plucked>>> = {
  koto: { bright: 0.75, decay: 2.6, position: 0.14, extra: 0.5, release: 0.14, resonance: 700 },
  harpsi: { bright: 0.92, decay: 2.2, position: 0.07, extra: 0.03, release: 0.14 },
  pizz: { bright: 0.3, decay: 0.7, position: 0.2, extra: 0.03, release: 0.14, body: 0.35, resonance: 300 },
  upright: { bright: 0.15, decay: 1.8, position: 0.22, extra: 0.03, release: 0.07, body: 0.5, resonance: 110 },
  harp: { bright: 0.5, decay: 3.6, position: 0.3, extra: 0.5, release: 0.14 },
  uke: { bright: 0.55, decay: 1.3, position: 0.24, extra: 0.03, release: 0.14, resonance: 420 },
  guitar: { bright: 0.5, decay: 2.6, position: 0.18, extra: 0.03, release: 0.14, resonance: 120 },
};

/** A ringing string bent `bend` cents at first: held for 50 ms, then back home with a 50 ms time constant. */
const ringBend = (t: number, bend: number): number => bendCents(t, bend, 0.05, 0.05);

/** A plucked string: a burst of noise circulating in a delay line one period long, losing its highs each time round. */
function plucked(shape: Plucked, v: Voicing): Float32Array[] {
  const hold = v.dur + shape.extra;
  const length = Math.round(v.rate * (hold + 2.5 * shape.release));
  const out = new Float32Array(length);
  const f = midiHz(v.midi);
  const longest = (v.rate / f) * centsToRatio(Math.max(0, -v.bend)) + 4;
  const size = 1 << Math.ceil(Math.log2(longest + 2));
  const line = new Float32Array(size);
  const period = v.rate / f;
  // A burst one period long, softer when played softly, with the pluck's position taken out.
  const soften = new Biquad(v.rate, 'lowpass', Math.min(v.rate * 0.45, f * (2 + 14 * shape.bright * (0.5 + v.vel))), 0.5);
  const burst = Math.ceil(period);
  const excitation = new Float32Array(burst);
  for (let i = 0; i < burst; i++) excitation[i] = soften.step(v.random() * 2 - 1);
  const notch = Math.max(1, Math.round(period * shape.position));
  for (let i = 0; i < burst; i++) line[i] = excitation[i]! - 0.9 * (i >= notch ? excitation[i - notch]! : 0);
  const pitchFall = Math.pow(2, (60 - v.midi) / 36);
  const loss = Math.pow(10, -3 / (shape.decay * pitchFall * f));
  const damp = 0.5 - 0.45 * shape.bright;
  let write = burst;
  let previous = 0;
  const body = shape.resonance === undefined ? null : new Biquad(v.rate, 'peak', shape.resonance, 1.2, 4);
  const bodyStep = (2 * Math.PI * f) / v.rate;
  for (let i = 0; i < length; i++) {
    const t = i / v.rate;
    const delay = (period - damp) / centsToRatio(ringBend(t, v.bend));
    let read = write - delay;
    while (read < 0) read += size;
    const whole = Math.floor(read);
    const part = read - whole;
    const a = line[whole & (size - 1)]!;
    const b = line[(whole + 1) & (size - 1)]!;
    const sample = a + (b - a) * part;
    const filtered = loss * ((1 - damp) * sample + damp * previous);
    previous = sample;
    line[write & (size - 1)] = filtered;
    write++;
    let x = sample;
    if (shape.body !== undefined) x += shape.body * Math.sin(bodyStep * i * centsToRatio(ringBend(t, v.bend))) * Math.exp(-t / 0.5);
    if (body !== null) x = body.step(x);
    out[i] = 0.7 * x * releaseAt(t, hold, shape.release);
  }
  return [out];
}

/** The electric piano: a sine bell, phase-modulated by its own pitch, with a tine's ping; played hard it barks. */
function rhodes(v: Voicing): Float32Array[] {
  const hold = v.dur;
  const release = 0.16;
  const length = Math.round(v.rate * (hold + 2.5 * release));
  const out = new Float32Array(length);
  const f = midiHz(v.midi);
  const ring = 2.6 * Math.pow(2, (60 - v.midi) / 30);
  const hard = v.vel > 0.6;
  let carrier = 0;
  let modulator = 0;
  let bark = 0;
  let tine = 0;
  const step = (2 * Math.PI * f) / v.rate;
  const tineStep = Math.min(Math.PI * 0.9, step * 13.7);
  for (let i = 0; i < length; i++) {
    const t = i / v.rate;
    const index = (0.6 + 1.6 * v.vel) * Math.exp(-t / 0.45) + 0.25;
    const barkIndex = hard ? (v.vel - 0.6) * 4 * Math.exp(-t / 0.18) : 0;
    const phase = carrier + index * Math.sin(modulator) + barkIndex * Math.sin(bark);
    const x = Math.sin(phase) * Math.exp(-t / ring) + 0.12 * v.vel * Math.sin(tine) * Math.exp(-t / 0.04);
    out[i] = 0.6 * x * releaseAt(t, hold, release) * attackAt(t, 0.002);
    carrier += step;
    modulator += step;
    bark += step * 3;
    tine += tineStep;
  }
  return [out];
}

/** The FM keys: a glassy two-operator tone, a brighter pair above the middle of the loudness. */
function fmKeys(v: Voicing): Float32Array[] {
  const seconds = Math.min(2.4, v.dur + 0.75);
  const length = Math.round(v.rate * seconds);
  const out = new Float32Array(length);
  const f = midiHz(v.midi);
  const hard = v.vel > 0.6;
  const ratio = hard ? 3.5 : 2;
  const depth = hard ? 3.2 : 1.3;
  let carrier = 0;
  let modulator = 0;
  const step = (2 * Math.PI * f) / v.rate;
  for (let i = 0; i < length; i++) {
    const t = i / v.rate;
    const index = depth * Math.exp(-t / (hard ? 0.25 : 0.5)) + 0.2;
    const fade = releaseAt(t, Math.max(0, seconds - 0.4), 0.15);
    out[i] = 0.55 * Math.sin(carrier + index * Math.sin(modulator)) * Math.exp(-t / 1.1) * fade * attackAt(t, 0.003);
    carrier += step;
    modulator += step * ratio;
  }
  return [out];
}

interface Osc {
  readonly wave: Wave;
  readonly ratio?: number;
  readonly cents?: number;
  readonly level: number;
  readonly width?: number;
  /** -1 left … 1 right, for wide voices. */
  readonly pan?: number;
}

interface Analog {
  readonly oscs: readonly Osc[];
  /** The filter's cutoff as a multiple of the pitch, or in Hz with `fixed`. */
  readonly cutoff: number;
  readonly fixed?: boolean;
  readonly q?: number;
  /** How far the filter opens at the start (a multiple of its cutoff), and how fast it closes. */
  readonly open?: readonly [amount: number, seconds: number];
  readonly attack: number;
  readonly decay?: number;
  readonly sustain?: number;
  readonly release: number;
  readonly breath?: number;
  readonly vibrato?: readonly [hz: number, cents: number, after: number];
  readonly tremolo?: readonly [hz: number, depth: number];
  /** Cents a note scoops up from. */
  readonly scoop?: number;
  /** Time constant a bend glides home with; none: bends are not played. */
  readonly bendTau?: number;
  /** The longest the voice holds, in seconds. */
  readonly most?: number;
  readonly level?: number;
}

const ANALOG: Readonly<Partial<Record<BandPitchedName, Analog>>> = {
  horn: { oscs: [{ wave: 'saw', level: 1 }, { wave: 'saw', cents: -6, level: 0.5 }], cutoff: 2.6, q: 0.8, open: [1.2, 0.15], attack: 0.07, release: 0.22, sustain: 0.85, decay: 0.3, vibrato: [5, 7, 0.3], breath: 0.02, bendTau: 0.05 },
  bassoon: { oscs: [{ wave: 'pulse', width: 0.22, level: 1 }, { wave: 'saw', level: 0.35 }], cutoff: 2.4, q: 2.2, attack: 0.05, release: 0.12, vibrato: [5, 6, 0.35], breath: 0.02, bendTau: 0.05 },
  tuba: { oscs: [{ wave: 'saw', level: 1 }, { wave: 'square', level: 0.4 }], cutoff: 1.9, q: 0.7, open: [0.6, 0.1], attack: 0.07, release: 0.15, vibrato: [4.5, 5, 0.4], bendTau: 0.05 },
  flute: { oscs: [{ wave: 'sine', level: 1 }, { wave: 'triangle', level: 0.3 }, { wave: 'sine', ratio: 2, level: 0.12 }], cutoff: 6, q: 0.5, attack: 0.08, release: 0.15, vibrato: [5.2, 12, 0.25], breath: 0.1, bendTau: 0.05 },
  kazoo: { oscs: [{ wave: 'saw', level: 1 }, { wave: 'pulse', width: 0.15, level: 0.6 }], cutoff: 1800, fixed: true, q: 4, attack: 0.02, release: 0.08, vibrato: [6, 22, 0.08], tremolo: [28, 0.15], bendTau: 0.05 },
  brass: {
    oscs: [{ wave: 'saw', level: 1 }, { wave: 'saw', cents: 8, level: 0.8 }, { wave: 'saw', cents: -8, level: 0.8 }],
    cutoff: 1.8,
    q: 1,
    open: [2.5, 0.12],
    attack: 0.04,
    release: 0.2,
    sustain: 0.8,
    decay: 0.25,
    scoop: -45,
    bendTau: 0.05,
  },
  wow: { oscs: [{ wave: 'saw', level: 1 }, { wave: 'saw', cents: 5, level: 0.7 }], cutoff: 1.2, q: 7, open: [5, 0.35], attack: 0.02, release: 0.2, bendTau: 0.05 },
  sub: { oscs: [{ wave: 'sine', level: 1 }, { wave: 'triangle', level: 0.2 }], cutoff: 4, attack: 0.01, release: 0.1, bendTau: 0.05 },
  saw: { oscs: [{ wave: 'saw', cents: -9, level: 1 }, { wave: 'saw', cents: 9, level: 1 }], cutoff: 9, q: 1, attack: 0.01, release: 0.15, bendTau: 0.05, level: 0.8 },
  strings: {
    oscs: [
      { wave: 'saw', cents: -12, level: 1, pan: -0.6 },
      { wave: 'saw', cents: -4, level: 1, pan: 0.3 },
      { wave: 'saw', cents: 5, level: 1, pan: -0.3 },
      { wave: 'saw', cents: 13, level: 1, pan: 0.6 },
    ],
    cutoff: 3.2,
    q: 0.6,
    attack: 0.25,
    release: 0.45,
    vibrato: [5.5, 9, 0.3],
    bendTau: 0.05,
    level: 0.7,
  },
  pad: {
    oscs: [
      { wave: 'saw', cents: -7, level: 1, pan: -0.5 },
      { wave: 'saw', cents: 7, level: 1, pan: 0.5 },
      { wave: 'pulse', width: 0.4, ratio: 0.5, level: 0.5 },
    ],
    cutoff: 2.2,
    q: 0.9,
    attack: 0.6,
    release: 0.8,
    tremolo: [0.4, 0.1],
    bendTau: 0.05,
    level: 0.7,
  },
  organ: {
    oscs: [
      { wave: 'sine', ratio: 0.5, level: 0.5 },
      { wave: 'sine', level: 1 },
      { wave: 'sine', ratio: 2, level: 0.7 },
      { wave: 'sine', ratio: 3, level: 0.4 },
      { wave: 'sine', ratio: 4, level: 0.3 },
      { wave: 'sine', ratio: 8, level: 0.1 },
    ],
    cutoff: 9000,
    fixed: true,
    attack: 0.012,
    release: 0.08,
    tremolo: [6.2, 0.1],
    bendTau: 0.05,
  },
  clarinet: { oscs: [{ wave: 'square', level: 1 }, { wave: 'pulse', width: 0.45, level: 0.3 }], cutoff: 3, q: 1, attack: 0.05, release: 0.12, vibrato: [5, 5, 0.4], breath: 0.03, bendTau: 0.05 },
  accordion: {
    oscs: [{ wave: 'pulse', width: 0.3, cents: -7, level: 1 }, { wave: 'pulse', width: 0.3, cents: 7, level: 1 }, { wave: 'saw', level: 0.3 }],
    cutoff: 4,
    q: 0.8,
    attack: 0.04,
    release: 0.1,
    tremolo: [5, 0.08],
    bendTau: 0.05,
    level: 0.8,
  },
  synbass: {
    oscs: [{ wave: 'saw', level: 1 }, { wave: 'pulse', width: 0.4, level: 0.6 }, { wave: 'sine', ratio: 0.5, level: 0.8 }],
    cutoff: 2,
    q: 3,
    open: [4, 0.08],
    attack: 0.005,
    release: 0.08,
    bendTau: 0.03,
  },
  pluck: { oscs: [{ wave: 'pulse', width: 0.3, level: 1 }, { wave: 'saw', level: 0.5 }], cutoff: 1.5, q: 2, open: [7, 0.14], attack: 0.003, decay: 0.45, sustain: 0, release: 0.12, most: 2 },
  supersaw: {
    oscs: [
      { wave: 'saw', cents: -24, level: 0.7, pan: -0.9 },
      { wave: 'saw', cents: -15, level: 0.8, pan: 0.6 },
      { wave: 'saw', cents: -6, level: 0.9, pan: -0.3 },
      { wave: 'saw', cents: 0, level: 1, pan: 0 },
      { wave: 'saw', cents: 6, level: 0.9, pan: 0.3 },
      { wave: 'saw', cents: 15, level: 0.8, pan: -0.6 },
      { wave: 'saw', cents: 24, level: 0.7, pan: 0.9 },
    ],
    cutoff: 3,
    q: 0.7,
    attack: 0.01,
    release: 0.3,
    level: 0.45,
  },
};

const analogSeconds = (shape: Analog, dur: number): number => Math.min(shape.most ?? 30, dur) + 2.5 * shape.release;

function analog(shape: Analog, v: Voicing, name: BandPitchedName): Float32Array[] {
  const hold = Math.min(shape.most ?? 30, v.dur);
  const length = Math.round(v.rate * analogSeconds(shape, v.dur));
  const stereo = shape.oscs.some((osc) => osc.pan !== undefined);
  const left = new Float32Array(length);
  const right = stereo ? new Float32Array(length) : left;
  const f = midiHz(v.midi);
  const oscs = shape.oscs.map((osc) => new Oscillator(v.rate, osc.wave, v.random(), osc.width));
  const bright = name === 'supersaw' ? 0.5 + Math.round(v.vel * 8) / 8 : 0.6 + 0.8 * v.vel;
  const base = shape.fixed ? shape.cutoff : f * shape.cutoff * bright;
  const filters = stereo ? [new Biquad(v.rate), new Biquad(v.rate)] : [new Biquad(v.rate)];
  const breath = shape.breath === undefined ? null : new Biquad(v.rate, 'bandpass', Math.min(f * 2, 8000), 0.8);
  const levels = shape.oscs.reduce((sum, osc) => sum + osc.level, 0);
  const level = (shape.level ?? 1) / levels;
  const sustain = shape.sustain ?? 1;
  for (let i = 0; i < length; i++) {
    const t = i / v.rate;
    let cents = shape.bendTau === undefined ? 0 : bendCents(t, v.bend, shape.bendTau);
    if (shape.scoop !== undefined) cents += bendCents(t, shape.scoop, 0.025);
    if (shape.vibrato !== undefined && t > shape.vibrato[2]) {
      const fadeIn = Math.min(1, (t - shape.vibrato[2]) / 0.3);
      cents += shape.vibrato[1] * fadeIn * Math.sin(2 * Math.PI * shape.vibrato[0] * (t - shape.vibrato[2]));
    }
    const hz = f * centsToRatio(cents);
    let l = 0;
    let r = 0;
    for (const [index, osc] of shape.oscs.entries()) {
      const x = oscs[index]!.next(hz * (osc.ratio ?? 1) * centsToRatio(osc.cents ?? 0)) * osc.level;
      const pan = osc.pan ?? 0;
      l += x * (1 - pan) * 0.5 * 2;
      r += x * (1 + pan) * 0.5 * 2;
    }
    if (breath !== null) {
      const puff = breath.step(v.random() * 2 - 1) * (shape.breath ?? 0) * 6;
      l += puff;
      r += puff;
    }
    const opening = shape.open === undefined ? 1 : 1 + shape.open[0] * Math.exp(-t / shape.open[1]);
    const cutoff = Math.min(v.rate * 0.45, base * opening);
    if (i % 16 === 0) for (const one of filters) one.tune('lowpass', cutoff, shape.q ?? 0.707);
    const decayed = shape.decay === undefined ? 1 : sustain + (1 - sustain) * Math.exp(-t / shape.decay);
    const tremolo = shape.tremolo === undefined ? 1 : 1 - shape.tremolo[1] * (0.5 + 0.5 * Math.sin(2 * Math.PI * shape.tremolo[0] * t));
    const amp = level * attackAt(t, shape.attack) * decayed * tremolo * releaseAt(t, hold, shape.release);
    left[i] = filters[0]!.step(stereo ? l : (l + r) / 2) * amp;
    if (stereo) right[i] = filters[1]!.step(r) * amp;
  }
  return stereo ? [left, right] : [left];
}

/** The chip: a narrow pulse, its level stepped like an old sound chip's, an octave blip at the start. */
function chip(v: Voicing): Float32Array[] {
  const hold = v.dur;
  const release = 0.05;
  const length = Math.round(v.rate * (hold + 2.5 * release));
  const out = new Float32Array(length);
  const f = midiHz(v.midi);
  const osc = new Oscillator(v.rate, 'pulse', 0, 0.25);
  for (let i = 0; i < length; i++) {
    const t = i / v.rate;
    const hz = t < 0.018 ? f * 2 : f;
    const level = Math.round(15 * (0.55 + 0.45 * Math.exp(-t / 0.3)) * releaseAt(t, hold, release)) / 15;
    out[i] = 0.4 * osc.next(hz) * level;
  }
  return [out];
}

interface Stringed {
  /** Seconds the fundamental rings at middle C. */
  readonly ring: number;
  readonly position: number;
  readonly tone: readonly [soft: number, hard: number];
  readonly hold: (dur: number) => number;
  readonly release: number;
  readonly drive?: number;
  readonly pick: number;
}

const STRINGED: Readonly<Partial<Record<BandPitchedName, Stringed>>> = {
  ebass: { ring: 1.9, position: 0.12, tone: [1100, 2600], hold: held(0), release: 0.06, pick: 0.15 },
  eguitar: { ring: 2.6, position: 0.2, tone: [2800, 5200], hold: held(0.05), release: 0.14, drive: 1.6, pick: 0.12 },
  mute: { ring: 0.25, position: 0.16, tone: [1100, 1800], hold: atLeast(0.12, 0), release: 0.05, pick: 0.2 },
};

/** An electric string: its harmonics, each as loud as where it is picked allows, highs dying first, through a tone control. */
function stringed(shape: Stringed, v: Voicing): Float32Array[] {
  const hold = shape.hold(v.dur);
  const length = Math.round(v.rate * (hold + 2.5 * shape.release));
  const out = new Float32Array(length);
  const f = midiHz(v.midi);
  const ring = shape.ring * Math.pow(2, (60 - v.midi) / 30);
  const hard = v.vel > 0.5;
  for (let n = 1; n <= 14; n++) {
    const ratio = n * Math.sqrt(1 + 0.00008 * n * n);
    if (f * ratio >= v.rate * 0.45) break;
    const amp = Math.abs(Math.sin(n * Math.PI * shape.position)) / n;
    const fall = Math.exp(-1 / (v.rate * ring / (1 + 0.08 * n * n)));
    let a = amp;
    let phase = 0;
    for (let i = 0; i < length; i++) {
      const t = i / v.rate;
      out[i] = out[i]! + a * Math.sin(phase);
      phase += (2 * Math.PI * f * ratio * centsToRatio(ringBend(t, v.bend))) / v.rate;
      a *= fall;
    }
  }
  const pick = new Biquad(v.rate, 'highpass', 1500, 0.7);
  let click = shape.pick * (hard ? 1.4 : 0.8);
  const clickFall = Math.exp(-1 / (v.rate * 0.004));
  for (let i = 0; i < Math.min(length, v.rate * 0.03); i++) {
    out[i] = out[i]! + pick.step((v.random() * 2 - 1) * click);
    click *= clickFall;
  }
  const tone = new Biquad(v.rate, 'lowpass', hard ? shape.tone[1] : shape.tone[0], 0.8);
  for (let i = 0; i < length; i++) {
    const t = i / v.rate;
    let x = tone.step(out[i]! * 1.1);
    if (shape.drive !== undefined) x = Math.tanh(x * shape.drive) / Math.tanh(shape.drive);
    out[i] = 0.7 * x * releaseAt(t, hold, shape.release) * attackAt(t, 0.001);
  }
  return [out];
}

/** "Ooh": a sung vowel moving from o to u, a buzz through three formant filters, vibrato after the onset. */
function ooh(v: Voicing): Float32Array[] {
  const hold = Math.min(8, v.dur);
  const release = 0.2;
  const length = Math.round(v.rate * (hold + 2.5 * release));
  const out = new Float32Array(length);
  const f = midiHz(v.midi);
  const source = new Oscillator(v.rate, 'saw', v.random());
  const buzz = new Oscillator(v.rate, 'pulse', v.random(), 0.3);
  const formants = [new Biquad(v.rate), new Biquad(v.rate), new Biquad(v.rate)];
  const from = [450, 800, 2830];
  const to = [325, 700, 2530];
  const levels = [1, 0.55, 0.18];
  const breath = new Biquad(v.rate, 'highpass', 2000, 0.7);
  for (let i = 0; i < length; i++) {
    const t = i / v.rate;
    let cents = bendCents(t, v.bend, 0.028);
    if (t > 0.12) cents += 14 * Math.min(1, (t - 0.12) / 0.25) * Math.sin(2 * Math.PI * 5.3 * (t - 0.12));
    const hz = f * centsToRatio(cents);
    const glottal = source.next(hz) * 0.7 + buzz.next(hz) * 0.3 + breath.step(v.random() * 2 - 1) * 0.08;
    const glide = Math.min(1, t / 0.11);
    if (i % 16 === 0) formants.forEach((one, index) => one.tune('bandpass', from[index]! + (to[index]! - from[index]!) * glide, 6 + index * 2));
    let x = 0;
    formants.forEach((one, index) => (x += one.step(glottal) * levels[index]!));
    out[i] = 1.6 * x * attackAt(t, 0.08) * releaseAt(t, hold, release);
  }
  return [out];
}

/** Seconds a pitched note sounds, from its written length; the same as the length of what {@link renderPitched} makes. */
export function pitchedSeconds(name: BandPitchedName, midi: number, dur: number): number {
  const shape = STRUCK[name];
  if (shape !== undefined) return struckSeconds(shape, midi, dur);
  const pluck = PLUCKED[name];
  if (pluck !== undefined) return dur + pluck.extra + 2.5 * pluck.release;
  const string = STRINGED[name];
  if (string !== undefined) return string.hold(dur) + 2.5 * string.release;
  const synth = ANALOG[name];
  if (synth !== undefined) return analogSeconds(synth, dur);
  switch (name) {
    case 'piano':
      return Math.min(10, Math.max(dur, 0.12) + 0.35 + 2.5 * 0.25);
    case 'felt':
      return Math.min(10, dur + 0.1 + 2.5 * 0.22);
    case 'rhodes':
      return dur + 2.5 * 0.16;
    case 'fm':
      return Math.min(2.4, dur + 0.75);
    case 'chip':
      return dur + 2.5 * 0.05;
    case 'ooh':
      return Math.min(8, dur) + 2.5 * 0.2;
    default:
      return dur + 0.5;
  }
}

/** Whether a pitched instrument plays a bend (the others keep their pitch). */
export function bendsPitch(name: BandPitchedName): boolean {
  return PLUCKED[name] !== undefined || name === 'ebass' || name === 'eguitar' || name === 'ooh' || ANALOG[name]?.bendTau !== undefined;
}

/** Synthesizes one pitched note: one channel, or two for the wide voices. */
export function renderPitched(name: BandPitchedName, v: Voicing): Float32Array[] {
  const shape = STRUCK[name];
  if (shape !== undefined) return struck(shape, v);
  const pluck = PLUCKED[name];
  if (pluck !== undefined) return plucked(pluck, v);
  const string = STRINGED[name];
  if (string !== undefined) return stringed(string, v);
  const synth = ANALOG[name];
  if (synth !== undefined) return analog(synth, v, name);
  switch (name) {
    case 'piano':
      return piano(v, false);
    case 'felt':
      return piano(v, true);
    case 'rhodes':
      return rhodes(v);
    case 'fm':
      return fmKeys(v);
    case 'chip':
      return chip(v);
    case 'ooh':
      return ooh(v);
    default:
      return piano(v, false);
  }
}

/** How each pitched instrument sits in the mix, in dB. */
const LEVEL_DB: Readonly<Partial<Record<BandPitchedName, number>>> = {
  accordion: 4, bassoon: 2.5, bell: -6, box: -2.5, brass: 3, celesta: 0, chime: -6, clarinet: 1, flute: -1, fm: 0,
  glass: 1, glock: -0.5, guitar: 2, harp: 4, harpsi: 6, horn: 0, kazoo: 3, koto: 7, marimba: -1, organ: 5.5, pad: 2,
  pan: -5, piano: -6, pizz: 2, pluck: 1, rhodes: -2, saw: -3, strings: 2, sub: -3.5, supersaw: -1.5, synbass: -2,
  timpani: -4, tuba: -1, uke: 3.5, upright: -4.5, vibes: -1.5, wow: 1.5,
};

/** The level a pitched note is played at: its loudness on a curve, the instrument's level, its family's. */
export function pitchedGain(name: BandPitchedName, vel: number): number {
  const family = STRUCK[name] !== undefined ? 0.62 : name === 'upright' ? 1 : PLUCKED[name] !== undefined ? 0.75 : name === 'rhodes' ? 0.6 : 1;
  return Math.pow(Math.max(0, Math.min(1, vel)), 1.3) * Math.pow(10, (LEVEL_DB[name] ?? 0) / 20) * family;
}
