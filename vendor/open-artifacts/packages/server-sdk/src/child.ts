/**
 * Stopping a child process, and ending this one. Node only.
 *
 * - `stopChild`: the stop ladder every spawned child goes through: ask (a signal, or end of input), wait, force with
 *   `SIGKILL`, and resolve once it has exited or the wait is given up. A child that has exited is never signalled.
 * - `endProcess`: how a command-line entry point ends with its exit code.
 * - `whenProcessGone`: how a process ends with another one that is not its parent, or did not stop it on the way out.
 */
import type { ChildProcess } from 'node:child_process';

/** Whether the child has exited (by itself or by a signal). */
export function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

export interface StopChildOptions {
  /** How long the child has to end after the first signal before it is killed, ms. 0: kill at once. */
  graceMs: number;
  /**
   * The first signal (default `SIGTERM`). `null` sends none: the child was asked to end some other way (a protocol
   * message, end of input) and is only waited for, then killed after `graceMs`.
   */
  signal?: NodeJS.Signals | null;
  /** Close the child's stdin before signalling (a stdio server ends on end-of-input). */
  endStdin?: boolean;
  /** How long to wait for the exit after the kill before giving up, ms (default 1000). 0: resolve right after it. */
  settleMs?: number;
}

/**
 * Asks a child to stop and resolves once it has exited: `signal` now, `SIGKILL` after `graceMs` if it still runs, and
 * at the latest `settleMs` after that (a child that cannot be killed must not hang its caller). A child that has
 * exited already is not signalled and resolves at once. Its timers do not keep the process alive. Several calls on one
 * child each signal it (unless it has exited) and each resolve.
 * Resolves true when the child has exited, false when the wait was given up.
 */
export function stopChild(child: ChildProcess, options: StopChildOptions): Promise<boolean> {
  if (hasExited(child)) return Promise.resolve(true);
  const { graceMs, endStdin = false, settleMs = 1000 } = options;
  const signal = options.signal === undefined ? 'SIGTERM' : options.signal;
  return new Promise<boolean>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (exited: boolean): void => {
      clearTimeout(timer);
      child.off('exit', onExit);
      resolve(exited);
    };
    const onExit = (): void => finish(true);
    child.once('exit', onExit);
    const later = (ms: number, then: () => void): void => {
      timer = setTimeout(then, ms);
      timer.unref();
    };
    const giveUp = (): void => (hasExited(child) ? finish(true) : finish(false));
    const kill = (): void => {
      if (hasExited(child)) return finish(true);
      child.kill('SIGKILL');
      if (settleMs > 0) later(settleMs, giveUp);
      else giveUp();
    };
    if (endStdin) child.stdin?.end();
    if (graceMs <= 0) return kill();
    if (signal) {
      try {
        child.kill(signal);
      } catch {
        // A signal this platform does not know: nothing was sent, so nothing is forced either.
        return giveUp();
      }
    }
    later(graceMs, kill);
  });
}

/**
 * Ends this process with `code` once what it opened has closed, instead of `process.exit()` straight away: on Windows,
 * Node before 24.20 aborts the process (exit 0xC0000409, nodejs/node#56645) when it exits while a connection it made
 * (to the daemon, say) is still closing. Anything that still holds the process a moment later is cut off.
 */
export function endProcess(code: number): void {
  process.exitCode = code;
  setTimeout(() => process.exit(code), 1_000).unref();
}

/** Whether a process runs (signal 0 tests it, on Windows too; EPERM means it runs as someone else). */
export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** A process id written in an environment variable, or `null` when there is none. */
export function pidOf(value: string | undefined): number | null {
  const pid = Number(value);
  return Number.isInteger(pid) && pid > 1 ? pid : null;
}

/**
 * Calls `gone` once, when the process `pid` no longer runs. It looks every `everyMs` (default 500), so an id given to a
 * new process could only be mistaken for the old one within that time. The timer does not keep this process alive.
 * Returns a function that stops looking.
 */
export function whenProcessGone(pid: number, gone: () => void, everyMs = 500): () => void {
  const timer = setInterval(() => {
    if (processAlive(pid)) return;
    clearInterval(timer);
    gone();
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
