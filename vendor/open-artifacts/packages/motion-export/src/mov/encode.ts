import { encodePcmWave } from '@openartifactsai/motion-audio';
import { createMovWriter } from '@openartifactsai/wasm-motion';
import type { MovPart, MovSound } from '@openartifactsai/wasm-motion';
import { MovMemoryError } from '../errors.ts';
import { afterFrames, renderExportFrames, type Headway } from '../frames.ts';
import type { SurfaceMaker } from '../gif/surface.ts';
import type { ExportFrame, ExportProgress, HeldFrames } from '../types.ts';
import { releaseFrame } from './buffers.ts';
import { framesOnDisk, releaseWhenUnread } from './disk.ts';
import type { DiskFrames } from './disk.ts';
import { MOV_SETTINGS } from './plan.ts';
import type { MovPlan, MovSettings } from './plan.ts';
import { stopIfLost } from '../canvas-loss.ts';
import { createAlphaSurface } from './surface.ts';

const WAVE_HEADER_BYTES = 44;

export interface MovEncodeOptions {
  plan: MovPlan;
  frame: ExportFrame;
  inspect?: (bitmap: ImageBitmap | null, index: number) => void;
  /** The film's sound, rendered while the frames are drawn; null for a silent movie. */
  audio: Promise<AudioBuffer> | null;
  /** How far the sound's render has come, said while the movie waits for it after the frames. */
  audioHeadway?: Headway;
  supersample: boolean;
  settings?: MovSettings;
  surface?: SurfaceMaker;
  /** A lost canvas ends the export with a CanvasLostError. */
  endsIfLost?: boolean;
  writer?: typeof createMovWriter;
  /** Where the frames wait for the file: on disk where the browser can take them, else (null) in this page. */
  frames?: () => Promise<DiskFrames | null>;
  /** Lets the frames on disk go once nothing reads the movie made of them. */
  releaseWhenUnread?: (movie: Blob, release: () => void) => void;
  page?: Document;
  onProgress?: (progress: ExportProgress) => void;
  signal?: AbortSignal;
}

export interface EncodedMov {
  blob: Blob;
  held: HeldFrames;
  ms: number;
}

/** The sound as the interleaved 16-bit PCM a MOV stores. */
export function movSound(audio: AudioBuffer): MovSound {
  return { pcm: encodePcmWave(audio).subarray(WAVE_HEADER_BYTES), sampleRate: audio.sampleRate, channels: audio.numberOfChannels };
}

/** What the browser throws when it has no memory left for a buffer, or could not keep a file it was handed. */
export const isOutOfMemory = (error: unknown): boolean =>
  error instanceof RangeError || (error instanceof DOMException && error.name === 'NotReadableError');

const holding = <T>(make: () => T): T => {
  try {
    return make();
  } catch (error) {
    throw isOutOfMemory(error) ? new MovMemoryError(error) : error;
  }
};

const holdingLater = async <T>(make: () => Promise<T>): Promise<T> => {
  try {
    return await make();
  } catch (error) {
    throw isOutOfMemory(error) ? new MovMemoryError(error) : error;
  }
};

/** The movie as a file, read back at its end so a file the browser could not keep stops here, not in the download. */
async function movFile(parts: MovPart[]): Promise<Blob> {
  const blob = holding(() => new Blob(parts, { type: 'video/quicktime' }));
  try {
    if (blob.size > 0) await blob.slice(blob.size - 1).arrayBuffer();
  } catch (error) {
    throw isOutOfMemory(error) ? new MovMemoryError(error) : error;
  }
  return blob;
}

/**
 * Draws every frame on a clear surface into a QuickTime Animation movie with the sound. The frames wait on disk where
 * the browser can take them, so a long movie does not fill the page's memory; the movie is made of them, and they are
 * let go once nothing reads it. A movie too big for the browser to hold stops with a {@link MovMemoryError}, its bytes
 * let go.
 */
export async function encodeMov(options: MovEncodeOptions): Promise<EncodedMov> {
  const { plan, signal } = options;
  const settings = options.settings ?? MOV_SETTINGS;
  const startedAt = performance.now();
  // Made as soon as the sound is rendered: a sound too long to hold stops the frames there.
  const sound = options.audio === null ? null : options.audio.then((audio) => holding(() => movSound(audio)));
  const soundAfterFrames = sound === null ? null : afterFrames(sound, plan.frames, options.onProgress, signal, options.audioHeadway);
  const target = (options.surface ?? createAlphaSurface)(plan);
  const lost = options.endsIfLost === true ? target.watchLoss?.() : undefined;
  const onDisk = await (options.frames ?? (() => framesOnDisk()))();
  const writer = (() => {
    try {
      return (options.writer ?? createMovWriter)({
        width: plan.width,
        height: plan.height,
        fps: plan.fps,
        keyEvery: settings.keyEvery,
        repeats: settings.repeats,
        ...(onDisk !== null ? { frames: onDisk } : {}),
      });
    } catch (error) {
      onDisk?.release();
      throw error;
    }
  })();
  let made = false;
  try {
    const held = await renderExportFrames({
      plan,
      frame: options.frame,
      scale: options.supersample ? 2 : 1,
      ...(signal !== undefined ? { signal } : {}),
      ...(options.page !== undefined ? { page: options.page } : {}),
      ...(options.onProgress !== undefined ? { onProgress: options.onProgress } : {}),
      draw: (bitmap, index) => {
        options.inspect?.(bitmap, index);
        if (bitmap !== null || index === 0) target.paint(bitmap);
      },
      commit: async () => {
        stopIfLost(lost, signal);
        const pixels = holding(() => target.pixels());
        holding(() => writer.add(pixels));
        if (target.freshPixels) releaseFrame(pixels);
        // Drawn no faster than kept: frames waiting to be written to disk would be in memory.
        await holdingLater(() => writer.kept());
      },
      ...(sound !== null ? { alongside: sound } : {}),
    });
    stopIfLost(lost, signal);
    const pcm = soundAfterFrames === null ? null : await soundAfterFrames();
    options.onProgress?.({ done: plan.frames, total: plan.frames, phase: 'mux' });
    const blob = await movFile(await holdingLater(() => writer.finish(pcm)));
    if (onDisk !== null) (options.releaseWhenUnread ?? releaseWhenUnread)(blob, onDisk.release);
    made = true;
    return { blob, held, ms: performance.now() - startedAt };
  } finally {
    writer.dispose();
    if (!made) onDisk?.release();
  }
}
