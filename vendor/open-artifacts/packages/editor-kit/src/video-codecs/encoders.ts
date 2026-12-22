/**
 * The browser's video encoder, wrapped for the shrink and convert workers: it counts frames in and chunks out (to
 * notice an encoder that has gone quiet), can be held to the H.264 Baseline profile, fixes the decoder config it hands
 * out, and on WebKit stops the producer from piling frames into an encoder that doesn't queue them itself. Firefox's
 * desktop H.264 encoder gets its RGB frames as I420 so their colours come out right.
 */

import { baselineCodec } from '../video-shrink/plan.ts';
import { fixDecoderConfig } from './avc-config.ts';
import { rgbaToI420 } from './i420.ts';
import { isAppleWebKit } from './webkit-decoder.ts';

interface EncoderScope {
  VideoEncoder?: typeof VideoEncoder;
}

/** Frames WebKit's encoder may be ahead by before it counts as queued. */
const AHEAD = 4;
/** Queue size at which the producer waits. */
const QUEUE_LIMIT = 4;
const NUDGE_MS = 250;
const MOST_NUDGES = 8;

interface Count {
  in: number;
  out: number;
  /** When the oldest frame still unanswered went in; null when every frame has been answered. */
  waitingSince: number | null;
}

/** What the workers can ask of the encoders made since the last {@link EncoderWatch.reset}. */
export interface EncoderWatch {
  /** An encoder has held a frame for `ms` without answering. */
  stalled(ms: number): boolean;
  /** Starts every wait again from now (after the page was frozen). */
  rewind(): void;
  /** Forgets the encoders so far; with `baseline`, H.264 is written on the Baseline profile. */
  reset(baseline: boolean): void;
  /** Whether WebKit's H.264 parameter sets get the BT.709 colour description written in. */
  writeColours(on: boolean): void;
  closeAll(): void;
}

let watching: EncoderWatch | undefined;

/** Puts the counting encoder in `scope` (once) and answers its controls. */
export function watchEncoders(scope: EncoderScope = globalThis, apple = isAppleWebKit()): EncoderWatch {
  if (watching) return watching;
  const Base = scope.VideoEncoder;
  const counts = new Map<VideoEncoder, Count>();
  const baselineOnly = new Set<string>();
  const options = { baseline: false, writeColours: true };
  const userAgent = globalThis.navigator?.userAgent ?? '';

  if (typeof Base === 'function') {
    const Native: typeof VideoEncoder = Base;
    const realQueue = Object.getOwnPropertyDescriptor(Native.prototype, 'encodeQueueSize')?.get;

    class WatchedEncoder extends Native {
      static override async isConfigSupported(config: VideoEncoderConfig): Promise<VideoEncoderSupport> {
        const answer = await Native.isConfigSupported(config);
        const baseline = baselineCodec(config.codec);
        if (answer.supported === true || baseline === config.codec) return answer;
        const plain = await Native.isConfigSupported({ ...config, codec: baseline }).catch(() => null);
        if (plain?.supported !== true) return answer;
        baselineOnly.add(config.codec);
        return { supported: true, config };
      }

      private readonly count: Count = { in: 0, out: 0, waitingSince: null };
      private readonly pace: WebKitPace | null;

      constructor(init: VideoEncoderInit) {
        let pace: WebKitPace | null = null;
        let self: WatchedEncoder | undefined;
        super({
          output: (chunk, metadata) => {
            if (self) {
              self.count.out += 1;
              self.count.waitingSince = self.count.out >= self.count.in ? null : performance.now();
            }
            fixDecoderConfig(metadata?.decoderConfig, { writeColours: options.writeColours, userAgent });
            init.output(chunk, metadata);
            pace?.answered();
          },
          error: (error) => {
            init.error(error);
            pace?.failed();
          },
        });
        self = this;
        counts.set(this, this.count);
        const queue = (): number => Number(realQueue?.call(this) ?? 0);
        pace = apple ? new WebKitPace(this, this.count, queue) : null;
        this.pace = pace;
      }

      override configure(config: VideoEncoderConfig): void {
        const plain = options.baseline || baselineOnly.has(config.codec);
        super.configure(plain ? { ...config, codec: baselineCodec(config.codec) } : config);
      }

      override encode(frame: VideoFrame, encodeOptions?: VideoEncoderEncodeOptions): void {
        this.count.in += 1;
        this.count.waitingSince ??= performance.now();
        super.encode(frame, encodeOptions);
        this.pace?.afterEncode();
      }

      override close(): void {
        try {
          super.close();
        } finally {
          this.pace?.closed();
        }
      }
    }

    scope.VideoEncoder = WatchedEncoder;
  }

  watching = {
    stalled(ms) {
      const now = performance.now();
      for (const [encoder, count] of counts) {
        if (encoder.state !== 'closed' && count.waitingSince !== null && now - count.waitingSince >= ms) return true;
      }
      return false;
    },
    rewind() {
      const now = performance.now();
      for (const count of counts.values()) if (count.waitingSince !== null) count.waitingSince = now;
    },
    reset(baseline) {
      counts.clear();
      options.baseline = baseline;
      options.writeColours = true;
    },
    writeColours(on) {
      options.writeColours = on;
    },
    closeAll() {
      for (const encoder of counts.keys()) {
        try {
          if (encoder.state !== 'closed') encoder.close();
        } catch {
          // Already gone.
        }
      }
    },
  };
  return watching;
}

