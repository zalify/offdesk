import { playSeconds } from '@openartifactsai/motion-core';
import type { PlaySeconds } from '@openartifactsai/motion-core';
import { FrameRenderError, FrameStallError, isAborted } from './errors.ts';
import { FRAMES_AHEAD } from './frames.ts';
import { GIF_EXTRA_PROBE_FRACTIONS, GIF_PROBE_FRACTIONS } from './gif/estimator.ts';
import type { GifEstimator, GifMeasure } from './gif/estimator.ts';
import type { GifPlan, GifPreset } from './plan.ts';
import type { ExportDimensions, ExportFrame } from './types.ts';

/** Where in the film a video or MOV estimate times its frames. */
export const VIDEO_PROBE_FRACTIONS: readonly number[] = [0.1, 0.5, 0.85];
/**
 * Frames a video or MOV estimate draws in a row at each of those moments, one frame of the export apart. The first
 * one takes the stage there (the scene set up, its pictures decoded, a raster frame made), which an export does once
 * a scene and not once a frame, so only the ones after it are timed. Timed alone, those first frames made a 7-minute
 * film's estimate six times as long as its export.
 */
export const VIDEO_PROBE_RUN = 9;
/** Once the frames timed at one moment have taken this long, no more are asked for there. */
export const PROBE_RUN_MS = 1000;
/** Milliseconds of rendering the sound takes per second of film. */
export const AUDIO_RENDER_MS_PER_SECOND = 250;

/** The frames drawn in a row from each moment probed. */
export interface ProbeRun {
  /** How many, the first one untimed. */
  length: number;
  /** Seconds from one to the next: a frame of the export. */
  step: number;
  /** The film's end: no frame is asked for past it. */
  end: number;
  /** Once the frames timed at one moment have taken this long, no more are asked for there. */
  budgetMs?: number;
}

/** The run a video or MOV estimate draws at each moment, at the export's frame rate. */
export const videoProbeRun = (fps: number, duration: number, frames: number): ProbeRun => ({
  length: Math.max(2, Math.min(VIDEO_PROBE_RUN, frames)),
  step: 1 / fps,
  end: duration,
  budgetMs: PROBE_RUN_MS,
});

/** The moments of a run of frames from `start`. */
export const runTimes = (start: number, run: ProbeRun): PlaySeconds[] =>
  Array.from({ length: run.length }, (_, index) => playSeconds(Math.min(run.end, start + index * run.step)));

