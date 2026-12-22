/** Where the keyboard focus goes in a property popover, which keeps it inside while open. */

/**
 * The index Tab moves to among a popover's `count` focusable elements, from
 * `index` (-1 when the focus is on none of them, such as the popover itself):
 * past the last back to the first, back from the first (or from none) round
 * to the last. Null when the browser's own order already stays inside.
 */
export function popoverTabTarget(count: number, index: number, backwards: boolean): number | null {
  if (count === 0) return null;
  if (backwards) return index <= 0 ? count - 1 : null;
  return index === count - 1 ? 0 : null;
}
