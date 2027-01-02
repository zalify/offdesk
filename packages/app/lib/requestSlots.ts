/**
 * At most `limit` jobs at a time; the others wait their turn, oldest first. An urgent one (what
 * a person just did) goes ahead of waiting reads. A job given up on while it waits never starts;
 * one that has started keeps its place until it is over, whether or not anyone still waits for it.
 */
export function createSlots(limit: number) {
  let running = 0;
  const urgent: (() => void)[] = [];
  const waiting: (() => void)[] = [];
  const release = () => {
    running--;
    (urgent.shift() ?? waiting.shift())?.();
  };
  const take = (isUrgent: boolean, signal?: AbortSignal) => {
    if (running < limit) {
      running++;
      return null;
    }
    return new Promise<void>((resolve, reject) => {
      const queue = isUrgent ? urgent : waiting;
      const start = () => {
        signal?.removeEventListener("abort", leave);
        running++;
        resolve();
      };
      const leave = () => {
        const at = queue.indexOf(start);
        if (at >= 0) queue.splice(at, 1);
        reject(new DOMException("Aborted", "AbortError"));
      };
      signal?.addEventListener("abort", leave, { once: true });
      queue.push(start);
    });
  };
  return async function run<T>(
    job: () => Promise<T>,
    options: { urgent?: boolean; signal?: AbortSignal } = {},
  ): Promise<T> {
    const turn = take(options.urgent ?? false, options.signal);
    if (turn) await turn;
    try {
      return await job();
    } finally {
      release();
    }
  };
}
