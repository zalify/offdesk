import { useEffect, useState } from "react";

/** The Hub can't be reached: how long the start still looks like loading, for a retry to get through. */
export const FIRST_LOAD_FAILED_MS = 3_000;
/** Whatever happens, what is known is shown after this. */
export const FIRST_LOAD_MAX_MS = 12_000;

/**
 * Whether the app is still on its first load, so a list can say so instead of drawing the
 * half it has. Ends once everything is in, or when waiting longer makes no sense; it never
 * comes back, so a later sync doesn't take the list away.
 */
export function useFirstLoad({
  ready,
  failed,
  skip = false,
}: {
  /** Everything the first paint needs is in. */
  ready: boolean;
  /** The first try didn't get through. */
  failed: boolean;
  /** It was all there from the start. */
  skip?: boolean;
}): boolean {
  const [startedAt] = useState(() => Date.now());
  const [over, setOver] = useState(skip);
  useEffect(() => {
    if (over) return;
    if (ready) {
      setOver(true);
      return;
    }
    const limit = failed ? FIRST_LOAD_FAILED_MS : FIRST_LOAD_MAX_MS;
    const timer = setTimeout(() => setOver(true), Math.max(0, startedAt + limit - Date.now()));
    return () => clearTimeout(timer);
  }, [over, ready, failed, startedAt]);
  return !over && !ready;
}
