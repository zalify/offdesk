/**
 * Sandboxed code-frame runner for live canvas rendering and offline still capture
 * (`drawForFile` used by thumbnails, print, PDF, PPTX, HTML, and reduced motion).
 */

import { narrationTimes, type SceneArrival } from './arrival.ts';
import { analyzeFlashSamples, meanLuminance, type FlashSample } from './flash-analysis.ts';
import { buildSceneWorkerSource, extractFrameScript } from './scene-worker.ts';
import type { WordBox, WordPose } from './words.ts';

export interface CodeFrameRunOptions {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  sceneJs: string;
  html: string;
  slideId: string;
  arrival?: SceneArrival;
  notes?: string;
  onFrame?: (time: number) => void;
  foreground?: HTMLElement | null;
  playing: boolean;
  stillTime?: number;
  getBoxes?: () => Record<string, WordBox>;
  onPoses?: (poses: Record<string, WordPose>) => void;
  onFlash?: () => void;
  onError?: (message: string) => void;
}

export interface CodeFrameHandle {
  dispose(): void;
  setPaused(paused: boolean): void;
  updateBoxes(): void;
}

export function supportsCodeFrames(): boolean {
  return typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined'
    && typeof HTMLCanvasElement !== 'undefined' && typeof HTMLCanvasElement.prototype.transferControlToOffscreen === 'function';
}

/** Runs a code frame on `canvas` inside a dedicated blob Web Worker. */
export function startCodeFrame(opts: CodeFrameRunOptions): CodeFrameHandle {
  const { width, height } = opts;
  opts.canvas.width = Math.max(1, Math.round(width));
  opts.canvas.height = Math.max(1, Math.round(height));

  if (!supportsCodeFrames()) {
    return { dispose() {}, setPaused() {}, updateBoxes() {} };
  }

  const frameCode = extractFrameScript(opts.html);
  const source = buildSceneWorkerSource({
    width,
    height,
    sceneJs: opts.sceneJs,
    frameCode,
    slideId: opts.slideId,
    fromSlideId: opts.arrival?.id,
    fromCode: opts.arrival && extractFrameScript(opts.arrival.html),
  });

  const blob = new Blob([source], { type: 'application/javascript' });
  const url = URL.createObjectURL(blob);
  const worker = new Worker(url);
  const offscreen = opts.canvas.transferControlToOffscreen();

  const state = {
    disposed: false,
    ready: false,
    seconds: 0,
    inFlight: false,
    seq: 0,
    rafId: 0,
    startMs: 0,
    lastMs: 0,
    paused: false,
    heldMs: 0,
  };
  const samples: FlashSample[] = [];
  const probe = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  if (probe) {
    probe.width = 24;
    probe.height = 14;
  }
  const probeCtx = probe?.getContext('2d', { willReadFrequently: true }) ?? null;

  const sampleFlash = (nowMs: number): void => {
    if (!probeCtx) return;
    try {
      probeCtx.drawImage(opts.canvas, 0, 0, 24, 14);
      const data = probeCtx.getImageData(0, 0, 24, 14).data;
      samples.push({ timeMs: nowMs, luminance: meanLuminance(data) });
      while (samples.length > 90) samples.shift();
      if (analyzeFlashSamples(samples).flashing) {
        opts.onFlash?.();
        dispose();
      }
    } catch {
      // Cross-origin or detached canvas: skip flash sampling.
    }
  };

  const win = opts.canvas.ownerDocument.defaultView ?? window;
  let front: HTMLCanvasElement | undefined;
  let pointer: { x: number; y: number; k: number } | undefined;
  const track = (event: PointerEvent) => {
    const area = opts.canvas.getBoundingClientRect();
    if (!area.width || !area.height || event.clientX < area.left || event.clientX > area.right ||
        event.clientY < area.top || event.clientY > area.bottom) {
      pointer = undefined;
      return;
    }
    pointer = {
      x: (event.clientX - area.left) * width / area.width,
      y: (event.clientY - area.top) * height / area.height,
      k: pointer?.k ?? 0,
    };
  };
  win.addEventListener('pointermove', track, { passive: true });
  const tick = (nowMs: number): void => {
    if (state.disposed || !state.ready) return;
    if (!state.startMs) {
      state.startMs = nowMs;
      state.lastMs = nowMs;
    }
    if (!state.inFlight) {
      state.inFlight = true;
      const elapsed = opts.playing ? (nowMs - state.startMs) / 1000 : (opts.stillTime ?? 0);
      const moving = state.seconds > elapsed;
      const t = Math.max(0, elapsed - state.seconds);
      const dt = opts.playing ? Math.min(0.1, (nowMs - state.lastMs) / 1000) : 0;
      state.lastMs = nowMs;
      if (pointer) pointer.k = Math.min(1, pointer.k + dt * 5);
      worker.postMessage({
        type: 'render', seq: ++state.seq, t, dt, moving, seconds: state.seconds, pointer,
        clock: (nowMs - state.heldMs) / 1000, moveT: moving ? elapsed / state.seconds : 1, fromTime: opts.arrival?.t,
      });
    }
    if (opts.playing && !state.paused) state.rafId = requestAnimationFrame(tick);
  };

  worker.onmessage = (ev: MessageEvent) => {
    if (state.disposed) return;
    const msg = ev.data as {
      type?: string; poses?: Record<string, WordPose>; message?: string;
      t?: number; move?: boolean; frontImage?: ImageBitmap;
    };
    if (msg.type === 'ready') {
      state.ready = true;
      if (msg.move && opts.arrival) state.seconds = opts.arrival.seconds;
      if (opts.playing) state.rafId = requestAnimationFrame(tick);
      else tick(performance.now());
    } else if (msg.type === 'frame') {
      state.inFlight = false;
      opts.onFrame?.(msg.t ?? 0);
      if (msg.poses) opts.onPoses?.(msg.poses);
      if (msg.frontImage && opts.foreground) {
        if (!front) {
          front = opts.canvas.ownerDocument.createElement('canvas');
          front.width = msg.frontImage.width;
          front.height = msg.frontImage.height;
          front.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
          opts.foreground.append(front);
        }
        front.getContext('bitmaprenderer')?.transferFromImageBitmap(msg.frontImage);
      } else if (front) {
        front.remove();
        front = undefined;
      }
      msg.frontImage?.close();
      if (opts.playing) sampleFlash(performance.now());
    } else if (msg.type === 'error' && msg.message) {
      state.inFlight = false;
      opts.onError?.(msg.message);
    }
  };

  worker.onerror = (ev) => {
    if (!state.disposed) opts.onError?.(ev.message || 'Code frame error');
  };

  worker.postMessage(
    {
      type: 'init',
      canvas: offscreen,
      boxes: opts.getBoxes?.() ?? {},
      fromBoxes: opts.arrival?.boxes,
      speech: narrationTimes(opts.notes ?? ''),
      previousSpeech: narrationTimes(opts.arrival?.notes ?? ''),
    },
    [offscreen],
  );

  const dispose = (): void => {
    if (state.disposed) return;
    state.disposed = true;
    win.removeEventListener('pointermove', track);
    front?.remove();
    if (state.rafId) cancelAnimationFrame(state.rafId);
    worker.terminate();
    URL.revokeObjectURL(url);
  };

  return {
    dispose,
    setPaused(paused) {
      if (state.disposed || state.paused === paused || !opts.playing) return;
      state.paused = paused;
      // A slide reached while paused still needs to paint its first frame.
      if (!state.seq) return;
      if (paused) {
        cancelAnimationFrame(state.rafId);
        return;
      }
      const now = performance.now();
      const held = Math.max(0, now - state.lastMs);
      state.startMs += held;
      state.heldMs += held;
      state.lastMs = now;
      state.rafId = requestAnimationFrame(tick);
    },
    updateBoxes() {
      if (!state.disposed && state.ready) {
        worker.postMessage({ type: 'boxes', boxes: opts.getBoxes?.() ?? {} });
      }
    },
  };
}

