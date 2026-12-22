/** Where Tab should go instead of where the browser would take it, or `null` to leave it be. */
export function wrappedTabTarget<T>(stops: readonly T[], active: T | null, back: boolean, left: T | null): T | null {
  if (stops.length === 0) return null;
  const first = stops[0]!;
  const last = stops[stops.length - 1]!;
  if (active === null) {
    if (!back) return null;
    const at = left === null ? -1 : stops.indexOf(left);
    return at > 0 ? stops[at - 1]! : last;
  }
  if (back) return active === first ? last : null;
  return active === last ? first : null;
}
