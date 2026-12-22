/**
 * Videos over the upload limit are written again smaller before they are
 * stored: one at a time, in a worker, in order. While any are queued, the
 * tab asks before it is closed and holds a web lock so the browser does not
 * put it to sleep. The progress notice reads {@link useVideoShrink}.
 */

import { create } from 'zustand';
import {
  firstShrinkPlan,
  SHRINK_ATTEMPTS,
  SHRINK_WORDS,
  shrinkTarget,
  smallerShrinkPlan,
  videoLimit,
  type ShrinkFailure,
  type ShrinkPlan,
  type ShrinkProbe,
} from './plan.ts';
import type { ShrinkAnswer, ShrinkJob, ShrinkSound } from './protocol.ts';

/** What the notice shows of one queued video. */
export interface ShrinkEntry {
  id: number;
  name: string;
  phase: 'queued' | 'shrinking' | 'placing';
  /** 1 for the first try. */
  attempt: number;
  /** 0–1 through the current try. */
  progress: number;
  /** Done, and held until the text box being edited is left. */
  waiting: boolean;
}

export const useVideoShrink = create<{ jobs: ShrinkEntry[] }>(() => ({ jobs: [] }));

/** The video could not be made small enough (or, `sound-dropped`, only without its sound). */
export class ShrinkFailed extends Error {
  readonly failure: ShrinkFailure;
  constructor(failure: ShrinkFailure) {
    super(failure);
    this.failure = failure;
  }
}

/** The person cancelled it from the notice. */
export class ShrinkCancelled extends Error {
  constructor() {
    super('cancelled');
  }
}

/** The worker could not be started. */
export class EncoderMissing extends Error {
  constructor() {
    super(SHRINK_WORDS.encoderMissing);
  }
}

export interface ShrunkVideo {
  file: File;
  sound: ShrinkSound;
}

/** A queued shrink: its result, and `placed()` to call once the result is placed (or given up). */
export interface ShrinkTicket {
  id: number;
  result: Promise<ShrunkVideo>;
  placed(): void;
  /** Lets a shrunk video go from the queue while placing it waits on the person: it stops showing and holding the tab. */
  rest(): void;
  /** Takes a resting video up again as being placed; `false` once it was placed or cancelled. */
  resume(): boolean;
}

/** Whether this browser can shrink videos at all. */
export function canShrinkVideos(): boolean {
  return typeof Worker === 'function' && typeof VideoEncoder !== 'undefined';
}

/** What a job needs of a worker (tests give their own). */
export interface ShrinkWorkerPort {
  onmessage: ((event: MessageEvent<ShrinkAnswer>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(job: ShrinkJob): void;
  terminate(): void;
}

let startWorker = (): ShrinkWorkerPort => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'video-shrink' });

/** Replaces how workers are made (tests). */
export function setShrinkWorkerFactory(make: () => ShrinkWorkerPort): void {
  startWorker = make;
}

/** How long a worker may stay silent: a probe answers once, an encode reports progress as it goes. */
const PROBE_QUIET_MS = 30_000;
const ENCODE_QUIET_MS = 90_000;
/** When a worker that never answered is started again, and for how long that is tried. */
export const WORKER_RETRY_MS = [1500, 6000] as const;
const WORKER_RETRY_WINDOW_MS = 30_000;

class WorkerFailedToStart extends Error {}

/** An H.264 encoder that needed the Baseline profile once gets it from then on. */
let useBaseline = false;

type Outcome = Exclude<ShrinkAnswer, { kind: 'progress' | 'failed' }>;

