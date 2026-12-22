/**
 * The video shrink worker: reads a video (`probe`) or writes it again to a
 * plan (`encode`). Writing falls back three ways: an H.264 encoder that stops
 * answering is tried again on the Baseline profile, an H.264 write that fails
 * early is tried as VP9 (WebM), and a write that fails over its sound is
 * tried without it. Sound skips an AAC encoder that says it works but fails.
 */

import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  canEncodeVideo,
  Conversion,
  Input,
  Mp4OutputFormat,
  Output,
  WebMOutputFormat,
  type AudioCodec,
  type ConversionAudioOptions,
} from 'mediabunny';
import { defaultTracks, EncoderSilent, firstAudioCodec, installCodecFixes, longestShownSize, watchForSilence } from '../video-codecs/index.ts';
import { SHRINK_SOUND_BITRATE, soundCopyFits, type ShrinkCodec, type ShrinkPlan, type ShrinkProbe } from './plan.ts';
import type { ShrinkAnswer, ShrinkJob, ShrinkSound } from './protocol.ts';

interface ShrinkWorkerScope {
  onmessage: ((event: MessageEvent<ShrinkJob>) => void) | null;
  postMessage(message: ShrinkAnswer, options?: { transfer?: Transferable[] }): void;
}

const scope: ShrinkWorkerScope = self;
const answer = (message: ShrinkAnswer, transfer: Transferable[] = []): void => scope.postMessage(message, { transfer });

/** The encoder took frames and has given nothing back for this long. */
const STALL_MS = 5000;
/** An H.264 write that fails before this much of it is done is tried as VP9. */
const EARLY = 0.1;

const encoders = installCodecFixes();
/** Whether H.264 is held to the Baseline profile for this job (and, through the page, for the next ones). */
let baseline = false;

const openInput = (file: Blob): Input => new Input({ source: new BlobSource(file), formats: ALL_FORMATS });

const SOUND_FOR: Record<ShrinkCodec, AudioCodec[]> = { avc: ['aac', 'opus'], vp9: ['opus'] };
const SOUND_IN: Record<ShrinkCodec, AudioCodec> = { avc: 'aac', vp9: 'opus' };

/** How the sound goes into a `codec` file: written again, copied as it is, or not at all. */
async function soundOptions(input: Input, codec: ShrinkCodec): Promise<ConversionAudioOptions | null> {
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) return null;
    if (typeof AudioEncoder !== 'undefined' && (await track.canDecode())) {
      const numberOfChannels = Math.max(1, Math.min(2, track.numberOfChannels));
      const written = await firstAudioCodec(SOUND_FOR[codec], { numberOfChannels, sampleRate: 48_000, bitrate: SHRINK_SOUND_BITRATE });
      if (written) return { codec: written, numberOfChannels, sampleRate: 48_000, bitrate: SHRINK_SOUND_BITRATE, forceTranscode: true };
    }
    if (track.codec !== SOUND_IN[codec]) return null;
    const [duration, stats] = await Promise.all([track.computeDuration(), track.computePacketStats(120).catch(() => null)]);
    return soundCopyFits(stats?.averageBitrate ?? 0, duration) ? {} : null;
  } catch {
    return null;
  }
}

const even = (value: number): number => Math.max(2, Math.round(value / 2) * 2);

/** The first codec that writes the picture, at the largest of 1080/720/480 short sides it takes. */
async function encodableSizes(width: number, height: number): Promise<{ codec: ShrinkCodec | null; largestShort?: number }> {
  if (typeof VideoEncoder === 'undefined') return { codec: null };
  const short = Math.min(width, height);
  const largest = Math.min(1080, short);
  const sides = [largest, ...[720, 480].filter((side) => side < largest)];
  for (const codec of ['avc', 'vp9'] as const) {
    for (const side of sides) {
      const ok = await canEncodeVideo(codec, { width: even((width * side) / short), height: even((height * side) / short), bitrate: 4_000_000 }).catch(() => false);
      if (ok) return side < largest ? { codec, largestShort: side } : { codec };
    }
  }
  return { codec: null };
}

async function probe(file: Blob, longest: boolean): Promise<ShrinkProbe> {
  const input = openInput(file);
  try {
    const video = await input.getPrimaryVideoTrack();
    if (!video) return { width: 0, height: 0, duration: 0, fps: 0, decodable: false, codec: null, sound: false };
    const [decodable, duration, stats] = await Promise.all([video.canDecode(), input.computeDuration(), video.computePacketStats(120).catch(() => null)]);
    const size = (longest && decodable ? await longestShownSize(video, duration) : null) ?? { width: video.displayWidth, height: video.displayHeight };
    const { codec, largestShort } = await encodableSizes(size.width, size.height);
    const sound = codec !== null && (await soundOptions(input, codec)) !== null;
    return {
      width: size.width,
      height: size.height,
      duration,
      fps: stats?.averagePacketRate ?? 0,
      decodable,
      codec,
      ...(largestShort !== undefined ? { largestShort } : {}),
      sound,
    };
  } finally {
    input.dispose();
  }
}

interface Written {
  bytes: ArrayBuffer;
  type: string;
  sound: ShrinkSound;
}

