// Pure helpers for horizontal drag-to-resize right-side drawers across desktop,
// tablet, and unfolded foldable touchscreens.

export interface ClampDrawerWidthOptions {
  /** Requested width in CSS pixels. */
  width: number;
  /** Available viewport/container width in CSS pixels. */
  viewportWidth: number;
  /** Minimum allowed width in CSS pixels (default 320). */
  minWidth?: number;
  /** Maximum fraction of viewportWidth (default 0.96). */
  maxFraction?: number;
  /** Optional absolute maximum width cap in CSS pixels. */
  maxWidthCap?: number;
  /** Optional minimum clearance to leave for sibling panes (e.g. docked terminal). */
  minClearance?: number;
}

export function clampDrawerWidth({
  width,
  viewportWidth,
  minWidth = 320,
  maxFraction = 0.96,
  maxWidthCap,
  minClearance,
}: ClampDrawerWidthOptions): number {
  let maxW = Math.floor(viewportWidth * maxFraction);
  if (maxWidthCap !== undefined) {
    maxW = Math.min(maxW, maxWidthCap);
  }
  if (minClearance !== undefined) {
    maxW = Math.min(maxW, viewportWidth - minClearance);
  }
  const effectiveMax = Math.max(minWidth, maxW);
  return Math.round(Math.max(minWidth, Math.min(effectiveMax, width)));
}

/**
 * Computes the next width when dragging a right-docked panel's left edge
 * horizontally from `startX` to `currentX` (moving left increases width).
 */
export function computeResizedDrawerWidth(
  startWidth: number,
  startX: number,
  currentX: number,
  clampOpts: Omit<ClampDrawerWidthOptions, "width">,
): number {
  return clampDrawerWidth({
    ...clampOpts,
    width: startWidth + (startX - currentX),
  });
}

export function readStoredDrawerWidth(
  storageKey: string,
  minWidth = 320,
  maxAllowed = 2400,
): number | null {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed >= minWidth && parsed <= maxAllowed
      ? parsed
      : null;
  } catch {
    return null;
  }
}

export function writeStoredDrawerWidth(storageKey: string, width: number | null): void {
  try {
    if (width === null) {
      window.localStorage.removeItem(storageKey);
    } else {
      window.localStorage.setItem(storageKey, String(Math.round(width)));
    }
  } catch {
    // ignore unavailable storage
  }
}
