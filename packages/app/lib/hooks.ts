import { useState, useEffect } from "react";

import {
  classifyDisplayMode,
  detectIsTouch,
  type DisplayMode,
} from "./displayMode";

function readDisplayMode(): DisplayMode {
  if (typeof window === "undefined") {
    return { isCompact: false, isTouch: false };
  }
  return classifyDisplayMode({
    isTouch: detectIsTouch(),
    screenWidth: window.screen.width,
    screenHeight: window.screen.height,
    windowWidth: window.innerWidth,
  });
}

/**
 * Subscribes to window resize and `(pointer: coarse)` changes so Fold
 * fold/unfold (which fires resize and updates screen dims) reclassifies.
 */
export function useDisplayMode(): DisplayMode {
  const [mode, setMode] = useState<DisplayMode>(readDisplayMode);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const commit = (next: DisplayMode) => {
      setMode((prev) =>
        prev.isCompact === next.isCompact && prev.isTouch === next.isTouch
          ? prev
          : next,
      );
    };
    const update = () => commit(readDisplayMode());
    window.addEventListener("resize", update);
    let mql: MediaQueryList | null = null;
    if (typeof window.matchMedia === "function") {
      mql = window.matchMedia("(pointer: coarse)");
      mql.addEventListener("change", update);
    }
    update();
    return () => {
      window.removeEventListener("resize", update);
      mql?.removeEventListener("change", update);
    };
  }, []);

  return mode;
}

/**
 * Tracks `window.visualViewport.height` so layouts can shrink when the mobile
 * soft keyboard opens (dvh/vh units don't react to it). Returns `null` if
 * `visualViewport` is unavailable — callers should fall back to `100dvh`.
 */
interface VisualViewportBounds {
  height: number;
  offsetTop: number;
  scale: number;
}

export function useVisualViewport(): VisualViewportBounds | null {
  const [bounds, setBounds] = useState<VisualViewportBounds | null>(() => {
    if (typeof window === "undefined" || !window.visualViewport) {
      return null;
    }
    const vv = window.visualViewport;
    return { height: vv.height, offsetTop: vv.offsetTop, scale: vv.scale };
  });

  useEffect(() => {
    if (typeof window === "undefined" || !window.visualViewport) {
      return;
    }
    const vv = window.visualViewport;
    const update = () =>
      setBounds((prev) =>
        prev &&
        prev.height === vv.height &&
        prev.offsetTop === vv.offsetTop &&
        prev.scale === vv.scale
          ? prev
          : { height: vv.height, offsetTop: vv.offsetTop, scale: vv.scale },
      );
    update();
    vv.addEventListener("resize", update);
    // iOS Safari fires `scroll` — not `resize` — when the keyboard shifts.
    vv.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  return bounds;
}

export function useVisualViewportHeight(): number | null {
  return useVisualViewport()?.height ?? null;
}
