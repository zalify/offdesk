/**
 * WebKit's video decoder, held to how the others behave. Its H.264 decoder can give frames out of order, so they are
 * held briefly and handed on by timestamp. It also stops answering when too many of its frames are still open, so
 * chunks go in only while few are out, until the decoder shows it keeps a queue of its own.
 */

const APPLE_HANDHELDS: ReadonlySet<string> = new Set(['iPad', 'iPhone', 'iPod']);

/** Whether this looks like WebKit (Safari, or any browser on iPhone and iPad). */
export function isAppleWebKit(nav: Pick<Navigator, 'userAgent' | 'vendor'> | undefined = globalThis.navigator): boolean {
  if (!nav) return false;
  if (/apple/i.test(nav.vendor ?? '')) return true;
  if (nav.userAgent.split(/\W+/).some((word) => APPLE_HANDHELDS.has(word))) return true;
  return /AppleWebKit/.test(nav.userAgent) && !/Chrome/.test(nav.userAgent);
}

interface Timed {
  timestamp: number;
  close(): void;
}

/**
 * Keeps up to `size` frames and passes on the earliest whenever there are more. One that waits `idleMs` while the
 * decoder is busy (`busy`) goes on anyway; a frozen page (the timer late by more than `idleMs`) only waits again.
 */
export class FrameOrder<Frame extends Timed> {
  size = 0;
  private held: Frame[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly pass: (frame: Frame) => void;
  private readonly busy: () => boolean;
  private readonly idleMs: number;
  private readonly now: () => number;

  constructor(pass: (frame: Frame) => void, busy: () => boolean, idleMs = 1000, now: () => number = () => performance.now()) {
    this.pass = pass;
    this.busy = busy;
    this.idleMs = idleMs;
    this.now = now;
  }

  get count(): number {
    return this.held.length;
  }

  add(frame: Frame): void {
    const after = this.held.findIndex((held) => held.timestamp > frame.timestamp);
    if (after < 0) this.held.push(frame);
    else this.held.splice(after, 0, frame);
    while (this.held.length > this.size) this.pass(this.held.shift()!);
    this.wait();
  }

  /** Passes on everything held, earliest first. */
  passAll(): void {
    clearTimeout(this.timer);
    for (const frame of this.held.splice(0)) this.pass(frame);
  }

  /** Closes everything held. */
  drop(): void {
    clearTimeout(this.timer);
    for (const frame of this.held.splice(0)) frame.close();
  }

  private wait(): void {
    clearTimeout(this.timer);
    if (this.held.length === 0) return;
    const due = this.now() + this.idleMs;
    this.timer = setTimeout(() => {
      const late = this.now() - due > this.idleMs;
      if (!late && this.busy()) this.pass(this.held.shift()!);
      this.wait();
    }, this.idleMs);
  }
}

export const GATE_LIMIT = 15;
const MOST_EXTRA = 16;
const STARVED_WAIT_MS = 300;
const HELD_WAIT_MS = 1500;

/**
 * Lets chunks into the decoder while fewer than `limit` are out: a chunk is out from when it goes in until its frame
 * comes back and is closed. When chunks wait and nothing moves, one more goes in after a while: soon, and with the
 * limit raised by one, when the decoder has frames to work on but few come back (`floor` or fewer open); later when
 * many are open. `open()` lifts the limit for good.
 */
export class DecoderGate<Chunk> {
  floor = 2;
  private waiting: Chunk[] = [];
  private decoding = 0;
  private open_ = 0;
  private extra = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private whenEmpty: (() => void)[] = [];
  private readonly send: (chunk: Chunk) => void;
  private limit: number;
  private readonly starvedMs: number;
  private readonly heldMs: number;

  constructor(send: (chunk: Chunk) => void, limit = GATE_LIMIT, starvedMs = STARVED_WAIT_MS, heldMs = HELD_WAIT_MS) {
    this.send = send;
    this.limit = limit;
    this.starvedMs = starvedMs;
    this.heldMs = heldMs;
  }

  /** Chunks still waiting to go in. */
  get queued(): number {
    return this.waiting.length;
  }

  add(chunk: Chunk): void {
    if (this.waiting.length === 0 && this.out() < this.limit) this.go(chunk);
    else {
      this.waiting.push(chunk);
      this.watch();
    }
  }

  /** A frame came back. */
  frameOut(): void {
    this.decoding = Math.max(0, this.decoding - 1);
    this.open_ += 1;
    if (this.decoding === 0) {
      this.limit -= this.extra;
      this.extra = 0;
    }
    this.watch();
  }

  /** A frame that came back was closed. */
  frameClosed(): void {
    this.open_ = Math.max(0, this.open_ - 1);
    this.letIn();
  }

