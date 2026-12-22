/**
 * Reading many project files at once: at most `limit` reads run together,
 * and a read the server failed (or the network dropped) is tried again after
 * a growing, jittered wait. When the server is failing broadly (more files
 * waiting to retry than may run at once, and at least half of the recent
 * reads failed), reads stop retrying and the failure comes through.
 */

/** Waits before each retry, ms; a read fails after the last. Each wait is randomized between half and all of it. */
export const READ_RETRY_DELAYS_MS: readonly number[] = [250, 500, 1000, 2000, 4000];
/** Reads running at once. */
export const READ_LIMIT = 64;
/** How many recent read outcomes decide whether the server is failing broadly. */
export const READ_OUTCOME_WINDOW = 512;

export interface FileReaderOptions {
  /** Whether a failure may pass if tried again (a server error, a dropped connection). */
  transient(error: unknown): boolean;
  delays?: readonly number[];
  limit?: number;
  window?: number;
  wait?(ms: number): Promise<void>;
  /** In [0, 1); picks where in its range each wait falls. */
  random?(): number;
}

/** Runs `read` under the limit, retrying transient failures. */
export type FileReader = <T>(read: () => Promise<T>) => Promise<T>;

export function createFileReader(options: FileReaderOptions): FileReader {
  const delays = options.delays ?? READ_RETRY_DELAYS_MS;
  const limit = options.limit ?? READ_LIMIT;
  const window = options.window ?? READ_OUTCOME_WINDOW;
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = options.random ?? Math.random;

  const queue: (() => void)[] = [];
  let running = 0;
  let waitingToRetry = 0;
  const recent: boolean[] = [];
  let recentFailures = 0;

  const slot = async (): Promise<void> => {
    if (running < limit) {
      running++;
      return;
    }
    await new Promise<void>((resolve) => queue.push(resolve));
  };
  const release = (): void => {
    const next = queue.shift();
    if (next) next();
    else running--;
  };
  const record = (failed: boolean): void => {
    recent.push(failed);
    if (failed) recentFailures++;
    if (recent.length > window && recent.shift()) recentFailures--;
  };
  const failingBroadly = (): boolean => waitingToRetry > limit && recentFailures * 2 >= recent.length + running;

  return async <T>(read: () => Promise<T>): Promise<T> => {
    // A read counts as waiting to retry from its first transient failure until it settles.
    let retrying = false;
    try {
      for (let attempt = 0; ; attempt++) {
        await slot();
        let outcome: { ok: true; value: T } | { ok: false; error: unknown };
        try {
          outcome = { ok: true, value: await read() };
        } catch (error) {
          outcome = { ok: false, error };
        } finally {
          release();
        }
        if (outcome.ok) {
          record(false);
          return outcome.value;
        }
        const transient = options.transient(outcome.error);
        record(transient);
        const delay = delays[attempt];
        if (!transient || delay === undefined) throw outcome.error;
        if (!retrying) {
          retrying = true;
          waitingToRetry++;
        }
        if (failingBroadly()) throw outcome.error;
        await wait(delay / 2 + random() * (delay / 2));
      }
    } finally {
      if (retrying) waitingToRetry--;
    }
  };
}
