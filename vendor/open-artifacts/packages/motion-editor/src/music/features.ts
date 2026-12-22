/** YAMNet takes 96 successive 10 ms steps of a 64-channel log-mel spectrogram. */
const fftSize = 512;
const frame = 400;
const hop = 160;
const count = 96;
const bands = 64;
export const modelRate = 16_000;
// A full vote accounts for an extra hop of lookahead. The 96 transforms
// themselves still read only through sample 15,599 of that interval.
export const patchSize = count * hop + frame;
export const patchStep = count * hop / 2;

const sin = new Float64Array(fftSize / 2);
const cos = new Float64Array(fftSize / 2);
const bins = new Uint16Array(fftSize);
const taper = Float64Array.from({ length: frame }, (_, i) => 0.5 * (1 - Math.cos((2 * Math.PI * i) / frame)));
for (let i = 0; i < fftSize / 2; i++) {
  const angle = (-Math.PI * 2 * i) / fftSize;
  sin[i] = Math.sin(angle);
  cos[i] = Math.cos(angle);
}
for (let i = 1; i < fftSize; i++) bins[i] = (bins[i >> 1]! >> 1) | ((i & 1) * (fftSize >> 1));

function spectrum(real: Float64Array, imag: Float64Array): void {
  for (let step = 1; step < fftSize; step *= 2) {
    const jump = fftSize / (step * 2);
    for (let start = 0; start < fftSize; start += 2 * step) {
      for (let u = 0; u < step; u++) {
        const i = start + u;
        const j = i + step;
        const f = u * jump;
        const r = cos[f]! * real[j]! - sin[f]! * imag[j]!;
        const h = sin[f]! * real[j]! + cos[f]! * imag[j]!;
        real[j] = real[i]! - r;
        imag[j] = imag[i]! - h;
        real[i] = real[i]! + r;
        imag[i] = imag[i]! + h;
      }
    }
  }
}

const mel = (hz: number): number => Math.log1p(hz / 700);
const span = (mel(7500) - mel(125)) / (bands + 1);
const filters = Array.from({ length: bands }, (_, i) => {
  const pairs: Array<{ bin: number; gain: number }> = [];
  for (let bin = 1; bin <= fftSize / 2; bin++) {
    const position = (mel((bin * modelRate) / fftSize) - mel(125)) / span;
    const gain = 1 - Math.abs(position - (i + 1));
    if (gain > 0) pairs.push({ bin, gain: Math.fround(gain) });
  }
  return pairs;
});

export function features(audio: Float32Array, start: number): Float32Array {
  const vector = new Float32Array(bands * count);
  const real = new Float64Array(fftSize);
  const imag = new Float64Array(fftSize);
  const magnitude = new Float64Array(fftSize / 2 + 1);
  for (let row = 0; row < count; row++) {
    const offset = start + row * hop;
    real.fill(0);
    imag.fill(0);
    for (let k = 0; k < frame; k++) real[bins[k]!] = (audio[offset + k] ?? 0) * taper[k]!;
    spectrum(real, imag);
    for (let i = 1; i < magnitude.length; i++) magnitude[i] = Math.hypot(real[i]!, imag[i]!);
    for (let j = 0; j < bands; j++) {
      let energy = 0;
      for (const { bin, gain } of filters[j]!) energy = Math.fround(energy + gain * magnitude[bin]!);
      vector[row * bands + j] = Math.log(0.001 + energy);
    }
  }
  return vector;
}
