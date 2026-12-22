import { announce } from '@openartifactsai/editor-kit';
import { useCameUp } from '../engine/came-up.ts';

/** The longest a change waits for the picture before it is said anyway. */
export const LATE_SAY_MS = 6000;
/** How long the picture is given to settle once the film with the change came up. */
export const SETTLE_SAY_MS = 150;

let waiting: { line: string; was: number; timer: ReturnType<typeof setTimeout> } | null = null;
let stopWatching: (() => void) | null = null;

function sayWaiting(): void {
  const now = waiting;
  waiting = null;
  stopWatching?.();
  stopWatching = null;
  if (now === null) return;
  clearTimeout(now.timer);
  announce(now.line);
}

/**
 * Says `line` once the stage shows the film the change just written reloads (a moment after that film comes up),
 * or after {@link LATE_SAY_MS} if it never does: a screen reader hears of a change as it can be seen. A later line
 * replaces one still waiting.
 */
export function sayOnceShown(line: string): void {
  if (waiting !== null) clearTimeout(waiting.timer);
  waiting = { line, was: useCameUp.getState().revision, timer: setTimeout(sayWaiting, LATE_SAY_MS) };
  stopWatching ??= useCameUp.subscribe((state) => {
    const now = waiting;
    if (now === null || state.revision === now.was) return;
    clearTimeout(now.timer);
    now.was = state.revision;
    now.timer = setTimeout(sayWaiting, SETTLE_SAY_MS);
  });
}
