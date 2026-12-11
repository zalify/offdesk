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
  /** Measured native UITabBar height in CSS pixels (0 when hidden or unavailable). */
  tabBarHeight: number;
}

interface TabBarMetrics {
  height: number;
  visible: boolean;
}

export function isTauriIos(): boolean {
  if (!isTauri() || typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  return navigator.platform === "MacIntel" && (navigator.maxTouchPoints ?? 0) > 1;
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
  const [tabBarHeight, setTabBarHeight] = useState(0);
  const unsupportedRef = useRef(false);
  const onSelectRef = useRef(options.onSelect);
  onSelectRef.current = options.onSelect;

  const itemsSignature = options.items
    .map((item) => `${item.id}:${item.title}:${item.icon}`)
    .join("|");

  // Subscribe to native tab-selection events dispatched by Swift `OffdeskTabBarPlugin`
  useEffect(() => {
    if (!isTauriIos() || typeof window === "undefined") return;
    const handler = (event: Event) => {
      const id = (event as CustomEvent<unknown>).detail;
      if (id === "chat" || id === "tasks" || id === "docs" || id === "files") {
        onSelectRef.current(id);
      }
    };
    window.addEventListener("offdesk:ios-tab-selected", handler);
    return () => {
      window.removeEventListener("offdesk:ios-tab-selected", handler);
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
              visible: options.visible,
              activeId: options.activeId,
              items: options.items,
              theme: options.theme,
              tintHex: options.tintHex ?? null,
            },
          },
        );
        if (cancelled) return;
        setNativeActive(true);
        setTabBarHeight(
          metrics.visible && Number.isFinite(metrics.height)
            ? Math.max(0, Math.round(metrics.height))
            : 0,
        );
      } catch {
        if (cancelled) return;
        unsupportedRef.current = true;
        setNativeActive(false);
        setTabBarHeight(0);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    options.visible,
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

  return { nativeActive, tabBarHeight };
}