/** Renders a single static still PNG data URL of a code frame for thumbnails, print, PDF, PPTX, and HTML exports. */
export async function drawCodeFrameStill(opts: {
  width: number;
  height: number;
  sceneJs: string;
  html: string;
  slideId: string;
  time?: number;
  boxes?: Record<string, WordBox>;
  notes?: string;
}): Promise<string | null> {
  if (typeof document === 'undefined' || typeof Worker === 'undefined') return null;
  const w = Math.max(1, Math.round(opts.width));
  const h = Math.max(1, Math.round(opts.height));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  if (typeof OffscreenCanvas === 'undefined') return null;

  const source = buildSceneWorkerSource({
    width: w,
    height: h,
    sceneJs: opts.sceneJs,
    frameCode: extractFrameScript(opts.html),
    slideId: opts.slideId,
  });
  const blob = new Blob([source], { type: 'application/javascript' });
  const url = URL.createObjectURL(blob);
  const worker = new Worker(url);

  return await new Promise<string | null>((resolve) => {
    let settled = false;
    const finish = (dataUrl: string | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve(dataUrl);
    };
    const timer = setTimeout(() => finish(null), 2500);
    worker.onmessage = (ev: MessageEvent) => {
      const msg = ev.data as { type?: string; image?: ImageBitmap };
      if (msg.type === 'ready') {
        worker.postMessage({ type: 'render', seq: 1, t: opts.time ?? 0, dt: 0, still: true });
      } else if (msg.type === 'still' && msg.image) {
        try {
          const ctx = canvas.getContext('2d');
          ctx?.drawImage(msg.image, 0, 0);
          finish(ctx ? canvas.toDataURL('image/png') : null);
        } catch {
          finish(null);
        } finally {
          msg.image.close();
        }
      } else if (msg.type === 'error' || msg.type === 'frame') {
        finish(null);
      }
    };
    worker.onerror = () => finish(null);
    worker.postMessage({ type: 'init', boxes: opts.boxes ?? {}, speech: narrationTimes(opts.notes ?? '') });
  });
}
