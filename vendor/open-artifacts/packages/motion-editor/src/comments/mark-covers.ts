/**
 * Where the comment marks sit on the ruler, so what lies under them (the ruler's times, the playhead's time) can step
 * aside. A mark covers a pin's width from its start; the open comment's mark and marks at the playhead don't count.
 */

/** A mark at a share of the film (`from`, and `to` for a stretch). */
export interface CoveringMark {
  id: string;
  from: number;
  to: number | null;
}

/** A pin's width on the ruler, in px; a pin stands at least this far past the one before less the overlap. */
export const RULER_PIN_PX = 10;
const PIN_OVERLAP_PX = 6;
/** A moment mark this close to the playhead (seconds) is not counted as covering. */
export const AT_PLAYHEAD_SECONDS = 0.5;
/** Kept between what steps aside and a pin, in px. */
const STEP_ASIDE_PX = 2;

/** The spans (px from, px to) the marks cover on a ruler `width` px wide for a film of `total` seconds. */
export function markCovers(
  marks: readonly CoveringMark[],
  width: number,
  total: number,
  { active, time }: { active: string | null; time: number },
): [number, number][] {
  if (!(width > 0) || !(total > 0)) return [];
  let last = -Infinity;
  return [...marks]
    .filter((mark) => mark.id !== active && (mark.to !== null || Math.abs(mark.from * total - time) > AT_PLAYHEAD_SECONDS))
    .map((mark) => mark.from * width - RULER_PIN_PX / 2)
    .sort((a, b) => a - b)
    .map((x): [number, number] => {
      last = Math.max(x, last + RULER_PIN_PX - PIN_OVERLAP_PX);
      return [last, last + RULER_PIN_PX];
    });
}

/** Whether a box centred at `x`, `half` px each side, meets a covered span. */
export const meetsCovers = (covers: readonly (readonly [number, number])[], x: number, half: number): boolean =>
  covers.some(([from, to]) => x + half > from - STEP_ASIDE_PX && x - half < to + STEP_ASIDE_PX);

/** The stretches of `[lo, hi]` no span covers. */
export function freeSpans(covers: readonly (readonly [number, number])[], lo: number, hi: number): [number, number][] {
  const free: [number, number][] = [];
  let at = lo;
  for (const [from, to] of [...covers].sort((a, b) => a[0] - b[0])) {
    if (from - STEP_ASIDE_PX > at) free.push([at, Math.min(hi, from - STEP_ASIDE_PX)]);
    at = Math.max(at, to + STEP_ASIDE_PX);
  }
  if (hi > at) free.push([at, hi]);
  return free.filter(([from, to]) => to > from);
}

/**
 * Where a box `half` px each side centred at `x` goes: where it is when nothing covers it there, else the nearest place
 * in a free stretch wide enough for it, else where it is.
 */
export function placeClear(covers: readonly (readonly [number, number])[], x: number, half: number, lo: number, hi: number): number {
  if (!meetsCovers(covers, x, half)) return x;
  let best: number | null = null;
  for (const [from, to] of freeSpans(covers, lo, hi)) {
    if (to - from < 2 * half) continue;
    const at = Math.min(to - half, Math.max(from + half, x));
    if (best === null || Math.abs(at - x) < Math.abs(best - x)) best = at;
  }
  return best ?? x;
}
