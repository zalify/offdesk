/** Drawing callbacks are synchronous. A nested image that uses the clock also makes its enclosing paint time-dependent. */
let notify: (() => void) | undefined;

export function usesTime(): void {
  notify?.();
}

export function observeTime<T>(onRead: () => void, paint: () => T): T {
  const outer = notify;
  notify = () => {
    onRead();
    outer?.();
  };
  try {
    return paint();
  } finally {
    notify = outer;
  }
}
