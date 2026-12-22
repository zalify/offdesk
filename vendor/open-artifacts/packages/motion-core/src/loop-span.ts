/** A stretch of the film the Loop button plays over and over, in seconds as played. */
export interface LoopSpan {
  from: number;
  to: number;
}

/** A stretch shorter than this isn't looped: Loop loops the whole film instead. */
export const MIN_LOOP_SECONDS = 1;

/** How far past either end the playhead may be (a late frame, a rounding) before the loop counts as left. */
export const LOOP_SPAN_SLOP = 0.25;

/** Whether the playhead at `time` has left the looped stretch (a seek elsewhere ends the loop). */
export function leftLoopSpan(time: number, span: LoopSpan): boolean {
  return time < span.from - LOOP_SPAN_SLOP || span.to + LOOP_SPAN_SLOP < time;
}

/** Whether a stretch is long enough to loop, to the millisecond. */
export function longEnoughToLoop(span: LoopSpan): boolean {
  const ms = Math.round((span.to - span.from) * 1000);
  return ms >= MIN_LOOP_SECONDS * 1000;
}

/** Where playing goes once the sound has reached `heard`: on, back to `to`, or stopped at the end. */
export type LoopStep = { kind: 'on' } | { kind: 'back'; to: number } | { kind: 'end' };

export function loopStep(heard: number, duration: number, loop: boolean, span: LoopSpan | null): LoopStep {
  if (span !== null && heard >= span.to) return { kind: 'back', to: span.from };
  if (heard < duration) return { kind: 'on' };
  return loop && duration > 0 ? { kind: 'back', to: 0 } : { kind: 'end' };
}
