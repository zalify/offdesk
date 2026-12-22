/**
 * A pen line drawn with a mouse or a finger swells with how it moves: slow
 * strokes come out wide, fast ones narrow, downward ones a little wider. It
 * grows out of a thin start and ends on a thin tip. The widths are factors
 * of the pen's width, one per point (core `stroke-widths.ts`).
 */

/** How the swell behaves. `speed`: screen pixels per ms that count as fast; `taper`: how many widths the start grows over and the end thins over. */
export const SWELL = { tip: 0.3, slow: 1.25, fast: 0.8, down: 0.35, speed: 2.5, taper: 2.2 } as const;

/** Most points the end's thinning reaches back over. */
const TAIL_POINTS = 64;

/** A swelling line being drawn. */
export interface Swell {
  /** The pen's width, board pixels. */
  width: number;
  /** The last sample: screen position (pixels) and time (ms). */
  last: { x: number; y: number; t: number };
  /** How far the line has gone, board pixels. */
  gone: number;
  /** The width factor now. */
  share: number;
}

/** A swell starting at a screen point and time. */
export function startSwell(x: number, y: number, t: number, width: number): Swell {
  return { width, last: { x, y, t }, gone: 0, share: SWELL.tip };
}

/** Moves the swell to the next sample (screen pixels, ms; `zoom` turns screen distance into board distance) and gives the width factor there. */
export function swellTo(swell: Swell, x: number, y: number, t: number, zoom: number): number {
  const distance = Math.hypot(x - swell.last.x, y - swell.last.y);
  const elapsed = Math.max(1, t - swell.last.t);
  const downward = (y - swell.last.y) / distance || 0;
  swell.last = { x, y, t };
  swell.gone += distance / zoom;
  const pace = SWELL.slow - (SWELL.slow - SWELL.fast) * Math.min(1, distance / elapsed / SWELL.speed);
  const grown = Math.min(1, SWELL.tip + swell.gone / (swell.width * SWELL.taper));
  const target = pace * (1 + SWELL.down * downward) * grown;
  const keep = 0.85 ** Math.max(elapsed / 8, distance / 6);
  swell.share = keep * swell.share + (1 - keep) * target;
  return swell.share;
}

/** Holds the swell at the plain width (a tail straightened with Shift). */
export function steadySwell(swell: Swell): void {
  swell.share = 1;
  swell.gone = Math.max(swell.gone, swell.width * SWELL.taper);
}

/**
 * The factors with the line's end thinned to the tip: over the last
 * `min(width * taper, gone / 3)` of its length (board pixels), at most
 * {@link TAIL_POINTS} points.
 */
export function taperedEnd(factors: readonly number[], points: readonly number[], swell: Pick<Swell, 'width' | 'gone'>): number[] {
  const out = [...factors];
  const reach = Math.min(swell.width * SWELL.taper, swell.gone / 3);
  const x = (index: number): number => points[index * 2] ?? 0;
  const y = (index: number): number => points[index * 2 + 1] ?? 0;
  const last = Math.max(1, out.length - TAIL_POINTS);
  let along = 0;
  for (let at = out.length - 1; at >= last && along < reach; at -= 1) {
    const share = along / reach;
    out[at] = (out[at] ?? 1) * (SWELL.tip * (1 - share) + share);
    along += Math.hypot(x(at) - x(at - 1), y(at) - y(at - 1));
  }
  return out;
}
