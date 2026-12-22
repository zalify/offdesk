/**
 * How the annotation toolbar gives way on a narrow surface. It measures its row as laid out against the room its seat
 * has:
 *
 * - `full`: every control shows.
 * - `compact`: the tools fold into one "Marking tool" menu whose icon is the tool in hand.
 * - `minimal`: the ink colour and the line width move into that menu too, and "Write comment" shows as an icon.
 *
 * Undo, Redo and Clear all never move into a menu. The width each larger layout needs is remembered when it shows
 * (a folded row cannot tell when the full one would fit again) and forgotten when what the toolbar shows changes.
 */

export type ToolbarLayout = 'full' | 'compact' | 'minimal';

/**
 * The layout for the room there is (`available`, px), given the width the full and the compact rows took when they
 * last showed (0: not measured since what shows changed, which is taken as fitting, so it is measured).
 */
export function chooseLayout(full: number, compact: number, available: number, canMinimize = true): ToolbarLayout {
  if (full <= available) return 'full';
  if (!canMinimize || compact <= available) return 'compact';
  return 'minimal';
}

/* -------------------------------------------------------------------------- */
/* Focus                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * When a control goes away, the one that takes its place: among those left, the nearest to where it was, counting the
 * neighbours that are still there. `before` is the list it was in, `after` the list now.
 */
export function nearestControl<T>(before: readonly T[], gone: T, after: readonly T[]): T | undefined {
  const index = before.indexOf(gone);
  const now = (n: number): number => (before[n] === undefined ? -1 : after.indexOf(before[n]!));
  let left = index - 1;
  let right = index + 1;
  while (left >= 0 && now(left) === -1) left--;
  while (right < before.length && now(right) === -1) right++;
  if (left < 0 && right < before.length) return after[Math.max(now(right) - (right - index), 0)];
  const end = after.length - 1;
  const limit = right < before.length ? now(right) : end;
  return after[Math.min(now(left) + (index - left), limit, end)];
}

/** Which side of `from` its heir `to` was on (-1 after it, 1 before it, 0 gone): the next arrow that way lands on it. */
export function relativeSide<T>(controls: readonly T[], from: T, to: T): number {
  const index = controls.indexOf(to);
  return index < 0 ? 0 : index > controls.indexOf(from) ? -1 : 1;
}

/**
 * The next control for a key: Home, End, or an arrow (`step` +1 right, -1 left, already mirrored), from `index` (-1:
 * none focused). `resting`: focus rests on the toolbar after its control went, and the heir is `index` (an arrow toward
 * it lands on it). `null` for other keys.
 */
export function nextControl(key: string, index: number, count: number, step: number, resting = false): number | null {
  if (count <= 0) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key !== 'ArrowRight' && key !== 'ArrowLeft') return null;
  if (index < 0) return 0;
  return (index + (resting ? 0 : step) + count) % count;
}
