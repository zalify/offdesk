import { binOf, frequencies, hop, hzOf, powerAt, voiceRate, type Spectra } from './voice-fft.ts';
import { predictedBins } from './voice-room.ts';

type Curve = Float64Array;
type Background = (t: number, k: number) => number;

/** The tenth percentile of positive short-time power, converted to a
 * mean for exponentially distributed noise. Ignore the padded silence. */
function floorOver(frames: Spectra, first: number, end: number, lower?: Curve): Curve {
  const powers = new Float32Array(end - first);
  const floor = new Float64Array(frequencies);
  for (let k = 0; k < floor.length; k++) {
    for (let t = first; t < end; t++) powers[t - first] = powerAt(frames[t]!, k);
    powers.sort();
    const start = powers.findIndex((x) => x >= 1e-12);
    const rank = start === -1 ? powers.length - 1 : start + Math.floor((powers.length - 1 - start) / 10);
    floor[k] = Math.max(lower?.[k] ?? 0, powers[rank]! / 0.105);
  }
  const scratch = floor.slice();
  for (const [src, dest] of [[floor, scratch], [scratch, floor]] as const) {
    for (let k = 2; k + 2 < floor.length; k++) {
      let sum = 0;
      for (let j = k - 2; j <= k + 2; j++) sum += src[j]!;
      dest[k] = sum / 5;
    }
  }
  return floor;
}

function background(frames: Spectra): Background {
  const duration = frames.length;
  const crop = Math.min(2, Math.floor(duration / 4));
  const all = floorOver(frames, crop, duration - crop);
  // Sample four-second regions once a second. Near the edges, slide the
  // region rather than reducing its length and biasing the percentile.
  const stride = Math.round(voiceRate / hop);
  const width = 4 * stride;
  if (duration <= 1.5 * width) return (_t, k) => all[k]!;
  const levels = Array.from({ length: Math.ceil(duration / stride) }, (_, i) => {
    const start = Math.min(duration - width - crop, Math.max(crop, i * stride - width / 2));
    return floorOver(frames, start, start + width, all);
  });
  return (t, k) => {
    const pos = t / stride;
    const low = Math.floor(pos);
    const high = Math.min(low + 1, levels.length - 1);
    const mix = pos - low;
    return (1 - mix) * levels[low]![k]! + mix * levels[high]![k]!;
  };
}

function classify(frames: Spectra, noise: Background): { voiced: boolean[]; hiss: number[] } {
  function energy(t: number, hz: number, until: number): [number, number] {
    let signal = 0, quiet = 1e-30;
    const end = binOf(until);
    for (let k = binOf(hz); k < end; k++) {
      signal += powerAt(frames[t]!, k);
      quiet += noise(t, k);
    }
    return [signal, quiet];
  }
  const vocal = frames.map((_, t) => energy(t, 120, 1000));
  const levels = Float64Array.from(vocal, ([x]) => x).sort();
  const reference = levels[Math.floor(0.9 * (levels.length - 1))]!;
  const voiced = vocal.map(([signal, quiet]) => signal > reference * 10 ** -2.5 && signal > 10 * quiet);

  // Broadband hiss can lift every upper band at once. A sibilant lifts
  // just some of them, so estimate the excess from the weakest band.
  const hiss = frames.map(() => Infinity);
  for (let hz = 8000; hz < 14000; hz += 1000) {
    const ratio = frames.map((_, t) => {
      const [signal, quiet] = energy(t, hz, hz + 1000);
      return signal / quiet;
    });
    ratio.forEach((value, t) => {
      const smoothed = ((ratio[t - 1] ?? value) + value + (ratio[t + 1] ?? value)) / 3;
      hiss[t] = Math.min(hiss[t]!, smoothed);
    });
  }
  const active = hiss.filter((_, t) => voiced[t]).sort((a, b) => a - b);
  const cap = Math.min(10 ** 1.2, 2 * (active[Math.floor(active.length / 2)] ?? 0));
  return { voiced, hiss: hiss.map((v) => Math.max(1, Math.min(cap, v))) };
}

const widths = Int32Array.from({ length: frequencies }, (_, k) => Math.max(0, Math.round((k - binOf(2000)) / 20)));
const quietWidths = widths.map((w) => Math.max(w, 6));
const fraction = (x: number): number => Math.min(1, Math.max(0, x));
const high = Float64Array.from(widths, (_, k) => fraction((hzOf(k) - 7500) / 1000));
const least = Float64Array.from(widths, (_, k) => 10 ** (-1 - 0.5 * fraction((hzOf(k) - 4000) / 6000)));
const roomGain = 10 ** -0.6;

function average(values: Curve, wide: Int32Array, sums: Curve): void {
  for (let i = 0; i < values.length; i++) sums[i + 1] = sums[i]! + values[i]!;
  for (let k = 1; k < values.length; k++) {
    const radius = wide[k]!;
    if (radius === 0) continue;
    const first = Math.max(k - radius, 1), last = Math.min(k + radius + 1, values.length);
    values[k] = Math.max(0, (sums[last]! - sums[first]!) / (last - first));
  }
}

/** Decision-directed Wiener filtering. Carry forward the last estimate
 * of voice power, with a separate attenuation limit for room tails. */
export function attenuate(frames: Spectra, reflection: Float32Array[] | null): void {
  const noise = background(frames);
  const { voiced, hiss } = classify(frames, noise);
  const memory = new Float64Array(frequencies);
  const sums = new Float64Array(frequencies + 1);
  const tail = new Float32Array(predictedBins);
  const observed = new Float64Array(frequencies);
  const ambient = new Float64Array(frequencies);
  const room = new Float64Array(frequencies);

  frames.forEach((row, t) => {
    const early = reflection?.[t];
    let highRatio = 0;
    if (early) {
      let rest = 0, total = 0;
      for (let i = 1; i < tail.length; i++) {
        tail[i] = Math.max(early[i]!, tail[i]! / 2);
        if (i >= tail.length - 40) {
          rest += tail[i]!;
          total += powerAt(row, i) + early[i]!;
        }
      }
      highRatio = rest / Math.max(total, 1e-20);
    }
    for (let k = 1; k < frequencies; k++) {
      const power = powerAt(row, k);
      const floor = noise(t, k) * (1 + high[k]! * (hiss[t]! - 1));
      observed[k] = power;
      ambient[k] = 1.5 * floor;
      if (k >= tail.length) room[k] = 2 * Math.max(0, power - floor) * highRatio;
      else room[k] = 2 * ((k === 1 ? tail[k]! : tail[k - 1]!) + tail[k]! + (tail[k + 1] ?? tail[k]!)) / 3;
    }
    for (const curve of [ambient, observed, room]) average(curve, voiced[t] ? widths : quietWidths, sums);
    for (let k = 1; k < frequencies; k++) {
      const floor = ambient[k]!;
      const echo = Math.max(0, room[k]! - floor / 2);
      const disturbance = echo + floor;
      const den = disturbance + 1e-20;
      const estimate = Math.max(0, observed[k]! / den - 1);
      const prior = 0.85 * (memory[k]! / den) + (1 - 0.85) * estimate;
      const minimum = (floor * least[k]! + echo * roomGain) / (disturbance + 1e-30);
      const ratio = Math.max(minimum, prior / (prior + 1));
      memory[k] = ratio ** 2 * observed[k]!;
      row[k * 2] = row[k * 2]! * ratio;
      row[k * 2 + 1] = row[k * 2 + 1]! * ratio;
    }
  });
}
