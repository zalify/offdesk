import { useEffect, useRef, useState } from "react";
import { isBundledOrigin, isTauriMobile } from "./platform";
import { claimSamePagePops } from "./samePagePops";
import type { PrecisionPrimaryView } from "@/components/PrecisionDesktopShell.web";

export const EXIT_CONFIRM_WINDOW_MS = 2_000;
const MAX_NAV_HISTORY = 8;
const GUARD_STATE_KEY = "__odkMobileBackGuard";

export type RootExitStrategy =
  | "native_history_pop"
  | "keep_guard_and_process_exit";

export type GuardRearmMethod = "none" | "forward" | "push";

/**
 * True when the current document has already received a real user gesture (or
 * when the browser does not implement `navigator.userActivation`).
 *
 * Chromium's History Manipulation Intervention marks the current history entry
 * as `should_skip_on_back_forward_ui = true` whenever a page calls
 * `history.pushState()` before any user activation. On Android WebView in
 * `mobile_hub` mode, calling `pushState` on mount therefore causes the very
 * first Back press to skip the Hub entry entirely and jump straight back into
 * `http://tauri.localhost/` ("Can't reach Hub / Not reached on launch").
 */
export function hasUserActivation(
  nav: { userActivation?: { hasBeenActive?: boolean } } | null = typeof navigator !==
  "undefined"
    ? (navigator as Navigator & { userActivation?: { hasBeenActive?: boolean } })
    : null,
): boolean {
  if (!nav || !nav.userActivation) return true;
  return Boolean(nav.userActivation.hasBeenActive);
}

/**
 * Choose how to re-arm the back-guard sentinel entry:
 * - Already on the guard entry -> `"none"`.
 * - Inside a `popstate` callback -> `"forward"` (`history.forward()`), because
 *   `popstate` has no user activation and calling `history.pushState()` there
 *   would mark the base Hub entry skippable under Chromium's History
 *   Manipulation Intervention.
 * - Outside `popstate` (initial arming on user gesture) -> `"push"`.
 */
export function chooseGuardRearmMethod(params: {
  fromPopstate: boolean;
  hasGuardState: boolean;
}): GuardRearmMethod {
  if (params.hasGuardState) return "none";
  return params.fromPopstate ? "forward" : "push";
}

/**
 * True when this document was reached via browser/WebView back-forward
 * traversal (e.g. Android Back popping into stale `http://tauri.localhost/`).
 */
export function isBackForwardNavigation(
  perf: {
    getEntriesByType?: (type: string) => ReadonlyArray<unknown>;
  } | null = typeof performance !== "undefined" ? performance : null,
): boolean {
  try {
    const entries = perf?.getEntriesByType?.("navigation");
    const first = entries?.[0];
    return (
      typeof first === "object" &&
      first !== null &&
      "type" in first &&
      (first as { type?: unknown }).type === "back_forward"
    );
  } catch {
    return false;
  }
}

declare global {
  interface Window {
    __odkHandleNativeBack?: () => "handled" | "exit" | "unhandled";
  }
}

/**
 * True when running inside the Tauri mobile WebView on a remote Hub origin
 * (legacy `mobile_hub` mode). In that mode WebView history entry [0] is the
 * bundled `tauri.localhost` launch shell, so disarming the guard or calling
 * `window.history.back()` navigates back into the "Can't reach Hub / Not
 * reached on launch" screen instead of exiting the app.
 */
export function isRemoteMobileHubOrigin(
  tauriMobile = isTauriMobile(),
  bundledOrigin = isBundledOrigin(),
): boolean {
  return tauriMobile && !bundledOrigin;
}

/**
 * Choose how root-level double-back exits the app:
 * - On bundled origins (encrypted mobile / web), disarming the sentinel lets
 *   Android's native Back exit once `webView.canGoBack()` becomes `false`.
 * - On remote mobile Hub origins, keep the sentinel armed at all times so
 *   WebView history can never pop into `tauri.localhost`, and exit cleanly via
 *   `@tauri-apps/plugin-process` on the 2nd Back press.
 */
export function resolveRootExitStrategy(
  tauriMobile = isTauriMobile(),
  bundledOrigin = isBundledOrigin(),
): RootExitStrategy {
  return isRemoteMobileHubOrigin(tauriMobile, bundledOrigin)
    ? "keep_guard_and_process_exit"
    : "native_history_pop";
}

export type MobileShellModalKind =
  | "edit_org"
  | "edit_space"
  | "space_switcher";

