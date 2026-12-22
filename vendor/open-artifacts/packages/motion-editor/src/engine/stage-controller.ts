/**
 * Owns the stage: a sandboxed frame running the stage runtime, and the port to it. A frame loads one film only, so
 * every load builds a new frame; the frame on show stays until the new one is ready, so a change never flashes
 * white. Answers from a frame that is gone, and stale answers (`seq` below the last one heard), are dropped. A frame
 * loads its film without the record of what a person did by hand to how things look, which it is given as it comes up.
 *
 * The frame runs on an opaque origin of its own, or on the page's origin (the `stageSameOrigin` flag), under a policy
 * that loads nothing but what it is given and the page's own files.
 */

import { uiText } from '../i18n/labels.ts';
import { ECHO_DOCUMENT, STAGE_PERMISSIONS, STAGE_PROTOCOL_VERSION, openStagePort, stageDocument, stageSandbox } from '@openartifactsai/motion-stage';
import type { PlaySeconds, RetouchedRecord } from '@openartifactsai/motion-core';
import type { ErrorPhase, HostToStage, LayerSolo, RenderMode, StageFilm, StageOrigin, StagePort, StageToHost, TypingAsk } from '@openartifactsai/motion-stage';
import { mediaForSandbox } from './sandbox-media.ts';
import { videoFlags } from '../host/flags.ts';
import { StageFrameError, StageGoneError } from './frame-errors.ts';
import { STAGE_PULSE, StagePulse, type EchoFrame } from './stage-pulse.ts';
import { ANOTHER_FILM_LOADED, LOAD_TOO_SLOW, NO_FILM_ON_STAGE, STAGE_GONE, STAGE_NAVIGATED, STAGE_VERSION_MISMATCH, frameTimedOut } from './words.ts';

export type ReadyMessage = Extract<StageToHost, { type: 'ready' }>;
export type FrameMessage = Extract<StageToHost, { type: 'frame' }>;

export const STAGE_LOAD_TIMEOUT_MS = 20_000;
export const STAGE_FRAME_TIMEOUT_MS = 15_000;

export interface StageEvents {
  /** A film is on show (the frame that was loading replaced the one before). */
  ready(message: ReadyMessage): void;
  presented(seq: number, t: PlaySeconds, ok: boolean): void;
  error(phase: ErrorPhase, message: string, stack: string): void;
  console(level: 'log' | 'info' | 'warn' | 'error', text: string): void;
  link(href: string): void;
  /** Anything else the stage says (`texts`, `layers`, `looked`, `frame-error` beyond pulls), for later parts of the page. */
  other(message: StageToHost): void;
}

type FrameAsk = Extract<HostToStage, { type: 'frame' }>;

type FramePull = {
  resolve(message: FrameMessage): void;
  reject(error: Error): void;
  /** Gives the pull up as not answered in time. */
  late(): void;
  timer: ReturnType<typeof setTimeout>;
  /** What was asked, to ask a stage made again. */
  ask: FrameAsk;
};

/**
 * Takes a film's failure to load in place of the error event: `true` when it is handled (another film is tried), and
 * the frame that failed is let go without replacing the one on show.
 */
export type LoadFailure = (phase: ErrorPhase, message: string, stack: string) => boolean;

interface StageInstance {
  fetching?: AbortController;
  frame: HTMLIFrameElement;
  port: StagePort | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  film: StageFilm;
  failed: LoadFailure | undefined;
}

export interface StageControllerOptions {
  /** The stage runtime's script text. */
  runtime: string;
  /** The frame's accessible title. */
  title: string;
  events: Partial<StageEvents>;
  /** Where the frames run; the `stageSameOrigin` flag by default. */
  origin?: StageOrigin;
}

/** Set on the element holding the frames while the film plays. */
export const PLAYING_ATTRIBUTE = 'data-animation-playing';

/** The origin the flags give the stage. */
export const flaggedStageOrigin = (): StageOrigin => (videoFlags().stageSameOrigin ? 'same' : 'opaque');

