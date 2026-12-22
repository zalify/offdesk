import { AudioBufferSource, CanvasSource } from 'mediabunny';
import type { EncodedPacket } from 'mediabunny';
import { EncoderFailure, EncoderSilentError, ExportCheckError, SkippedVideoFramesError, asError, exportAbortError, isAborted } from '../errors.ts';
import { paintWhole } from '../paint-whole.ts';
import { afterFrames, renderExportFrames, type Headway } from '../frames.ts';
import { EXPORT_AUDIO_BITRATE } from '../plan.ts';
import type { ExportFrame, ExportProgress, HeldFrames } from '../types.ts';
import { settledVisibility, withVisibleTimeout } from '../visibility.ts';
import type { EncodeTryListener, HiddenWatch } from '../visibility.ts';
import { words } from '../words.ts';
import { BASELINE_ONLY_ATTEMPTS, FIRST_ATTEMPT, encoderAttemptOptions, isQualityBaseline } from './attempts.ts';
import type { EncoderAttempt, EncoderMemory } from './attempts.ts';
import { avcDecodesInOrder, repairAvcColorSpace } from './avc.ts';
import { onPhone, onWebKitPhone, stopIfLost, watchCanvasLoss } from '../canvas-loss.ts';
import { undoubleAvcHeaders } from '@openartifactsai/editor-kit/video-codecs';
import type { VideoPlan } from './format.ts';
import { createMp4Output, fileOutput } from './output.ts';

/** Errors a hardware encoder throws when it breaks: another set-up may work. */
const RETRYABLE_ENCODER_ERRORS: readonly string[] = ['OperationError', 'EncodingError'];
export const SUPERSAMPLE_SCALE = 2;
/** How long a strict try waits for the packets of the frames before the one it sends. */
const PACKET_GAP_MS = 20_000;
/** How long frames still wait once a hidden page is shown, and how long a sent frame's packet is waited for. */
const SHOWN_SETTLE_MS = 1500;
/** How many times more a frame whose packet did not come is sent. */
const FRAME_RESENDS = 3;

export interface VideoEncodeOptions {
  plan: VideoPlan;
  destination?: import('../types.ts').MovieDestination;
  frame: ExportFrame;
  inspect?: (bitmap: ImageBitmap | null, index: number) => void;
  /** The film's sound, rendered while the frames are drawn (every try waits for the same one); null for a silent file. */
  audio: Promise<AudioBuffer> | null;
  /** How far the sound's render has come, said while the file waits for it after the frames. */
  audioHeadway?: Headway;
  supersample?: boolean;
  /** How long the encoder may stay silent, while the page is visible, before the try is given up. */
  firstPacketMs?: number;
  /** A set-up that breaks is followed by the next. */
  nextOnBreak?: boolean;
  /** The colour range is read from the stream, not trusted from the encoder. */
  rangeFromStream?: boolean;
  /** After every set-up put nothing out, one more try in software. */
  lastInSoftware?: boolean;
  /** An encoder that puts out nothing more for this long, after its first packet, has stopped; 0 never. */
  stoppedMs?: number;
  /** A video that comes out short of frames after the page was hidden is made once more. */
  redoShort?: boolean;
  /** Frames wait while the page is hidden, and a moment after it is shown. */
  holdHidden?: boolean;
  /** A supersampled frame slow to draw sends the frames after it to 1× for a while. */
  slowFrames?: boolean;
  /** A last try in software that works (or is cancelled, or hidden) is where the next video starts. */
  keepSoftware?: boolean;
  onTry?: EncodeTryListener;
  stalls?: number;
  page?: Document;
  memory: EncoderMemory;
  onProgress?: (progress: ExportProgress) => void;
  signal?: AbortSignal;
}

export interface VideoAttemptResult {
  bytes: Uint8Array<ArrayBuffer>;
  held: HeldFrames;
}

export interface AttemptContext {
  attempt: EncoderAttempt;
  preferSoftware: boolean;
  retried: boolean;
  hidden: HiddenWatch;
  reordered(): void;
}

const startsAtItsClock = (): boolean => typeof navigator !== 'undefined' && /Gecko\/\d/.test(navigator.userAgent);

