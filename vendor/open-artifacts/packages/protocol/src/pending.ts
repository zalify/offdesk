/**
 * A table of calls waiting for their answer, by key: what a request/answer channel keeps between sending a request
 * and reading its answer. A call ends exactly once, however it ends (answered, failed, past its deadline, aborted,
 * or the channel gone), and when it ends its key is forgotten, its deadline timer is cleared and its abort listener
 * is removed, before its promise settles.
 *
 * Platform neutral: `setTimeout`, `AbortSignal` and `Map` only.
 */

/** How one call may end besides its answer, and what it carries while it waits. */
export interface PendingOptions<M> {
  /** Carried with the call, readable while it waits ({@link PendingCalls.meta}, {@link PendingCalls.entries}). */
  meta?: M;
  /** The call's deadline, ms. Absent, 0, negative or not finite: none. */
  timeoutMs?: number;
  /**
   * Runs when the deadline passes while the call still waits. It may settle the call itself (`resolve` / `reject` on
   * the table); when it does not, the call is rejected with what it returns, or with a plain timeout `Error` when it
   * returns nothing.
   */
  onTimeout?: () => unknown;
  /** Rejects the call when it aborts. An already-aborted signal rejects the call at once with its reason and registers nothing. */
  signal?: AbortSignal;
  /**
   * Runs when the signal aborts while the call still waits (not for a signal aborted before the call), before the
   * call is rejected; the call is rejected with what it returns, or with `signal.reason` when it returns nothing.
   * It may settle the call itself.
   */
  onAbort?: (reason: unknown) => unknown;
  /** Runs exactly once when the call ends, however it ends, after its timer and listener are gone and before its promise settles. */
  onSettled?: () => void;
  /** The deadline timer does not keep a Node process alive. */
  unref?: boolean;
}

interface Entry<V, M> {
  meta: M | undefined;
  resolve(value: V): void;
  reject(error: unknown): void;
  timer: ReturnType<typeof setTimeout> | undefined;
  options: PendingOptions<M>;
  onAbort: (() => void) | undefined;
}

/** A deadline that arms a timer: a positive, finite number of ms. */
const armsTimer = (ms: number | undefined): ms is number => typeof ms === 'number' && Number.isFinite(ms) && ms > 0;

/** What a hook returns, or what it threw: a hook that throws still ends its call. */
function run<A extends unknown[]>(hook: ((...args: A) => unknown) | undefined, ...args: A): unknown {
  try {
    return hook?.(...args);
  } catch (error) {
    return error;
  }
}

/** Calls waiting for an answer, by key. */
export class PendingCalls<K, V = unknown, M = undefined> {
  private readonly calls = new Map<K, Entry<V, M>>();

  /** Registers `key` and returns the promise of its answer. A key that is already waiting is a programming error: it throws. */
  wait(key: K, options: PendingOptions<M> = {}): Promise<V> {
    if (this.calls.has(key)) throw new Error(`A call is already waiting under ${String(key)}.`);
    const { signal } = options;
    if (signal?.aborted) {
      options.onSettled?.();
      return Promise.reject(signal.reason);
    }
    return new Promise<V>((resolve, reject) => {
      const entry: Entry<V, M> = { meta: options.meta, resolve, reject, timer: undefined, options, onAbort: undefined };
      this.calls.set(key, entry);
      this.arm(key, entry, options.timeoutMs);
      if (signal) {
        entry.onAbort = () => {
          if (this.calls.get(key) !== entry) return;
          const error = run(options.onAbort, signal.reason);
          if (this.calls.get(key) === entry) this.settle(key, entry, false, error === undefined ? signal.reason : error);
        };
        signal.addEventListener('abort', entry.onAbort, { once: true });
      }
    });
  }

  /** Settles the call with its answer; false when no such call waits (answered already, timed out, aborted, never made). */
  resolve(key: K, value: V): boolean {
    const entry = this.calls.get(key);
    if (!entry) return false;
    this.settle(key, entry, true, value);
    return true;
  }

  /** Rejects the call; false when no such call waits. */
  reject(key: K, error: unknown): boolean {
    const entry = this.calls.get(key);
    if (!entry) return false;
    this.settle(key, entry, false, error);
    return true;
  }

  has(key: K): boolean {
    return this.calls.has(key);
  }

  /** What the call carries, while it waits. */
  meta(key: K): M | undefined {
    return this.calls.get(key)?.meta;
  }

  /** Replaces the call's deadline with one `timeoutMs` from now (none for a value that arms no timer); false when no such call waits. */
  extend(key: K, timeoutMs: number): boolean {
    const entry = this.calls.get(key);
    if (!entry) return false;
    this.arm(key, entry, timeoutMs);
    return true;
  }

  /** The calls waiting, with what they carry: a snapshot, safe to settle calls while iterating it. */
  entries(): Array<[K, M | undefined]> {
    return [...this.calls].map(([key, entry]) => [key, entry.meta]);
  }

  get size(): number {
    return this.calls.size;
  }

  /** Rejects every waiting call; `error` may be a function of the key and what the call carries, for one error each. */
  rejectAll(error: unknown | ((key: K, meta: M | undefined) => unknown)): void {
    for (const [key, entry] of [...this.calls]) {
      if (this.calls.get(key) !== entry) continue;
      this.settle(key, entry, false, typeof error === 'function' ? (error as (key: K, meta: M | undefined) => unknown)(key, entry.meta) : error);
    }
  }

  private arm(key: K, entry: Entry<V, M>, timeoutMs: number | undefined): void {
    if (entry.timer !== undefined) clearTimeout(entry.timer);
    entry.timer = undefined;
    if (!armsTimer(timeoutMs)) return;
    const timer = setTimeout(() => {
      if (this.calls.get(key) !== entry || entry.timer !== timer) return;
      entry.timer = undefined;
      const error = run(entry.options.onTimeout);
      if (this.calls.get(key) === entry) this.settle(key, entry, false, error === undefined ? new Error(`The call timed out after ${timeoutMs} ms.`) : error);
    }, timeoutMs);
    entry.timer = timer;
    if (entry.options.unref) (timer as { unref?: () => void }).unref?.();
  }

  private settle(key: K, entry: Entry<V, M>, ok: boolean, outcome: unknown): void {
    this.calls.delete(key);
    if (entry.timer !== undefined) clearTimeout(entry.timer);
    entry.timer = undefined;
    if (entry.onAbort) entry.options.signal?.removeEventListener('abort', entry.onAbort);
    entry.onAbort = undefined;
    try {
      entry.options.onSettled?.();
    } finally {
      if (ok) entry.resolve(outcome as V);
      else entry.reject(outcome);
    }
  }
}
