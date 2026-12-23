import { hubPrefsStorage } from "./hubPrefs";
import { useSyncExternalStore } from "react";

export const SIDEBAR_HOVER_SWITCH_KEY = "offdesk:sidebar-hover-switch";
export const SIDEBAR_HOVER_PREFERENCES_CHANGED =
  "offdesk:sidebar-hover-preferences-changed";

// Short dwell before hover-switching conversations/agents so quick pointer
// sweeps across the sidebar don't thrash the active selection.
export const HOVER_SWITCH_DELAY_MS = 90;

export function isFineMousePointer(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return true;
  }
  return !window.matchMedia("(pointer: coarse)").matches;
}

export interface SidebarHoverPreferences {
  hoverSwitch: boolean;
}

const DEFAULT_PREFERENCES: SidebarHoverPreferences = {
  // Opt-in: many people move the pointer across lists without meaning to open anything
  hoverSwitch: false,
};

function parseBool(raw: string | null | undefined, fallback: boolean): boolean {
  if (raw === "0" || raw === "false") return false;
  if (raw === "1" || raw === "true") return true;
  return fallback;
}

// A preference in the Hub's settings (lib/hubPrefs.ts)
function defaultStorage(): Pick<Storage, "getItem" | "setItem"> | null {
  return hubPrefsStorage;
}

export function readSidebarHoverPreferences(
  storage: Pick<Storage, "getItem"> | null = defaultStorage(),
): SidebarHoverPreferences {
  try {
    return {
      hoverSwitch: parseBool(
        storage?.getItem(SIDEBAR_HOVER_SWITCH_KEY),
        DEFAULT_PREFERENCES.hoverSwitch,
      ),
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

let cachedSnapshot: SidebarHoverPreferences = DEFAULT_PREFERENCES;

function getSnapshot(): SidebarHoverPreferences {
  const next = readSidebarHoverPreferences();
  if (cachedSnapshot.hoverSwitch === next.hoverSwitch) {
    return cachedSnapshot;
  }
  cachedSnapshot = next;
  return cachedSnapshot;
}

function getServerSnapshot(): SidebarHoverPreferences {
  return DEFAULT_PREFERENCES;
}

export function writeSidebarHoverPreferences(
  patch: Partial<SidebarHoverPreferences>,
  storage: Pick<Storage, "getItem" | "setItem"> | null = defaultStorage(),
): SidebarHoverPreferences {
  try {
    if (patch.hoverSwitch !== undefined) {
      storage?.setItem(
        SIDEBAR_HOVER_SWITCH_KEY,
        patch.hoverSwitch ? "1" : "0",
      );
    }
  } catch {
    // Ignore storage write failures in private/restricted WebViews.
  }
  const next = readSidebarHoverPreferences(storage);
  if (cachedSnapshot.hoverSwitch !== next.hoverSwitch) {
    cachedSnapshot = next;
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(SIDEBAR_HOVER_PREFERENCES_CHANGED));
  }
  return next;
}

export function subscribeSidebarHoverPreferences(
  listener: () => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === SIDEBAR_HOVER_SWITCH_KEY) {
      listener();
    }
  };
  window.addEventListener(SIDEBAR_HOVER_PREFERENCES_CHANGED, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(SIDEBAR_HOVER_PREFERENCES_CHANGED, listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useSidebarHoverPreferences(): SidebarHoverPreferences {
  return useSyncExternalStore(
    subscribeSidebarHoverPreferences,
    getSnapshot,
    getServerSnapshot,
  );
}

/**
 * Whether hovering may open or switch anything right now: 鼠标悬停自动切换 is on and there is
 * a mouse. Every hover-to-open or hover-to-switch control asks this, never the pointer alone;
 * so does switching with the wheel, which also needs no click.
 */
export function canHoverSwitch(): boolean {
  return isFineMousePointer() && readSidebarHoverPreferences().hoverSwitch;
}

/**
 * Controller for dwell-based hover switching with anti-accidental-switch hold semantics
 * (e.g. when a row is deleted or a menu closes under a still cursor). It follows the
 * setting (`canHoverSwitch`) unless `canSwitch` is given.
 */
export interface HoverDwellController {
  schedule(action: () => void, opts?: { buttons?: number }): void;
  cancel(): void;
  hold(): void;
  releaseHold(): void;
  isHeld(): boolean;
}

export function createHoverDwellController(options: {
  delayMs?: number;
  setTimer?: (fn: () => void, ms: number) => number;
  clearTimer?: (id: number) => void;
  canSwitch?: () => boolean;
} = {}): HoverDwellController {
  const delayMs = options.delayMs ?? HOVER_SWITCH_DELAY_MS;
  const setTimer =
    options.setTimer ??
    ((fn, ms) => globalThis.setTimeout(fn, ms) as unknown as number);
  const clearTimer =
    options.clearTimer ?? ((id) => globalThis.clearTimeout(id));
  const canSwitch = options.canSwitch ?? canHoverSwitch;

  let timerId: number | null = null;
  let held = false;

  const cancel = () => {
    if (timerId !== null) {
      clearTimer(timerId);
      timerId = null;
    }
  };

  return {
    schedule(action, opts) {
      cancel();
      if (held) return;
      if ((opts?.buttons ?? 0) !== 0) return;
      if (!canSwitch()) return;
      timerId = setTimer(() => {
        timerId = null;
        if (!held && canSwitch()) {
          action();
        }
      }, delayMs);
    },
    cancel,
    hold() {
      cancel();
      held = true;
    },
    releaseHold() {
      held = false;
    },
    isHeld() {
      return held;
    },
  };
}
