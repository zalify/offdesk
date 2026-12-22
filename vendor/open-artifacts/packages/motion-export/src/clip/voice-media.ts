/** Worker-side recording media. Edits are in the input clock, but a WAV
 * always starts at zero, including any silence preceding the first packet. */
import {
  ALL_FORMATS, AudioSample, AudioSampleSink, AudioSampleSource, BlobSource, BufferTarget, EncodedPacketSink,
  EncodedVideoPacketSource, Input, Output, WavOutputFormat, type InputAudioTrack,
} from 'mediabunny';
import { defaultTracks, firstAudioCodec } from '@openartifactsai/editor-kit/video-codecs';
import { MAX_PAGE_VIDEO_BYTES } from '@openartifactsai/motion-core';
import { createMp4Output, withoutResizableArrayBuffers } from '../video/output.ts';
import { VideoPartError } from './problem.ts';

const open = (file: Blob) => new Input({ source: new BlobSource(file), formats: ALL_FORMATS });

/** A decoder may smooth small timing errors or combine packets. Only use
 * the container's timestamps when packets and decoded chunks pair up. */
async function recordingTimes(track: InputAudioTrack): Promise<number[]> {
  const points: number[] = [];
  const packets = new EncodedPacketSink(track);
  for await (const packet of packets.packets(undefined, undefined, { metadataOnly: true })) points.push(packet.timestamp);
  let seen = 0;
  for await (const chunk of new AudioSampleSink(track).samples()) {
    chunk.close();
    seen++;
  }
  return seen === points.length ? points : [];
}

/** A few milliseconds' jitter in each packet should not produce clicks.
 * Preserve longer gaps and cut out an overlapping packet's duplicated head. */
export function sampleRange(cursor: number, start: number, size: number, end: number, rate: number) {
  const near = cursor > 0 && Math.abs(cursor - start) <= rate / 20;
  const offset = near ? 0 : Math.max(0, cursor - start);
  const at = near ? cursor : Math.max(start, cursor);
  return { at, offset, count: Math.max(0, Math.min(size - offset, end - at)) };
}

async function appendSamples(out: AudioSampleSource, data: Float32Array<ArrayBuffer>, channels: number, rate: number, first: number): Promise<void> {
  const sample = new AudioSample({ data, format: 'f32', sampleRate: rate, numberOfChannels: channels, timestamp: first / rate });
  try {
    await out.add(sample);
  } finally {
    sample.close();
  }
}

/** Decode just the sound of a selection, even if there is no picture. */
export async function recordingWave(file: Blob, start: number, end: number, update: (fraction: number) => void): Promise<Blob | null> {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) return null;
  const input = open(file);
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track || !(await track.canDecode())) return null;
    const rate = track.sampleRate;
    const channels = Math.min(2, track.numberOfChannels);
    if (channels < 1 || !(rate > 0)) return null;
    const limit = Math.round((end - start) * rate);
    const times = await recordingTimes(track);
    const wav = withoutResizableArrayBuffers(() => new Output({ target: new BufferTarget(), format: new WavOutputFormat() }));
    const pcm = new AudioSampleSource({ codec: 'pcm-s16' });
    wav.addAudioTrack(pcm);
    await wav.start();
    let index = 0, cursor = 0, reported = 0;
    try {
      for await (const sample of new AudioSampleSink(track).samples()) {
        try {
          if (sample.sampleRate !== rate || sample.numberOfChannels !== track.numberOfChannels) throw new VideoPartError('unreadable');
          const at = Math.round(((times[index++] ?? sample.timestamp) - start) * rate);
          const span = sampleRange(cursor, at, sample.numberOfFrames, limit, rate);
          if (!span.count) continue;
          while (cursor < span.at) {
            const length = Math.min(rate, span.at - cursor);
            await appendSamples(pcm, new Float32Array(channels * length), channels, rate, cursor);
            cursor += length;
          }
          const data = new Float32Array(span.count * sample.numberOfChannels);
          sample.copyTo(data, { planeIndex: 0, format: 'f32', frameOffset: span.offset, frameCount: span.count });
          if (sample.numberOfChannels !== channels) {
            for (let f = 0; f < span.count; f++) {
              data[2 * f] = data[f * sample.numberOfChannels]!;
              data[2 * f + 1] = data[f * sample.numberOfChannels + 1]!;
            }
          }
          await appendSamples(pcm, data.subarray(0, span.count * channels), channels, rate, cursor);
          cursor += span.count;
          if (cursor >= limit) break;
          if (cursor / limit - reported >= 0.01) {
            reported = cursor / limit;
            update(reported);
          }
        } finally {
          sample.close();
        }
      }
      pcm.close();
      if (!cursor) {
        await wav.cancel();
        return null;
      }
      await wav.finalize();
    } catch (error) {
      await wav.cancel().catch(() => {});
      throw error;
    }
    update(1);
    return wav.target.buffer ? new Blob([wav.target.buffer], { type: 'audio/wav' }) : null;
  } finally {
    input.dispose();
  }
}

/** Keep the converted picture byte-for-byte. Only the microphone track
 * needs an encoder. Let the caller retry the original sound on failure. */
export async function replaceVoice(video: Uint8Array<ArrayBuffer>, sound: Blob): Promise<Uint8Array<ArrayBuffer>> {
  const movie = open(new Blob([video], { type: 'video/mp4' }));
  const voice = open(sound);
  try {
    const picture = await movie.getPrimaryVideoTrack();
    const source = await voice.getPrimaryAudioTrack();
    const config = await picture?.getDecoderConfig();
    if (!picture?.codec || !source || !config) throw new VideoPartError('unreadable');
    const bitrate = 96_000;
    const codec = await firstAudioCodec(picture.codec === 'avc' ? ['aac', 'opus'] : ['opus'], {
      bitrate, sampleRate: source.sampleRate, numberOfChannels: source.numberOfChannels,
    }, 'settle');
    if (!codec) throw new VideoPartError('no-encoder');
    const target = createMp4Output();
    const output = defaultTracks(target.output);
    const frames = new EncodedVideoPacketSource(picture.codec);
    const samples = new AudioSampleSource({ codec, bitrate });
    output.addVideoTrack(frames);
    output.addAudioTrack(samples);
    await output.start();
    const videoPass = async () => {
      let first = true;
      for await (const packet of new EncodedPacketSink(picture).packets()) {
        await frames.add(packet, first ? { decoderConfig: config } : undefined);
        first = false;
      }
      frames.close();
      if (first) throw new VideoPartError('unreadable');
    };
    const audioPass = async () => {
      let heard = false;
      for await (const sample of new AudioSampleSink(source).samples()) {
        try {
          await samples.add(sample);
          heard = true;
        } finally {
          sample.close();
        }
      }
      samples.close();
      if (!heard) throw new VideoPartError('unreadable');
    };
    try {
      await Promise.all([videoPass(), audioPass()]);
      await output.finalize();
    } catch (error) {
      await output.cancel().catch(() => {});
      throw error;
    }
    const result = target.file();
    if (!result?.length || result.byteLength > MAX_PAGE_VIDEO_BYTES) throw new VideoPartError('too-large');
    return result;
  } finally {
    voice.dispose();
    movie.dispose();
  }
}
