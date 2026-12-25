/** A pause this long between two messages gets a time line, as does a new day. */
export const TIME_BREAK_MS = 10 * 60_000;

const day = (ms: number) => new Date(ms).toDateString();

/**
 * The messages that get a time line above them: the first one with a time, and
 * each one that follows a pause or starts a new day. Appending messages never
 * moves an earlier line.
 */
export function chatTimeBreaks(
  rows: readonly { id: string; atMs?: number | null; endMs?: number | null }[],
): ReadonlyMap<string, number> {
  const breaks = new Map<string, number>();
  let last: number | null = null;
  for (const row of rows) {
    const at = row.atMs;
    if (!at) continue;
    if (last === null || at - last >= TIME_BREAK_MS || day(at) !== day(last)) {
      breaks.set(row.id, at);
    }
    last = Math.max(last ?? 0, at, row.endMs ?? 0);
  }
  return breaks;
}
