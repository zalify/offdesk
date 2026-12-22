/** A change made by hand that can be taken back: `undo` and `redo` each write the record as it was or will be. */
export interface UndoEntry {
  label: string;
  /**
   * Each may decline by returning an {@link UndoDeclined}: it then says why, and the entry stays to try again (`keep`)
   * or is dropped. Anything else it returns is ignored.
   */
  undo(): unknown;
  redo(): unknown;
  /** Said once it is undone or redone, in place of the label's `Undid:` / `Redid:`. */
  undid?: string;
  redid?: string;
}

/** An undo or redo that changed nothing: what to say instead (`null`: the entry says it itself), and whether the entry stays where it was. */
export interface UndoDeclined {
  said: string | null;
  keep: boolean;
}

/** An undo or redo that was done, but says so itself (later, once it is saved). */
export const UNDO_QUIET = { quiet: true } as const;

export const MAX_UNDO = 100;

function declinedBy(result: unknown): UndoDeclined | null {
  if (typeof result !== 'object' || result === null || !('said' in result) || !('keep' in result)) return null;
  const { said, keep } = result;
  return (typeof said === 'string' || said === null) && typeof keep === 'boolean' ? { said, keep } : null;
}

/** The page's undo history: a new change clears what could be redone. Pure. */
export class UndoStack {
  #done: UndoEntry[] = [];
  #undone: UndoEntry[] = [];
  #declined: UndoDeclined | null = null;
  #quiet = false;
  readonly #max: number;

  constructor(max = MAX_UNDO) {
    this.#max = max;
  }

  push(entry: UndoEntry): void {
    this.#done.push(entry);
    if (this.#done.length > this.#max) this.#done.shift();
    this.#undone = [];
  }

  get canUndo(): boolean {
    return this.#done.length > 0;
  }

  get canRedo(): boolean {
    return this.#undone.length > 0;
  }

  /** Takes back the last change; its entry, or `null` when there is none. */
  undo(): UndoEntry | null {
    const entry = this.#done.pop();
    if (entry === undefined) return null;
    const result = entry.undo();
    this.#declined = declinedBy(result);
    this.#quiet = result === UNDO_QUIET;
    if (this.#declined === null) this.#undone.push(entry);
    else if (this.#declined.keep) this.#done.push(entry);
    return entry;
  }

  redo(): UndoEntry | null {
    const entry = this.#undone.pop();
    if (entry === undefined) return null;
    const result = entry.redo();
    this.#declined = declinedBy(result);
    this.#quiet = result === UNDO_QUIET;
    if (this.#declined === null) this.#done.push(entry);
    else if (this.#declined.keep) this.#undone.push(entry);
    return entry;
  }

  /** The entry an undo would take back, or `null`. */
  get top(): UndoEntry | null {
    return this.#done.at(-1) ?? null;
  }

  /** The entry a redo would bring back, or `null`. */
  get next(): UndoEntry | null {
    return this.#undone.at(-1) ?? null;
  }

  /** The entry waits to be redone. */
  undone(entry: UndoEntry): boolean {
    return this.#undone.includes(entry);
  }

  /** The entry is in the history, either way. */
  holds(entry: UndoEntry): boolean {
    return this.#done.includes(entry) || this.#undone.includes(entry);
  }

  /** Takes the entry out of what can be undone; `false` when it is not there. */
  drop(entry: UndoEntry): boolean {
    const at = this.#done.indexOf(entry);
    if (at < 0) return false;
    this.#done.splice(at, 1);
    return true;
  }

  /** The last undo or redo was done but says so itself. */
  get quiet(): boolean {
    return this.#quiet;
  }

  /** What the last undo or redo said when it declined, else `null`. */
  get declined(): UndoDeclined | null {
    return this.#declined;
  }

  clear(): void {
    this.#done = [];
    this.#undone = [];
  }
}
