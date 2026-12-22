/**
 * The wait of this viewer's open cursor chat line for typing: left alone it
 * fades, then closes, sooner as a chat line than as a request to the agent.
 * Each keep starts the wait again.
 */

/** How long an open chat line waits for typing before it fades (ms)… */
export const CHAT_IDLE_MS = 5000;

/** …and an open request to the agent. */
export const CHAT_ASK_IDLE_MS = 20_000;

/** The wait of an open line. */
export interface LineIdle {
  /** Starts the wait again (`asking`: the line is a request). */
  keep(asking: boolean): void;
  /** Ends the wait. */
  stop(): void;
}

/** A line's wait: `fade` when it runs out, `close` `fadeMs` later. */
export function lineIdle(fadeMs: number, fade: () => void, close: () => void): LineIdle {
  let timers: Array<ReturnType<typeof setTimeout>> = [];
  const stop = (): void => {
    for (const timer of timers) clearTimeout(timer);
    timers = [];
  };
  return {
    keep(asking) {
      stop();
      const wait = asking ? CHAT_ASK_IDLE_MS : CHAT_IDLE_MS;
      timers = [
        setTimeout(fade, wait),
        setTimeout(() => {
          timers = [];
          close();
        }, wait + fadeMs),
      ];
    },
    stop,
  };
}
