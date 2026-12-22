/**
 * Sample-level building blocks for the band's instruments, which are synthesized into plain arrays once and then played
 * from buffers: filters, band-limited oscillators, envelopes. Everything here is deterministic.
 */

export type FilterShape = 'lowpass' | 'highpass' | 'bandpass' | 'peak';

/** A second-order filter (the audio cookbook's forms), its coefficients settable per sample for sweeps. */
export class Biquad {
  #b0 = 1;
  #b1 = 0;
  #b2 = 0;
  #a1 = 0;
  #a2 = 0;
  #x1 = 0;
  #x2 = 0;
  #y1 = 0;
  #y2 = 0;
  readonly #rate: number;

  constructor(rate: number, shape: FilterShape = 'lowpass', frequency = 1000, q = 0.707, gainDb = 0) {
    this.#rate = rate;
    this.tune(shape, frequency, q, gainDb);
  }

  tune(shape: FilterShape, frequency: number, q = 0.707, gainDb = 0): this {
    const f = Math.max(10, Math.min(this.#rate * 0.49, frequency));
    const w = (2 * Math.PI * f) / this.#rate;
    const cos = Math.cos(w);
    const alpha = Math.sin(w) / (2 * Math.max(0.05, q));
    let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
    switch (shape) {
      case 'lowpass':
        b1 = 1 - cos;
        b0 = b1 / 2;
        b2 = b0;
        a0 = 1 + alpha;
        a1 = -2 * cos;
        a2 = 1 - alpha;
        break;
      case 'highpass':
        b1 = -(1 + cos);
        b0 = (1 + cos) / 2;
        b2 = b0;
        a0 = 1 + alpha;
        a1 = -2 * cos;
        a2 = 1 - alpha;
        break;
      case 'bandpass':
        b0 = alpha;
        b1 = 0;
        b2 = -alpha;
        a0 = 1 + alpha;
        a1 = -2 * cos;
        a2 = 1 - alpha;
        break;
      case 'peak': {
        const a = Math.pow(10, gainDb / 40);
        b0 = 1 + alpha * a;
        b1 = -2 * cos;
        b2 = 1 - alpha * a;
        a0 = 1 + alpha / a;
        a1 = -2 * cos;
        a2 = 1 - alpha / a;
        break;
      }
      default: {
        const never: never = shape;
        return never;
      }
    }
    this.#b0 = b0 / a0;
    this.#b1 = b1 / a0;
    this.#b2 = b2 / a0;
    this.#a1 = a1 / a0;
    this.#a2 = a2 / a0;
    return this;
  }

  step(x: number): number {
    const y = this.#b0 * x + this.#b1 * this.#x1 + this.#b2 * this.#x2 - this.#a1 * this.#y1 - this.#a2 * this.#y2;
    this.#x2 = this.#x1;
    this.#x1 = x;
    this.#y2 = this.#y1;
    this.#y1 = Math.abs(y) < 1e-20 ? 0 : y;
    return this.#y1;
  }

  run(samples: Float32Array): Float32Array {
    for (let i = 0; i < samples.length; i++) samples[i] = this.step(samples[i]!);
    return samples;
  }
}

/** A one-pole smoother: `coefficient` near 1 is slow. */
export const smoothing = (rate: number, seconds: number): number => (seconds <= 0 ? 0 : Math.exp(-1 / (rate * seconds)));

/** The polynomial step correction that takes the aliasing out of a jump in a waveform at phase `t` (cycles). */
function blep(t: number, dt: number): number {
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1;
  }
  if (t > 1 - dt) {
    const x = (t - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}

export type Wave = 'sine' | 'saw' | 'square' | 'pulse' | 'triangle';

/** A band-limited oscillator: `next(frequency)` gives the next sample at that frequency. */
export class Oscillator {
  #phase: number;
  #triangle = 0;
  readonly #rate: number;
  readonly #wave: Wave;
  readonly #width: number;

  constructor(rate: number, wave: Wave, phase = 0, width = 0.5) {
    this.#rate = rate;
    this.#wave = wave;
    this.#phase = phase - Math.floor(phase);
    this.#width = Math.max(0.05, Math.min(0.95, width));
  }

  next(frequency: number): number {
    const dt = Math.min(0.49, Math.max(0, frequency / this.#rate));
    const t = this.#phase;
    let out: number;
    switch (this.#wave) {
      case 'sine':
        out = Math.sin(2 * Math.PI * t);
        break;
      case 'saw':
        out = 2 * t - 1 - blep(t, dt);
        break;
      case 'square':
      case 'pulse': {
        const width = this.#wave === 'square' ? 0.5 : this.#width;
        const shifted = (t + 1 - width) % 1;
        out = (t < width ? 1 : -1) + blep(t, dt) - blep(shifted, dt);
        break;
      }
      case 'triangle': {
        const shifted = (t + 0.5) % 1;
        const square = (t < 0.5 ? 1 : -1) + blep(t, dt) - blep(shifted, dt);
        // A leaky integral of the square.
        this.#triangle = dt * 4 * square + (1 - dt * 0.05) * this.#triangle;
        out = this.#triangle;
        break;
      }
      default: {
        const never: never = this.#wave;
        return never;
      }
    }
    this.#phase = t + dt;
    if (this.#phase >= 1) this.#phase -= 1;
    return out;
  }
}

export const centsToRatio = (cents: number): number => Math.pow(2, cents / 1200);
export const midiHz = (midi: number): number => 440 * Math.pow(2, (midi - 69) / 12);

/** A release after `hold` seconds: full before, then exp(−3·t/release), gone at 2.5 releases. */
export function releaseAt(t: number, hold: number, release: number): number {
  if (t <= hold) return 1;
  const after = t - hold;
  return after >= 2.5 * release ? 0 : Math.exp((-3 * after) / Math.max(1e-4, release));
}

/** A rise over `attack` seconds that eases in (sine shaped). */
export const attackAt = (t: number, attack: number): number => (attack <= 0 || t >= attack ? 1 : Math.sin((Math.PI / 2) * (t / attack)));

/** How far a bent note is from its pitch, in cents, `t` seconds in: it starts at `bend` and glides home with time constant `tau`. */
export function bendCents(t: number, bend: number, tau: number, hold = 0): number {
  if (bend === 0) return 0;
  if (t <= hold) return bend;
  return bend * Math.exp(-(t - hold) / tau);
}

/** Scales the channels down so no sample is over `most`; quieter sounds are left alone. */
export function fitPeak(channels: readonly Float32Array[], most = 0.95): void {
  let peak = 0;
  for (const channel of channels) for (let i = 0; i < channel.length; i++) peak = Math.max(peak, Math.abs(channel[i]!));
  if (peak <= most || peak === 0) return;
  const scale = most / peak;
  for (const channel of channels) for (let i = 0; i < channel.length; i++) channel[i] = channel[i]! * scale;
}

/** Fades the last `seconds` of the channels to zero, so a cut-off buffer ends without a click. */
export function fadeTail(channels: readonly Float32Array[], rate: number, seconds = 0.01): void {
  for (const channel of channels) {
    const count = Math.min(channel.length, Math.round(rate * seconds));
    for (let i = 0; i < count; i++) channel[channel.length - 1 - i] = channel[channel.length - 1 - i]! * (i / count);
  }
}

/** A stable hash of a string, for seeds: each character mixed in by multiplying and folding the high bits down. */
export function hashText(text: string): number {
  let mixed = 0x9e3779b9 ^ text.length;
  for (const char of text) {
    mixed = Math.imul(mixed ^ (char.codePointAt(0) ?? 0), 0x5bd1e995);
    mixed ^= mixed >>> 13;
  }
  mixed = Math.imul(mixed ^ (mixed >>> 15), 0x27d4eb2d);
  return (mixed ^ (mixed >>> 16)) >>> 0;
}
