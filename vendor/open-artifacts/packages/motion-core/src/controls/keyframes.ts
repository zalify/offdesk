import { isFiniteNumber } from '../json.ts';
import { MAX_FILM_SECONDS } from '../limits.ts';

export type MotionKey = [time: number, value: number];
export type ControlEase = 'linear' | 'hold' | 'smooth';
export const KEY_COUNT = 32;
const frameGap = 1 / 1000 - 1e-9;

export function isMotionKey(point: unknown): point is MotionKey {
  return Array.isArray(point) && point.length === 2 && point.every(isFiniteNumber) && Math.abs(point[0]) <= MAX_FILM_SECONDS * 5;
}

export function isKeySequence(list: unknown): list is MotionKey[] {
  if (!Array.isArray(list) || list.length > KEY_COUNT) return false;
  let last = -Infinity;
  for (const key of list) {
    if (!isMotionKey(key) || key[0] < last + frameGap) return false;
    last = key[0];
  }
  return true;
}

export function sameSequence(a: MotionKey[], b: MotionKey[]): boolean {
  return a.length === b.length && a.every(([t, v], index) => t === b[index]?.[0] && v === b[index]?.[1]);
}

export const keySecond = (seconds: number): number => Math.round(1e6 * seconds) / 1e6;

export function readMotionKeys(input: unknown, low: number, high: number): MotionKey[] {
  if (!Array.isArray(input)) return [];
  const points = input
    .slice(0, KEY_COUNT)
    .filter(isMotionKey)
    .sort(([x], [y]) => x - y);
  const result: MotionKey[] = [];
  let previous = -Infinity;
  for (const [second, value] of points) {
    const time = keySecond(second);
    if (time - previous >= frameGap) result.push([time, Math.max(low, Math.min(high, value))]);
    previous = time;
  }
  return result;
}

export function remapKeys(keys: MotionKey[], mapTime: (t: number) => number): MotionKey[] {
  return keys.map(([time, value]) => [keySecond(mapTime(time)), value]);
}

export function keyNear(keys: MotionKey[], time: number, include: (at: number) => boolean = () => true): number {
  let best = -1;
  let distance = 0.025 + 1e-9;
  for (const [index, [at]] of keys.entries()) {
    if (Math.abs(at - time) <= distance && include(at)) {
      distance = Math.abs(at - time);
      best = index;
    }
  }
  return best;
}

export function placeKey(keys: MotionKey[], index: number, time: number, value: number): MotionKey[] {
  if (keys.length >= KEY_COUNT && index < 0) return keys;
  const point: MotionKey = [keySecond(time), value];
  const next = keys.filter(([t], i) => i !== index && Math.abs(t - point[0]) >= frameGap);
  next.push(point);
  return next.sort(([x], [y]) => x - y);
}

interface Cubic {
  from: number;
  to: number;
  a: number;
  b: number;
  c: number;
  d: number;
}

export interface ControlCurve {
  at(second: number): number;
  sum(second: number): number;
}

/** Monotone Hermite tangents. Flat endpoints keep a held value still up to the first key. */
function tangent(keys: MotionKey[], i: number): number {
  const before = keys[i - 1];
  const after = keys[i + 1];
  if (!before || !after) return 0;
  const [t, v] = keys[i]!;
  const left = t - before[0];
  const right = after[0] - t;
  const previous = (v - before[1]) / left;
  const next = (after[1] - v) / right;
  if (previous * next <= 0) return 0;
  const weight = (1 + right / (left + right)) / 3;
  return 1 / (weight / previous + (1 - weight) / next);
}

function segment(keys: MotionKey[], i: number, ease: ControlEase): Cubic {
  const [from, a] = keys[i]!;
  const [to, end] = keys[i + 1]!;
  const diff = end - a;
  if (ease !== 'smooth') return { from, to, a, b: ease === 'linear' ? diff : 0, c: 0, d: 0 };
  const b = tangent(keys, i) * (to - from);
  const out = tangent(keys, i + 1) * (to - from);
  return { from, to, a, b, c: 3 * diff - 2 * b - out, d: b + out - 2 * diff };
}

/** Build once per load. Evaluate a slider and integrate its velocity over the same polynomial. */
export function controlCurve(value: number, keys: MotionKey[], ease: ControlEase = 'smooth'): ControlCurve {
  const first = keys[0];
  const last = keys.at(-1);
  if (!first || !last) return { at: () => value, sum: (t) => t * value };
  const parts = keys.slice(1).map((_, i) => segment(keys, i, ease));
  const integral = (t: number): number => {
    if (t <= first[0]) return (t - first[0]) * first[1];
    let area = 0;
    for (const { from, to, a, b, c, d } of parts) {
      const seconds = Math.min(t, to) - from;
      const u = seconds / (to - from);
      area += seconds * (a + u * (b / 2 + u * (c / 3 + (u * d) / 4)));
      if (t <= to) return area;
    }
    return area + (t - last[0]) * last[1];
  };
  const zero = integral(0);
  return {
    at(t) {
      if (t < first[0]) return first[1];
      const piece = parts.find(({ to }) => to > t);
      if (!piece) return last[1];
      const { from, to, a, b, c, d } = piece;
      const u = (t - from) / (to - from);
      return a + u * (b + u * (c + u * d));
    },
    sum: (t) => integral(t) - zero,
  };
}
