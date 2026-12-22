/**
 * How a project load reads its files through a flaky host: a cap on reads in
 * flight, waits that grow between tries of a read the server failed, and the
 * point where so much is failing that waiting longer is pointless.
 */

import { isArtifactError } from '@openartifactsai/runtime';

/** The numbers a load reads by. */
export interface ReadPolicy {
  /** Reads in flight at once. */
  concurrency: number;
  /** The waits between tries of a read the server failed, ms (one more try after each). */
  retryWaits: readonly number[];
  /** How many of the latest read outcomes weigh in on giving up. */
  window: number;
}

export const READ_POLICY: ReadPolicy = { concurrency: 64, retryWaits: [250, 500, 1000, 2000, 4000], window: 512 };

/** An HTTP status in a host error's message ("HTTP 503"), if any. */
function statusIn(error: { message: string }): number | undefined {
  const match = /\bHTTP (\d{3})\b/.exec(error.message);
  return match ? Number(match[1]) : undefined;
}

/**
 * A read that may work if tried again: the server failed (5xx) or the
 * network dropped. A refusal, a missing file or a bad request is final.
 */
export function isServerFailure(error: unknown): boolean {
  if (isArtifactError(error)) {
    if (error.code !== 'unavailable') return false;
    const status = statusIn(error);
    return status === undefined || status >= 500;
  }
  return error instanceof TypeError;
}

/** The host refused this viewer access to the files. */
export function isAccessRefused(error: unknown): boolean {
  if (!isArtifactError(error)) return false;
  if (error.code === 'not_writer' || error.code === 'not_granted') return true;
  const status = error.code === 'unavailable' ? statusIn(error) : undefined;
  return status === 401 || status === 403;
}

/** A wait of `step` ms spread into [step / 2, step] by `random` in [0, 1). */
export function spreadWait(step: number, random: number): number {
  return (step / 2) * (1 + random);
}

/** The outcomes a load has seen: whether its server failures are too many to wait out. */
export interface ReadTally {
  /** One read ended; `failed`: the server failed it. */
  note(failed: boolean): void;
  /** True when more files wait to be retried than may be read at once, and at least half the latest reads (those in flight too) failed. */
  hopeless(retrying: number, inFlight: number): boolean;
}

export function createReadTally(policy: ReadPolicy = READ_POLICY): ReadTally {
  const latest: boolean[] = [];
  let failures = 0;
  return {
    note(failed) {
      latest.push(failed);
      if (failed) failures++;
      if (latest.length > policy.window && latest.shift()) failures--;
    },
    hopeless(retrying, inFlight) {
      return retrying > policy.concurrency && failures * 2 >= latest.length + inFlight;
    },
  };
}

/** What a load reader waits with (tests pass their own). */
export interface ReadClock {
  wait(ms: number): Promise<void>;
  /** A number in [0, 1). */
  random(): number;
}

const REAL_CLOCK: ReadClock = {
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  random: () => Math.random(),
};

/** One load's reads (see {@link createLoadReader}). */
export interface LoadReader {
  /** Runs `read` for `key` when a slot is free, trying it again after a server failure. */
  run<T>(key: string, read: () => Promise<T>): Promise<T>;
  /**
   * Ends the load with `error`: reads not yet started fail. Returns the error
   * to report: a refusal that came after a server failure is reported as that
   * failure, which is what went wrong first.
   */
  end(error: unknown): unknown;
}

export interface LoadReaderOptions {
  policy?: ReadPolicy;
  clock?: ReadClock;
}

/** Reads for one load: at most `concurrency` at once, server failures retried, given up when hopeless. */
export function createLoadReader({ policy = READ_POLICY, clock = REAL_CLOCK }: LoadReaderOptions = {}): LoadReader {
  const tally = createReadTally(policy);
  const retrying = new Set<string>();
  const queue: Array<() => void> = [];
  let inFlight = 0;
  let ended = false;
  let firstFailure: { error: unknown } | null = null;

  /** Runs `read` in a slot: now if one is free, else when one frees. */
  function inSlot<T>(key: string, read: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = (): void => {
        if (ended) {
          reject(new Error(`${key}: not read, because the load has ended`));
          queue.shift()?.();
          return;
        }
        inFlight++;
        read()
          .then(resolve, reject)
          .finally(() => {
            inFlight--;
            queue.shift()?.();
          });
      };
      if (inFlight < policy.concurrency && queue.length === 0) start();
      else queue.push(start);
    });
  }

  async function run<T>(key: string, read: () => Promise<T>): Promise<T> {
    for (let tries = 0; ; tries++) {
      let failure: unknown;
      try {
        const value = await inSlot(key, read);
        retrying.delete(key);
        tally.note(false);
        return value;
      } catch (error) {
        failure = error;
      }
      if (!isServerFailure(failure)) {
        retrying.delete(key);
        tally.note(false);
        throw failure;
      }
      tally.note(true);
      firstFailure ??= { error: failure };
      const step = policy.retryWaits[tries];
      if (ended || step === undefined) throw failure;
      retrying.add(key);
      if (tally.hopeless(retrying.size, inFlight)) throw failure;
      await clock.wait(spreadWait(step, clock.random()));
    }
  }

  return {
    run,
    end(error) {
      ended = true;
      return isAccessRefused(error) && firstFailure ? firstFailure.error : error;
    },
  };
}
