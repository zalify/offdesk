import { lazy, type ComponentType, type LazyExoticComponent } from "react";

export const CHUNK_RELOAD_KEY = "offdesk:chunk-reload";

const STALE_CHUNK_PATTERNS = [
  /failed to fetch dynamically imported module/i,
  /importing a module script failed/i,
  /error loading dynamically imported module/i,
  /loading chunk [\w-]+ failed/i,
  /unable to preload css/i,
];

/** True when an error came from a missing/stale hashed JS or CSS chunk after a Hub deploy. */
export function isStaleChunkError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : error && typeof error === "object" && "message" in error
          ? String((error as { message: unknown }).message)
          : "";
  return STALE_CHUNK_PATTERNS.some((pattern) => pattern.test(message));
}

/**
 * Reload the page at most once per deploy cycle to pick up new hashed chunk URLs.
 * Returns `true` when a reload was triggered, or `false` if already attempted / unavailable.
 */
export function tryReloadForStaleChunk(): boolean {
  if (typeof sessionStorage === "undefined" || typeof location === "undefined") {
    return false;
  }
  let alreadyAttempted: boolean;
  try {
    alreadyAttempted = Boolean(sessionStorage.getItem(CHUNK_RELOAD_KEY));
  } catch {
    return false;
  }
  if (alreadyAttempted) {
    return false;
  }
  try {
    sessionStorage.setItem(CHUNK_RELOAD_KEY, "1");
  } catch {
    return false;
  }
  location.reload();
  return true;
}

/**
 * Listen for Vite's `vite:preloadError` (emitted whenever a dynamic chunk or CSS
 * preload 404s after a Hub update) and reload cleanly once instead of crashing.
 */
export function installStaleChunkReloadHandler(): () => void {
  if (typeof window === "undefined") return () => {};
  const onPreloadError = (event: Event) => {
    if (tryReloadForStaleChunk()) {
      event.preventDefault();
    }
  };
  window.addEventListener("vite:preloadError", onPreloadError);
  return () => {
    window.removeEventListener("vite:preloadError", onPreloadError);
  };
}

export async function lazyWithReload<T>(loader: () => Promise<T>): Promise<T> {
  try {
    const module = await loader();
    try {
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.removeItem(CHUNK_RELOAD_KEY);
      }
    } catch {
      // A successful chunk load must not fail because storage is unavailable.
    }
    return module;
  } catch (error) {
    if (!tryReloadForStaleChunk()) {
      throw error;
    }

    // Keep React.lazy suspended while the browser replaces this document.
    return new Promise<T>(() => {});
  }
}

/** Drop-in replacement for `React.lazy` that auto-reloads once on stale chunk 404s. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyComponent<T extends ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
): LazyExoticComponent<T> {
  return lazy(() => lazyWithReload(loader));
}
