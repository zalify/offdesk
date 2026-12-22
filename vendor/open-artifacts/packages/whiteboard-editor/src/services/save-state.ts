/**
 * The Shell's save badge for the board's document store: `saving` while edits wait out the write debounce or are
 * being written, `unsaved` only when a save failed, and `waiting` (with why) while edits are kept on this page because
 * the store cannot be reached or the browser is offline.
 */

import { uiText } from '../i18n/locale.ts';
import type { ChromeReport } from '@openartifactsai/runtime';
import { LIVE_MESSAGES, type LiveSnapshot } from '@openartifactsai/whiteboard-core';

/** Why edits wait on this page. */
export const SAVE_WAIT_WORDS = {
  unreachable: uiText('Not saved yet: the server could not be reached. Keep this page open while it tries again.'),
  offline: uiText('Connection lost. Keep this page open to sync changes when you go online.'),
} as const;

/** How long the store may stay out of reach (while online) before the wait counts as a failed save, ms. */
export const SAVE_WAIT_OVERDUE_MS = 90_000;

/** What the board says about edits kept on this page. */
export interface SaveWait {
  /** Edits wait on this page and say why. */
  waiting: boolean;
  why?: string;
  /** The store stayed out of reach too long: the wait now counts as a failed save. */
  overdue: boolean;
  /** When the wait turns overdue, if it is counting down (ms, on the clock passed in). */
  overdueAt?: number;
}

type WaitSnapshot = Pick<LiveSnapshot<unknown>, 'status' | 'message'>;

/** The store's writes fail because it cannot be reached (not because it is busy). */
function storeOutOfReach(snapshot: WaitSnapshot): boolean {
  return snapshot.status === 'offline' && (snapshot.message === LIVE_MESSAGES.unreachableNow || snapshot.message === LIVE_MESSAGES.unreachableLater);
}

/**
 * Follows the store and the network to say whether edits wait on this page and why. The wait begins when the store
 * cannot be reached and lasts through the retry that follows; while online it turns overdue after
 * {@link SAVE_WAIT_OVERDUE_MS}. An offline browser with a save on its way waits too.
 */
export function createSaveWait(): (snapshot: WaitSnapshot, online: boolean, now: number) => SaveWait {
  let held = false;
  let since: number | undefined;
  return (snapshot, online, now) => {
    const outOfReach = storeOutOfReach(snapshot);
    held = outOfReach || (held && snapshot.status === 'saving');
    const counting = held && online;
    if (!counting) since = undefined;
    else since ??= now;
    const overdue = since !== undefined && now - since >= SAVE_WAIT_OVERDUE_MS;
    const why = outOfReach && !overdue ? SAVE_WAIT_WORDS.unreachable : !online && snapshot.status === 'saving' ? SAVE_WAIT_WORDS.offline : undefined;
    return {
      waiting: why !== undefined,
      ...(why !== undefined ? { why } : {}),
      overdue: overdue && outOfReach,
      ...(since !== undefined && !overdue ? { overdueAt: since + SAVE_WAIT_OVERDUE_MS } : {}),
    };
  };
}

/** The Shell's save badge for an engine status and the wait (`undefined` while loading). */
export function shellSaved(snapshot: Pick<LiveSnapshot<unknown>, 'status' | 'loadState' | 'pending'>, wait?: SaveWait): ChromeReport['saved'] {
  if (wait?.waiting === true) return 'waiting';
  if (wait?.overdue === true) return 'unsaved';
  switch (snapshot.status) {
    case 'ready':
      return 'saved';
    // Edits waiting out the write debounce: on their way, not failed.
    case 'dirty':
    case 'saving':
      return 'saving';
    // A board that could not load, with no edits of ours waiting, has nothing unsaved: the page says why.
    case 'error':
      return snapshot.loadState === 'failed' && snapshot.pending === 0 ? undefined : 'unsaved';
    case 'offline':
    case 'cached':
      return 'reconnecting';
    case 'readonly':
      return 'readonly';
    default:
      return undefined;
  }
}
