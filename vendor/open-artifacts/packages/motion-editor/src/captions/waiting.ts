/**
 * Captions the page made from a transcript while the film could not take them (the agent started working while the
 * transcript was being made): the person agreed to the call and its cost, so the result is kept and written in once
 * the film can take it again, by itself. Only leaving the page loses it. One entry a take or scene; the buttons say
 * it waits.
 */

import { create } from 'zustand';
import { useWorking } from '../stores/working.ts';

/** The takes and scenes (by key) whose captions are ready and wait to go in. */
export const useWaitingCaptions = create<{ keys: readonly string[] }>()(() => ({ keys: [] }));

interface Waiting {
  /** Why it cannot go in now, or null. */
  blocked: () => string | null;
  /** Writes it in (saying so). */
  write: () => void;
}

const waiting = new Map<string, Waiting>();
let stop: (() => void) | null = null;
const listens: Array<(flush: () => void) => () => void> = [(flush) => useWorking.subscribe(flush)];

/** Also tries again when `store` changes (what else can keep the film from taking a change: comment mode). */
export function flushWaitingOn(subscribe: (flush: () => void) => () => void): void {
  listens.push(subscribe);
  if (stop !== null) {
    stop();
    stop = null;
    watch();
  }
}

function publish(): void {
  useWaitingCaptions.setState({ keys: [...waiting.keys()] });
}

/** Writes in what can go in now; stops listening once nothing waits. */
export function flushWaitingCaptions(): void {
  for (const [key, entry] of [...waiting]) {
    if (entry.blocked() !== null) continue;
    waiting.delete(key);
    entry.write();
  }
  publish();
  if (waiting.size === 0 && stop !== null) {
    stop();
    stop = null;
  }
}

function watch(): void {
  if (stop !== null) return;
  const stops = listens.map((listen) => listen(flushWaitingCaptions));
  stop = () => stops.forEach((s) => s());
}

/**
 * Writes the captions of `key` now when the film can take them; else keeps them (a newer result for the same key
 * replaces an older one) and writes them in once it can. `'kept'` is for the caller to say so.
 */
export function writeWhenFree(key: string, blocked: () => string | null, write: () => void): 'written' | 'kept' {
  if (blocked() === null) {
    write();
    return 'written';
  }
  waiting.set(key, { blocked, write });
  publish();
  watch();
  return 'kept';
}

/** Forgets what waits (a test, or a film closed in the page). */
export function dropWaitingCaptions(): void {
  waiting.clear();
  publish();
  stop?.();
  stop = null;
}