export interface MobileBackSnapshot {
  openShellModal: MobileShellModalKind | null;
  hasOpenChildOverlay: boolean;
  hasSubViewHandler: boolean;
  stageOpen: boolean;
  activeNav: PrecisionPrimaryView;
  botChatOpen: boolean;
  agentWorkspaceOpen: boolean;
  navHistory: readonly PrecisionPrimaryView[];
  homeNav?: PrecisionPrimaryView;
  lastRootBackAtMs: number | null;
  nowMs: number;
}

export type MobileBackAction =
  | { type: "close_shell_modal"; modal: MobileShellModalKind }
  | { type: "close_child_overlay" }
  | { type: "run_subview_handler" }
  | { type: "close_stage" }
  | { type: "exit_bot_chat" }
  | { type: "pop_nav_history"; targetNav: PrecisionPrimaryView }
  | { type: "go_home_nav"; targetNav: PrecisionPrimaryView }
  | { type: "warn_exit" }
  | { type: "allow_exit" };

/**
 * Pure deterministic priority resolver for Android/mobile Back button & edge-swipe gestures.
 * Peels the topmost visual layer first:
 *   shell modal -> child overlay (dialog/menu/sheet) -> registered sub-view (artifact/doc canvas)
 *   -> stage sheet/split -> bot chat/workspace -> tab history -> home tab
 *   -> 2-second double-back exit confirmation.
 */
export function decideMobileBackAction(
  state: MobileBackSnapshot,
): MobileBackAction {
  if (state.openShellModal) {
    return { type: "close_shell_modal", modal: state.openShellModal };
  }
  if (state.hasOpenChildOverlay) {
    return { type: "close_child_overlay" };
  }
  if (state.hasSubViewHandler) {
    return { type: "run_subview_handler" };
  }
  if (state.stageOpen) {
    return { type: "close_stage" };
  }
  if (
    state.activeNav === "bots" &&
    (state.botChatOpen || state.agentWorkspaceOpen)
  ) {
    return { type: "exit_bot_chat" };
  }
  if (state.navHistory.length > 0) {
    const targetNav = state.navHistory[state.navHistory.length - 1];
    if (targetNav && targetNav !== state.activeNav) {
      return { type: "pop_nav_history", targetNav };
    }
  }
  const homeNav = state.homeNav ?? "chat";
  if (state.activeNav !== homeNav) {
    return { type: "go_home_nav", targetNav: homeNav };
  }
  if (
    state.lastRootBackAtMs !== null &&
    state.nowMs - state.lastRootBackAtMs <= EXIT_CONFIRM_WINDOW_MS
  ) {
    return { type: "allow_exit" };
  }
  return { type: "warn_exit" };
}

/** Record a tab transition into the bounded, deduplicated back stack. */
export function recordNavHistoryTransition(
  history: readonly PrecisionPrimaryView[],
  fromNav: PrecisionPrimaryView,
  toNav: PrecisionPrimaryView,
): PrecisionPrimaryView[] {
  if (fromNav === toNav) return [...history];
  const filtered = history.filter((nav) => nav !== fromNav && nav !== toNav);
  filtered.push(fromNav);
  if (filtered.length > MAX_NAV_HISTORY) {
    return filtered.slice(filtered.length - MAX_NAV_HISTORY);
  }
  return filtered;
}

// ── Composable LIFO sub-view back handler stack ─────────────────────────────
// Lets nested mobile views (expanded artifact preview, doc canvas/reader, etc.)
// participate in Android Back without prop-drilling through the shell.

interface BackHandlerEntry {
  id: number;
  fn: () => void;
}

let nextHandlerId = 1;
const subViewBackStack: BackHandlerEntry[] = [];
const subViewStackListeners = new Set<() => void>();

function notifySubViewStackChanged(): void {
  for (const listener of subViewStackListeners) {
    listener();
  }
}

export function registerMobileBackHandler(fn: () => void): () => void {
  const entry: BackHandlerEntry = { id: nextHandlerId++, fn };
  subViewBackStack.push(entry);
  notifySubViewStackChanged();
  return () => {
    const idx = subViewBackStack.findIndex((item) => item.id === entry.id);
    if (idx !== -1) {
      subViewBackStack.splice(idx, 1);
      notifySubViewStackChanged();
    }
  };
}

export function hasRegisteredMobileBackHandler(): boolean {
  return subViewBackStack.length > 0;
}

export function invokeTopMobileBackHandler(): boolean {
  const top = subViewBackStack[subViewBackStack.length - 1];
  if (!top) return false;
  top.fn();
  return true;
}

