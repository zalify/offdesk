/**
 * Storing a shrunk video when the upload misses: a miss that may pass is
 * put to the person (store it again, or let it go); one that lasts ends it.
 * Each try stores the same shrunk copy again. While the person decides,
 * the video rests out of the shrink queue.
 *
 * Pure: the storing, the queue and the question come in as hooks.
 */

import { uploadMissLasts, type UploadMiss } from './media.ts';

/** One try at storing: what it stored, or how it missed. */
export type StoreTry<T> = { stored: T } | { missed: UploadMiss };

/** What storing comes to: stored, refused by a miss that lasts, or let go (cancelled, or the person said no). */
export type StoreOutcome<T> = { kind: 'stored'; value: T } | { kind: 'refused'; miss: UploadMiss } | { kind: 'dropped' };

/** What {@link storeAskingAgain} needs. */
export interface StoreAgainHooks<T> {
  /** Stores once. */
  store(): Promise<StoreTry<T>>;
  /** Whether the video was cancelled meanwhile. */
  cancelled(): boolean;
  /** Lets the video rest while the person decides. */
  rest(): void;
  /** Takes it up again; `false` when it can no longer be. */
  resume(): boolean;
  /** Asks whether to store it again after `miss`; `false` when the question was closed. */
  ask(miss: UploadMiss): Promise<boolean>;
}

/** Stores, asking again after each miss that may pass. */
export async function storeAskingAgain<T>(hooks: StoreAgainHooks<T>): Promise<StoreOutcome<T>> {
  for (;;) {
    const tried = await hooks.store();
    if (hooks.cancelled()) return { kind: 'dropped' };
    if ('stored' in tried) return { kind: 'stored', value: tried.stored };
    if (uploadMissLasts(tried.missed)) return { kind: 'refused', miss: tried.missed };
    hooks.rest();
    if (!(await hooks.ask(tried.missed)) || !hooks.resume()) return { kind: 'dropped' };
  }
}