/** Runs one job in a new worker; a worker that errors before its first answer rejects with {@link WorkerFailedToStart}. */
function runOnce(job: ShrinkJob, quietMs: number, signal: AbortSignal, onProgress: (value: number) => void): Promise<Outcome> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new ShrinkCancelled());
      return;
    }
    let worker: ShrinkWorkerPort;
    try {
      worker = startWorker();
    } catch {
      reject(new WorkerFailedToStart());
      return;
    }
    let answered = false;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const finish = (): void => {
      clearTimeout(quiet);
      signal.removeEventListener('abort', cancel);
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
    };
    const arm = (): void => {
      clearTimeout(quiet);
      quiet = setTimeout(() => {
        finish();
        reject(new Error('the video worker stopped answering'));
      }, quietMs);
    };
    const cancel = (): void => {
      finish();
      reject(new ShrinkCancelled());
    };
    signal.addEventListener('abort', cancel, { once: true });
    worker.onerror = (event) => {
      event.preventDefault();
      finish();
      reject(answered ? new Error('the video worker failed') : new WorkerFailedToStart());
    };
    worker.onmessage = (event) => {
      answered = true;
      const message = event.data;
      if (message.kind === 'progress') {
        arm();
        onProgress(message.value);
        return;
      }
      finish();
      if (message.kind === 'failed') reject(new Error(message.message));
      else resolve(message);
    };
    arm();
    worker.postMessage(job);
  });
}

const pause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(done, ms);
    function done(): void {
      signal.removeEventListener('abort', stop);
      resolve();
    }
    function stop(): void {
      clearTimeout(timer);
      reject(new ShrinkCancelled());
    }
    signal.addEventListener('abort', stop, { once: true });
  });

/** {@link runOnce}, started again after 1.5 s and 6 s when the worker could not load (a dropped connection, a busy server). */
async function run(job: ShrinkJob, quietMs: number, signal: AbortSignal, onProgress: (value: number) => void): Promise<Outcome> {
  const started = Date.now();
  for (let retry = 0; ; retry++) {
    try {
      return await runOnce(job, quietMs, signal, onProgress);
    } catch (error) {
      if (!(error instanceof WorkerFailedToStart)) throw error;
      const wait = WORKER_RETRY_MS[retry];
      if (wait === undefined || Date.now() - started + wait > WORKER_RETRY_WINDOW_MS) throw new EncoderMissing();
      await pause(wait, signal);
    }
  }
}

interface Queued {
  entry: ShrinkEntry;
  file: File;
  abort: AbortController;
  resolve(video: ShrunkVideo): void;
  reject(error: unknown): void;
}

const queue: Queued[] = [];
let nextId = 1;
let releaseGuard: (() => void) | null = null;

const publish = (): void => useVideoShrink.setState({ jobs: queue.map((job) => ({ ...job.entry })) });

function update(job: Queued, change: Partial<ShrinkEntry>): void {
  Object.assign(job.entry, change);
  publish();
}

const askBeforeLeaving = (event: BeforeUnloadEvent): void => {
  event.preventDefault();
};

/** Keeps the tab from closing quietly or being put to sleep while videos are queued. */
function holdTab(): () => void {
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  void globalThis.navigator?.locks?.request(`video-shrink-${Date.now()}-${Math.random().toString(36).slice(2)}`, () => held).catch(() => undefined);
  globalThis.addEventListener?.('beforeunload', askBeforeLeaving);
  return () => {
    globalThis.removeEventListener?.('beforeunload', askBeforeLeaving);
    release();
  };
}

function remove(job: Queued): void {
  const at = queue.indexOf(job);
  if (at < 0) return;
  queue.splice(at, 1);
  publish();
  if (queue.length === 0) {
    releaseGuard?.();
    releaseGuard = null;
  }
  startNext();
}

const extension = (type: string): string => (type === 'video/webm' ? 'webm' : 'mp4');
const baseName = (name: string): string => name.replace(/\.[^./\\]+$/, '') || 'Video';

