import { playSeconds } from '@openartifactsai/motion-core';
import { FrameRenderError, exportAbortError, isAborted } from './errors.ts';
import type { ExportFrame, ExportProgress, FramePlan, HeldFrames } from './types.ts';
import { STALLS_IN_VIEW, retryBackgroundFrame, watchDocumentHidden } from './visibility.ts';
import { words } from './words.ts';

/** A held frame that took longer than this, and much longer than good ones, counts toward giving up. */
export const HELD_FRAME_SLOW_MS = 250;
export const MAX_COUNTED_FRAME_WAIT_MS = 15_000;
/** Slow failures add up to this much waiting at most before the export stops. */
export const MAX_HELD_FRAME_WAIT_MS = 20_000;

/** How long good frames took and how long slow failures kept the export waiting. */
export interface FrameTiming {
  waitMs: number;
  goodMs: number;
  good: number;
}

export const newFrameTiming = (): FrameTiming => ({ waitMs: 0, goodMs: 0, good: 0 });

/**
 * The frame, or null for a held one (counted in `held`). Throws what cannot be held, and gives up once failing
 * frames have kept the export waiting too long.
 */
export async function awaitExportFrame(frame: Promise<ImageBitmap>, held: HeldFrames, timing: FrameTiming, started: { at: number }): Promise<ImageBitmap | null> {
  try {
    const bitmap = await frame;
    timing.goodMs += Math.min(performance.now() - started.at, MAX_COUNTED_FRAME_WAIT_MS);
    timing.good++;
    return bitmap;
  } catch (error) {
    if (!(error instanceof FrameRenderError) || !error.hold) throw error;
    held.count++;
    const first = (held.first ??= { t: error.t, message: error.message });
    held.last = error.t;
    const waited = performance.now() - started.at;
    if (waited > HELD_FRAME_SLOW_MS && (timing.good === 0 || waited > (3 * timing.goodMs) / timing.good))
      timing.waitMs += Math.min(waited, MAX_COUNTED_FRAME_WAIT_MS);
    if (timing.waitMs > MAX_HELD_FRAME_WAIT_MS) throw new FrameRenderError(words.slowFailures(held.count, error.t, first.message), error.t, false);
    return null;
  }
}

export interface RenderFramesOptions {
  plan: FramePlan;
  frame: ExportFrame;
  /** Frames are drawn this many times the plan's size (2 to supersample). */
  scale: number;
  /** With `scale` over 1: a frame slow to draw while the page stays in view sends the frames after it to 1× for a while. */
  slowFrames?: boolean;
  signal?: AbortSignal;
  page?: Document;
  stalls?: number;
  onProgress?: (progress: ExportProgress) => void;
  /** Draws frame `index`; null when it was held. */
  draw(bitmap: ImageBitmap | null, index: number): void;
  /** Hands frame `index` on (to the encoder); the next frame is drawn meanwhile. */
  commit(index: number): void | Promise<void>;
  /** Work done while the frames are drawn (the film's sound): if it fails, the frames stop with its error. */
  alongside?: Promise<unknown>;
}

/** How far work done alongside the frames has come, from 0 to 1, and each new fraction as it comes. */
export interface Headway {
  now(): number;
  /** Calls `listener` with each new fraction; the function it returns stops that. */
  watch(listener: (fraction: number) => void): () => void;
}

