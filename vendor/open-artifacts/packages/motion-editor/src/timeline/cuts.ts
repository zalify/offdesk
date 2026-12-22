/** Where the film cuts from scene to scene, as played: the scenes' starts, for the play row's cut buttons. Pure. */

/** While the film plays, Previous cut skips a cut passed less than this long ago, so a second press goes back further. */
export const CUT_GRACE_S = 0.4;

export function cutTimes(starts: readonly number[]): number[] {
  return [...new Set(starts.map((t) => Math.round(t * 1e6) / 1e6))].filter((t) => t >= 0).sort((a, b) => a - b);
}

const halfFrame = (fps: number): number => 0.5 / (Number.isFinite(fps) && fps > 0 ? fps : 60);

/** The cut before `t`: the start of the scene it is in, or the one before when it is at (or, playing, just past) a start; `0` from the first scene; `null` at the very start. */
export function cutBefore(cuts: readonly number[], t: number, fps: number, playing = false): number | null {
  const half = halfFrame(fps);
  const from = t - (playing ? Math.max(CUT_GRACE_S, half) : half);
  for (let index = cuts.length - 1; index >= 0; index--) {
    const cut = cuts[index] ?? 0;
    if (cut < from) return cut;
  }
  return t > half ? 0 : null;
}

/** The next scene's start after `t`, or `null` in the last scene. */
export function cutAfter(cuts: readonly number[], t: number, fps: number): number | null {
  const half = halfFrame(fps);
  return cuts.find((cut) => cut > t + half) ?? null;
}