/** Probes, then writes smaller until it fits or the tries run out. */
async function shrink(job: Queued): Promise<ShrunkVideo> {
  const { signal } = job.abort;
  let probed: Outcome;
  try {
    probed = await run({ kind: 'probe', file: job.file }, PROBE_QUIET_MS, signal, () => undefined);
  } catch (error) {
    if (error instanceof ShrinkCancelled || error instanceof EncoderMissing) throw error;
    throw new ShrinkFailed('too-large');
  }
  if (probed.kind !== 'probed') throw new ShrinkFailed('too-large');
  const probe: ShrinkProbe = probed.probe;
  const limit = videoLimit();
  const target = shrinkTarget(limit);
  const first = firstShrinkPlan(probe, target);
  if (first === 'too-long') throw new ShrinkFailed('too-long');
  if (typeof first === 'string') throw new ShrinkFailed('too-large');
  let plan: ShrinkPlan | null = first;
  for (let attempt = 1; plan && attempt <= SHRINK_ATTEMPTS; attempt++) {
    update(job, { attempt, progress: 0 });
    let written: Outcome;
    try {
      written = await run({ kind: 'encode', file: job.file, plan, baseline: useBaseline }, ENCODE_QUIET_MS, signal, (progress) => update(job, { progress }));
    } catch (error) {
      if (error instanceof ShrinkCancelled || error instanceof EncoderMissing) throw error;
      throw new ShrinkFailed('failed');
    }
    if (written.kind !== 'encoded') throw new ShrinkFailed('failed');
    if (written.baseline) useBaseline = true;
    if (written.bytes.byteLength <= limit) {
      const file = new File([written.bytes], `${baseName(job.file.name)}.${extension(written.type)}`, { type: written.type });
      return { file, sound: written.sound };
    }
    plan = smallerShrinkPlan(probe, plan, written.bytes.byteLength, target);
  }
  throw new ShrinkFailed('too-big');
}

function startNext(): void {
  const job = queue.find((queued) => queued.entry.phase !== 'placing');
  if (!job || job.entry.phase !== 'queued') return;
  if (queue.some((queued) => queued.entry.phase === 'shrinking')) return;
  update(job, { phase: 'shrinking', attempt: 1, progress: 0 });
  shrink(job).then(
    (video) => {
      if (job.abort.signal.aborted) {
        job.reject(new ShrinkCancelled());
        remove(job);
        return;
      }
      update(job, { phase: 'placing', progress: 1 });
      job.resolve(video);
      startNext();
    },
    (error: unknown) => {
      job.reject(error);
      remove(job);
    },
  );
}

/** Queues `file` to be made small enough to store. */
export function queueShrink(file: File): ShrinkTicket {
  const abort = new AbortController();
  let resolve!: (video: ShrunkVideo) => void;
  let reject!: (error: unknown) => void;
  const result = new Promise<ShrunkVideo>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  // Callers handle the result; a cancelled or failed one is still settled here.
  result.catch(() => undefined);
  const job: Queued = { entry: { id: nextId++, name: file.name, phase: 'queued', attempt: 1, progress: 0, waiting: false }, file, abort, resolve, reject };
  queue.push(job);
  releaseGuard ??= holdTab();
  publish();
  startNext();
  let placed = false;
  return {
    id: job.entry.id,
    result,
    placed: () => {
      placed = true;
      remove(job);
    },
    rest: () => remove(job),
    resume: () => {
      if (placed || job.abort.signal.aborted) return false;
      if (!queue.includes(job)) {
        queue.push(job);
        releaseGuard ??= holdTab();
        publish();
      }
      return true;
    },
  };
}

/** Marks a shrunk video as held until the text box is left (the notice says so). */
export function setShrinkWaiting(id: number, waiting: boolean): void {
  const job = queue.find((queued) => queued.entry.id === id);
  if (job) update(job, { waiting });
}

/** True while the video `id` has been cancelled. */
export function shrinkCancelled(id: number): boolean {
  return queue.find((queued) => queued.entry.id === id)?.abort.signal.aborted ?? true;
}

/** Cancels the video `id`: a queued or shrinking one stops, a finished one is not placed. */
export function cancelShrink(id: number): void {
  const job = queue.find((queued) => queued.entry.id === id);
  if (!job) return;
  job.abort.abort();
  if (job.entry.phase === 'queued') {
    job.reject(new ShrinkCancelled());
    remove(job);
  } else if (job.entry.phase === 'placing') {
    remove(job);
  }
}

/** The job the notice is about: the one being shrunk or placed, else the first queued. */
export function leadingShrink(jobs: readonly ShrinkEntry[]): ShrinkEntry | undefined {
  return jobs.find((job) => job.phase !== 'queued') ?? jobs[0];
}
