/**
 * A store's write lock: a file made with O_EXCL, holding the pid of the process that made it, kept for the length of
 * one write. Every process that writes the folder takes it: the server, and a command run where it cannot reach the
 * server. A lock whose process has ended, or one older than {@link LOCK_STALE_MS}, is taken over. Within one process
 * the lock is counted, not taken again, so a write made inside another one goes straight through.
 */
import fs from 'node:fs';

/** A lock this old is taken over: its writer died without letting go. */
export const LOCK_STALE_MS = 15_000;
/** How long a write waits for another process's before it is refused. */
export const LOCK_WAIT_MS = 5_000;

/** The locks this process holds, by file: how many writes are inside each. */
const inside = new Map<string, number>();

/**
 * Takes the lock at `file` and answers the function that lets go of it. With `oneWriter` this process is the folder's
 * only writer, so no file is made. Throws what `busy` makes when another process keeps the lock past
 * {@link LOCK_WAIT_MS}.
 */
export function takeWriteLock(file: string, busy: () => Error, oneWriter = false): () => void {
  const depth = inside.get(file) ?? 0;
  if (depth > 0 || oneWriter) {
    inside.set(file, depth + 1);
    return () => leave(file, false);
  }
  const giveUpAt = Date.now() + LOCK_WAIT_MS;
  while (!madeLockFile(file)) {
    if (abandoned(file)) {
      fs.rmSync(file, { force: true });
      continue;
    }
    if (Date.now() > giveUpAt) throw busy();
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  }
  inside.set(file, 1);
  return () => leave(file, true);
}

function leave(file: string, madeFile: boolean): void {
  const depth = (inside.get(file) ?? 1) - 1;
  if (depth > 0) {
    inside.set(file, depth);
    return;
  }
  inside.delete(file);
  if (madeFile) fs.rmSync(file, { force: true });
}

/** Makes the lock file, naming this process; false when another process has it. */
function madeLockFile(file: string): boolean {
  let fd: number;
  try {
    fd = fs.openSync(file, 'wx');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw error;
  }
  try {
    fs.writeSync(fd, `${process.pid}\n`);
  } finally {
    fs.closeSync(fd);
  }
  return true;
}

/** Whether the lock's writer is gone: its process ended, or it has held the lock too long to still be writing. */
function abandoned(file: string): boolean {
  try {
    const pid = Number.parseInt(fs.readFileSync(file, 'utf8'), 10);
    if (Number.isSafeInteger(pid) && pid > 0 && pid !== process.pid && !isRunning(pid)) return true;
    return Date.now() - fs.statSync(file).mtimeMs > LOCK_STALE_MS;
  } catch {
    // Let go of while we looked: try again.
    return false;
  }
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}
