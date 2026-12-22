/**
 * A browser can take a canvas's drawing surface away (the GPU was reset, memory ran short). Frames drawn on a lost
 * canvas come out blank, so the export stops, waits for the surface to come back, and starts the frames over once.
 */

import { CanvasLostError, exportAbortError, isAborted } from './errors.ts';

/** How long a lost canvas is given to come back before the frames start over. */
export const CANVAS_RESTORE_MS = 6000;

/** Says whether the canvas `context` draws on was lost: a `contextlost` event came, or the context says so. */
export function watchCanvasLoss(canvas: EventTarget, context: { isContextLost?: () => boolean }): () => boolean {
  let lost = false;
  canvas.addEventListener('contextlost', () => (lost = true), { once: true });
  return () => {
    if (!lost && context.isContextLost?.() === true) lost = true;
    return lost;
  };
}

/** A phone's browser, where a page in the background is not worked on. */
export const onPhone = (agent: string = typeof navigator === 'undefined' ? '' : navigator.userAgent): boolean => /\b(Android|iPhone|iPad|iPod)\b|Mobile/.test(agent);

/** An iPhone or iPad, whose every browser is WebKit (an iPad may say Macintosh, but has touch points). */
export const onWebKitPhone = (agent: string = typeof navigator === 'undefined' ? '' : navigator.userAgent, touchPoints: number = typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints): boolean =>
  /\b(iPhone|iPad|iPod)\b/.test(agent) || (/Macintosh/.test(agent) && touchPoints > 1);

/** Throws a {@link CanvasLostError} when the canvas was lost, unless the export was cancelled. */
export function stopIfLost(lost: (() => boolean) | undefined, signal: AbortSignal | undefined): void {
  if (lost?.() === true && !isAborted(signal)) throw new CanvasLostError();
}

/**
 * Runs `make`, and once more when it failed on a lost canvas: `restart` is told first, then the surface is given
 * half of {@link CANVAS_RESTORE_MS} to come back. A loss while the page is hidden ends the export unless `evenHidden`.
 */
export async function againAfterCanvasLoss<Result>(
  make: () => Promise<Result>,
  restart: () => void,
  options: { signal?: AbortSignal; evenHidden?: boolean; page?: Document; restoreMs?: number } = {},
): Promise<Result> {
  try {
    return await make();
  } catch (error) {
    const page = options.page ?? (typeof document === 'undefined' ? undefined : document);
    if (!(error instanceof CanvasLostError) || (page?.hidden === true && options.evenHidden !== true)) throw error;
  }
  restart();
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, (options.restoreMs ?? CANVAS_RESTORE_MS) / 2);
    options.signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
  if (isAborted(options.signal)) throw exportAbortError();
  return make();
}
