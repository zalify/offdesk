import { videoBitrateWithinBudget } from '@openartifactsai/motion-export';

const MIB = 1024 * 1024;
export interface RenderSpec {
  height: number;
  fps: number;
  maxBytes: number;
  filmMaxBytes?: number;
  fromMs?: number;
  toMs?: number;
}
export interface JobState {
  phase: 'loading' | 'ready' | 'rendering' | 'failed' | 'done';
  progress: number;
  total: number;
  done: number;
  durationMs?: number;
  [field: string]: string | boolean | number | undefined;
}

function between(n: unknown, min: number, max: number): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max;
}

/** Require both endpoints on a partial job. The final chunk may run past the movie. */
export function validRequest(spec: RenderSpec, durationMs: number): boolean {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return false;
  if (!between(spec.height, 144, 1080) || !between(spec.fps, 1, 60) || !between(spec.maxBytes, MIB, 64 * MIB)) return false;
  if (spec.filmMaxBytes !== undefined && !between(spec.filmMaxBytes, MIB, 64 * MIB)) return false;
  if (spec.fromMs === undefined && spec.toMs === undefined) return true;
  return between(spec.fromMs, 0, Math.min(durationMs - 1, 3600000)) && between(spec.toMs, spec.fromMs + 1, spec.fromMs + 60000);
}

export function requestedSpan(spec: RenderSpec, duration: number, speed = 1) {
  const start = (spec.fromMs ?? 0) / 1000;
  const stop = spec.toMs === undefined ? duration : Math.min(duration, spec.toMs / 1000);
  const limit = videoBitrateWithinBudget((stop - start) / speed, spec.maxBytes);
  const bitrate = spec.fromMs === undefined ? limit : Math.min(limit, videoBitrateWithinBudget(duration / speed, spec.filmMaxBytes ?? 30 * MIB));
  return { from: start, to: stop, bitrate };
}

export function checkRead(offset: number, length: number, size: number): void {
  if (!between(offset, 0, size - 1) || !between(length, 1, MIB)) throw new RangeError('bad_range');
}