  /** Resolves once nothing is waiting. */
  emptied(): Promise<void> {
    if (this.waiting.length === 0) return Promise.resolve();
    return new Promise((resolve) => this.whenEmpty.push(resolve));
  }

  open(): void {
    this.limit = Infinity;
    this.letIn();
  }

  clear(): void {
    this.waiting = [];
    this.decoding = 0;
    this.watch();
  }

  private out(): number {
    return this.decoding + this.open_;
  }

  private go(chunk: Chunk): void {
    this.decoding += 1;
    this.send(chunk);
  }

  private letIn(): void {
    while (this.waiting.length > 0 && this.out() < this.limit) this.go(this.waiting.shift()!);
    this.watch();
  }

  private watch(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.waiting.length === 0) {
      for (const resolve of this.whenEmpty.splice(0)) resolve();
      return;
    }
    const starved = this.decoding > 0 && this.open_ <= this.floor;
    this.timer = setTimeout(
      () => {
        this.timer = undefined;
        if (starved && this.extra < MOST_EXTRA) {
          this.extra += 1;
          this.limit += 1;
        }
        const next = this.waiting.shift();
        if (next !== undefined) this.go(next);
        this.letIn();
      },
      starved ? this.starvedMs : this.heldMs,
    );
  }
}

/** Makes `close()` on `frame` also call `closed`, once. */
function tellOnClose<Frame extends { close(): void }>(frame: Frame, closed: () => void): Frame {
  const close = frame.close.bind(frame);
  let told = false;
  Object.defineProperty(frame, 'close', {
    configurable: true,
    writable: true,
    value: () => {
      try {
        close();
      } finally {
        if (!told) {
          told = true;
          closed();
        }
      }
    },
  });
  return frame;
}

interface DecoderScope {
  VideoDecoder?: typeof VideoDecoder;
}

const queueSizeOf = (Base: typeof VideoDecoder): ((decoder: VideoDecoder) => number) => {
  const getter = Object.getOwnPropertyDescriptor(Base.prototype, 'decodeQueueSize')?.get;
  return (decoder) => Number(getter?.call(decoder) ?? 0);
};

/** On WebKit, puts a `VideoDecoder` in `scope` that orders frames and gates chunks as above. */
const steadied = new WeakSet<DecoderScope>();

export function steadyWebKitDecoder(scope: DecoderScope = globalThis, apple = isAppleWebKit(), idleMs = 1000): void {
  const Base = scope.VideoDecoder;
  if (!apple || typeof Base !== 'function' || steadied.has(scope)) return;
  steadied.add(scope);
  const realQueue = queueSizeOf(Base);

  class SteadyDecoder extends Base {
    private readonly order: FrameOrder<VideoFrame>;
    private readonly gate: DecoderGate<EncodedVideoChunk>;
    private flushes = 0;

    constructor(init: VideoDecoderInit) {
      let self: SteadyDecoder | undefined;
      let queues = false;
      let sawDequeue = false;
      const order = new FrameOrder<VideoFrame>(
        (frame) => init.output(frame),
        () => self !== undefined && (self.flushes > 0 || realQueue(self) > 0),
        idleMs,
      );
      super({
        output: (frame) => {
          if (queues || !self) return order.add(frame);
          const gate = self.gate;
          gate.frameOut();
          order.add(tellOnClose(frame, () => gate.frameClosed()));
        },
        error: (error) => {
          self?.gate.clear();
          order.drop();
          init.error(error);
        },
      });
      self = this;
      this.order = order;
      this.addEventListener('dequeue', () => (sawDequeue = true), { once: true });
      this.gate = new DecoderGate<EncodedVideoChunk>((chunk) => {
        super.decode(chunk);
        if (queues || !sawDequeue || realQueue(this) === 0) return;
        queues = true;
        this.gate.open();
      });
      Object.defineProperty(this, 'decodeQueueSize', {
        configurable: true,
        get: () => realQueue(this) + this.gate.queued,
      });
    }

    override configure(config: VideoDecoderConfig): void {
      this.order.size = /^avc[13]\./.test(config.codec) ? 5 : 0;
      this.gate.floor = this.order.size + 2;
      super.configure(config);
    }

    override decode(chunk: EncodedVideoChunk): void {
      if (this.state === 'configured') this.gate.add(chunk);
      else super.decode(chunk);
    }

    override async flush(): Promise<void> {
      await this.gate.emptied();
      this.flushes += 1;
      try {
        await super.flush();
      } finally {
        this.flushes -= 1;
      }
      this.order.passAll();
    }

    override reset(): void {
      try {
        super.reset();
      } finally {
        this.gate.clear();
        this.order.drop();
      }
    }

    override close(): void {
      try {
        super.close();
      } finally {
        this.gate.clear();
        this.order.drop();
      }
    }
  }

  scope.VideoDecoder = SteadyDecoder;
}
