/** Small numbers and words the sections share: easing on the beat, reading time, picks that change from chapter to chapter. */

export const clamp01 = (x: number): number => (x > 1 ? 1 : x > 0 ? x : 0);
/** Where `t` is between `a` and `b`, from 0 to 1. */
export const within = (t: number, a: number, b: number): number => (b <= a ? (t >= b ? 1 : 0) : clamp01((t - a) / (b - a)));
export const mix = (a: number, b: number, k: number): number => a + (b - a) * k;
/** Fast out, slow in. */
export const easeOut = (x: number): number => 1 - (1 - clamp01(x)) ** 3;
export const easeInOut = (x: number): number => {
  const k = clamp01(x);
  return k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;
};
/** Out past the mark and back: a landing. */
export const overshoot = (x: number): number => {
  const k = clamp01(x);
  const back = 1.7;
  return 1 + (back + 1) * (k - 1) ** 3 + back * (k - 1) ** 2;
};
export const px = (v: number): string => `${v.toFixed(1)}px`;

/** A value as a list: nothing is empty, one thing is a list of one. */
const isList = <T>(v: T | readonly T[]): v is readonly T[] => Array.isArray(v);
export function listOf<T>(v: T | readonly T[] | null | undefined): T[] {
  if (v === null || v === undefined) return [];
  return isList(v) ? [...v] : [v];
}

/** The words of `text` as a person reads them, markup and entities taken out. */
export function plainText(text: string): string {
  let s = String(text);
  if (/[<&]/.test(s)) {
    const holder = document.createElement('template');
    holder.innerHTML = s;
    for (const svg of holder.content.querySelectorAll('svg')) svg.replaceWith(' ');
    s = holder.content.textContent ?? '';
  }
  return s.replace(/\s+/g, ' ').trim();
}

/** How many words `text` has; Chinese, Japanese and Korean count two characters as a word. */
export function wordCount(text: string): number {
  const s = String(text);
  const wide = (s.match(/[぀-ヿ㐀-鿿가-힯]/g) ?? []).length;
  const rest = s.replace(/[぀-ヿ㐀-鿿가-힯]/g, ' ').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  return rest + Math.ceil(wide / 2);
}

/** Seconds a line needs on screen to be read: one, and a third of one for each word. */
export const readingSeconds = (text: string): number => 1 + 0.3 * wordCount(text);

/** A number that stays the same for the same words. */
const HASH_START = 0x811c9dc5;
const HASH_STEP = 0x01000193;
export function hashOf(text: string): number {
  let hash = HASH_START;
  for (let at = 0; at < text.length; at++) {
    hash ^= text.charCodeAt(at);
    hash = Math.imul(hash, HASH_STEP) >>> 0;
  }
  return hash;
}

/** One of `from`: the one asked for if it is among them, else one picked by `seed` that differs from `before`. */
export function pickOne<T>(from: readonly T[], asked: T | undefined, seed: number, before: T | undefined): T {
  if (asked !== undefined && from.includes(asked)) return asked;
  const nth = (k: number): T => {
    const v = from[k % from.length];
    if (v === undefined) throw new RangeError('pickOne needs at least one choice');
    return v;
  };
  const first = nth(seed);
  return first !== before || from.length < 2 ? first : nth(seed + 1);
}

/** A plain object of options, as opposed to a string, a number or nothing. */
export const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object';

/** `v` is one of `list`, typed as such. */
export const isOneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && list.some((x) => x === v);

/** The chapter's beats: how many it has, given its length in seconds or bars. */
export function beatsOf(dur: number | null, bars: number | null, beat: number, from = 0): number {
  if (bars !== null) return Math.min(8, bars) * 4;
  if (dur !== null) return Math.floor((dur - from) / beat + 0.05);
  return 8;
}
