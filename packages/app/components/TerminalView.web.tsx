import { forwardRef, lazy, Suspense, useEffect, useState } from "react";
import type { TerminalViewRef, TerminalViewProps } from "./TerminalView.types";
import { LazyLoadingFallback } from "./LazyLoadingFallback";
import { lazyWithReload } from "@/lib/lazyWithReload";
import { invokeNativeTerm, preloadTermWasm } from "@/lib/nativeTermBackend";
import { isTauri } from "@/lib/platform";

const LazyXtermImpl = lazy(() =>
  lazyWithReload(() =>
    import("./TerminalView.xterm").then((m) => ({ default: m.TerminalView })),
  ),
);

const loadNativeImpl = () =>
  lazyWithReload(() =>
    import("./TerminalView.native").then((m) => ({ default: m.TerminalView })),
  );

const LazyNativeImpl = lazy(loadNativeImpl);

export const TERMINAL_RENDERER_STORAGE_KEY = "offdesk:terminalRenderer";

/**
 * All Tauri clients (Desktop and Mobile iOS/Android) default to the unified
 * Rust terminal renderer (`TerminalView.native.tsx`). Plain browsers can also
 * opt into the WASM-backed unified renderer via `localStorage` or `?renderer=native`.
 */
export function shouldPreferNativeRenderer(): boolean {
  if (typeof window === "undefined") return false;
  let pref: string | null = null;
  try {
    const queryPref = new URLSearchParams(window.location.search).get("renderer");
    pref = queryPref ?? window.localStorage.getItem(TERMINAL_RENDERER_STORAGE_KEY);
  } catch {
    pref = null;
  }
  if (pref === "xterm") return false;
  if (pref === "native") return true;
  return isTauri();
}

let cachedNativeProbe: boolean | null = null;
let cachedNativeProbeError: string | null = null;
let nativeProbePromise: Promise<boolean> | null = null;

// Eagerly kick off backend probe + native module preload at boot so the first
// terminal mount has zero probe latency and zero Suspense chunk stall.
if (shouldPreferNativeRenderer()) {
  void loadNativeImpl();
  preloadTermWasm();
  void Promise.resolve().then(() => probeNativeTerminalIpc());
}

function probeNativeTerminalIpc(): Promise<boolean> {
  if (cachedNativeProbe !== null) return Promise.resolve(cachedNativeProbe);
  if (!nativeProbePromise) {
    nativeProbePromise = invokeNativeTerm<{ cols?: unknown; spans?: unknown } | null>(
      "native_term_open",
      {
        id: "__probe__",
        cols: 2,
        rows: 2,
      },
    )
      .then((res) => {
        const ok = Boolean(res && typeof res.cols === "number" && Array.isArray(res.spans));
        if (ok) {
          void invokeNativeTerm("native_term_close", { id: "__probe__" }).catch(() => {});
          cachedNativeProbeError = null;
        } else {
          cachedNativeProbeError = "unexpected native_term_open response";
        }
        cachedNativeProbe = ok;
        return ok;
      })
      .catch((err) => {
        cachedNativeProbe = false;
        cachedNativeProbeError = err instanceof Error ? err.message : String(err);
        return false;
      });
  }
  return nativeProbePromise;
}

export function useNativeTerminalProbeStatus(): {
  probed: boolean;
  available: boolean;
  error: string | null;
} {
  const [state, setState] = useState<{ probed: boolean; available: boolean; error: string | null }>(
    () => ({
      probed: cachedNativeProbe !== null,
      available: cachedNativeProbe === true,
      error: cachedNativeProbeError,
    }),
  );
  useEffect(() => {
    if (cachedNativeProbe !== null) {
      setState({ probed: true, available: cachedNativeProbe, error: cachedNativeProbeError });
      return;
    }
    let alive = true;
    void probeNativeTerminalIpc().then((ok) => {
      if (alive) {
        setState({ probed: true, available: ok, error: cachedNativeProbeError });
      }
    });
    return () => {
      alive = false;
    };
  }, []);
  return state;
}

export function useNativeRustTerminal(): boolean | null {
  const preferNative = shouldPreferNativeRenderer();

  const [available, setAvailable] = useState<boolean | null>(() => {
    if (!preferNative) return false;
    return cachedNativeProbe;
  });

  useEffect(() => {
    if (!preferNative) {
      setAvailable(false);
      return;
    }
    let alive = true;
    void probeNativeTerminalIpc().then((ok) => {
      if (alive) setAvailable(ok);
    });
    return () => {
      alive = false;
    };
  }, [preferNative]);

  return available;
}

export type { TerminalViewRef, TerminalViewProps };

export const TerminalView = forwardRef<TerminalViewRef, TerminalViewProps>(
  function TerminalView(props, ref) {
    const nativeAvailable = useNativeRustTerminal();
    if (nativeAvailable === null) {
      return <LazyLoadingFallback />;
    }
    const Impl = nativeAvailable ? LazyNativeImpl : LazyXtermImpl;
    return (
      <Suspense fallback={<LazyLoadingFallback />}>
        <Impl ref={ref} {...props} />
      </Suspense>
    );
  },
);
