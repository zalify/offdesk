import { analyse, overlapAdd, voiceRate } from './voice-fft.ts';
import { attenuate } from './voice-mask.ts';
import { reduceRoom } from './voice-room.ts';

type Section = readonly [b0: number, b1: number, b2: number, a1: number, a2: number];

/** Fixed-rate biquads, normalized by a0. The meter cascades its two
 * sections at full precision. The signal path stores float PCM. */
function section([a, b, c, d, e]: Section): (x: number) => number {
  let last = 0, older = 0, fed = 0, prior = 0;
  return (sample) => {
    const y = a * sample + b * last + c * older - d * fed - e * prior;
    older = last;
    last = sample;
    prior = fed;
    fed = y;
    return y;
  };
}

// K weighting for 48 kHz mono. Measure before and after spectral editing
// so the recording gets one gain adjustment, even across worker boundaries.
const presence: Section = [1.5351248595869702, -2.6916961894063807, 1.19839281085285, -1.6906592931824103, 0.7324807742158501];
const lowCut: Section = [1, -2, 1, -1.9900474548339797, 0.9900722503662099];

function loudness(x: Float32Array): number {
  const colour = section(presence);
  const rumble = section(lowCut);
  const hop = voiceRate / 10;
  const energy = new Float64Array(4);
  const powers: number[] = [];
  let total = 0;
  const lufs = (power: number): number => 10 * Math.log10(Math.max(1e-12, power)) - 0.691;
  for (let t = 0, i = 0; t + hop <= x.length; i++) {
    let sum = 0;
    for (let n = 0; n < hop; n++) sum += rumble(colour(x[t++]!)) ** 2;
    energy[i % 4] = sum;
    if (i < 3) continue;
    let window = 0;
    for (let band = 0; band < 4; band++) window += energy[(i + band + 1) % 4]!;
    const average = window / (hop * 4);
    if (lufs(average) > -70) {
      total += average;
      powers.push(average);
    }
  }
  if (!powers.length) return -Infinity;
  const threshold = lufs(total / powers.length) - 10;
  let energyAbove = 0, used = 0;
  for (const power of powers) {
    if (lufs(power) <= threshold) continue;
    energyAbove += power;
    used++;
  }
  return lufs(energyAbove / Math.max(used, 1));
}

const gainFor = (db: number): number => 10 ** (db / 20);

// Cookbook filters, fixed at 48 kHz. First remove microphone handling noise
// below 80 Hz (Butterworth). After cleaning, cut 300 Hz by 2 dB (Q=.9),
// lift 3.5 kHz by 2.5 dB (Q=.7), and apply a 1.5 dB high shelf at 8 kHz.
const highPass: Section = [0.9926225427561189, -1.9852450855122379, 0.9926225427561189, -1.9851906578962613, 0.9852995131282146];
const tone: Section[] = [
  [0.9950869613081804, -1.9507193766963518, 0.9571375097052968, -1.9507193766963518, 0.9522244710134771],
  [1.0716434879773868, -1.408432365053952, 0.49873801636741766, -1.408432365053952, 0.5703815043448045],
  [1.1196486883532135, -0.7418130416616652, 0.2755848070658591, -0.5723400600060068, 0.22576051376341402],
];

function startTake(input: Float32Array): FilterReply {
  const cut = section(highPass);
  const pcm = input.map((sample) => cut(Number.isFinite(sample) ? sample : 0));
  const level = loudness(pcm);
  const gain = Number.isFinite(level) ? gainFor(Math.min(30, -23 - level)) : 1;
  for (let i = 0; i < pcm.length; i++) pcm[i] = pcm[i]! * gain;
  return { pcm, gain };
}

/** A 10 ms sliding peak maximum. Fade down ahead of each transient,
 * average the envelope over the same interval and release over 120 ms. */
function limit(pcm: Float32Array, gain: number): Float32Array<ArrayBuffer> {
  const look = voiceRate / 100;
  const release = Math.exp(-1 / (voiceRate * 0.12));
  const peak = new Int32Array(look + 1);
  const history = new Float64Array(peak.length);
  const output = new Float32Array(pcm.length);
  let first = 0, end = 0, control = 1, sum = 0;
  const amplitude = (n: number) => Math.abs(pcm[n]! * gain);
  const bound = (n: number) => Math.min(1, 0.89 / amplitude(n));
  for (let right = 0; right < pcm.length + look; right++) {
    const left = right - look;
    if (first < end && peak[first % peak.length]! < left) first++;
    if (right < pcm.length) {
      const value = amplitude(right);
      while (first < end && amplitude(peak[(end - 1) % peak.length]!) <= value) end--;
      peak[end++ % peak.length] = right;
    }
    control = Math.min(bound(peak[first % peak.length]!), 1 - release * (1 - control));
    const i = right % history.length;
    sum += control - history[i]!;
    history[i] = control;
    if (left >= 0) output[left] = pcm[left]! * gain * Math.min(sum / history.length, bound(left));
  }
  return output;
}

export type FilterJob =
  | { task: 'level' | 'filter'; pcm: Float32Array<ArrayBuffer> }
  | { task: 'limit'; pcm: Float32Array<ArrayBuffer>; gain: number };

export interface FilterReply {
  pcm: Float32Array<ArrayBuffer>;
  gain?: number;
}

export type WorkerReply = FilterReply | { progress: number } | { error: string };

export function processTake(job: FilterJob, progress: (value: number) => void = () => {}): FilterReply {
  const { pcm } = job;
  if (job.task === 'level') return startTake(pcm);
  if (job.task === 'limit') {
    const level = loudness(pcm);
    // Restore quiet material to its input level. Above the gate, aim for
    // −18 LUFS with a maximum total increase of 10 dB.
    const gain = level > -32 ? Math.min(gainFor(-18 - level), gainFor(10) / job.gain) : 1 / job.gain;
    return { pcm: limit(pcm, gain) };
  }
  if (!pcm.length) return { pcm };
  const frames = analyse(pcm);
  const echoes = reduceRoom(frames, progress);
  attenuate(frames, echoes);
  const signal = overlapAdd(frames, pcm.length);
  for (const eq of tone) {
    const apply = section(eq);
    for (let n = 0; n < signal.length; n++) signal[n] = apply(signal[n]!);
  }
  progress(1);
  return { pcm: signal };
}
