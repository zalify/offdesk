/**
 * Files dropped while the add dialog is busy (reading, trimming one picked video, converting, saving) wait their turn:
 * the first group goes once the dialog is closed, or, if it came while the list of several files showed, once that
 * list takes files again. Nothing goes while the agent works.
 */

/** Where the dialog is, as far as the queue cares. */
export interface DialogNow {
  open: boolean;
  /** The list of several files shows and takes more (no row is being trimmed). */
  listTakes: boolean;
  agentWorking: boolean;
}

interface Waiting<T> {
  files: T;
  /** Came while the list of several files showed: it may join that list. */
  forList: boolean;
}

export class FileQueue<T> {
  #waiting: Waiting<T>[] = [];

  push(files: T, forList: boolean): void {
    this.#waiting.push({ files, forList });
  }

  get size(): number {
    return this.#waiting.length;
  }

  /** The files whose turn it is now, taken off the queue; `null` while the first must still wait. */
  take(now: DialogNow): T | null {
    const first = this.#waiting[0];
    if (first === undefined || now.agentWorking) return null;
    if (now.open && !(first.forList && now.listTakes)) return null;
    this.#waiting.shift();
    return first.files;
  }

  clear(): void {
    this.#waiting = [];
  }
}
