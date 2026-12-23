import { describe, expect, it, vi } from "vitest";
import { hubPrefsStorage } from "./hubPrefs";
import {
  canHoverSwitch,
  createHoverDwellController,
  HOVER_SWITCH_DELAY_MS,
  readSidebarHoverPreferences,
  SIDEBAR_HOVER_SWITCH_KEY,
  writeSidebarHoverPreferences,
} from "./sidebarHoverPreferences";

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe("sidebarHoverPreferences", () => {
  it("is off until the user turns it on, and persists toggled values", () => {
    const storage = createMemoryStorage();
    expect(readSidebarHoverPreferences(storage)).toEqual({ hoverSwitch: false });

    expect(
      writeSidebarHoverPreferences({ hoverSwitch: false }, storage),
    ).toEqual({ hoverSwitch: false });
    expect(storage.getItem(SIDEBAR_HOVER_SWITCH_KEY)).toBe("0");
    expect(readSidebarHoverPreferences(storage)).toEqual({ hoverSwitch: false });

    expect(
      writeSidebarHoverPreferences({ hoverSwitch: true }, storage),
    ).toEqual({ hoverSwitch: true });
    expect(storage.getItem(SIDEBAR_HOVER_SWITCH_KEY)).toBe("1");
    expect(readSidebarHoverPreferences(storage)).toEqual({ hoverSwitch: true });
  });
});

describe("createHoverDwellController", () => {
  it("follows the setting by default, also when it's turned off during the dwell", () => {
    vi.useFakeTimers();
    try {
      const fired = vi.fn();
      const ctrl = createHoverDwellController();
      const hover = () => {
        ctrl.schedule(fired);
        vi.advanceTimersByTime(HOVER_SWITCH_DELAY_MS);
      };

      expect(canHoverSwitch()).toBe(false);
      hover();
      expect(fired).not.toHaveBeenCalled();

      hubPrefsStorage.setItem(SIDEBAR_HOVER_SWITCH_KEY, "1");
      expect(canHoverSwitch()).toBe(true);
      hover();
      expect(fired).toHaveBeenCalledTimes(1);

      ctrl.schedule(fired);
      hubPrefsStorage.setItem(SIDEBAR_HOVER_SWITCH_KEY, "0");
      vi.advanceTimersByTime(HOVER_SWITCH_DELAY_MS);
      expect(fired).toHaveBeenCalledTimes(1);
    } finally {
      hubPrefsStorage.removeItem(SIDEBAR_HOVER_SWITCH_KEY);
      vi.useRealTimers();
    }
  });

  it("fires after the dwell delay and cancels if mouse leaves early", () => {
    vi.useFakeTimers();
    try {
      const fired = vi.fn();
      const ctrl = createHoverDwellController({
        delayMs: HOVER_SWITCH_DELAY_MS,
        canSwitch: () => true,
      });

      ctrl.schedule(fired);
      vi.advanceTimersByTime(HOVER_SWITCH_DELAY_MS - 10);
      expect(fired).not.toHaveBeenCalled();

      ctrl.cancel();
      vi.advanceTimersByTime(50);
      expect(fired).not.toHaveBeenCalled();

      ctrl.schedule(fired);
      vi.advanceTimersByTime(HOVER_SWITCH_DELAY_MS);
      expect(fired).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores hover while a mouse button is pressed or while held after a menu/delete", () => {
    vi.useFakeTimers();
    try {
      const fired = vi.fn();
      const ctrl = createHoverDwellController({
        delayMs: HOVER_SWITCH_DELAY_MS,
        canSwitch: () => true,
      });

      // Dragging with primary button held down -> ignored
      ctrl.schedule(fired, { buttons: 1 });
      vi.advanceTimersByTime(HOVER_SWITCH_DELAY_MS * 2);
      expect(fired).not.toHaveBeenCalled();

      // Held after closing a context menu -> ignored until released
      ctrl.hold();
      expect(ctrl.isHeld()).toBe(true);
      ctrl.schedule(fired);
      vi.advanceTimersByTime(HOVER_SWITCH_DELAY_MS * 2);
      expect(fired).not.toHaveBeenCalled();

      ctrl.releaseHold();
      expect(ctrl.isHeld()).toBe(false);
      ctrl.schedule(fired);
      vi.advanceTimersByTime(HOVER_SWITCH_DELAY_MS);
      expect(fired).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