/**
 * Register a Back-button handler while `active` is true (LIFO order).
 * Safe to call on Desktop too — only triggered when `useMobileBackNavigation` is mounted.
 */
export function useMobileBackHandler(active: boolean, onBack: () => void): void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!active) return;
    return registerMobileBackHandler(() => onBackRef.current());
  }, [active]);
}

// ── Child DOM overlay detection ─────────────────────────────────────────────

const SHELL_MANAGED_OVERLAY_TESTIDS = new Set([
  "precision-mobile-stage-sheet",
]);

/**
 * Detect whether a child modal/dialog/popover/menu/sheet (e.g. ZoomModal, NewChatDialog,
 * ConnectionDialog, EditAgentDialog, dropdown menus) is currently mounted in the DOM.
 */
export function hasOpenChildOverlayInDom(
  doc: Document | null = typeof document !== "undefined" ? document : null,
): boolean {
  if (!doc) return false;
  const nodes = doc.querySelectorAll<HTMLElement>(
    '[data-slot="dialog-popup"], [data-slot="alert-dialog-popup"], [data-slot="sheet-popup"], [data-slot="drawer-popup"], [data-slot="popover-popup"], [data-slot="menu-popup"], [role="dialog"]',
  );
  for (const el of nodes) {
    const testId = el.getAttribute("data-testid") ?? "";
    if (SHELL_MANAGED_OVERLAY_TESTIDS.has(testId)) continue;
    if (el.getAttribute("aria-hidden") === "true") continue;
    if (el.getAttribute("data-closed") !== null) continue;
    return true;
  }
  return false;
}

function dismissTopChildOverlay(): void {
  if (typeof document === "undefined") return;
  const active = document.activeElement as HTMLElement | null;
  const target = active && active !== document.body ? active : document;
  target.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Escape",
      code: "Escape",
      bubbles: true,
      cancelable: true,
    }),
  );
}

function hasBackGuardState(): boolean {
  if (typeof window === "undefined") return false;
  const current = window.history.state;
  return Boolean(
    current &&
      typeof current === "object" &&
      (current as Record<string, unknown>)[GUARD_STATE_KEY],
  );
}

function pushBackGuard(): void {
  if (typeof window === "undefined") return;
  try {
    if (hasBackGuardState()) return;
    const current = window.history.state;
    const url =
      window.location.pathname + window.location.search + window.location.hash;
    window.history.pushState(
      { ...(typeof current === "object" && current ? current : null), [GUARD_STATE_KEY]: true },
      "",
      url,
    );
  } catch {
    // Ignore restricted history APIs in sandboxed contexts
  }
}

export interface UseMobileBackNavigationOptions {
  openShellModal: MobileShellModalKind | null;
  onCloseShellModal: (modal: MobileShellModalKind) => void;
  stageOpen: boolean;
  onCloseStage: () => void;
  activeNav: PrecisionPrimaryView;
  onSelectNav: (nav: PrecisionPrimaryView) => void;
  botChatOpen: boolean;
  agentWorkspaceOpen: boolean;
  onExitBotChat: () => void;
  homeNav?: PrecisionPrimaryView;
}

/**
 * Intercepts Android hardware/gesture Back (via `claimSamePagePops`, ahead of Expo Router)
 * and walks a predictable native-grade overlay & navigation stack with 2-second double-back
 * exit confirmation at root.
 *
 * Important Android WebView subtlety:
 * On the 1st Back press at root (`warn_exit`), the sentinel guard entry has just been popped
 * so `webView.canGoBack()` becomes `false`. We intentionally do NOT re-arm the guard during
 * the 2-second toast window: a 2nd Back press within 2 seconds lets Android's native
 * `TauriActivity` exit/minimize cleanly. Once the 2-second window expires (or the user
 * navigates/opens any layer), we re-arm the guard automatically.
 */
