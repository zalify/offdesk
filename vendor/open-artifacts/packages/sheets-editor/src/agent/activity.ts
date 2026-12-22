import type { AgentStatus } from '@openartifactsai/runtime';
import { ACTIVITY_SETTLE_MS } from '../debug/start.ts';

export interface AgentStatusSource {
  agentStatus(): AgentStatus | null;
  onAgentStatus(listener: (status: AgentStatus) => void): () => void;
}

/** Whether the agent's work waits on the person (it asked them something), and for how long it has worked. */
export interface WaitOnPerson {
  now(): boolean;
  wasStopped(): boolean;
  /** How long the turn has worked, leaving out the time it waited on the person; null when it does not work. */
  msWorked(): number | null;
  onChanged(listener: () => void): () => void;
}

export interface AgentActivity {
  isWorking(): boolean;
  waitOnPerson: WaitOnPerson;
  hasShellAnswered(): boolean;
  isTurnSeenFromItsStart(): boolean;
  onChanged(listener: () => void): () => void;
  rest: { isKnown(): boolean; onKnown(listener: () => void): () => void };
}

/** Follows the agent's turns: it works while busy, and is at rest once it has been idle for a moment. */
export function createAgentActivityWatcher(source: AgentStatusSource, win: Pick<Window, 'setTimeout' | 'clearTimeout'> = window): AgentActivity {
  let isWorking = false;
  let hasAnswered = false;
  let waitingSince: number | null = null;
  const wasStopped = false;
  let workedFrom = 0;
  const waitListeners = new Set<() => void>();
  let watchedThroughIdle = false;
  let turnSeenFromStart = false;
  let settleTimer: number | undefined;
  const listeners = new Set<() => void>();
  const restListeners = new Set<() => void>();
  const isAtRest = (): boolean => watchedThroughIdle && !isWorking;
  const setWorking = (working: boolean): void => {
    if (working === isWorking) return;
    isWorking = working;
    if (isWorking) turnSeenFromStart = watchedThroughIdle;
    if (isWorking) workedFrom = waitingSince ?? performance.now();
    for (const listener of listeners) listener();
  };
  const hear = (status: AgentStatus): void => {
    win.clearTimeout(settleTimer);
    const wasAnswered = hasAnswered;
    hasAnswered = true;
    if ((waitingSince !== null) !== (status.busy && status.waitingForPerson === true)) {
      if (waitingSince !== null) workedFrom += performance.now() - waitingSince;
      waitingSince = waitingSince === null ? performance.now() : null;
      for (const listener of waitListeners) listener();
    }
    if (status.busy) {
      setWorking(true);
      if (!wasAnswered) for (const listener of listeners) listener();
      return;
    }
    settleTimer = win.setTimeout(() => {
      const wasAtRest = isAtRest();
      watchedThroughIdle = true;
      setWorking(false);
      if (!wasAtRest && isAtRest()) for (const listener of restListeners) listener();
    }, ACTIVITY_SETTLE_MS);
  };
  source.onAgentStatus(hear);
  const known = source.agentStatus();
  if (known !== null) hear(known);
  return {
    isWorking: () => isWorking,
    waitOnPerson: {
      now: () => waitingSince !== null,
      wasStopped: () => wasStopped,
      msWorked: () => (isWorking ? (waitingSince ?? performance.now()) - workedFrom : null),
      onChanged(listener) {
        waitListeners.add(listener);
        return () => void waitListeners.delete(listener);
      },
    },
    hasShellAnswered: () => hasAnswered,
    isTurnSeenFromItsStart: () => turnSeenFromStart,
    onChanged(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    rest: {
      isKnown: isAtRest,
      onKnown(listener) {
        restListeners.add(listener);
        return () => void restListeners.delete(listener);
      },
    },
  };
}

export function watchAgentActivity(
  activity: AgentActivity,
  afterNextPaint: (callback: () => void) => void,
  hear: (isWorking: boolean, isFirst: boolean, hasAnswered: boolean) => void,
): () => void {
  let stopped = false;
  let stopListening: (() => void) | null = null;
  afterNextPaint(() => {
    if (stopped) return;
    stopListening = activity.onChanged(() => hear(activity.isWorking(), false, activity.hasShellAnswered()));
    hear(activity.isWorking(), true, activity.hasShellAnswered());
  });
  return () => {
    stopped = true;
    stopListening?.();
  };
}
