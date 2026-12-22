import { binOf, hzOf, type Spectra } from './voice-fft.ts';

/** Estimate late room sound by weighted least squares. Only the lower
 * triangle of the Hermitian normal matrix is materialized. Its last
 * column is the right hand side. Entries are interleaved complex pairs. */
function fit(matrix: Float64Array[], count: number): void {
  const rhs = 2 * count;
  // Regularization limits the gain when a held vowel produces almost
  // identical delayed copies.
  let energy = 0;
  for (let i = 0; i < count; i++) energy += matrix[i]![2 * i]!;
  const ridge = energy * 1e-6 / count + 1e-30;

  // Right-looking complex Cholesky. Scale the column, then remove
  // its outer product from the trailing block. The extra column holds
  // the simultaneous forward solve for the cross-correlation vector.
  for (let i = 0; i < count; i++) {
    const row = matrix[i]!;
    const k = i * 2;
    row[k] = row[k]! + ridge;
  }
  for (let i = 0; i < count; i++) {
    const pivot = matrix[i]!;
    const column = 2 * i;
    const scale = Math.sqrt(Math.max(1e-30, pivot[column]!));
    pivot[column] = scale;
    pivot[rhs] = pivot[rhs]! / scale;
    pivot[rhs + 1] = pivot[rhs + 1]! / scale;
    for (let j = i + 1; j < count; j++) {
      const row = matrix[j]!;
      const x = row[column]! / scale, y = row[column + 1]! / scale;
      row[column] = x;
      row[column + 1] = y;
      row[rhs] = row[rhs]! - (x * pivot[rhs]! - y * pivot[rhs + 1]!);
      row[rhs + 1] = row[rhs + 1]! - (x * pivot[rhs + 1]! + y * pivot[rhs]!);
      for (let k = i + 1; k <= j; k++) {
        const factor = matrix[k]!;
        const u = factor[column]!, v = factor[column + 1]!;
        const slot = 2 * k;
        row[slot] = row[slot]! - (x * u + y * v);
        row[slot + 1] = row[slot + 1]! - (y * u - x * v);
      }
    }
  }
  // Back substitution with the conjugate transpose.
  for (let i = count - 1; i >= 0; i--) {
    const row = matrix[i]!;
    for (let k = i + 1; k < count; k++) {
      const lower = matrix[k]!;
      const x = lower[2 * i]!, y = lower[2 * i + 1]!;
      row[rhs] = row[rhs]! - (x * lower[rhs]! + y * lower[rhs + 1]!);
      row[rhs + 1] = row[rhs + 1]! - (x * lower[rhs + 1]! - y * lower[rhs]!);
    }
    row[rhs] = row[rhs]! / row[2 * i]!;
    row[rhs + 1] = row[rhs + 1]! / row[2 * i]!;
  }
}

function confidence(power: Float64Array, out: Float64Array): void {
  let peak = 0;
  for (let i = 0; i < out.length; i++) {
    const local = ((power[i - 1] ?? 0) + power[i]! + (power[i + 1] ?? 0)) / 3;
    out[i] = local;
    peak = Math.max(peak, local);
  }
  const minimum = peak * 1e-6 + 1e-20;
  for (let i = 0; i < out.length; i++) out[i] = 1 / Math.max(minimum, out[i]!);
}

const gap = 2; // Protect the direct sound and first reflection.
export const predictedBins = binOf(12_000);

/** Subtract a delayed linear prediction in each frequency band. Return
 * the estimated reflection energy for the next, spectral filtering pass. */
export function reduceRoom(rows: Spectra, progress: (fraction: number) => void): Float32Array[] | null {
  const n = rows.length;
  const order = Math.min(24, Math.floor(n / 12));
  const reportEvery = Math.ceil(predictedBins / 20);
  if (order < 2) return null;
  const reflected = rows.map(() => new Float32Array(predictedBins));
  const series = new Float64Array(2 * n);
  const variance = new Float64Array(n);
  const weight = new Float64Array(n);
  const normal = Array.from({ length: order }, () => new Float64Array(2 * (order + 1)));
  // The product of any two delayed samples is reused in many equations.
  const products = Array.from({ length: order + gap }, () => new Float64Array(series.length));
  for (let bin = 1; bin < predictedBins; bin++) {
    const frequency = hzOf(bin);
    const count = Math.ceil(order * (frequency > 6000 ? 0.42 : frequency > 2000 ? 0.67 : 1));
    const slot = 2 * bin;
    for (let t = 0; t < n; t++) {
      const x = rows[t]![slot]!, y = rows[t]![slot + 1]!;
      variance[t] = x * x + y * y;
      series[2 * t] = x;
      series[2 * t + 1] = y;
      for (let lag = 0; lag < count + gap && lag <= t; lag++) {
        const product = products[lag]!;
        const a = series[(t - lag) * 2]!, b = series[(t - lag) * 2 + 1]!;
        product[2 * t] = a * x + b * y;
        product[2 * t + 1] = a * y - b * x;
      }
    }
    for (const refine of [false, true]) {
      confidence(variance, weight);
      for (let i = 0; i < count; i++) {
        const delay = gap + i;
        const row = normal[i]!;
        // j = -1 correlates with the current signal, populating the RHS.
        for (let j = -1; j <= i; j++) {
          const offset = j < 0 ? 0 : gap + j;
          const table = products[delay - offset]!;
          let real = 0, imaginary = 0;
          for (let t = delay; t < n; t++) {
            const p = (t - offset) * 2;
            real += table[p]! * weight[t]!;
            imaginary += table[p + 1]! * weight[t]!;
          }
          const first = 2 * (j < 0 ? count : j);
          row[first] = real;
          row[first + 1] = imaginary;
        }
      }
      fit(normal, count);
      for (let t = gap; t < n; t++) {
        let x = series[2 * t]!, y = series[2 * t + 1]!;
        for (let j = 0; j < count && j <= t - gap; j++) {
          const row = normal[j]!;
          const a = row[2 * count]!, b = row[2 * count + 1]!;
          const p = 2 * (t - gap - j);
          x -= a * series[p]! - b * series[p + 1]!;
          y -= a * series[p + 1]! + b * series[p]!;
        }
        if (refine) {
          const current = rows[t]!;
          reflected[t]![bin] = (current[slot]! - x) ** 2 + (current[slot + 1]! - y) ** 2;
          current[slot] = x;
          current[slot + 1] = y;
        } else variance[t] = x * x + y * y;
      }
    }
    if (bin % reportEvery === 0) progress(bin / predictedBins);
  }
  return reflected;
}
