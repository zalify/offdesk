import { useEffect, useRef, useState } from "react";
import { isTauri } from "./platform";

export type NativeIosTabId = "chat" | "bots" | "tasks" | "docs" | "files";

export interface NativeIosTabItem {
  id: NativeIosTabId;
  title: string;
  icon: "chat" | "bots" | "tasks" | "shapes" | "files";
}

export interface NativeIosTabBarOptions {
  /** Whether the phone layout is active and wants the native iOS UITabBar shown. */
  visible: boolean;
  activeId: string;
  items: readonly NativeIosTabItem[];
  theme: "light" | "dark";
  tintHex?: string;
  onSelect: (id: NativeIosTabId) => void;
}

export interface NativeIosTabBarState {
  /** True only when the native Swift UITabBar plugin responded and is mounted. */
  nativeActive: boolean;
  /** Measured native UITabBar height in CSS pixels (0 when hidden, keyboard open, or unavailable). */
  tabBarHeight: number;
}

interface TabBarMetrics {
  height: number;
  visible: boolean;
}

const VALID_NATIVE_TAB_IDS = new Set<NativeIosTabId>([
  "chat",
  "bots",
  "tasks",
  "docs",
  "files",
]);

export function isValidNativeIosTabId(value: unknown): value is NativeIosTabId {
  return (
    typeof value === "string" &&
    VALID_NATIVE_TAB_IDS.has(value as NativeIosTabId)
  );
}

// ── Global modal/overlay suppression registry ──────────────────────────────
// Native UIKit UITabBar sits above WKWebView. Any open web modal/dialog
// registers here so the native tab bar automatically hides underneath it.
let overlaySuppressCount = 0;
const overlaySuppressListeners = new Set<(count: number) => void>();

function notifyOverlaySuppressListeners(): void {
  for (const listener of overlaySuppressListeners) {
    listener(overlaySuppressCount);
  }
}

export function pushNativeIosTabBarSuppression(): () => void {
  overlaySuppressCount += 1;
  notifyOverlaySuppressListeners();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    overlaySuppressCount = Math.max(0, overlaySuppressCount - 1);
    notifyOverlaySuppressListeners();
  };
}

export function getNativeIosTabBarSuppressionCount(): number {
  return overlaySuppressCount;
}

/**
 * Temporarily hides the native iOS UITabBar while `suppressed` is true
 * (e.g. while a Dialog, CommandDialog, or full-screen overlay is open).
 */
export function useSuppressNativeIosTabBar(suppressed: boolean): void {
  useEffect(() => {
    if (!suppressed) return;
    return pushNativeIosTabBarSuppression();
  }, [suppressed]);
}

