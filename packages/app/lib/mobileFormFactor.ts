export type MobileFormFactor = "phone" | "foldable" | "desktop";

export const PHONE_MAX_WIDTH = 679;
export const FOLDABLE_MIN_WIDTH = 680;
export const FOLDABLE_MAX_WIDTH = 1024;

export const FOLDABLE_RAIL_WIDTH = 56;
export const FOLDABLE_HINGE_WIDTH = 10;

/**
 * Classify viewport into phone (<680px), foldable (680px–1024px), or desktop (>1024px).
 */
export function resolveMobileFormFactor(
  width: number,
  _height: number,
): MobileFormFactor {
  if (!Number.isFinite(width) || width < FOLDABLE_MIN_WIDTH) {
    return "phone";
  }
  if (width <= FOLDABLE_MAX_WIDTH) {
    return "foldable";
  }
  return "desktop";
}

export interface HingeSafeSplitOptions {
  railWidth?: number;
  hingeWidth?: number;
  leftRatio?: number;
  minPaneWidth?: number;
}

export interface HingeSafeSplitLayout {
  railWidth: number;
  hingeWidth: number;
  leftPaneWidth: number;
  rightPaneWidth: number;
  totalContentWidth: number;
  hingeOffsetX: number;
}

/**
 * Compute hinge-safe dual-pane dimensions for unfolded foldable displays.
 * When `leftRatio` is omitted, aligns the 10px center spine directly over the
 * physical fold at `viewportWidth / 2` (clamped by `minPaneWidth`).
 */
export function calculateHingeSafeSplit(
  viewportWidth: number,
  options: HingeSafeSplitOptions = {},
): HingeSafeSplitLayout {
  const railWidth = Math.max(0, Math.floor(options.railWidth ?? FOLDABLE_RAIL_WIDTH));
  const hingeWidth = Math.max(0, Math.floor(options.hingeWidth ?? FOLDABLE_HINGE_WIDTH));
  const minPaneWidth = Math.max(0, Math.floor(options.minPaneWidth ?? 220));
  const safeViewport = Number.isFinite(viewportWidth) ? Math.max(0, Math.floor(viewportWidth)) : 0;
  const usableWidth = Math.max(0, safeViewport - railWidth - hingeWidth);

  if (usableWidth === 0) {
    return {
      railWidth,
      hingeWidth,
      leftPaneWidth: 0,
      rightPaneWidth: 0,
      totalContentWidth: 0,
      hingeOffsetX: railWidth,
    };
  }

  let rawLeft: number;
  if (typeof options.leftRatio === "number" && Number.isFinite(options.leftRatio)) {
    const clampedRatio = Math.min(0.85, Math.max(0.15, options.leftRatio));
    rawLeft = Math.round(usableWidth * clampedRatio);
  } else {
    const physicalHingeLeft = Math.floor((safeViewport - hingeWidth) / 2);
    rawLeft = physicalHingeLeft - railWidth;
  }

  const effectiveMin = usableWidth >= minPaneWidth * 2 ? minPaneWidth : Math.floor(usableWidth / 2);
  const leftPaneWidth = Math.min(usableWidth - effectiveMin, Math.max(effectiveMin, rawLeft));
  const rightPaneWidth = usableWidth - leftPaneWidth;

  return {
    railWidth,
    hingeWidth,
    leftPaneWidth,
    rightPaneWidth,
    totalContentWidth: usableWidth,
    hingeOffsetX: railWidth + leftPaneWidth,
  };
}
