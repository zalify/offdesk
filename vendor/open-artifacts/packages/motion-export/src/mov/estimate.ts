import { createMovWriter } from '@openartifactsai/wasm-motion';
import type { MovWriter } from '@openartifactsai/wasm-motion';
import { AUDIO_RENDER_MS_PER_SECOND } from '../estimate.ts';
import type { ExportSurface } from '../gif/surface.ts';
import { releaseFrame } from './buffers.ts';
import type { MovPlan } from './plan.ts';
import { STEREO_PCM_BYTES_PER_SECOND, estimateMovHeaderBytes } from './plan.ts';

/** What a MOV of the film should come to, from the frames probed. */
export interface MovMeasure {
  /** The movie's bytes if it moved all the way through. */
  bytes: number;
  /** Bytes a second of movement adds. */
  bytesPerSecond: number;
  /** Milliseconds encoding a frame takes. */
  encodeMs: number;
}

/** Measures probed frames as a MOV stores a frame that moves: whole, every one a key frame. */
export interface MovProbe {
  add(bitmap: ImageBitmap): void;
  measure(withAudio: boolean): MovMeasure;
  dispose(): void;
}

export function createMovProbe(plan: MovPlan, duration: number, surface: ExportSurface): MovProbe {
  const writer: MovWriter = createMovWriter({
    width: plan.width,
    height: plan.height,
    fps: plan.fps,
    keyEvery: 1,
    repeats: 'whole',
    // Only the length of a sample is needed for the estimate.
    frames: { keep: releaseFrame, parts: () => [], release: () => undefined },
  });
  let largest = 0;
  let encodeMs = 0;
  let probed = 0;
  return {
    add(bitmap) {
      surface.paint(bitmap);
      const pixels = surface.pixels();
      const startedAt = performance.now();
      largest = Math.max(largest, writer.add(pixels));
      encodeMs += performance.now() - startedAt;
      if (surface.freshPixels) releaseFrame(pixels);
      probed++;
    },
    measure(withAudio) {
      const pcmBytes = withAudio ? Math.ceil(duration * STEREO_PCM_BYTES_PER_SECOND) : 0;
      const bytesPerSecond = largest * plan.fps;
      return {
        bytes: Math.round(estimateMovHeaderBytes(plan.frames) + pcmBytes + bytesPerSecond * duration),
        bytesPerSecond,
        encodeMs: encodeMs / Math.max(1, probed),
      };
    },
    dispose: () => writer.dispose(),
  };
}

/**
 * Seconds a MOV takes to make: its frames drawn and encoded or its sound, whichever takes longer, as they are made
 * together, and a second to finish.
 */
export function movSeconds(frames: number, frameMs: number, encodeMs: number, duration: number, withAudio: boolean): number {
  return Math.round(Math.max(frames * (frameMs + encodeMs), withAudio ? duration * AUDIO_RENDER_MS_PER_SECOND : 0) / 1000 + 1);
}
