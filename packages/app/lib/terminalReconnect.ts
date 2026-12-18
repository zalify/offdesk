export interface TerminalReconnectController {
  cancelReconnect: () => void;
  handleSocketOpen: () => void;
  handleVisibilityChange: (visibilityState: string, readyState: number) => void;
  hasPendingReconnect: () => boolean;
  scheduleReconnect: () => void;
}

/**
 * How long to wait before reconnecting a socket that keeps closing right after
 * it opens. A terminal whose attach dies on the node (a tmux client that
 * cannot talk to the running server, say) is accepted by the hub and closed a
 * moment later; reconnecting every second then spawns a new `tmux attach` on
 * the node every second for every open terminal. Lives across controllers,
 * since a view builds a new controller for every connection.
 */
export interface ReconnectBackoff {
  /** The socket opened. */
  noteOpen: () => void;
  /** The delay before the next reconnect, after a close. */
  nextDelay: () => number;
}

interface ReconnectBackoffOptions {
  /** The delay after a connection that lasted. */
  baseMs: number;
  /** The longest delay. */
  maxMs?: number;
  /** A connection open this long counts as having worked. */
  stableMs?: number;
  now?: () => number;
}

export function createReconnectBackoff({
  baseMs,
  maxMs = 30_000,
  stableMs = 5_000,
  now = Date.now,
}: ReconnectBackoffOptions): ReconnectBackoff {
  let failures = 0;
  let openedAt: number | null = null;
  return {
    noteOpen() {
      openedAt = now();
    },
    nextDelay() {
      const lasted = openedAt !== null && now() - openedAt >= stableMs;
      openedAt = null;
      if (lasted) failures = 0;
      const delay = Math.min(maxMs, baseMs * 2 ** failures);
      if (delay < maxMs) failures += 1;
      return delay;
    },
  };
}

interface TerminalReconnectControllerOptions<TimerHandle> {
  /** Delay before reconnecting after the socket closes. */
  delayMs: number;
  /** When given, replaces delayMs after a close: grows while connections
   * keep closing soon after they open. */
  backoff?: ReconnectBackoff;
  /** Delay before reconnecting when the page comes back to the foreground
   * (or is visible with a socket that is not open). Defaults to delayMs. */
  resumeDelayMs?: number;
  openReadyState: number;
  onReconnect: () => void;
  schedule: (callback: () => void, delayMs: number) => TimerHandle;
  cancel: (timerHandle: TimerHandle) => void;
}

export function createTerminalReconnectController<TimerHandle>({
  delayMs,
  backoff,
  resumeDelayMs = delayMs,
  openReadyState,
  onReconnect,
  schedule,
  cancel,
}: TerminalReconnectControllerOptions<TimerHandle>): TerminalReconnectController {
  let reconnectTimer: TimerHandle | null = null;
  let reconnectTimerDelayMs = 0;
  let wasHidden = false;

  const cancelReconnect = () => {
    if (reconnectTimer === null) {
      return;
    }
    cancel(reconnectTimer);
    reconnectTimer = null;
  };

  // One reconnect at a time: a request while one is pending is a no-op,
  // unless it wants a shorter delay — then the pending one is rescheduled.
  const requestReconnect = (requestedDelayMs: number) => {
    if (reconnectTimer !== null) {
      if (reconnectTimerDelayMs <= requestedDelayMs) {
        return;
      }
      cancelReconnect();
    }
    reconnectTimerDelayMs = requestedDelayMs;
    reconnectTimer = schedule(() => {
      reconnectTimer = null;
      onReconnect();
    }, requestedDelayMs);
  };

  const scheduleReconnect = () => {
    if (!backoff) {
      requestReconnect(delayMs);
      return;
    }
    // A close while a reconnect is pending is the same close, not another
    // failure to back off from.
    if (reconnectTimer !== null) return;
    requestReconnect(backoff.nextDelay());
  };

  return {
    cancelReconnect,
    handleSocketOpen() {
      backoff?.noteOpen();
      cancelReconnect();
    },
    handleVisibilityChange(visibilityState, readyState) {
      if (visibilityState !== "visible") {
        wasHidden = true;
        return;
      }
      const shouldReconnect = wasHidden || readyState !== openReadyState;
      wasHidden = false;
      if (!shouldReconnect) return;
      requestReconnect(resumeDelayMs);
    },
    hasPendingReconnect() {
      return reconnectTimer !== null;
    },
    scheduleReconnect,
  };
}
