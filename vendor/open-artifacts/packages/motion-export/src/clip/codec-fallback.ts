import type { Conversion } from 'mediabunny';
import { EncoderSilent } from '@openartifactsai/editor-kit/video-codecs';
import { MAX_PAGE_VIDEO_BYTES, VIDEO_ENCODE_ATTEMPTS, videoEncodePlan, type VideoEncodePlan } from '@openartifactsai/motion-core';
import { VideoPartError, type VideoFileFacts, type VideoPart } from './problem.ts';

export interface PartEncoding extends VideoEncodePlan {
  codec: 'avc' | 'vp9';
}

interface PartEncoder {
  supports(plan: PartEncoding): Promise<boolean>;
  encode(plan: PartEncoding, report: (fraction: number) => void): Promise<VideoPart>;
  onProgress?: ((fraction: number) => void) | undefined;
  signal?: AbortSignal | undefined;
}

/**
 * A conversion can hang on its first test frame during setup, before execute() gets a chance to run.
 * If setup finishes after a stall, let go of that conversion without delaying the next attempt.
 */
export async function prepareConversion<T extends Pick<Conversion, 'cancel'>>(setup: Promise<T>, stalled: Promise<never>): Promise<T> {
  try {
    return await Promise.race([setup, stalled]);
  } catch (error) {
    if (error instanceof EncoderSilent) void setup.then((made) => made.cancel()).catch(() => undefined);
    throw error;
  }
}

/**
 * Seek a working H.264 size first. If even the smallest is unsupported, try VP9 starting with the original budget.
 * A probe that succeeds can still be followed by an encoder failure. Retry an early failure or a stall at most once
 * with the other codec, never increasing a size that already went over the byte limit.
 */
export async function encodePart(source: VideoFileFacts, seconds: number, encoder: PartEncoder): Promise<VideoPart> {
  let start = 0;
  let failure: VideoPartError | undefined;
  for (const codec of ['avc', 'vp9'] as const) {
    let previous: VideoEncodePlan | undefined;
    for (let n = start; n < VIDEO_ENCODE_ATTEMPTS; n++) {
      encoder.signal?.throwIfAborted();
      const size = videoEncodePlan(source, seconds, n);
      if (!size) throw new VideoPartError('too-large');
      // Small inputs can already be at the last size on the first pass.
      if (previous && previous.width === size.width && previous.height === size.height && previous.bitrate === size.bitrate) continue;
      previous = size;
      const plan = { ...size, codec };
      const supported = await encoder.supports(plan);
      encoder.signal?.throwIfAborted();
      if (!supported) continue;
      let progress = 0;
      let part: VideoPart;
      try {
        part = await encoder.encode(plan, (fraction) => {
          progress = fraction;
          encoder.onProgress?.(fraction);
        });
      } catch (error) {
        encoder.signal?.throwIfAborted();
        failure = error instanceof VideoPartError ? error : new VideoPartError('failed', error);
        if (codec === 'vp9' || (progress >= 0.1 && !(error instanceof EncoderSilent))) throw failure;
        start = n;
        break;
      }
      encoder.signal?.throwIfAborted();
      if (part.bytes.byteLength <= MAX_PAGE_VIDEO_BYTES) {
        encoder.onProgress?.(1);
        return part;
      }
      failure = new VideoPartError('too-large');
      start = n + 1;
    }
  }
  throw failure ?? new VideoPartError('no-encoder');
}
