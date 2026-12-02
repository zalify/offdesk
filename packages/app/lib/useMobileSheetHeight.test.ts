import { describe, expect, it, beforeEach } from "vitest";
import {
  MOBILE_SHEET_SNAP_HEIGHTS,
  clampSheetHeightPct,
  computeDraggedHeightPct,
  cycleSheetSnap,
  readStoredSheetSnap,
  resolveSheetRelease,
  toggleFullscreenSnap,
  writeStoredSheetSnap,
} from "./useMobileSheetHeight";

describe("useMobileSheetHeight helpers", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, String(v));
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
        clear: () => store.clear(),
      },
    });
  });

  it("clamps dragged height between 20% and 100%", () => {
    expect(clampSheetHeightPct(5)).toBe(20);
    expect(clampSheetHeightPct(120)).toBe(100);
    expect(clampSheetHeightPct(64)).toBe(64);
    expect(computeDraggedHeightPct(86, 200, 800)).toBeCloseTo(61, 5);
    expect(computeDraggedHeightPct(86, -300, 800)).toBe(100);
    expect(computeDraggedHeightPct(52, 500, 800)).toBe(20);
  });

  it("snaps to nearest preset on slow drag release", () => {
    expect(
      resolveSheetRelease({ startSnap: "default", currentPct: 58, deltaY: 220, velocityPxPerMs: 0.05 }),
    ).toBe("half");
    expect(
      resolveSheetRelease({ startSnap: "default", currentPct: 80, deltaY: 50, velocityPxPerMs: 0.02 }),
    ).toBe("default");
    expect(
      resolveSheetRelease({ startSnap: "default", currentPct: 95, deltaY: -80, velocityPxPerMs: -0.05 }),
    ).toBe("full");
  });

  it("steps up on fast upward flick and steps down on moderate downward flick", () => {
    expect(
      resolveSheetRelease({ startSnap: "half", currentPct: 60, deltaY: -60, velocityPxPerMs: -0.5 }),
    ).toBe("default");
    expect(
      resolveSheetRelease({ startSnap: "default", currentPct: 90, deltaY: -40, velocityPxPerMs: -0.5 }),
    ).toBe("full");
    expect(
      resolveSheetRelease({ startSnap: "full", currentPct: 96, deltaY: 30, velocityPxPerMs: 0.45 }),
    ).toBe("default");
    expect(
      resolveSheetRelease({ startSnap: "default", currentPct: 80, deltaY: 35, velocityPxPerMs: 0.45 }),
    ).toBe("half");
  });

  it("dismisses when dragged below 30% OR on fast downward flick > 0.65 px/ms with delta > 40px", () => {
    expect(
      resolveSheetRelease({ startSnap: "half", currentPct: 28, deltaY: 180, velocityPxPerMs: 0.05 }),
    ).toBe("dismiss");
    expect(
      resolveSheetRelease({ startSnap: "default", currentPct: 75, deltaY: 60, velocityPxPerMs: 0.8 }),
    ).toBe("dismiss");
    // Short jitter < 40px does not dismiss even if instantaneous velocity is high.
    expect(
      resolveSheetRelease({ startSnap: "default", currentPct: 84, deltaY: 15, velocityPxPerMs: 0.9 }),
    ).toBe("default");
  });

  it("toggles fullscreen and cycles snap presets", () => {
    expect(toggleFullscreenSnap("default")).toBe("full");
    expect(toggleFullscreenSnap("half")).toBe("full");
    expect(toggleFullscreenSnap("full")).toBe("default");

    expect(cycleSheetSnap("default")).toBe("full");
    expect(cycleSheetSnap("full")).toBe("half");
    expect(cycleSheetSnap("half")).toBe("default");
    expect(MOBILE_SHEET_SNAP_HEIGHTS).toEqual({ half: 52, default: 86, full: 100 });
  });

  it("persists valid snap choices and falls back to default for invalid values", () => {
    const key = "offdesk:notes-sheet-snap";
    expect(readStoredSheetSnap(key)).toBe("default");
    writeStoredSheetSnap(key, "full");
    expect(readStoredSheetSnap(key)).toBe("full");
    writeStoredSheetSnap(key, "half");
    expect(readStoredSheetSnap(key)).toBe("half");
    localStorage.setItem(key, "dismiss");
    expect(readStoredSheetSnap(key)).toBe("default");
  });
});
