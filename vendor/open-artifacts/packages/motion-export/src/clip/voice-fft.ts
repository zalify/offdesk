/** Real, mono short-time Fourier transform. Each row contains the non-negative
 * frequencies, with the real and imaginary components next to one another. */
export const voiceRate = 48_000;
export const hop = 512;
export const frameSize = hop * 4;
export const frequencies = frameSize / 2 + 1;
export const binOf = (hz: number): number => Math.round(hz * frameSize / voiceRate);
export const hzOf = (bin: number): number => bin * voiceRate / frameSize;
export type Spectra = Float32Array[];

const reverse = Uint16Array.from({ length: frameSize }, (_, i) => {
  let result = 0;
  for (let mask = frameSize >>> 1; mask; mask >>>= 1, i >>>= 1) if (i & 1) result |= mask;
  return result;
});
const taper = Float64Array.from(reverse, (_, n) => Math.sqrt((1 - Math.cos(n * 2 * Math.PI / frameSize)) / 2));
const rotations = Float64Array.from(reverse, (_, n) => {
  const phase = (n & ~1) * Math.PI / frameSize;
  return n % 2 ? -Math.sin(phase) : Math.cos(phase);
});

/** Input is filled in bit-reversed order. The inverse is the forward
 * transform of the conjugate, scaled when the real parts are summed. */
function transform(z: Float64Array): void {
  for (let stride = 2; stride <= frameSize; stride <<= 1) {
    const phaseStep = 2 * frameSize / stride;
    for (let pos = 0; pos < stride; pos += 2) {
      const p = pos / 2 * phaseStep;
      const c = rotations[p]!, s = rotations[p + 1]!;
      for (let a = pos; a < z.length; a += stride * 2) {
        const b = a + stride;
        const x = z[b]! * c - z[b + 1]! * s;
        const y = z[b]! * s + z[b + 1]! * c;
        z[b] = z[a]! - x;
        z[b + 1] = z[a + 1]! - y;
        z[a] = z[a]! + x;
        z[a + 1] = z[a + 1]! + y;
      }
    }
  }
}

export function analyse(input: Float32Array): Spectra {
  const z = new Float64Array(2 * frameSize);
  const rows: Spectra = [];
  for (let start = -frameSize; start <= input.length; start += hop) {
    z.fill(0);
    for (let j = Math.max(0, -start); j < frameSize && start + j < input.length; j++) {
      z[reverse[j]! * 2] = input[start + j]! * taper[j]!;
    }
    transform(z);
    rows.push(Float32Array.from(z.subarray(0, 2 * frequencies)));
  }
  return rows;
}

export function overlapAdd(rows: Spectra, length: number): Float32Array<ArrayBuffer> {
  const z = new Float64Array(frameSize * 2);
  const signal = new Float64Array(length);
  const normalization = new Float64Array(length);
  rows.forEach((row, n) => {
    for (let k = 0; k < frameSize; k++) {
      const from = Math.min(k, frameSize - k) * 2;
      const to = reverse[k]! * 2;
      z[to] = row[from]!;
      z[to + 1] = k < frequencies ? -row[from + 1]! : row[from + 1]!;
    }
    transform(z);
    const start = n * hop - frameSize;
    for (let j = Math.max(0, -start); j < frameSize && j + start < length; j++) {
      const t = start + j;
      const w = taper[j]!;
      signal[t] = signal[t]! + z[j * 2]! * w / frameSize;
      normalization[t] = normalization[t]! + w * w;
    }
  });
  return Float32Array.from(signal, (x, n) => x / normalization[n]!);
}

export function powerAt(row: Float32Array, k: number): number {
  return row[2 * k]! ** 2 + row[2 * k + 1]! ** 2;
}
