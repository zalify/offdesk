import { style, type Motion, type Point } from './sheet.ts';

export const fraction = (v: number) => Math.max(0, Math.min(v, 1));
export const mix = (a: number, b: number, u: number) => a * (1 - u) + b * u;

// Invert the time coordinate of a cubic with horizontal tangents at both ends.
export function sweep(t: number, c1 = 0.6, c2 = 0.08): number {
  if (t <= 0 || t >= 1) return fraction(t);
  let lo = 0,
    hi = 1;
  let u = 0;
  for (let i = 0; i < 18; i++) {
    u = (lo + hi) / 2;
    if (u * (3 * (1 - u) * mix(c1, c2, u) + u * u) < t) lo = u;
    else hi = u;
  }
  return u ** 3 + 3 * u * u * (1 - u);
}
function rest(u: number, decay: number, start = 0): number {
  if (u <= 0) return start;
  const span = decay * 9;
  const residual = (1 - start) * Math.exp(-u / decay);
  return u >= span ? 1 : 1 - residual * (1 - (u / span) ** 3);
}

export const E = {
  cut: (u: number) => +(u >= 0),
  quick: (u: number) => sweep((u + 0.24) / 0.72),
  slow: (u: number) => sweep((u + 0.8) / 2.3),
  glide: (u: number) => sweep((u + 0.42) / 1.25),
  snap: (u: number) => (u >= 0 ? rest(u, 0.19, 0.76) : 0.18 * fraction((0.42 + u) / 0.42) ** 3),
  come: (u: number) => rest(u, 0.14),
  go: (u: number) => fraction(u / 0.26) ** 2.4,
  pop: (u: number) => (u <= 0 ? 0 : style().firm ? rest(u, 0.11) : 1 - Math.cos(11 * u) * Math.exp(-9 * u)),
};

export function run(start: number, count: number, first = 0.5, last = first): number[] {
  const result = [Number(start) || 0];
  if (!Number.isFinite(first)) first = 0.5;
  if (!Number.isFinite(last)) last = first;
  const ratio = count > 2 && first > 0 ? last / first : 1;
  let at = result[0] ?? 0;
  for (let i = 1; i < count && i < 200; i++) {
    const interval = first * Math.pow(ratio, (i - 1) / Math.max(1, count - 2));
    at += interval > 1 / 3 ? interval : 1 / 3;
    result.push(at);
  }
  return result;
}

export interface View extends Point {
  z: number;
}
export interface Frame extends View {
  t: number;
  move: Motion;
  distance: number;
}

/** Keep objects at a constant rate on screen even on a large change in zoom. */
export function between(a: View, b: View, u: number): View {
  const z = a.z * (b.z / a.z) ** u;
  const p = Math.abs(Math.log(b.z / a.z)) <= 0.02 ? u : (b.z * (z - a.z)) / ((b.z - a.z) * z);
  return { x: mix(a.x, b.x, p), y: mix(a.y, b.y, p), z };
}

export function camera(keys: Frame[], time: number): View {
  let current: View = keys[0] ?? { x: 0, y: 0, z: 1 };
  for (let i = 1; i < keys.length; i++) {
    const next = keys[i];
    if (!next) continue;
    const amount = (E[next.move] ?? E.glide)(time - next.t);
    if (amount === 1) current = next;
    else if (amount > 0) current = between(current, next, amount);
  }
  return current;
}