/** A {@link Headway} told by its work as it goes. */
export function createHeadway(): Headway & { tell(fraction: number): void } {
  let fraction = 0;
  const listeners = new Set<(fraction: number) => void>();
  return {
    now: () => fraction,
    watch(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    tell(next) {
      fraction = Math.min(1, Math.max(0, next));
      for (const listener of listeners) listener(fraction);
    },
  };
}

/**
 * What was made alongside the frames (`alongside`), once they are drawn: while it is still on its way, progress says
 * the sound is being rendered (how far it has come when `headway` tells it, else all of it), and cancelling stops the
 * wait.
 */
export function afterFrames<T>(
  made: Promise<T>,
  total: number,
  onProgress?: (progress: ExportProgress) => void,
  signal?: AbortSignal,
  headway?: Headway,
): () => Promise<T> {
  let ready = false;
  made.then(
    () => {
      ready = true;
    },
    () => undefined,
  );
  return () => {
    let unwatch: (() => void) | undefined;
    if (!ready && onProgress !== undefined) {
      let said = -1;
      const say = (fraction: number): void => {
        const done = headway === undefined ? total : Math.min(total, Math.round(fraction * total));
        if (done === said) return;
        said = done;
        onProgress({ done, total, phase: 'audio' });
      };
      say(headway?.now() ?? 1);
      unwatch = headway?.watch(say);
    }
    return new Promise<T>((resolve, reject) => {
      const settled = (): void => {
        unwatch?.();
        signal?.removeEventListener('abort', stop);
      };
      const stop = (): void => {
        settled();
        reject(exportAbortError());
      };
      if (isAborted(signal)) return stop();
      signal?.addEventListener('abort', stop, { once: true });
      made.then(
        (value) => {
          settled();
          resolve(value);
        },
        (error: unknown) => {
          settled();
          reject(error);
        },
      );
    });
  };
}

/**
 * Frame requests in flight at once. A frame is the stage's pull and then the raster frame's drawing, in two
 * processes: asking for the next one before this one has come lets one frame's drawing overlap the next one's pull.
 * Measured on two 1080p films: 183 frames a second became 221, and 243 became 285.
 */
export const FRAMES_AHEAD = 2;

/** A frame asked for. `clock`: when the export began waiting for it, moved on when it is asked again. */
interface Asked {
  bitmap: Promise<ImageBitmap>;
  clock: { at: number };
}

const closeLater = (pending: Promise<ImageBitmap>): void => {
  pending.then(
    (bitmap) => bitmap.close(),
    () => undefined,
  );
};

/** A supersampled frame this slow, drawn in view, sends the next frames to 1×. */
export const SLOW_FRAME_MS = 10_000;
/** Frames at 1× this quick count down to supersampling again. */
export const QUICK_FRAME_MS = 1000;
/** How many quick frames at 1× come before supersampling again the first time; the count doubles with each slow frame. */
export const PLAIN_FRAMES_AFTER_SLOW = 30;

/**
 * The size each frame is drawn at: supersampled, until a frame is slow to draw; then plain for a run of quick frames
 * (twice as long each time), and supersampled again.
 */
export function frameSizes(scale: number, watch: boolean): { scale(): number; took(ms: number, hidden: boolean): boolean } {
  let run = PLAIN_FRAMES_AFTER_SLOW / 2;
  let plain = 0;
  return {
    scale: () => (plain > 0 ? 1 : scale),
    took(ms, hidden) {
      if (plain > 0) {
        plain = ms < QUICK_FRAME_MS ? plain - 1 : run;
        return false;
      }
      if (!watch || scale <= 1 || hidden || ms < SLOW_FRAME_MS) return false;
      run *= 2;
      plain = run;
      return true;
    },
  };
}

/** Draws every frame of the plan in order, asking for the ones after it while one is drawn and handed on. */
export async function renderExportFrames(options: RenderFramesOptions): Promise<HeldFrames> {
  const { plan, signal, onProgress } = options;
  const page = options.page ?? document;
  const controller = new AbortController();
  const held: HeldFrames = { count: 0, total: plan.frames };
  const sizes = frameSizes(options.scale, options.slowFrames === true);
  const frame = retryBackgroundFrame(
    (clock: { at: number }, t: number) => {
      clock.at = performance.now();
      const scale = sizes.scale();
      const hidden = watchDocumentHidden(page);
      return options.frame(playSeconds(t), plan.width * scale, plan.height * scale).finally(() => {
        hidden.stop();
        if (sizes.took(performance.now() - clock.at, hidden.seen())) console.info('video export: a frame was slow to draw; the frames after it are drawn at 1× until they are quick again');
      });
    },
    controller.signal,
    page,
    {
      stalls: options.stalls ?? STALLS_IN_VIEW,
      onAgain: (good) => {
        const again = (held.again ??= { good: 0, failed: 0 });
        if (good) again.good++;
        else again.failed++;
      },
    },
  );
  let rejectAbort: (reason: DOMException) => void = () => undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    rejectAbort = reject;
  });
  aborted.catch(() => undefined);
  const failed = new Promise<never>((_resolve, reject) => {
    options.alongside?.catch(reject);
  });
  failed.catch(() => undefined);
  const abort = (): void => {
    controller.abort();
    rejectAbort(exportAbortError());
  };
  signal?.addEventListener('abort', abort, { once: true });
  const timing = newFrameTiming();
  // In index order: the first is the frame drawn next.
  const asked: Asked[] = [];
  let nextIndex = 0;
  const askAhead = (upTo: number): void => {
    for (; nextIndex < plan.frames && nextIndex < upTo; nextIndex++) {
      const clock = { at: performance.now() };
      const bitmap = frame(clock, nextIndex / plan.fps);
      bitmap.catch(() => undefined);
      asked.push({ bitmap, clock });
    }
  };
  try {
    askAhead(FRAMES_AHEAD);
    for (let index = 0; index < plan.frames; index++) {
      if (isAborted(signal)) throw exportAbortError();
      const current = asked[0];
      if (current === undefined) throw new Error('frame ' + index + ' was not asked for');
      const bitmap = await Promise.race([awaitExportFrame(current.bitmap, held, timing, current.clock), aborted, failed]);
      asked.shift();
      // The export waits for the next frame from now on, not from when it was asked behind this one.
      const next = asked[0];
      if (next !== undefined) next.clock.at = Math.max(next.clock.at, performance.now());
      if (isAborted(signal)) {
        bitmap?.close();
        throw exportAbortError();
      }
      askAhead(index + 1 + FRAMES_AHEAD);
      try {
        options.draw(bitmap, index);
      } finally {
        bitmap?.close();
      }
      await options.commit(index);
      if (isAborted(signal)) throw exportAbortError();
      onProgress?.({ done: index + 1, total: plan.frames, phase: 'frames' });
    }
    if (isAborted(signal)) throw exportAbortError();
    if (held.count === plan.frames) throw new FrameRenderError(words.noFrame(held.first?.message ?? ''), held.first?.t ?? playSeconds(0), false);
    return held;
  } catch (error) {
    for (const pending of asked) closeLater(pending.bitmap);
    throw error;
  } finally {
    controller.abort();
    signal?.removeEventListener('abort', abort);
  }
}
