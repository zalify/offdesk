/**
 * Watches that the stage on show still answers. When it has said nothing for a beat it is pinged; a hidden frame of
 * its own kind (the echo) tells a stage that is busy (the echo is held up with it) from one that is dead (the echo
 * answers, the stage does not). A dead stage is loaded again in a new frame, a few times at most; the count starts
 * again once a film has been up a long while.
 */

export const STAGE_PULSE = {
  /** How often a quiet stage is checked. */
  beatMs: 4_000,
  /** How long a ping is given before the echo is made. */
  answerMs: 1_000,
  /** How long after the echo first answers the stage is pinged again, with the echo. */
  confirmMs: 2_000,
  /** How long an echo is given to answer before another is made (longer each time, up to four times as long). */
  echoMs: 5_000,
  /** How long after a file export's frame lost its canvases the stage is made again. */
  lossMs: 1_500,
} as const;

/** How many times a stage that stopped answering is made again. */
export const STAGE_REMAKES = 3;

/** A film up this long since its stage was last made again has its remakes counted anew. */
export const REMAKES_FORGOTTEN_MS = 300_000;

/** So many frames pulled from a stage made again count its remakes anew. */
export const FRAMES_FORGET_REMAKES = 30;

/** A hidden frame that answers each call (and once as it comes up). */
export interface EchoFrame {
  call(): void;
  dispose(): void;
}

export interface StagePulseIo {
  /** Pings the stage on show. */
  ping(): void;
  /** Makes an echo frame that calls `onEcho` each time it answers. */
  makeEcho(onEcho: () => void): EchoFrame;
  /** Loads the film again in a new frame. */
  remake(): void;
  /** A film is on show and ready, none is loading, and the page is shown or waits on a frame. */
  watching(): boolean;
  now(): number;
}

export type CheckEnd = 'alive' | 'dead' | 'gone';

export class StagePulse {
  readonly #io: StagePulseIo;
  #heard = false;
  #beat: ReturnType<typeof setInterval> | undefined;
  #check: ((how: CheckEnd) => void) | null = null;
  #askers: ((how: CheckEnd) => void)[] = [];
  #remakes = 0;
  #remadeAt = 0;
  #framesSince = 0;

  constructor(io: StagePulseIo) {
    this.#io = io;
  }

  /** How many times the stage was made again since the count last started. */
  get remakes(): number {
    return this.#remakes;
  }

  /** The stage on show said something. */
  heard(): void {
    this.#heard = true;
    if (this.#io.watching() && this.#io.now() - this.#remadeAt > REMAKES_FORGOTTEN_MS) this.#remakes = 0;
    this.#check?.('alive');
  }

  start(): void {
    clearInterval(this.#beat);
    this.#beat = setInterval(() => this.#onBeat(), STAGE_PULSE.beatMs);
  }

  stop(): void {
    clearInterval(this.#beat);
    this.#beat = undefined;
    this.#check?.('gone');
  }

  /** The stage may be made again (it has been fewer times than the most). */
  mayRemake(): boolean {
    return this.#remakes < STAGE_REMAKES;
  }

  /** A check of whether the stage answers is under way. */
  get checking(): boolean {
    return this.#check !== null;
  }

  /** How the check under way ends, or a new one: whether the stage answers, is made again, or went. */
  askAlive(): Promise<CheckEnd> {
    return new Promise((resolve) => {
      this.#askers.push(resolve);
      this.#checkAlive();
    });
  }

  /** A frame was pulled from the stage on show. */
  framePulled(): void {
    this.#framesSince += 1;
    if (this.#framesSince >= FRAMES_FORGET_REMAKES) this.#remakes = 0;
  }

  /** Makes the stage again, when it may be; `why` is said in the console. */
  remake(why = 'stopped answering'): boolean {
    if (!this.mayRemake() || !this.#io.watching()) return false;
    this.#check?.('gone');
    this.#remakes += 1;
    this.#remadeAt = this.#io.now();
    this.#framesSince = 0;
    console.info(`motion: the film’s runner ${why}; it is made again`);
    this.#io.remake();
    return true;
  }

  #onBeat(): void {
    if (!this.#heard && this.#io.watching()) {
      // Once it may not be made again, it is still pinged, so that an answer it gives late is heard.
      if (this.#remakes < STAGE_REMAKES) this.#checkAlive();
      else this.#io.ping();
    }
    this.#heard = false;
  }

  #checkAlive(): void {
    if (this.#check !== null) return;
    let echo: EchoFrame | null = null;
    let answers = 0;
    let made = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const after = (ms: number, then: () => void): void => {
      clearTimeout(timer);
      timer = setTimeout(then, ms);
    };
    const onEcho = (): void => {
      answers += 1;
      if (answers > 1) return end('dead');
      after(STAGE_PULSE.confirmMs, () => {
        this.#io.ping();
        echo?.call();
        after(STAGE_PULSE.echoMs, makeEcho);
      });
    };
    const makeEcho = (): void => {
      echo?.dispose();
      answers = 0;
      echo = this.#io.makeEcho(onEcho);
      after(STAGE_PULSE.echoMs * 2 ** Math.min(made, 2), makeEcho);
      made += 1;
    };
    const end = (how: CheckEnd): void => {
      this.#check = null;
      clearTimeout(timer);
      echo?.dispose();
      echo = null;
      const askers = this.#askers.splice(0);
      if (how === 'dead') this.remake();
      for (const told of askers) told(how);
    };
    this.#check = end;
    this.#io.ping();
    after(STAGE_PULSE.answerMs, makeEcho);
  }
}
