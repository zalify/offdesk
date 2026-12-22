import { create } from 'zustand';
import { DECK_PATH } from '@openartifactsai/slides-core';
import { isAccessRefused } from '@openartifactsai/editor-kit';
import { type SaveProblem } from './save-state.ts';

interface Feedback {
  read: 'busy' | 'failed' | null;
  problem: SaveProblem | null;
  waiting: boolean;
}

export const useFeedback = create<Feedback>(() => ({ read: null, problem: null, waiting: false }));

let slow: ReturnType<typeof setTimeout> | undefined;
export function waitingForSave(active: boolean): void {
  if (active) {
    slow ??= setTimeout(() => useFeedback.setState({ waiting: true }), 3000);
  } else {
    clearTimeout(slow);
    slow = undefined;
    useFeedback.setState({ waiting: false });
  }
}

/** A full rescan supersedes failures known when it began. A concurrent push
 * might fail after that point and must still have its own chance to retry. */
export function trackReads(scan: () => Promise<void>, resume: () => void) {
  const pending = new Set<string>();
  const failed = new Map<string, boolean>();
  const old = new Set<string>();
  let delayed: ReturnType<typeof setTimeout> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let backoff = 2000;
  const blocked = () => pending.has(DECK_PATH) || failed.has(DECK_PATH) || failed.has('');
  function retryReads() {
    clearTimeout(retry);
    retry = undefined;
    void scan();
  }
  function reading(path: string, state: 'pending' | 'done' | 'failed', error?: unknown): void {
    const wasBlocked = blocked();
    if (!path && state === 'pending') {
      old.clear();
      for (const key of failed.keys()) old.add(key);
    }
    if (!path && state === 'done') {
      for (const key of old) failed.delete(key);
      old.clear();
    }
    old.delete(path);
    if (state === 'pending') pending.add(path);
    else pending.delete(path);
    if (state === 'failed') failed.set(path, !isAccessRefused(error));
    if (state === 'done') failed.delete(path);
    if (!failed.size) {
      clearTimeout(retry);
      retry = undefined;
      backoff = 2000;
    } else if (!retry && [...failed.values()].some(Boolean)) {
      retry = setTimeout(retryReads, backoff);
      backoff = Math.min(60_000, backoff * 2);
    }
    if (pending.size) {
      delayed ??= setTimeout(() => useFeedback.setState({ read: 'busy' }), 400);
    } else {
      clearTimeout(delayed);
      delayed = undefined;
      useFeedback.setState({ read: failed.size ? 'failed' : null });
    }
    if (wasBlocked && !blocked()) resume();
  }
  return { reading, blocked, retryReads };
}
