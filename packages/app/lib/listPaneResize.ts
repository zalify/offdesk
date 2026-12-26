import { useCallback, useSyncExternalStore } from "react";

export type ListPaneDensity = "touch" | "dense";

export const LIST_PANE_MIN_WIDTH = 220;
export const LIST_PANE_MAX_WIDTH_TOUCH = 480;
export const LIST_PANE_MAX_WIDTH_DENSE = 520;
export const LIST_PANE_MIN_DETAIL_WIDTH_TOUCH = 300;
export const LIST_PANE_MIN_DETAIL_WIDTH_DENSE = 360;

const STORAGE_KEYS: Record<ListPaneDensity, string> = {
  touch: "odk.precision.listPaneWidth.touch",
  dense: "odk.precision.listPaneWidth.dense",
};

const listeners = new Set<() => void>();
let cache: Partial<Record<ListPaneDensity, number | null>> = {};

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function resolveListPaneBounds(
  containerWidth: number,
  density: ListPaneDensity,
): { min: number; max: number } {
  const min = LIST_PANE_MIN_WIDTH;
  const maxCap =
    density === "touch" ? LIST_PANE_MAX_WIDTH_TOUCH : LIST_PANE_MAX_WIDTH_DENSE;
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) {
    return { min, max: maxCap };
  }
  const minDetail =
    density === "touch"
      ? LIST_PANE_MIN_DETAIL_WIDTH_TOUCH
      : LIST_PANE_MIN_DETAIL_WIDTH_DENSE;
  const max = Math.max(min, Math.min(maxCap, Math.floor(containerWidth - minDetail)));
  return { min, max };
}

export function clampListPaneWidth(params: {
  requested: number;
  containerWidth: number;
  density: ListPaneDensity;
}): number {
  const { min, max } = resolveListPaneBounds(
    params.containerWidth,
    params.density,
  );
  if (!Number.isFinite(params.requested)) return min;
  return Math.max(min, Math.min(max, Math.round(params.requested)));
}

export function readPersistedListPaneWidth(
  density: ListPaneDensity,
): number | null {
  if (density in cache) {
    return cache[density] ?? null;
  }
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS[density]);
    if (!raw) {
      cache[density] = null;
      return null;
    }
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < LIST_PANE_MIN_WIDTH) {
      cache[density] = null;
      return null;
    }
    const maxCap =
      density === "touch" ? LIST_PANE_MAX_WIDTH_TOUCH : LIST_PANE_MAX_WIDTH_DENSE;
    const value = Math.min(maxCap, Math.round(parsed));
    cache[density] = value;
    return value;
  } catch {
    return null;
  }
}

export function writePersistedListPaneWidth(
  density: ListPaneDensity,
  width: number | null,
): void {
  const next =
    width !== null && Number.isFinite(width)
      ? clampListPaneWidth({ requested: width, containerWidth: 0, density })
      : null;
  if (cache[density] === next) return;
  cache[density] = next;
  if (typeof window !== "undefined") {
    try {
      if (next === null) {
        window.localStorage.removeItem(STORAGE_KEYS[density]);
      } else {
        window.localStorage.setItem(STORAGE_KEYS[density], String(next));
      }
    } catch {
      // Ignore storage quota or sandbox errors.
    }
  }
  notifyListeners();
}

/** Test-only reset for in-memory cache. */
export function resetListPaneWidthCacheForTest(): void {
  cache = {};
}

export function useListPaneWidth(density: ListPaneDensity): {
  width: number | null;
  setWidth: (width: number | null) => void;
} {
  const width = useSyncExternalStore(
    subscribe,
    () => readPersistedListPaneWidth(density),
    () => null,
  );
  const setWidth = useCallback(
    (next: number | null) => {
      writePersistedListPaneWidth(density, next);
    },
    [density],
  );
  return { width, setWidth };
}