export function useMobileBackNavigation(
  opts: UseMobileBackNavigationOptions,
): { exitHintVisible: boolean } {
  const [exitHintVisible, setExitHintVisible] = useState(false);
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const navHistoryRef = useRef<PrecisionPrimaryView[]>([]);
  const prevNavRef = useRef<PrecisionPrimaryView>(opts.activeNav);
  const poppingNavRef = useRef(false);
  const lastRootBackAtRef = useRef<number | null>(null);
  const exitHintTimerRef = useRef<number | null>(null);
  const restoringGuardRef = useRef(false);
  const restoringTimerRef = useRef<number | null>(null);
  const armOnGestureCleanupRef = useRef<(() => void) | null>(null);

  const armGuardWithUserGesture = () => {
    if (typeof window === "undefined") return true;
    if (hasBackGuardState()) return true;
    if (!hasUserActivation()) return false;
    pushBackGuard();
    return hasBackGuardState();
  };

  const ensureGestureArming = () => {
    if (typeof window === "undefined") return;
    if (armGuardWithUserGesture()) {
      armOnGestureCleanupRef.current?.();
      armOnGestureCleanupRef.current = null;
      return;
    }
    if (armOnGestureCleanupRef.current) return;
    const events: ReadonlyArray<keyof WindowEventMap> = [
      "pointerdown",
      "touchstart",
      "keydown",
      "click",
    ];
    const onGesture = () => {
      pushBackGuard();
      armOnGestureCleanupRef.current?.();
      armOnGestureCleanupRef.current = null;
    };
    for (const ev of events) {
      window.addEventListener(ev, onGesture, { capture: true, passive: true });
    }
    armOnGestureCleanupRef.current = () => {
      for (const ev of events) {
        window.removeEventListener(ev, onGesture, { capture: true });
      }
    };
  };

  const rearmGuard = (fromPopstate: boolean) => {
    if (typeof window === "undefined") return;
    const method = chooseGuardRearmMethod({
      fromPopstate,
      hasGuardState: hasBackGuardState(),
    });
    if (method === "none") return;
    if (method === "forward") {
      restoringGuardRef.current = true;
      if (restoringTimerRef.current !== null) {
        window.clearTimeout(restoringTimerRef.current);
      }
      restoringTimerRef.current = window.setTimeout(() => {
        restoringGuardRef.current = false;
        restoringTimerRef.current = null;
      }, 300);
      try {
        window.history.forward();
      } catch {
        restoringGuardRef.current = false;
      }
      return;
    }
    ensureGestureArming();
  };

  const clearExitWarning = () => {
    if (exitHintTimerRef.current !== null) {
      window.clearTimeout(exitHintTimerRef.current);
      exitHintTimerRef.current = null;
    }
    if (lastRootBackAtRef.current !== null) {
      lastRootBackAtRef.current = null;
      setExitHintVisible(false);
    }
  };

  const cancelExitWarningAndRearm = (fromPopstate = false) => {
    clearExitWarning();
    rearmGuard(fromPopstate);
  };

  // Track user-initiated tab switches into the bounded back stack.
  useEffect(() => {
    const prev = prevNavRef.current;
    const next = opts.activeNav;
    prevNavRef.current = next;
    if (poppingNavRef.current) {
      poppingNavRef.current = false;
      return;
    }
    if (prev !== next) {
      navHistoryRef.current = recordNavHistoryTransition(
        navHistoryRef.current,
        prev,
        next,
      );
    }
  }, [opts.activeNav]);

  // If the user opens any overlay/tab/view during the 2-second exit confirmation window,
  // cancel the exit warning and immediately re-arm the Back guard.
  useEffect(() => {
    if (
      opts.openShellModal ||
      opts.stageOpen ||
      opts.botChatOpen ||
      opts.agentWorkspaceOpen ||
      opts.activeNav !== (opts.homeNav ?? "chat")
    ) {
      cancelExitWarningAndRearm();
    }
  }, [
    opts.openShellModal,
    opts.stageOpen,
    opts.botChatOpen,
    opts.agentWorkspaceOpen,
    opts.activeNav,
    opts.homeNav,
  ]);

  // Re-arm immediately if a sub-view handler (e.g. artifact or doc reader) mounts.
  useEffect(() => {
    const onStackChange = () => {
      if (hasRegisteredMobileBackHandler()) {
        cancelExitWarningAndRearm();
      }
    };
    subViewStackListeners.add(onStackChange);
    return () => {
      subViewStackListeners.delete(onStackChange);
    };
  }, []);

  // Any touch/click during the 2-second exit toast means the user is continuing
  // to use the app (e.g. opening a child dialog or menu), so cancel the exit
  // warning and immediately re-arm the Back guard.
  useEffect(() => {
    if (!exitHintVisible || typeof window === "undefined") return;
    const onInteract = () => cancelExitWarningAndRearm();
    window.addEventListener("pointerdown", onInteract, { capture: true, passive: true });
    return () => {
      window.removeEventListener("pointerdown", onInteract, { capture: true });
    };
  }, [exitHintVisible]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    ensureGestureArming();

    let releasePopstate: (() => void) | null = null;

    const handleBackPress = (fromNativeBridge: boolean): "handled" | "exit" => {
      const cur = optsRef.current;
      const nowMs = Date.now();
      const action = decideMobileBackAction({
        openShellModal: cur.openShellModal,
        hasOpenChildOverlay: hasOpenChildOverlayInDom(),
        hasSubViewHandler: hasRegisteredMobileBackHandler(),
        stageOpen: cur.stageOpen,
        activeNav: cur.activeNav,
        botChatOpen: cur.botChatOpen,
        agentWorkspaceOpen: cur.agentWorkspaceOpen,
        navHistory: navHistoryRef.current,
        homeNav: cur.homeNav ?? "chat",
        lastRootBackAtMs: lastRootBackAtRef.current,
        nowMs,
      });

      if (action.type === "allow_exit") {
        clearExitWarning();
        if (fromNativeBridge) {
          return "exit";
        }
        if (resolveRootExitStrategy() === "keep_guard_and_process_exit") {
          // Step forward onto the existing guard entry (never pushState inside
          // popstate) and exit cleanly via Tauri process plugin.
          rearmGuard(true);
          void import("@tauri-apps/plugin-process")
            .then(({ exit }) => exit(0))
            .catch(() => {});
          return "exit";
        }
        releasePopstate?.();
        window.history.back();
        return "exit";
      }

      if (action.type === "warn_exit") {
        lastRootBackAtRef.current = nowMs;
        setExitHintVisible(true);
        if (exitHintTimerRef.current !== null) {
          window.clearTimeout(exitHintTimerRef.current);
        }
        if (
          !fromNativeBridge &&
          resolveRootExitStrategy() === "keep_guard_and_process_exit"
        ) {
          // Keep the guard armed via history.forward() on remote Hub origins so
          // a 2nd Back press stays in JS and never falls back to tauri.localhost.
          rearmGuard(true);
        }
        exitHintTimerRef.current = window.setTimeout(() => {
          exitHintTimerRef.current = null;
          lastRootBackAtRef.current = null;
          setExitHintVisible(false);
          if (!fromNativeBridge) {
            rearmGuard(true);
          }
        }, EXIT_CONFIRM_WINDOW_MS);
        return "handled";
      }

      // Re-arm the sentinel guard entry via history.forward() (not pushState)
      // when triggered via popstate so Chromium never marks the base Hub entry skippable.
      if (fromNativeBridge) {
        clearExitWarning();
      } else {
        cancelExitWarningAndRearm(true);
      }

      switch (action.type) {
        case "close_shell_modal":
          cur.onCloseShellModal(action.modal);
          break;
        case "close_child_overlay":
          dismissTopChildOverlay();
          break;
        case "run_subview_handler":
          invokeTopMobileBackHandler();
          break;
        case "close_stage":
          cur.onCloseStage();
          break;
        case "exit_bot_chat":
          cur.onExitBotChat();
          break;
        case "pop_nav_history":
          navHistoryRef.current = navHistoryRef.current.slice(0, -1);
          poppingNavRef.current = true;
          cur.onSelectNav(action.targetNav);
          break;
        case "go_home_nav":
          navHistoryRef.current = [];
          poppingNavRef.current = true;
          cur.onSelectNav(action.targetNav);
          break;
      }
      return "handled";
    };

    const nativeHandler = () => handleBackPress(true);
    window.__odkHandleNativeBack = nativeHandler;

    releasePopstate = claimSamePagePops(() => {
      // Ignore the popstate fired when we step forward back onto the guard entry.
      if (restoringGuardRef.current || hasBackGuardState()) {
        restoringGuardRef.current = false;
        if (restoringTimerRef.current !== null) {
          window.clearTimeout(restoringTimerRef.current);
          restoringTimerRef.current = null;
        }
        return;
      }
      handleBackPress(false);
    });

    return () => {
      releasePopstate?.();
      armOnGestureCleanupRef.current?.();
      armOnGestureCleanupRef.current = null;
      if (window.__odkHandleNativeBack === nativeHandler) {
        delete window.__odkHandleNativeBack;
      }
      if (exitHintTimerRef.current !== null) {
        window.clearTimeout(exitHintTimerRef.current);
        exitHintTimerRef.current = null;
      }
      if (restoringTimerRef.current !== null) {
        window.clearTimeout(restoringTimerRef.current);
        restoringTimerRef.current = null;
      }
    };
  }, []);

  return { exitHintVisible };
}