export function isTauriIos(): boolean {
  if (!isTauri() || typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  return navigator.platform === "MacIntel" && (navigator.maxTouchPoints ?? 0) > 1;
}

/**
 * iOS shells ship a native UITabBar and composer sheet, but the web dock and
 * composer are what we design and update over the air, so iOS uses them too.
 * Flip back to `true` to bring the native controls back on shells that have them.
 */
export const NATIVE_IOS_CHROME = false;

const KEYBOARD_SHRINK_THRESHOLD_PX = 120;

function detectVisualViewportKeyboardOpen(): boolean {
  if (typeof window === "undefined" || !window.visualViewport) return false;
  return window.innerHeight - window.visualViewport.height > KEYBOARD_SHRINK_THRESHOLD_PX;
}

/**
 * Syncs the native iOS Swift `UITabBar` plugin (`tauri-plugin-offdesk-ios-tabbar`).
 * Gracefully degrades to `{ nativeActive: false, tabBarHeight: 0 }` on Android,
 * Web, Desktop, or older iOS shells that predate the native plugin.
 */
export function useNativeIosTabBar(
  options: NativeIosTabBarOptions,
): NativeIosTabBarState {
  const [nativeActive, setNativeActive] = useState(false);
  const [measuredHeight, setMeasuredHeight] = useState(0);
  const [keyboardOpen, setKeyboardOpen] = useState<boolean>(() =>
    detectVisualViewportKeyboardOpen(),
  );
  const [suppressedCount, setSuppressedCount] = useState<number>(
    overlaySuppressCount,
  );
  const unsupportedRef = useRef(false);
  const onSelectRef = useRef(options.onSelect);
  onSelectRef.current = options.onSelect;

  const effectiveVisible =
    NATIVE_IOS_CHROME && options.visible && suppressedCount === 0;

  const itemsSignature = options.items
    .map((item) => `${item.id}:${item.title}:${item.icon}`)
    .join("|");

  // Subscribe to modal/overlay suppression changes
  useEffect(() => {
    const listener = (count: number) => setSuppressedCount(count);
    overlaySuppressListeners.add(listener);
    setSuppressedCount(overlaySuppressCount);
    return () => {
      overlaySuppressListeners.delete(listener);
    };
  }, []);

  // Subscribe to native tab-selection, metrics, and keyboard visibility events
  useEffect(() => {
    if (!isTauriIos() || typeof window === "undefined") return;

    const onTabSelected = (event: Event) => {
      const id = (event as CustomEvent<unknown>).detail;
      if (isValidNativeIosTabId(id)) {
        onSelectRef.current(id);
      }
    };

    const onMetrics = (event: Event) => {
      const detail = (event as CustomEvent<Partial<TabBarMetrics> | null>)
        .detail;
      if (!detail || typeof detail !== "object") return;
      if (detail.visible && typeof detail.height === "number" && Number.isFinite(detail.height)) {
        setMeasuredHeight(Math.max(0, Math.round(detail.height)));
      } else if (detail.visible === false) {
        setMeasuredHeight(0);
      }
    };

    const onNativeKeyboard = (event: Event) => {
      const visible = Boolean((event as CustomEvent<unknown>).detail);
      setKeyboardOpen(visible);
    };

    const onViewportResize = () => {
      setKeyboardOpen(detectVisualViewportKeyboardOpen());
    };

    window.addEventListener("offdesk:ios-tab-selected", onTabSelected);
    window.addEventListener("offdesk:ios-tab-metrics", onMetrics);
    window.addEventListener("offdesk:keyboard-visibility", onNativeKeyboard);
    window.visualViewport?.addEventListener("resize", onViewportResize);

    return () => {
      window.removeEventListener("offdesk:ios-tab-selected", onTabSelected);
      window.removeEventListener("offdesk:ios-tab-metrics", onMetrics);
      window.removeEventListener("offdesk:keyboard-visibility", onNativeKeyboard);
      window.visualViewport?.removeEventListener("resize", onViewportResize);
    };
  }, []);

  // Push visibility, items, active tab, theme, and accent tint to native UITabBar
  useEffect(() => {
    if (!isTauriIos() || unsupportedRef.current) return;
    let cancelled = false;

    void (async () => {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const metrics = await invoke<TabBarMetrics>(
          "plugin:offdesk-ios-tabbar|set_state",
          {
            payload: {
              visible: effectiveVisible,
              activeId: options.activeId,
              items: options.items,
              theme: options.theme,
              tintHex: options.tintHex ?? null,
            },
          },
        );
        if (cancelled) return;
        setNativeActive(true);
        setMeasuredHeight(
          metrics.visible && Number.isFinite(metrics.height)
            ? Math.max(0, Math.round(metrics.height))
            : 0,
        );
      } catch {
        if (cancelled) return;
        unsupportedRef.current = true;
        setNativeActive(false);
        setMeasuredHeight(0);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    effectiveVisible,
    options.activeId,
    options.theme,
    options.tintHex,
    itemsSignature,
  ]);

  // Hide native tab bar cleanly on unmount (e.g. switching to desktop/login)
  useEffect(() => {
    if (!isTauriIos()) return;
    return () => {
      if (unsupportedRef.current) return;
      void import("@tauri-apps/api/core")
        .then(({ invoke }) =>
          invoke("plugin:offdesk-ios-tabbar|set_state", {
            payload: {
              visible: false,
              activeId: "chat",
              items: [],
              theme: "light",
              tintHex: null,
            },
          }),
        )
        .catch(() => {});
    };
  }, []);

  const tabBarHeight =
    nativeActive && effectiveVisible && !keyboardOpen ? measuredHeight : 0;

  return { nativeActive: NATIVE_IOS_CHROME && nativeActive, tabBarHeight };
}
