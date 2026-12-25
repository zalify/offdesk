import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import fs from "node:fs";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import path from "node:path";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import { fileURLToPath } from "node:url";

import {
  CHUNK_RELOAD_KEY,
  installStaleChunkReloadHandler,
  isStaleChunkError,
  lazyWithReload,
} from "./lazyWithReload";

describe("lazyWithReload", () => {
  let store: Record<string, string>;

  beforeEach(() => {
    store = { [CHUNK_RELOAD_KEY]: "1" };
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => store[key] ?? null,
      setItem: (key: string, value: string) => {
        store[key] = value;
      },
      removeItem: (key: string) => {
        delete store[key];
      },
    });
    vi.stubGlobal("location", { reload: vi.fn() });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("clears the reload flag after a chunk loads successfully", async () => {
    const module = { default: "loaded" };

    await expect(lazyWithReload(() => Promise.resolve(module))).resolves.toBe(
      module,
    );
    expect(store[CHUNK_RELOAD_KEY]).toBeUndefined();
  });

  it("reloads once and leaves the first failed load pending", async () => {
    delete store[CHUNK_RELOAD_KEY];
    const error = new Error("chunk missing");

    const result = lazyWithReload(() => Promise.reject(error));
    const outcome = await Promise.race([
      result.then(
        () => "settled",
        () => "settled",
      ),
      new Promise<string>((resolve) => {
        queueMicrotask(() => resolve("pending"));
      }),
    ]);

    expect(outcome).toBe("pending");
    expect(store[CHUNK_RELOAD_KEY]).toBe("1");
    expect(location.reload).toHaveBeenCalledOnce();
  });

  it("rethrows the original error when a reload was already attempted", async () => {
    const error = new Error("chunk still missing");

    await expect(
      lazyWithReload(() => Promise.reject(error)),
    ).rejects.toBe(error);
    expect(location.reload).not.toHaveBeenCalled();
  });

  it("recognizes stale dynamic-import chunk errors across browsers", () => {
    expect(
      isStaleChunkError(
        new TypeError(
          "Failed to fetch dynamically imported module: https://webmux.nas.chareice.site/assets/PrecisionRemoteFilePreview.web-V2yddc5b.js",
        ),
      ),
    ).toBe(true);
    expect(isStaleChunkError(new Error("Importing a module script failed."))).toBe(true);
    expect(isStaleChunkError(new Error("error loading dynamically imported module"))).toBe(true);
    expect(isStaleChunkError(new Error("Unable to preload CSS for /assets/foo.css"))).toBe(true);
    expect(isStaleChunkError(new Error("Cannot read properties of undefined"))).toBe(false);
  });

  it("reloads once on vite:preloadError and prevents default error throw", () => {
    delete store[CHUNK_RELOAD_KEY];
    const listeners = new Map<string, Set<(event: Event) => void>>();
    vi.stubGlobal("window", {
      addEventListener: (name: string, fn: (event: Event) => void) => {
        const set = listeners.get(name) ?? new Set();
        set.add(fn);
        listeners.set(name, set);
      },
      removeEventListener: (name: string, fn: (event: Event) => void) => {
        listeners.get(name)?.delete(fn);
      },
    });

    const uninstall = installStaleChunkReloadHandler();
    const preventDefault = vi.fn();
    for (const fn of listeners.get("vite:preloadError") ?? []) {
      fn({ preventDefault } as unknown as Event);
    }
    expect(location.reload).toHaveBeenCalledOnce();
    expect(preventDefault).toHaveBeenCalledOnce();

    // A second preload error in the same reload cycle does not infinite-loop
    const preventDefault2 = vi.fn();
    for (const fn of listeners.get("vite:preloadError") ?? []) {
      fn({ preventDefault: preventDefault2 } as unknown as Event);
    }
    expect(location.reload).toHaveBeenCalledOnce();
    expect(preventDefault2).not.toHaveBeenCalled();
    uninstall();
  });

  it("guards against bare React.lazy / lazy() calls outside lazyWithReload", () => {
    const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "dist-cloud-web") {
          continue;
        }
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
          continue;
        }
        if (!/\.(ts|tsx)$/.test(entry.name) || /\.test\./.test(entry.name)) continue;
        if (full.endsWith(path.join("lib", "lazyWithReload.ts"))) continue;
        const src = fs.readFileSync(full, "utf8");
        if (/\b(?:React\.)?lazy\s*\(/.test(src) && !src.includes("lazyWithReload")) {
          offenders.push(path.relative(appDir, full));
        }
      }
    };
    walk(appDir);
    expect(offenders).toEqual([]);
  });
});