/**
 * WebKit's encoder may take every frame at once and report an empty queue, so a producer that waits on
 * `encodeQueueSize` never waits. Until the encoder is seen with a queue of its own, the queue size counts frames in
 * that haven't come out (less a few), the encoder's own `dequeue` events are held back while that is full, and a
 * `dequeue` is sent whenever a chunk comes out (and after a short wait, a few times, when nothing does).
 */
class WebKitPace {
  private trusted = false;
  private sawDequeue = false;
  private nudge: ReturnType<typeof setTimeout> | undefined;
  private nudges = 0;
  private readonly ours = new WeakSet<Event>();
  private readonly encoder: VideoEncoder;
  private readonly count: Count;
  private readonly queue: () => number;

  constructor(encoder: VideoEncoder, count: Count, queue: () => number) {
    this.encoder = encoder;
    this.count = count;
    this.queue = queue;
    encoder.addEventListener('dequeue', (event) => {
      if (this.ours.has(event)) return;
      this.sawDequeue = true;
      if (!this.trusted && this.ahead() >= QUEUE_LIMIT && encoder.state === 'configured') event.stopImmediatePropagation();
    });
    Object.defineProperty(encoder, 'encodeQueueSize', {
      configurable: true,
      get: () => this.size(),
    });
  }

  answered(): void {
    if (this.trusted) return;
    this.stopNudge();
    this.nudges = 0;
    this.dequeue();
  }

  failed(): void {
    if (!this.trusted) this.dequeue();
  }

  afterEncode(): void {
    if (!this.trusted && this.sawDequeue && this.queue() > 0) this.trusted = true;
  }

  closed(): void {
    this.stopNudge();
    if (!this.trusted) this.dequeue();
  }

  private ahead(): number {
    return Math.max(0, this.count.in - this.count.out - AHEAD);
  }

  private size(): number {
    if (this.trusted) return this.queue();
    const size = Math.max(this.queue(), this.ahead());
    if (size >= QUEUE_LIMIT && this.nudge === undefined && this.nudges < MOST_NUDGES && this.encoder.state === 'configured') {
      this.nudge = setTimeout(() => {
        this.nudge = undefined;
        this.nudges += 1;
        this.dequeue();
      }, NUDGE_MS);
    }
    return size;
  }

  private stopNudge(): void {
    clearTimeout(this.nudge);
    this.nudge = undefined;
  }

  private dequeue(): void {
    const event = new Event('dequeue');
    this.ours.add(event);
    this.encoder.dispatchEvent(event);
  }
}

/** A canvas whose pixels read back as drawn (privacy settings may add noise); null when they don't. */
function readableContext(width: number, height: number): OffscreenCanvasRenderingContext2D | null {
  const context = new OffscreenCanvas(width, height).getContext('2d', { alpha: false, willReadFrequently: true });
  if (!context) return null;
  context.globalCompositeOperation = 'copy';
  const probe = [40, 170, 100] as const;
  context.fillStyle = `rgb(${probe.join(', ')})`;
  context.fillRect(0, 0, width, height);
  const read = context.getImageData(0, 0, 1, 1).data;
  const off = probe.reduce((sum, value, index) => sum + Math.abs((read[index] ?? 0) - value), 0);
  return off <= 6 ? context : null;
}

const isFirefoxDesktop = (userAgent: string): boolean => /Gecko\/\d/.test(userAgent) && !/Android/.test(userAgent);

let i420Installed = false;

/** On desktop Firefox, puts an encoder in `scope` that hands its H.264 encoder RGB frames as I420. */
export function firefoxI420Frames(scope: EncoderScope = globalThis, userAgent = globalThis.navigator?.userAgent ?? ''): void {
  const Base = scope.VideoEncoder;
  if (i420Installed || typeof Base !== 'function' || !isFirefoxDesktop(userAgent)) return;
  i420Installed = true;

  class I420Encoder extends Base {
    private h264 = false;
    private gaveUp = false;
    private context: OffscreenCanvasRenderingContext2D | null = null;
    private planes: Uint8Array | null = null;

    override configure(config: VideoEncoderConfig): void {
      super.configure(config);
      this.h264 = config.codec.startsWith('avc1');
    }

    override encode(frame: VideoFrame, options?: VideoEncoderEncodeOptions): void {
      const converted = this.h264 ? this.asI420(frame) : null;
      try {
        super.encode(converted ?? frame, options);
      } finally {
        converted?.close();
      }
    }

    private asI420(frame: VideoFrame): VideoFrame | null {
      const width = frame.displayWidth;
      const height = frame.displayHeight;
      if (this.gaveUp || !/^(RGB|BGR)/.test(frame.format ?? '') || width % 2 !== 0 || height % 2 !== 0) return null;
      try {
        if (this.context?.canvas.width !== width || this.context.canvas.height !== height) {
          this.context = readableContext(width, height);
          this.planes = new Uint8Array((width * height * 3) / 2);
        }
        const { context, planes } = this;
        if (!context || !planes) throw new Error('the canvas cannot be read back');
        context.drawImage(frame, 0, 0, width, height);
        rgbaToI420(context.getImageData(0, 0, width, height).data, width, height, planes);
        return new VideoFrame(planes, {
          format: 'I420',
          codedWidth: width,
          codedHeight: height,
          timestamp: frame.timestamp,
          ...(frame.duration !== null ? { duration: frame.duration } : {}),
          colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false },
        });
      } catch {
        this.gaveUp = true;
        return null;
      }
    }
  }

  scope.VideoEncoder = I420Encoder;
}
