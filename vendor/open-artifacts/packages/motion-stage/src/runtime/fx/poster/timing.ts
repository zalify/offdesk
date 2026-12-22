/** How a poster's sheets move in time: eases, keyed values and beat counts. Pure. */

export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

/** How far `t` is from `a` to `b`, held between 0 and 1. */
export const along = (t: number, a: number, b: number): number => clamp01((t - a) / (b - a));

export const quartOut = (x: number): number => 1 - Math.pow(1 - x, 4);
export const quartIn = (x: number): number => Math.pow(x, 4);
export const quartInOut = (x: number): number => (x < 0.5 ? 8 * Math.pow(x, 4) : 1 - Math.pow(2 - 2 * x, 4) / 2);
/** Out past the end and back: a stamp that lands. */
export const overshoot = (x: number): number => {
  const d = x - 1;
  return 1 + 2.6 * d ** 3 + 1.6 * d ** 2;
};

export type Keys = readonly (readonly [number, number])[];

/** A value at `t` from `[second, value]` keys, eased between them and held before the first and after the last. */
export function keyed(t: number, keys: unknown, ease: (x: number) => number = quartInOut): unknown {
  if (!Array.isArray(keys)) return keys;
  const at = (i: number): [number, number] => {
    const k: unknown = keys[i];
    return Array.isArray(k) ? [Number(k[0]), Number(k[1])] : [0, 0];
  };
  if (keys.length === 0) return 0;
  const [t0, v0] = at(0);
  if (t <= t0) return v0;
  for (let i = 1; i < keys.length; i++) {
    const [t1, v1] = at(i);
    if (t >= t1) continue;
    const [ta, va] = at(i - 1);
    return va + (v1 - va) * ease((t - ta) / (t1 - ta));
  }
  return at(keys.length - 1)[1];
}

/** 0 until `at`, then a landing that overshoots and settles over `d` seconds. */
export const popAt = (t: number, at: number, d = 0.3): number => (t < at ? 0 : overshoot(along(t, at, at + d)));

/** Counts up one every `every` beats, moving to each count in the last `d` seconds before it. */
export function beatCount(t: number, beat: number, every = 1, d = 0.45): number {
  const n = t / beat / every;
  const whole = Math.floor(n);
  return whole + quartInOut(along(n - whole, 1 - d / every, 1));
}