/** State one `encode` job carries across its tries. */
interface Attempt {
  progress: number;
  /** This try wrote the sound again (so a failure may be the sound's). */
  writingSound: boolean;
}

async function writeOnce(file: Blob, plan: ShrinkPlan, codec: ShrinkCodec, withSound: boolean, attempt: Attempt): Promise<Written> {
  const input = openInput(file);
  attempt.progress = 0;
  encoders.reset(baseline);
  const { silent, stop } = watchForSilence(encoders, STALL_MS);
  let conversion: Conversion | undefined;
  try {
    const hadSound = (await input.getPrimaryAudioTrack().catch(() => null)) !== null;
    const sound = withSound && plan.withSound ? await soundOptions(input, codec) : null;
    attempt.writingSound = sound !== null && sound.codec !== undefined;
    const source = await input.getPrimaryVideoTrack();
    const matrix = source ? (await source.getColorSpace().catch(() => null))?.matrix : null;
    encoders.writeColours(matrix === undefined || matrix === null || matrix === 'bt709');
    const sameSize = source !== null && source.displayWidth === plan.width && source.displayHeight === plan.height;
    const output = defaultTracks(new Output({ format: codec === 'avc' ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(), target: new BufferTarget() }));
    conversion = await Conversion.init({
      input,
      output,
      tracks: 'primary',
      video: {
        codec,
        width: plan.width,
        height: plan.height,
        fit: 'fill',
        allowRotationMetadata: false,
        bitrate: plan.bitrate,
        forceTranscode: true,
        ...(plan.fps !== undefined ? { frameRate: plan.fps } : {}),
        // A Baseline encode at the source's own size could hand the frames through untouched: the crop makes it redraw them.
        ...(baseline && sameSize ? { crop: { left: 0, top: 0, width: plan.width, height: plan.height } } : {}),
      },
      audio: sound ?? { discard: true },
      tags: {},
      showWarnings: false,
    });
    const made = conversion;
    if (!made.isValid || !made.utilizedTracks.some((track) => track.isVideoTrack())) {
      throw new Error(made.discardedTracks.map((track) => track.reason).join(', ') || 'nothing to write');
    }
    let shown = -1;
    made.onProgress = (progress) => {
      const value = Math.floor(progress * 100) / 100;
      if (value === shown) return;
      shown = value;
      attempt.progress = value;
      answer({ kind: 'progress', value });
    };
    await Promise.race([made.execute(), silent]);
    const bytes = output.target.buffer;
    if (!bytes) throw new Error('the encoder wrote nothing');
    const keptSound = made.utilizedTracks.some((track) => track.isAudioTrack());
    return { bytes, type: codec === 'avc' ? 'video/mp4' : 'video/webm', sound: !hadSound ? 'none' : keptSound ? 'kept' : 'dropped' };
  } catch (error) {
    encoders.closeAll();
    void conversion?.cancel().catch(() => undefined);
    throw error;
  } finally {
    stop();
    input.dispose();
  }
}

/** One codec, with the Baseline retry for a stalled H.264 encoder (remembered for later jobs through the page). */
async function writeAs(file: Blob, plan: ShrinkPlan, codec: ShrinkCodec, withSound: boolean, attempt: Attempt): Promise<Written> {
  try {
    return await writeOnce(file, plan, codec, withSound, attempt);
  } catch (error) {
    if (codec !== 'avc' || baseline || !(error instanceof EncoderSilent)) throw error;
    baseline = true;
    return writeOnce(file, plan, codec, withSound, attempt);
  }
}

/** With sound first; a failure (other than a stall) while writing sound is tried again silent. */
async function writeWithSound(file: Blob, plan: ShrinkPlan, codec: ShrinkCodec, attempt: Attempt): Promise<Written> {
  try {
    return await writeAs(file, plan, codec, true, attempt);
  } catch (error) {
    if (!attempt.writingSound || error instanceof EncoderSilent) throw error;
    return writeAs(file, plan, codec, false, attempt);
  }
}

async function vp9Fits(plan: ShrinkPlan): Promise<boolean> {
  const check = canEncodeVideo('vp9', { width: plan.width, height: plan.height, bitrate: plan.bitrate }).catch(() => false);
  return Promise.race([check, new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 2000))]);
}

async function encode(file: Blob, plan: ShrinkPlan): Promise<Written> {
  const attempt: Attempt = { progress: 0, writingSound: false };
  try {
    return await writeWithSound(file, plan, plan.codec, attempt);
  } catch (error) {
    if (plan.codec !== 'avc' || (attempt.progress >= EARLY && !(error instanceof EncoderSilent)) || !(await vp9Fits(plan))) throw error;
    return writeWithSound(file, { ...plan, codec: 'vp9' }, 'vp9', attempt);
  }
}

const failed = (error: unknown): void => answer({ kind: 'failed', message: error instanceof Error ? error.message : String(error) });

scope.onmessage = (event) => {
  const job = event.data;
  if (job.kind === 'probe') {
    probe(job.file, job.longest === true).then((found) => answer({ kind: 'probed', probe: found }), failed);
    return;
  }
  baseline = job.baseline;
  encode(job.file, job.plan).then((written) => answer({ kind: 'encoded', ...written, baseline }, [written.bytes]), failed);
};
