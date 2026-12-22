import { AudioBufferSource, CanvasSource, canEncodeAudio, canEncodeVideo } from 'mediabunny';
import { createMp4Output } from '../video/output.ts';
import { aiffSamples } from './aiff.ts';

const rate = 48000;
const edge = 16;
const audioBitrate = 160000;
const videoBitrate = 100000;
const unavailable = 'Adding sounds needs a browser that can encode AAC and H.264. Try a current desktop browser.';

async function samples(file: File): Promise<AudioBuffer> {
  if (file.size > 200 * 1024 * 1024) throw new Error('The sound file exceeds 200 MB.');
  if (typeof OfflineAudioContext === 'undefined') throw new Error(unavailable);
  const raw = await file.arrayBuffer();
  const pcm = aiffSamples(raw);
  if (!pcm) {
    const decoder = new OfflineAudioContext(2, 1, rate);
    const source = await decoder.decodeAudioData(raw).catch(() => null);
    if (!source) throw new Error('Unable to read this sound. Try WAV, MP3, AAC or AIFF.');
    if (source.numberOfChannels <= 2) return source;
    const stereo = decoder.createBuffer(2, source.length, rate);
    for (const channel of [0, 1]) stereo.getChannelData(channel).set(source.getChannelData(channel));
    return stereo;
  }
  const { sampleRate, planes } = pcm;
  const count = planes[0]?.length ?? 0;
  const context = new OfflineAudioContext(planes.length, Math.ceil((count * rate) / sampleRate), rate);
  const original = context.createBuffer(planes.length, count, sampleRate);
  planes.forEach((data, index) => original.copyToChannel(data, index));
  if (rate === sampleRate) return original;
  const src = context.createBufferSource();
  src.buffer = original;
  src.connect(context.destination);
  src.start();
  return context.startRendering();
}

/** A single thumbnail and an AAC stream let sounds share the browser and offline clip readers. */
export async function encodeSoundFile(file: File): Promise<{ bytes: Uint8Array<ArrayBuffer>; duration: number; edge: number }> {
  const audio = await samples(file);
  const duration = audio.duration;
  if (duration < 0.1 || duration > 180) throw new Error('Choose a sound between 0.1 and 180 seconds long.');
  if (
    !(await canEncodeAudio('aac', { numberOfChannels: audio.numberOfChannels, sampleRate: rate, bitrate: audioBitrate })) ||
    !(await canEncodeVideo('avc', { width: edge, height: edge, bitrate: videoBitrate }))
  )
    throw new Error(unavailable);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = edge;
  canvas.getContext('2d')?.fillRect(0, 0, edge, edge);
  const target = createMp4Output();
  const picture = new CanvasSource(canvas, { codec: 'avc', bitrate: videoBitrate });
  const track = new AudioBufferSource({ codec: 'aac', bitrate: audioBitrate });
  target.output.addVideoTrack(picture);
  target.output.addAudioTrack(track);
  try {
    await target.output.start();
    await picture.add(0, duration);
    picture.close();
    await track.add(audio);
    track.close();
    await target.output.finalize();
  } catch (err) {
    await target.output.cancel().catch(() => undefined);
    throw err;
  }
  const bytes = target.file();
  if (!bytes) throw new Error('The sound encoder returned no samples.');
  return { bytes, duration, edge };
}