/** Resolves with the promise's value, or null once the signal aborts. */
async function unlessAborted<T>(signal: AbortSignal | undefined, promise: Promise<T>): Promise<T | null> {
  if (signal === undefined) return promise;
  let stop: () => void = () => undefined;
  const aborted = new Promise<null>((resolve) => {
    stop = () => resolve(null);
  });
  signal.addEventListener('abort', stop, { once: true });
  if (signal.aborted) stop();
  try {
    return await Promise.race([promise, aborted]);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

const closeLater = (pending: Promise<ImageBitmap>): void => {
  pending.then(
    (late) => late.close(),
    () => undefined,
  );
};

/**
 * Draws a run of frames from each moment the way an export draws them (in order, the next ones asked for while one
 * is handed on) and hands each good one to `use` (`run`: which moment, `index`: which frame of its run). The average
 * milliseconds a frame after the first of its run took, without the time `use` took; the first frames' own average
 * when no other came. A held frame counts as a frame, as it does in an export; when every frame was held, the first
 * one's error is thrown.
 */
export async function probeRuns(
  frame: ExportFrame,
  starts: readonly number[],
  run: ProbeRun,
  size: ExportDimensions,
  signal: AbortSignal | undefined,
  use?: (bitmap: ImageBitmap, run: number, index: number) => void,
  now: () => number = () => performance.now(),
): Promise<number> {
  let good = 0;
  let firstHeld: FrameRenderError | null = null;
  let timedMs = 0;
  let timed = 0;
  let firstMs = 0;
  let firsts = 0;
  const settle = (pending: Promise<ImageBitmap>): Promise<ImageBitmap | null> =>
    pending.catch((error: unknown) => {
      if (!(error instanceof FrameRenderError) || !error.hold) throw error;
      firstHeld ??= error;
      return null;
    });
  for (const [which, start] of starts.entries()) {
    if (isAborted(signal)) break;
    const times = runTimes(start, run);
    const asked: Promise<ImageBitmap>[] = [];
    const ask = (upTo: number): void => {
      for (const t of times.slice(asked.length, upTo)) {
        const pending = frame(t, size.width, size.height);
        pending.catch(() => undefined);
        asked.push(pending);
      }
    };
    const askedAt = now();
    // When the run's first frame came, and how long `use` has taken since.
    let from = askedAt;
    let used = 0;
    let runMs = 0;
    let runFrames = 0;
    let taken = 0;
    try {
      ask(FRAMES_AHEAD);
      for (let index = 0; index < asked.length; index++) {
        const bitmap = await unlessAborted(signal, settle(asked[index]));
        if (isAborted(signal)) break;
        taken++;
        const at = now();
        if (index === 0) {
          from = at;
          firstMs += at - askedAt;
          firsts++;
        } else {
          runMs = at - from - used;
          runFrames = index;
        }
        if (index === 0 || run.budgetMs === undefined || runMs < run.budgetMs) ask(index + 1 + FRAMES_AHEAD);
        if (bitmap === null) continue;
        good++;
        const before = now();
        try {
          use?.(bitmap, which, index);
        } finally {
          bitmap.close();
          used += now() - before;
        }
      }
    } finally {
      for (const pending of asked.slice(taken)) closeLater(pending);
    }
    timedMs += runMs;
    timed += runFrames;
  }
  if (good === 0 && firstHeld !== null) throw firstHeld;
  return timed > 0 ? timedMs / timed : firstMs / Math.max(1, firsts);
}

/**
 * Seconds a video takes to make: its frames or its sound, whichever takes longer, as they are made together,
 * and a second to finish.
 */
export function videoSeconds(frames: number, msPerFrame: number, duration: number, withAudio: boolean): number {
  return Math.round((Math.max(frames * msPerFrame, withAudio ? duration * AUDIO_RENDER_MS_PER_SECOND : 0) + 1000) / 1000);
}

/** Seconds a GIF takes to make: drawing and encoding each frame, and a second to finish. */
export function gifSeconds(frames: number, frameMs: number, encodeMs: number): number {
  return Math.round((frames * (frameMs + encodeMs)) / 1000 + 1);
}

/**
 * Probes the GIF's frames in pairs, and more of them while the film rests and the preset's extra time lasts; the
 * estimator's measure and the milliseconds a frame took to draw.
 */
export async function probeGif(
  frame: ExportFrame,
  plan: GifPlan,
  preset: Pick<GifPreset, 'estimateExtraMs'>,
  duration: number,
  estimator: GifEstimator,
  signal: AbortSignal | undefined,
): Promise<{ measure: GifMeasure; frameMs: number } | null> {
  const pairs: ProbeRun = { length: 2, step: 1 / plan.fps, end: duration };
  const probe = (fractions: readonly number[]): Promise<number> =>
    probeRuns(
      frame,
      fractions.map((fraction) => duration * fraction),
      pairs,
      plan,
      signal,
      (bitmap, run, index) => estimator.add(bitmap, fractions[run] ?? 0, index === 0 ? 0 : 1),
    );
  const frameMs = await probe(GIF_PROBE_FRACTIONS);
  if (estimator.rests()) {
    const startedAt = performance.now();
    for (const fraction of GIF_EXTRA_PROBE_FRACTIONS) {
      if (isAborted(signal) || performance.now() - startedAt >= preset.estimateExtraMs) break;
      try {
        await probe([fraction]);
      } catch (error) {
        if (error instanceof FrameStallError) break;
        if (!(error instanceof FrameRenderError && error.hold)) throw error;
      }
    }
  }
  if (isAborted(signal)) return null;
  const measure = await estimator.measure(signal);
  return measure === null ? null : { measure, frameMs };
}
