/**
 * MOV writing in this thread: QuickTime Animation frames (32-bit ARGB, the
 * alpha kept) and 16-bit PCM sound. The module lays out the movie; the
 * bytes of each frame wait outside it, in this page unless the writer is
 * given somewhere else to keep them (on disk), so its memory stays small,
 * and `finish` hands back the file as parts in order.
 *
 * Kept in this page, the frames stay as bytes until the file is made, not
 * each handed to the browser as a Blob when written: Chrome holds such Blobs
 * in its own memory just the same (it wrote none of 2.4 GB of them to disk
 * during an export), and until it has set up its blob storage (seconds after
 * it starts, nearly a minute while an export keeps it busy) a Blob made past
 * its first 500 MB is lost, and with it the movie. One Blob of the whole
 * file, made at the end, kept a 2.6 GB movie.
 */

import type { MovEncoder as WasmMovEncoder } from '../generated/open_artifacts_motion.js';
import { pixelBytes, videoModule, type RgbaPixels } from './module.ts';

/**
 * What becomes of a frame that repeats the one before: a 7-byte sample
 * ("unchanged"), the bytes of a repeated key frame stored once ("shared"),
 * or every frame stored whole ("whole").
 */
export type MovRepeats = 'unchanged' | 'shared' | 'whole';

/** Options of a MOV. */
export interface MovWriterOptions {
  width: number;
  height: number;
  fps: number;
  /** A key frame (stored whole) every so many frames; 1: every frame. */
  keyEvery?: number;
  repeats?: MovRepeats;
  /** Where the frames wait for the file; in this page when not given. The caller lets them go. */
  frames?: MovFrames;
}

/** A piece of the file: bytes in this page, or part of a file the browser holds. */
export type MovPart = Uint8Array<ArrayBuffer> | Blob;

/** Where a MOV's frames wait for the file to be made. */
export interface MovFrames {
  /** Settles once the frame is kept. With 'transfer' the store may then detach its private buffer. */
  keep(bytes: Uint8Array<ArrayBuffer>, ownership?: 'transfer'): void | Promise<void>;
  /** Every frame taken, in the order they came. */
  parts(): MovPart[] | Promise<MovPart[]>;
  /** Lets every frame go. */
  release(): void;
}

/** Frames kept in this page, as the bytes they are. */
export function framesInPage(): MovFrames {
  let kept: MovPart[] = [];
  return {
    keep: (bytes) => {
      kept.push(bytes);
    },
    parts: () => kept,
    release: () => {
      kept = [];
    },
  };
}

/** The movie's sound: interleaved 16-bit little-endian PCM. */
export interface MovSound {
  pcm: Uint8Array;
  sampleRate: number;
  channels: number;
}

/** A MOV being written. */
export interface MovWriter {
  /** Adds a frame of `width` × `height` RGBA pixels; the bytes kept for it (0 when it shares the frame before). */
  add(pixels: RgbaPixels): number;
  /** Settles once every frame added so far is kept where the frames wait; rejects when one could not be. */
  kept(): Promise<void>;
  /** Bytes of the frames kept so far. */
  readonly byteLength: number;
  /** Ends the movie and releases the writer; the file as parts, in order. */
  finish(sound?: MovSound | null): Promise<MovPart[]>;
  /** Releases the writer without finishing. */
  dispose(): void;
}

const positive = (value: number | undefined, fallback: number): number =>
  Number.isFinite(value) && value! >= 1 ? Math.floor(value!) : fallback;

/** A MOV written frame by frame. */
export function createMovWriter(options: MovWriterOptions): MovWriter {
  let encoder: WasmMovEncoder | null = new (videoModule().MovEncoder)(
    options.width,
    options.height,
    options.fps,
    positive(options.keyEvery, 1),
    options.repeats ?? 'unchanged',
  );
  const frames = options.frames ?? framesInPage();
  // In order, one after another, whatever keeping a frame takes.
  let keeping: Promise<void> = Promise.resolve();
  const open = (): WasmMovEncoder => {
    if (encoder === null) throw new Error('The MOV is finished.');
    return encoder;
  };
  const release = (): void => {
    encoder?.free();
    encoder = null;
    if (options.frames === undefined) frames.release();
  };
  return {
    add: (pixels) => {
      const kept = open().add(pixelBytes(pixels)) as Uint8Array<ArrayBuffer>;
      keeping = keeping.then(() => frames.keep(kept, 'transfer'));
      keeping.catch(() => undefined);
      return kept.byteLength;
    },
    kept: () => keeping,
    get byteLength() {
      return open().byteLength;
    },
    finish: async (sound) => {
      const finishing = open();
      try {
        await keeping;
        const kept = await frames.parts();
        const channels = sound ? Math.max(1, Math.floor(sound.channels)) : 0;
        const soundFrames = sound ? Math.floor(sound.pcm.byteLength / (channels * 2)) : 0;
        const header = finishing.finish(soundFrames, sound ? Math.round(sound.sampleRate) : 0, channels) as Uint8Array<ArrayBuffer>;
        const pieces = finishing.pieces();
        const parts: MovPart[] = [header];
        const bytesPerFrame = channels * 2;
        for (let at = 0; at < pieces.length; at += 3) {
          if (pieces[at] === 0) parts.push(kept[pieces[at + 1]!]!);
          else parts.push(sound!.pcm.subarray(pieces[at + 1]! * bytesPerFrame, pieces[at + 2]! * bytesPerFrame) as Uint8Array<ArrayBuffer>);
        }
        return parts;
      } finally {
        release();
      }
    },
    dispose: release,
  };
}
