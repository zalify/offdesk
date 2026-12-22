/**
 * Seizure-safety flash detector for code frames.
 *
 * Samples rendered canvas frames at low resolution and flags sequences with
 * more than three large luminance reversals per second (WCAG 2.3.1 general
 * flash threshold) so the viewer can pause playback and alert the person.
 */

export interface FlashSample {
  timeMs: number;
  luminance: number;
}

export interface FlashAnalysis {
  flashing: boolean;
  reversalsPerSecond: number;
}

/** Computes mean relative luminance (0..1) from an RGBA pixel buffer. */
export function meanLuminance(rgba: Uint8ClampedArray): number {
  if (rgba.length < 4) return 0;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3]! / 255;
    if (a <= 0.01) continue;
    const r = rgba[i]! / 255;
    const g = rgba[i + 1]! / 255;
    const b = rgba[i + 2]! / 255;
    sum += (0.2126 * r + 0.7152 * g + 0.0722 * b) * a;
    count++;
  }
  return count > 0 ? sum / count : 0;
}

/**
 * Checks a chronological series of sampled frame luminances for > 3 major
 * luminance reversals (delta >= 0.1) inside any 1-second window.
 */
export function analyzeFlashSamples(samples: readonly FlashSample[]): FlashAnalysis {
  if (samples.length < 4) return { flashing: false, reversalsPerSecond: 0 };
  const transitions: number[] = [];
  let prevDir = 0;
  let lastLum = samples[0]!.luminance;
  for (let i = 1; i < samples.length; i++) {
    const sample = samples[i]!;
    const delta = sample.luminance - lastLum;
    if (Math.abs(delta) < 0.1) continue;
    const dir = delta > 0 ? 1 : -1;
    if (prevDir !== 0 && dir !== prevDir) {
      transitions.push(sample.timeMs);
    }
    prevDir = dir;
    lastLum = sample.luminance;
  }
  let peak = 0;
  let start = 0;
  for (let end = 0; end < transitions.length; end++) {
    while (transitions[end]! - transitions[start]! > 1000) start++;
    const count = end - start + 1;
    if (count > peak) peak = count;
  }
  return { flashing: peak > 3, reversalsPerSecond: peak };
}
