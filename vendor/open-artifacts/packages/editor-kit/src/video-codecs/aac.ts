/**
 * Some browsers say they can encode AAC and then fail on the first frame. The answer is found by encoding a tenth of a
 * second of silence once; the encoders skip AAC where it fails.
 */

import { getFirstEncodableAudioCodec, type AudioCodec } from 'mediabunny';

/** How long the first ask waits before taking the encoder as working. */
export const AAC_ASK_MS = 2000;
const BROKEN = new Set(['OperationError', 'NotSupportedError', 'EncodingError']);

/**
 * `settle`: the answer is fixed after the first two seconds (what motion asks). `late`: a failure that comes after
 * the two seconds still counts for the asks that follow.
 */
export type AacAsk = 'settle' | 'late';

interface Probe {
  broken: boolean;
  answered: Promise<void>;
}

let probe: Probe | undefined;

/** Encodes silence and says whether the encoder failed in a way that means it can't do AAC here. */
function encodeSilence(): Promise<boolean> {
  return new Promise((resolve) => {
    let encoder: AudioEncoder | undefined;
    const done = (broken: boolean): void => {
      if (encoder && encoder.state !== 'closed') encoder.close();
      resolve(broken);
    };
    const failed = (error: unknown): void => done(error instanceof DOMException && BROKEN.has(error.name));
    try {
      encoder = new AudioEncoder({ output: () => undefined, error: failed });
      encoder.configure({ codec: 'mp4a.40.2', numberOfChannels: 2, sampleRate: 48_000, bitrate: 128_000 });
      const frames = 4800;
      const silence = new AudioData({ format: 'f32-planar', sampleRate: 48_000, numberOfFrames: frames, numberOfChannels: 2, timestamp: 0, data: new Float32Array(frames * 2) });
      encoder.encode(silence);
      silence.close();
      encoder.flush().then(() => done(false), failed);
    } catch (error) {
      failed(error);
    }
  });
}

/** Whether AAC encoding is broken here; asked once per worker, waiting at most {@link AAC_ASK_MS}. */
export async function aacBroken(ask: AacAsk = 'late'): Promise<boolean> {
  if (!probe) {
    const made: Probe = { broken: false, answered: Promise.resolve() };
    let settled = false;
    const encoded = encodeSilence().then((broken) => {
      if (ask === 'late' || !settled) made.broken = broken;
      settled = true;
    });
    made.answered = Promise.race([encoded, new Promise<void>((resolve) => setTimeout(resolve, AAC_ASK_MS))]).then(() => {
      settled = true;
    });
    probe = made;
  }
  await probe.answered;
  return probe.broken;
}

/** The first of `codecs` this browser encodes with `options`, leaving AAC out when it turns out broken. */
export async function firstAudioCodec(codecs: AudioCodec[], options: Parameters<typeof getFirstEncodableAudioCodec>[1], ask: AacAsk = 'late'): Promise<AudioCodec | null> {
  const first = await getFirstEncodableAudioCodec(codecs, options);
  if (first !== 'aac' || !(await aacBroken(ask))) return first;
  return getFirstEncodableAudioCodec(
    codecs.filter((codec) => codec !== 'aac'),
    options,
  );
}
