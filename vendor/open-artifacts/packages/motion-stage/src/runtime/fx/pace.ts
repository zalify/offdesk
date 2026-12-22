/** How finely the backdrops are painted while the film plays: a share of the shown size, smaller when painting is slow. */
export const PACE_STEPS = [1, 0.75, 0.5, 0.35] as const;
/** A live paint slower than this, on average, makes the next ones smaller. */
export const SLOW_MS = 45;
/** How many paints in a row are weighed before a change. */
export const WEIGHED = 12;

export interface PaceState {
  step: number;
  /** Shaders show the picture they last drew while the film plays: painting them is too slow here. */
  hold: boolean;
  spent: number[];
}

export const newPace = (soft: boolean): PaceState => ({ step: 0, hold: soft, spent: [] });

/** The scale of a live paint: the shown size (in device pixels, in eighths, never above the film's own), times the pace's share. */
export function liveScale(fit: number, ratio: number, pace: PaceState): number {
  const shown = Math.min(1, Math.ceil(Math.max(0.01, fit * Math.max(1, ratio)) * 8) / 8);
  return shown * (PACE_STEPS[pace.step] ?? 1);
}

/** Notes how long a paint took while playing; once enough are weighed and they are slow, paints get smaller, and at the smallest shaders hold. */
export function notePaint(pace: PaceState, ms: number): void {
  pace.spent.push(ms);
  if (pace.spent.length < WEIGHED) return;
  const average = pace.spent.reduce((sum, each) => sum + each, 0) / pace.spent.length;
  pace.spent = [];
  if (average <= SLOW_MS) return;
  if (pace.step < PACE_STEPS.length - 1) pace.step++;
  else pace.hold = true;
}
