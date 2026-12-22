/** A copy of a recorded take with stretches of its sound made silent: the picture is copied as it is. */

import { ALL_FORMATS, AudioSample, BlobSource, Conversion, Input } from 'mediabunny';
import { createMp4Output, withoutResizableArrayBuffers } from '../video/output.ts';
import { VideoPartError } from './problem.ts';

const SILENCED_AUDIO_BITRATE = 128_000;

/** The frames of a sample that fall in one of `spans` (seconds of the file), as [first, end) frame ranges. */
export function silentFrames(start: number, frames: number, rate: number, spans: readonly (readonly [number, number])[]): [number, number][] {
  const out: [number, number][] = [];
  for (const [from, to] of spans) {
    const first = Math.max(0, Math.round((from - start) * rate));
    const end = Math.min(frames, Math.round((to - start) * rate));
    if (end > first) out.push([first, end]);
  }
  return out;
}

function hushed(sample: AudioSample, spans: readonly (readonly [number, number])[]): AudioSample {
  const quiet = silentFrames(sample.timestamp, sample.numberOfFrames, sample.sampleRate, spans);
  if (quiet.length === 0) return sample;
  const channels = sample.numberOfChannels;
  const data = new Float32Array(sample.numberOfFrames * channels);
  sample.copyTo(data, { planeIndex: 0, format: 'f32' });
  for (const [first, end] of quiet) data.fill(0, first * channels, end * channels);
  const out = new AudioSample({ data, format: 'f32', numberOfChannels: channels, sampleRate: sample.sampleRate, timestamp: sample.timestamp });
  sample.close();
  return out;
}

/** `file` with its sound silent in each of `spans` (seconds of the file). Throws a {@link VideoPartError}. */
export async function silenceVideoSpans(file: Blob, spans: readonly (readonly [number, number])[]): Promise<Uint8Array<ArrayBuffer>> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const mp4 = createMp4Output();
  try {
    const conversion = await withoutResizableArrayBuffers(() =>
      Conversion.init({
        input,
        output: mp4.output,
        tracks: 'primary',
        audio: { codec: 'aac', bitrate: SILENCED_AUDIO_BITRATE, forceTranscode: true, process: (sample) => hushed(sample, spans) },
        showWarnings: false,
      }),
    );
    if (!conversion.isValid) throw new VideoPartError('no-encoder');
    await conversion.execute();
    const bytes = mp4.file();
    if (bytes === null) throw new VideoPartError('failed');
    return bytes;
  } catch (error) {
    throw error instanceof VideoPartError ? error : new VideoPartError('failed', error);
  } finally {
    input.dispose();
  }
}
