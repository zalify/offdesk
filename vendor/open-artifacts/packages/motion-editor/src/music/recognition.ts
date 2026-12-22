import { features, patchSize, patchStep } from './features.ts';

interface Plane {
  data: Float32Array;
  rows: number;
  cols: number;
  channels: number;
}
interface Block {
  size: number;
  step: number;
  inputs: number;
  outputs: number;
  weights: Float32Array;
  bias: Float32Array;
}

function readModel(bytes: ArrayBuffer) {
  const spec = new DataView(bytes);
  if (spec.getUint32(0) !== 0x4d555331) throw new Error('Invalid music model.');
  let cursor = 4;
  const read = (length: number): Float32Array => {
    const out = new Float32Array(bytes, cursor, length);
    cursor += 4 * length;
    return out;
  };
  const blocks: Block[] = [];
  let channels = 1;
  for (let i = 0; i < 27; i++) {
    const [size, step, inputs, outputs] = new Uint16Array(bytes, cursor, 4);
    cursor += 8;
    if (!size || !step || !inputs || !outputs || inputs !== channels || outputs > 1024 || (size !== 1 && size !== 3))
      throw new Error('Invalid filter shape.');
    const scale = read(outputs);
    const bias = read(outputs);
    const length = outputs * (size === 1 ? inputs : 9);
    const quantized = new Int8Array(bytes, cursor, length);
    cursor += length;
    const weights = new Float32Array(length);
    for (let k = 0; k < length; k++) weights[k] = quantized[k]! * scale[k % outputs]!;
    blocks.push({ size, step, inputs, outputs, bias, weights });
    channels = outputs;
  }
  const head = read(channels);
  const bias = spec.getFloat32(cursor, true);
  if (cursor + 4 !== bytes.byteLength) throw new Error('Extra data in the music model.');
  return { blocks, head, bias };
}

/** Each point of a feature map either mixes all channels or looks at its 3 x 3 neighborhood. */
function apply(source: Plane, block: Block, storage: Float32Array): Plane {
  const { size, step, inputs, outputs, weights, bias } = block;
  const { data, rows, cols } = source;
  const height = Math.ceil(rows / step);
  const width = Math.ceil(cols / step);
  const marginY = Math.floor(((height - 1) * step + size - rows) / 2);
  const marginX = Math.floor(((width - 1) * step + size - cols) / 2);
  const target = storage.subarray(0, height * width * outputs);
  // Neighbouring samples add into a single-precision plane. The 1×1
  // channel reductions use double precision until their activation.
  const sums = size === 1 ? new Float64Array(outputs) : new Float32Array(outputs);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      sums.set(bias);
      if (size === 1) {
        const begin = (y * cols + x) * inputs;
        for (let k = 0; k < inputs; k++) {
          const value = data[begin + k]!;
          if (value === 0) continue;
          const offset = k * outputs;
          for (let c = 0; c < outputs; c++) sums[c] = sums[c]! + value * weights[offset + c]!;
        }
      } else {
        for (let j = 0; j < 3; j++) {
          const sy = y * step + j - marginY;
          if (sy < 0 || sy >= rows) continue;
          for (let i = 0; i < 3; i++) {
            const sx = x * step + i - marginX;
            if (sx < 0 || sx >= cols) continue;
            const pixel = (sy * cols + sx) * inputs;
            const factor = (j * 3 + i) * outputs;
            if (inputs === 1) {
              const v = data[pixel]!;
              for (let c = 0; c < outputs; c++) sums[c] = sums[c]! + v * weights[factor + c]!;
            } else {
              for (let c = 0; c < outputs; c++) sums[c] = sums[c]! + data[pixel + c]! * weights[factor + c]!;
            }
          }
        }
      }
      const out = (y * width + x) * outputs;
      for (let c = 0; c < outputs; c++) {
        const v = sums[c]!;
        // A damaged input propagates to the channel reduction, where the
        // comparison drops NaN just like a non-positive response.
        target[out + c] = size === 1 ? (v > 0 ? v : 0) : Math.max(0, v);
      }
    }
  }
  return { data: target, channels: outputs, rows: height, cols: width };
}

export function musicDetector(bytes: ArrayBuffer): (samples: Float32Array, windows?: number) => number[] {
  const { blocks, head, bias } = readModel(bytes);
  const a = new Float32Array(48 * 32 * 64);
  const b = new Float32Array(a.length);
  function score(audio: Float32Array, start: number): number {
    let plane: Plane = { rows: 96, cols: 64, channels: 1, data: features(audio, start) };
    for (let n = 0; n < blocks.length; n++) plane = apply(plane, blocks[n]!, n % 2 === 0 ? a : b);
    const area = plane.cols * plane.rows;
    let logit = bias;
    for (const [channel, factor] of head.entries()) {
      let activation = 0;
      for (let k = channel; k < plane.data.length; k += plane.channels) activation += plane.data[k]!;
      logit += activation * factor / area;
    }
    return 1 / (1 + Math.exp(-logit));
  }
  return (samples, windows = 24) => {
    const intervals = Math.ceil(Math.max(samples.length - patchSize, 0) / patchStep);
    const slots = Math.min(intervals + 1, Math.max(1, Math.round(windows)));
    // Subsample the grid, rather than rescaling sample offsets into an
    // incomplete final interval. Out-of-range FFT input is zero-filled.
    return Array.from({ length: slots }, (_, i) => {
      const slot = slots === 1 ? 0 : Math.round(i * intervals / (slots - 1));
      return score(samples, slot * patchStep);
    });
  };
}