/** Some encoders write each parameter set's header byte twice; the decoders then refuse the file. */
function writeHeadersOnce(config: VideoDecoderConfig | undefined): void {
  const description = config?.description;
  if (config === undefined || description === undefined) return;
  const bytes = ArrayBuffer.isView(description) ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength) : new Uint8Array(description);
  const fixed = undoubleAvcHeaders(bytes);
  if (fixed !== null) config.description = fixed;
}

function makeCanvas(width: number, height: number): HTMLCanvasElement | OffscreenCanvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function context2d(canvas: HTMLCanvasElement | OffscreenCanvas): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null {
  return canvas instanceof HTMLCanvasElement ? canvas.getContext('2d', { alpha: false }) : canvas.getContext('2d', { alpha: false });
}

/** One try at the video with one encoder set-up. */
export async function encodeVideoAttempt(options: VideoEncodeOptions, context: AttemptContext): Promise<VideoAttemptResult> {
  const { plan, signal, memory } = options;
  const { attempt } = context;
  const isFirst = attempt === FIRST_ATTEMPT || (plan.format.baselineOnly === true && attempt === BASELINE_ONLY_ATTEMPTS[0]);
  // Frames the encoder skipped send the next export back to the first attempt, unless that is the one that skipped them.
  const offFirst = attempt !== FIRST_ATTEMPT;
  const onProgress = options.onProgress ?? (() => undefined);
  const canvas = makeCanvas(plan.width, plan.height);
  const draw = context2d(canvas);
  if (draw === null) throw new ExportCheckError(words.noCanvas, 'no_canvas');
  const lost = watchCanvasLoss(canvas, draw);
  draw.imageSmoothingEnabled = true;
  draw.imageSmoothingQuality = 'high';
  const { output, file } = options.destination ? await fileOutput(options.destination) : createMp4Output();
  const controller = new AbortController();
  let packets = 0;
  let packetBytes = 0;
  let lastTimestamp = Number.NEGATIVE_INFINITY;
  let warnedOutOfOrder = false;
  let inOrder: boolean | undefined;
  // The latest frame a packet came for, and the frame sent again (whose second packet is not counted).
  let latestFrame = -1;
  let resentFrame = -1;
  // After an encoder stopped part way, a quality Baseline try loses no frame and keeps them in order, or fails.
  const strict = memory.pastStuck === true && options.nextOnBreak === true && isQualityBaseline(attempt);
  let waitsForPackets = strict;
  let packetCame: () => void = () => undefined;
  const packetsUpTo = (count: number): Promise<void> | undefined =>
    !waitsForPackets || packets >= count
      ? undefined
      : new Promise<void>((resolve) => {
          const gap = setTimeout(() => {
            if (controller.signal.aborted) return;
            waitsForPackets = false;
            resolve();
          }, PACKET_GAP_MS);
          packetCame = () => {
            if (packets < count) return;
            clearTimeout(gap);
            resolve();
          };
        });
  const failIfStrict = (count = 0): void => {
    if (strict && (warnedOutOfOrder || packets < count)) throw new EncoderFailure(new DOMException('The encoder lost or reordered frames', 'EncodingError'));
  };
  // Firefox starts the stream where its clock was, not at 0: the packets are moved back to it.
  let shift: number | undefined = startsAtItsClock() ? undefined : 0;
  const onEncodedPacket = (packet: EncodedPacket, meta: EncodedVideoChunkMetadata | undefined): void => {
    shift ??= packet.timestamp;
    if (shift > 0) Reflect.set(packet, 'timestamp', Math.max(0, packet.timestamp - shift));
    writeHeadersOnce(meta?.decoderConfig);
    if (options.rangeFromStream === true) repairAvcColorSpace(meta?.decoderConfig);
    const number = Math.round(packet.timestamp * plan.fps);
    if (number !== resentFrame || number !== latestFrame) packets++;
    latestFrame = Math.max(latestFrame, number);
    packetBytes += packet.byteLength;
    if (controller.signal.aborted) return;
    packetCame();
    memory.preferred = attempt;
    inOrder ??= avcDecodesInOrder(meta?.decoderConfig);
    if (packet.timestamp < lastTimestamp && inOrder === true && !warnedOutOfOrder && strict) warnedOutOfOrder = true;
    else if (packet.timestamp < lastTimestamp && inOrder === true && !warnedOutOfOrder) {
      warnedOutOfOrder = true;
      console.info(`video export: the encoder began to send frames out of order at about frame ${packets} of ${plan.frames} (set-up ${JSON.stringify(attempt)})`);
      context.reordered();
    }
    lastTimestamp = packet.timestamp;
  };
  const videoSource = new CanvasSource(canvas, {
    codec: plan.format.videoCodec,
    bitrate: plan.videoBitrate,
    keyFrameInterval: 2,
    ...encoderAttemptOptions(attempt, plan, context.preferSoftware),
    onEncodedPacket,
  });
  output.addVideoTrack(videoSource, { frameRate: plan.fps, ...(options.destination ? { maximumPacketCount: plan.frames * 2 + 16 } : {}) });
  const audioSource =
    options.audio !== null && plan.format.audioCodec !== null
      ? new AudioBufferSource({ codec: plan.format.audioCodec, bitrate: EXPORT_AUDIO_BITRATE })
      : null;
  if (audioSource !== null)
    output.addAudioTrack(audioSource, options.destination ? { maximumPacketCount: Math.ceil((plan.frames / plan.fps) * 100) + 256 } : {});
  const sound = audioSource !== null && options.audio !== null ? options.audio : null;
  const soundAfterFrames = sound === null ? null : afterFrames(sound, plan.frames, onProgress, signal, options.audioHeadway);

  let rejectEncoder: (reason: unknown) => void = () => undefined;
  const encoderAborted = new Promise<never>((_resolve, reject) => {
    rejectEncoder = reject;
  });
  encoderAborted.catch(() => undefined);
  let cancelled: Promise<void> | undefined;
  const abortEncoding = (): void => {
    cancelled = output.cancel().catch(() => undefined);
    rejectEncoder(exportAbortError());
  };
  signal?.addEventListener('abort', abortEncoding, { once: true });

  const firstPacketMs = options.firstPacketMs ?? 0;
  const waitForFirstPacket = (operation: Promise<void>): Promise<void> =>
    packets > 0 || firstPacketMs <= 0
      ? operation
      : new Promise<void>((resolve, reject) => {
          withVisibleTimeout(
            operation,
            firstPacketMs,
            () => {
              if (packets === 0) reject(new EncoderSilentError());
            },
            controller.signal,
            options.page,
          ).then(resolve, reject);
        });
  const watchStopped = (operation: Promise<void>): Promise<void> => {
    const stoppedMs = options.stoppedMs ?? 0;
    if (stoppedMs <= 0) return operation;
    const page = options.page ?? document;
    const evenHidden = !onPhone();
    return new Promise<void>((resolve, reject) => {
      let seen = packets;
      let quiet = 0;
      const timer = setInterval(() => {
        if (packets === 0 || packets !== seen || (page.hidden && !evenHidden)) {
          seen = packets;
          quiet = 0;
        } else if (++quiet === 4) reject(new DOMException('The encoder stopped putting out frames', 'OperationError'));
      }, stoppedMs / 4);
      const stop = (): void => {
        clearInterval(timer);
        controller.signal.removeEventListener('abort', stop);
      };
      controller.signal.addEventListener('abort', stop);
      operation.then(resolve, reject).finally(stop);
    });
  };
  const run = (operation: Promise<void>, finishing = false): Promise<void> =>
    Promise.race([watchStopped(waitForFirstPacket(operation)), encoderAborted]).catch((error: unknown) => {
      if (error instanceof EncoderSilentError) throw error;
      if (
        options.nextOnBreak === true &&
        error instanceof DOMException &&
        RETRYABLE_ENCODER_ERRORS.includes(error.name) &&
        !finishing &&
        !context.hidden.seen()
      )
        throw new EncoderFailure(error);
      throw (!isFirst || context.retried) && packets === 0 ? new EncoderSilentError(error) : error;
    });

  const page = options.page ?? document;
  const settled = options.holdHidden === true && onWebKitPhone() ? settledVisibility(SHOWN_SETTLE_MS, controller.signal, page) : undefined;
  const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
  /** Whether frame `index`'s packet comes within a moment, the page staying shown. */
  const cameSoon = async (index: number): Promise<boolean> => {
    const giveUpAt = performance.now() + SHOWN_SETTLE_MS;
    while (latestFrame < index && !page.hidden && performance.now() < giveUpAt) await Promise.race([pause(10), encoderAborted]);
    return latestFrame >= index;
  };
  // A frame sent after the page settled, whose packet then does not come while the one before it did, goes again.
  const sendFrame = async (index: number): Promise<void> => {
    await Promise.race([packetsUpTo(index - 1), encoderAborted]);
    for (let sends = 0; sends <= FRAME_RESENDS; sends++) {
      const settling = settled?.();
      await Promise.race([settling, encoderAborted]);
      const again = sends > 0;
      if (again && latestFrame >= index) return;
      failIfStrict();
      stopIfLost(lost, signal);
      const onlyThisMissing = index > 0 && latestFrame === index - 1;
      if (again) resentFrame = index;
      await run(Promise.resolve().then(() => videoSource.add(index / plan.fps, 1 / plan.fps)));
      if ((settling === undefined && !again) || !onlyThisMissing || sends === FRAME_RESENDS) return;
      if (await cameSoon(index)) return;
    }
  };
  const closeVideo = async (): Promise<void> => {
    await Promise.race([settled?.(), encoderAborted]);
    videoSource.close();
  };

  let held: HeldFrames;
  try {
    await output.start();
    held = await renderExportFrames({
      plan,
      frame: options.frame,
      scale: options.supersample === true ? SUPERSAMPLE_SCALE : 1,
      ...(options.slowFrames === true ? { slowFrames: true } : {}),
      ...(signal !== undefined ? { signal } : {}),
      ...(options.page !== undefined ? { page: options.page } : {}),
      ...(options.stalls !== undefined ? { stalls: options.stalls } : {}),
      onProgress: (progress) => onProgress({ ...progress, packets, bytes: packetBytes }),
      draw: (bitmap, index) => {
        options.inspect?.(bitmap, index);
        // A frame that did not come keeps the one before it; only the very first is drawn black.
        if (bitmap !== null || index === 0) paintWhole(draw, bitmap, '#000');
      },
      commit: (index) => {
        stopIfLost(lost, signal);
        return sendFrame(index);
      },
      ...(sound !== null ? { alongside: sound } : {}),
    });
    stopIfLost(lost, signal);
    const buffer = soundAfterFrames === null ? null : await soundAfterFrames();
    onProgress({ done: plan.frames, total: plan.frames, phase: 'mux' });
    if (audioSource !== null && buffer !== null) {
      await audioSource.add(buffer);
      audioSource.close();
    }
    await closeVideo();
    await run(output.finalize(), audioSource !== null);
    if (isAborted(signal)) throw exportAbortError();
    if (packets === 0) throw new EncoderSilentError();
    const skipped = plan.frames - packets;
    failIfStrict(plan.frames);
    if (skipped > 0 && offFirst) {
      memory.preferred = FIRST_ATTEMPT;
      throw new SkippedVideoFramesError(skipped, plan.frames);
    }
    if (options.redoShort === true && !memory.redidShort && skipped > 1 && context.hidden.seen()) {
      memory.redidShort = true;
      const lost = new DOMException('The encoder lost frames', 'EncodingError');
      throw options.nextOnBreak === true ? new EncoderFailure(lost) : lost;
    }
    memory.redidShort = false;
  } catch (error) {
    await cancelled;
    if (output.state !== 'canceled' && output.state !== 'finalized') await output.cancel().catch(() => undefined);
    if (isAborted(signal)) throw exportAbortError();
    throw asError(error);
  } finally {
    controller.abort();
    signal?.removeEventListener('abort', abortEncoding);
  }
  const bytes = file();
  if (bytes === null) throw new ExportCheckError(words.noOutput, 'no_output');
  return { bytes, held };
}