export class StageController {
  readonly #runtime: string;
  readonly #title: string;
  readonly #events: Partial<StageEvents>;
  readonly #origin: StageOrigin;
  #container: HTMLElement | null = null;
  #current: StageInstance | null = null;
  #pending: StageInstance | null = null;
  #film: StageFilm | null = null;
  #failed: LoadFailure | undefined;
  /** What a person did by hand to how things look (`retouched.json`), as last given. */
  #retouched: RetouchedRecord | null = null;
  /** A person's titles, as last given. */
  #titles: string | null = null;
  #tuning: string | null | undefined;
  /** The words being typed on the picture, without a point asked of them; a frame that comes up later is told too. */
  #typing: TypingAsk | null = null;
  #seq = 0;
  #heard = 0;
  readonly #pulls = new Map<number, FramePull>();
  /** A stage on an opaque origin that stops answering is loaded again. */
  readonly #pulse: StagePulse | null;
  /** The stage on show is being made again: the frames asked of it are asked again of the new one. */
  #remaking = false;
  /** A file export's frame lost its canvases where the stage may not be made again: later ones ask whether they are lost now. */
  #lostCanvases = false;
  #lossTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: StageControllerOptions) {
    this.#runtime = options.runtime;
    this.#title = options.title;
    this.#events = options.events;
    this.#origin = options.origin ?? flaggedStageOrigin();
    this.#pulse =
      this.#origin === 'opaque'
        ? new StagePulse({
            ping: () => this.send({ type: 'ping' }),
            makeEcho: (onEcho) => this.#makeEcho(onEcho),
            remake: () => this.#remake(),
            watching: () => this.live && this.#pending === null && (!document.hidden || this.#pulls.size > 0),
            now: () => Date.now(),
          })
        : null;
  }

  /** Where the frames run. */
  get origin(): StageOrigin {
    return this.#origin;
  }

  /** The last `seq` sent. */
  get lastSent(): number {
    return this.#seq;
  }

  /** A film is on show and can be sent renders. */
  get live(): boolean {
    return this.#current?.port != null;
  }

  /** The frames live in `container`; moving a frame reloads it, so a new container loads the film again. */
  attach(container: HTMLElement): void {
    if (this.#container === container) return;
    this.#drop();
    this.#container = container;
    if (this.#film !== null) this.load(this.#film, this.#failed);
  }

  /**
   * Moves the frames into `container` without loading the film again, where the browser keeps a frame's page as it
   * moves (`moveBefore`). false where it cannot, with nothing moved.
   */
  move(container: HTMLElement): boolean {
    const from = this.#container;
    if (from === container) return true;
    const into: HTMLElement & { moveBefore?: (node: Node, child: Node | null) => void } = container;
    const frames = [this.#current?.frame, this.#pending?.frame].filter((frame): frame is HTMLIFrameElement => frame !== undefined && frame.parentElement === from);
    if (from === null || typeof into.moveBefore !== 'function' || !into.isConnected || frames.length === 0 || frames.some((frame) => !frame.isConnected)) return false;
    for (const frame of frames) into.moveBefore(frame, null);
    container.toggleAttribute(PLAYING_ATTRIBUTE, from.hasAttribute(PLAYING_ATTRIBUTE));
    from.removeAttribute(PLAYING_ATTRIBUTE);
    this.#container = container;
    return true;
  }

  detach(container: HTMLElement): void {
    if (this.#container !== container) return;
    this.#drop();
    container.removeAttribute(PLAYING_ATTRIBUTE);
    this.#container = null;
  }

  /**
   * Loads a film in a new frame; the frame on show stays until it is ready. `failed` hears the film's failure to
   * load first (see {@link LoadFailure}).
   */
  load(film: StageFilm, failed?: LoadFailure): void {
    this.#remaking = false;
    this.#film = film;
    this.#failed = failed;
    const container = this.#container;
    if (container === null) return;
    this.#discard(this.#pending);
    const frame = document.createElement('iframe');
    frame.className = 'vid-stage-frame';
    frame.setAttribute('sandbox', stageSandbox(this.#origin));
    frame.setAttribute('allow', STAGE_PERMISSIONS);
    frame.setAttribute('aria-label', this.#title);
    frame.title = this.#title;
    frame.dataset.state = 'loading';
    if (this.#origin === 'same') frame.referrerPolicy = 'no-referrer';
    frame.srcdoc = stageDocument(this.#runtime, this.#origin);
    const instance: StageInstance = { frame, port: null, timer: undefined, film, failed };
    this.#pending = instance;
    let loads = 0;
    frame.addEventListener('load', () => {
      loads += 1;
      // A frame loads its stage once; another load is the film navigating it (a same-origin film may first drop
      // the frame's sandbox), so it is let go and the film loaded afresh.
      if (loads > 1) return this.#navigated(instance);
      if (this.#pending !== instance) return;
      instance.port = openStagePort(frame, (message) => this.#hear(instance, message), undefined, this.#origin);
      this.#arm(instance);
      if (this.#origin === 'same') instance.port?.send({ type: 'load', film });
      else {
        instance.fetching = new AbortController();
        void mediaForSandbox(film, instance.fetching.signal).then((detached) => {
          if (this.#pending === instance) instance.port?.send({type:'load',film:detached});
        }, () => {
          if (this.#pending === instance) this.#loadFailed(instance, uiText('Cannot prepare media for this stage.'), '');
        });
      }
    });
    container.appendChild(frame);
  }

  /** Loads the film on show again in a new frame (after the stage navigated away, or by request). */
  reload(): void {
    if (this.#film !== null) this.load(this.#film, this.#failed);
  }

  send(message: HostToStage): void {
    this.#current?.port?.send(message);
  }

  /**
   * Gives the frame on show the record of what a person did by hand to how things look, when it changed. A frame that
   * comes up later takes it before its `ready` is heard, so what that sets off (a reading of the layers) is asked of
   * the film with the record laid. Give it before the stores tell of it, for the same reason.
   */
  retouch(record: RetouchedRecord | null): void {
    if (JSON.stringify(record) === JSON.stringify(this.#retouched)) return;
    this.#retouched = record;
    this.send({ type: 'retouch', record });
  }

  tune(text: string | null): void {
    if (text === this.#tuning) return;
    this.#tuning = text;
    this.send({ type: 'tune', text });
  }

  /** Gives the frame on show a person's titles (`hand-titles.json`'s text), when they changed; a frame that comes up later takes them too. */
  titles(text: string | null): void {
    if (text === this.#titles) return;
    this.#titles = text;
    this.send({ type: 'titles', text });
  }

  /** Tells the frame what is being typed on the picture (null: nothing any more). */
  typing(ask: TypingAsk | null): void {
    if (ask === null) this.#typing = null;
    else {
      const { at: _point, ...kept } = ask;
      this.#typing = kept;
    }
    this.send({ type: 'typing', ask });
  }

  /** Shows the moment `t`; returns the render's `seq`. */
  render(t: PlaySeconds, playing: boolean, pace = 1): number {
    const seq = ++this.#seq;
    // The frames' holder says whether the film plays, for styles and for checks of the page.
    this.#container?.toggleAttribute(PLAYING_ATTRIBUTE, playing);
    this.send({ type: 'render', seq, t, playing, ...(pace !== 1 ? { pace } : {}) });
    return seq;
  }

  setMode(mode: RenderMode): void {
    if (this.#film !== null) this.#film = { ...this.#film, mode };
    this.send({ type: 'mode', mode });
  }

  /**
   * A snapshot of the stage at `t` (an SVG document). Rejects with a {@link StageFrameError} when the stage fails it,
   * does not answer in time or loads another film meanwhile, and with a {@link StageGoneError} when there is no film.
   */
  pullFrame(request: {
    t: PlaySeconds;
    scale: number;
    smallMedia?: boolean;
    readFx?: boolean;
    smooth?: boolean;
    lift?: boolean;
    solo?: LayerSolo;
    /** A frame of a file export: one whose canvases were lost makes the stage again when it may. */
    forFile?: boolean;
    captions?: boolean;
    check?: boolean;
    toDraw?: PlaySeconds[];
    space?: 'read' | 'end';
    /** Late, it waits this long for the stage to say whether it still answers; one that does gets a frame's time more. */
    moreMs?: number;
  }): Promise<FrameMessage> {
    const port = this.#current?.port;
    if (port == null) return Promise.reject(new StageGoneError(NO_FILM_ON_STAGE));
    const seq = ++this.#seq;
    const lost = request.forFile !== true || this.#pulse === null ? undefined : this.#pulse.mayRemake() ? 'ever' : document.hidden || this.#lostCanvases ? 'now' : undefined;
    const ask: FrameAsk = {
      type: 'frame',
      seq,
      t: request.t,
      scale: request.scale,
      smallMedia: request.smallMedia ?? true,
      readFx: request.readFx ?? false,
      smooth: request.smooth ?? false,
      ...(request.check ? {check:true} : {}),
      ...(request.toDraw ? {toDraw:request.toDraw} : {}),
      ...(request.space ? {space:request.space} : {}),
      ...(request.captions === undefined ? {} : { captions: request.captions }),
      ...(request.lift === true ? { lift: true } : {}),
      ...(request.solo === undefined ? {} : { solo: request.solo }),
      ...(lost === undefined ? {} : { lost }),
    };
    return new Promise<FrameMessage>((resolve, reject) => {
      const giveUp = (): void =>
        this.#settlePull(seq, new StageFrameError(frameTimedOut(request.t, STAGE_FRAME_TIMEOUT_MS / 1000), { hold: true, env: true }));
      // A late frame from a stage that may be made again first asks whether the stage still answers.
      const late = (): void => {
        const pull = this.#pulls.get(seq);
        const pulse = this.#pulse;
        if (pull === undefined || pulse === null || !pulse.mayRemake()) return giveUp();
        const askedAt = Date.now();
        const checking = pulse.checking;
        pull.timer = setTimeout(giveUp, Math.max(request.moreMs ?? 0, STAGE_PULSE.answerMs + 2 * STAGE_PULSE.confirmMs));
        void pulse.askAlive().then((how) => {
          if (this.#pulls.get(seq) !== pull) return;
          clearTimeout(pull.timer);
          const busy = how === 'alive' && request.moreMs !== undefined && (checking || Date.now() - askedAt > STAGE_PULSE.answerMs);
          pull.timer = setTimeout(giveUp, busy ? STAGE_FRAME_TIMEOUT_MS : 0);
        });
      };
      const timer = setTimeout(late, STAGE_FRAME_TIMEOUT_MS);
      this.#pulls.set(seq, { resolve, reject, late, timer, ask });
      port.send(ask);
    });
  }

  dispose(): void {
    this.#pulse?.stop();
    this.#drop();
    this.#container = null;
    this.#film = null;
    this.#failed = undefined;
  }

  #arm(instance: StageInstance): void {
    if (instance.timer !== undefined) clearTimeout(instance.timer);
    instance.timer = setTimeout(() => {
      instance.timer = undefined;
      if (this.#pending !== instance) return;
      this.#loadFailed(instance, LOAD_TOO_SLOW, '');
    }, STAGE_LOAD_TIMEOUT_MS);
  }

  /** A pending film failed to load: tried again as its caller says, else shown as the error. */
  #loadFailed(instance: StageInstance, message: string, stack: string): void {
    this.#remaking = false;
    if (instance.failed?.('load', message, stack) === true) {
      if (this.#pending === instance) this.#discard(instance);
      return;
    }
    this.#promote(instance);
    this.#events.error?.('load', message, stack);
  }

  #navigated(instance: StageInstance): void {
    if (this.#pending === instance) return this.#loadFailed(instance, STAGE_NAVIGATED, '');
    if (this.#current !== instance) return;
    this.#discard(instance);
    // The stage said it was going (`navigating`), and its film is loading again already.
    if (this.#pending === null) this.reload();
  }

  #hear(instance: StageInstance, message: StageToHost): void {
    const isPending = this.#pending === instance;
    if (!isPending && this.#current !== instance) return;
    if (!isPending) this.#pulse?.heard();
    switch (message.type) {
      case 'pong':
        return;
      case 'hello':
        if (message.version !== STAGE_PROTOCOL_VERSION) {
          if (isPending) this.#promote(instance);
          this.#events.error?.('load', STAGE_VERSION_MISMATCH, '');
          return;
        }
        if (isPending) this.#arm(instance);
        return;
      case 'ready':
        if (isPending) {
          this.#promote(instance);
          if (this.#retouched !== null) instance.port?.send({ type: 'retouch', record: this.#retouched });
          if (this.#tuning !== undefined) instance.port?.send({ type: 'tune', text: this.#tuning });
          if (this.#titles !== null) instance.port?.send({ type: 'titles', text: this.#titles });
          if (this.#typing !== null) instance.port?.send({ type: 'typing', ask: this.#typing });
        }
        this.#events.ready?.(message);
        return;
      case 'error':
        if (isPending && message.phase === 'load') return this.#loadFailed(instance, message.message, message.stack);
        this.#events.error?.(message.phase, message.message, message.stack);
        return;
      case 'console':
        this.#events.console?.(message.level, message.text);
        return;
      case 'presented':
        if (isPending || message.seq < this.#heard) return;
        this.#heard = message.seq;
        this.#events.presented?.(message.seq, message.t, message.ok);
        return;
      case 'frame': {
        const ask = this.#pulls.get(message.seq)?.ask;
        if (ask?.lost !== undefined) {
          this.#lostCanvases = false;
          this.#pulse?.framePulled();
        }
        this.#settlePull(message.seq, message);
        return;
      }
      case 'frame-error': {
        const pull = this.#pulls.get(message.seq);
        if (pull === undefined) {
          this.#events.other?.(message);
          return;
        }
        // The stage is made again shortly, and the frame asked again of it.
        if (message.lost === true && pull.ask.lost === 'ever' && this.#pulse?.mayRemake() === true) {
          this.#lossTimer ??= setTimeout(() => {
            this.#lossTimer = undefined;
            if (this.#pulse?.remake('lost its canvases') !== true) this.#rejectPulls(new StageFrameError(message.message, message));
          }, STAGE_PULSE.lossMs);
          return;
        }
        if (message.lost === true && pull.ask.lost === 'now') this.#lostCanvases = true;
        this.#settlePull(message.seq, new StageFrameError(message.message, message));
        return;
      }
      case 'navigating':
        if (!isPending) this.reload();
        return;
      case 'link':
        this.#events.link?.(message.href);
        return;
      case 'texts':
      case 'layers':
      case 'looked':
      case 'clip-sound':
      case 'titles':
      case 'typed':
        this.#events.other?.(message);
        return;
      default: {
        const never: never = message;
        void never;
      }
    }
  }

  #settlePull(seq: number, outcome: FrameMessage | Error): void {
    const pull = this.#pulls.get(seq);
    if (pull === undefined) return;
    this.#pulls.delete(seq);
    clearTimeout(pull.timer);
    // The stage draws its pulls in turn: one asked behind this one has its whole time from now.
    for (const waiting of this.#pulls.values()) {
      clearTimeout(waiting.timer);
      waiting.timer = setTimeout(waiting.late, STAGE_FRAME_TIMEOUT_MS);
    }
    if (outcome instanceof Error) pull.reject(outcome);
    else pull.resolve(outcome);
  }

  #promote(instance: StageInstance): void {
    if (instance.timer !== undefined) clearTimeout(instance.timer);
    instance.timer = undefined;
    if (this.#remaking) this.#askAgain(instance);
    else this.#rejectPulls(new StageFrameError(ANOTHER_FILM_LOADED, { hold: true, env: true }));
    this.#remaking = false;
    this.#discard(this.#current);
    this.#current = instance;
    this.#pending = null;
    this.#heard = this.#seq;
    instance.frame.dataset.state = 'ready';
    this.#pulse?.start();
  }

  /** Loads the film on show again in a new frame, keeping the frames asked of the old one to ask of it. */
  #remake(): void {
    clearTimeout(this.#lossTimer);
    this.#lossTimer = undefined;
    this.reload();
    this.#remaking = this.#pending !== null;
  }

  /** Asks the frames still waiting again, of a stage made again; each has its whole time from now. */
  #askAgain(instance: StageInstance): void {
    for (const pull of this.#pulls.values()) {
      clearTimeout(pull.timer);
      pull.timer = setTimeout(pull.late, STAGE_FRAME_TIMEOUT_MS);
      instance.port?.send(pull.ask);
    }
  }

  /** A hidden frame beside the stage that answers each call; see {@link StagePulse}. */
  #makeEcho(onEcho: () => void): EchoFrame {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', stageSandbox('opaque'));
    frame.setAttribute('aria-hidden', 'true');
    frame.setAttribute('inert', '');
    frame.tabIndex = -1;
    frame.dataset.stageEcho = '';
    Object.assign(frame.style, { position: 'fixed', left: '-10000px', top: '0', width: '4px', height: '4px', border: '0', opacity: '0', pointerEvents: 'none' });
    const listen = (event: MessageEvent): void => {
      if (event.source !== null && event.source === frame.contentWindow) onEcho();
    };
    window.addEventListener('message', listen);
    frame.srcdoc = ECHO_DOCUMENT;
    document.body.appendChild(frame);
    return {
      call: () => frame.contentWindow?.postMessage(0, '*'),
      dispose: () => {
        window.removeEventListener('message', listen);
        frame.remove();
      },
    };
  }

  #rejectPulls(error: Error): void {
    for (const seq of [...this.#pulls.keys()]) this.#settlePull(seq, error);
  }

  #discard(instance: StageInstance | null): void {
    if (instance === null) return;
    if (instance.timer !== undefined) clearTimeout(instance.timer);
    instance.port?.close();
    instance.fetching?.abort();
    instance.frame.remove();
    if (this.#pending === instance) this.#pending = null;
    if (this.#current === instance) this.#current = null;
  }

  #drop(): void {
    this.#pulse?.stop();
    clearTimeout(this.#lossTimer);
    this.#lossTimer = undefined;
    this.#remaking = false;
    this.#rejectPulls(new StageGoneError(STAGE_GONE));
    this.#discard(this.#pending);
    this.#discard(this.#current);
  }
}
