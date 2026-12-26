import { isTauri, isTauriMobile } from "./platform";
import { isReloadBlocked, subscribeReloadBlocked } from "./reloadGuard";
import { dismissNotice, showNotice } from "./workspaceToast";

export type UiUpdatePhase =
  | "idle"
  | "checking"
  | "downloading"
  | "verifying"
  | "ready"
  | "applying"
  | "error";

export interface UiStatus {
  enabled: boolean;
  checking: boolean;
  currentVersion: string;
  pendingVersion: string | null;
  bridgeVersion: number;
  channel: string;
  error: string | null;
  phase?: UiUpdatePhase;
  targetVersion?: string | null;
  downloadedBytes?: number;
  totalBytes?: number | null;
  canApplyInPlace?: boolean;
}

export interface UiState {
  status: UiStatus | null;
  busy: boolean;
  message: string | null;
  /** Seconds remaining in the auto-reload countdown, or null when idle/deferred/cancelled. */
  countdownSec: number | null;
  /** True when a staged update is waiting for dirty editors / active typing to finish. */
  deferredByBlocker: boolean;
  /** Version for which the user clicked Cancel / Got it (suppressed from auto-reloading). */
  cancelledVersion: string | null;
  /** True while `applyUiUpdate()` is actively invoking `ui_apply` or `relaunch`. */
  applying: boolean;
}

export type ApplyUiResult = "applied" | "relaunch" | "restart-required" | "noop";

export const UI_OTA_NOTICE_ID = "ui-ota";
export const AUTO_RELOAD_COUNTDOWN_SECONDS = 3;
/** Minimum gap between automatic background OTA checks triggered by foreground resume / focus. */
export const AUTO_CHECK_COOLDOWN_MS = 2 * 60 * 1000;
/** Periodic background OTA check interval while the app stays open in foreground. */
export const AUTO_CHECK_INTERVAL_MS = 5 * 60 * 1000;

const initialState = (): UiState => ({
  status: null,
  busy: false,
  message: null,
  countdownSec: null,
  deferredByBlocker: false,
  cancelledVersion: null,
  applying: false,
});

let state: UiState = initialState();
const listeners = new Set<() => void>();

let lifecycleActive = false;
let countdownTimer: ReturnType<typeof setInterval> | null = null;
let countdownVersion: string | null = null;
let unsubBlocker: (() => void) | null = null;
let unlistenEvent: (() => void) | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let visibilityHandler: (() => void) | null = null;
let focusHandler: (() => void) | null = null;
let lastAutoCheckAtMs = 0;

const publish = (patch: Partial<UiState>) => {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
};

export const subscribeUiUpdates = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

export const getUiUpdateState = () => state;

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(command, args);
}

/** Determine 0-100 progress percentage when downloading/verifying, or null if indeterminate. */
export function getUiDownloadPercent(status: UiStatus | null): number | null {
  if (!status) return null;
  if (status.phase === "verifying" || status.phase === "ready" || status.phase === "applying") {
    return 100;
  }
  if (status.phase !== "downloading") return null;
  const total = status.totalBytes;
  if (typeof total !== "number" || total <= 0) return null;
  const downloaded = Math.max(0, status.downloadedBytes ?? 0);
  return Math.min(100, Math.round((downloaded / total) * 100));
}

function isZhUiLocale(): boolean {
  if (typeof document === "undefined") return false;
  return (document.documentElement?.lang || "").toLowerCase().startsWith("zh");
}

/** Format human-readable OTA download progress (e.g. `Updating UI 42% (1.2 / 2.8 MB)…`). */
export function formatUiProgress(status: UiStatus, isZh = isZhUiLocale()): string {
  const downloaded = Math.max(0, status.downloadedBytes ?? 0);
  const total = status.totalBytes;
  const prefix = isZh ? "正在更新界面" : "Updating UI";
  if (typeof total === "number" && total > 0) {
    const pct = Math.min(100, Math.round((downloaded / total) * 100));
    if (total >= 1024 * 1024) {
      const dlMb = (downloaded / (1024 * 1024)).toFixed(1);
      const totalMb = (total / (1024 * 1024)).toFixed(1);
      return `${prefix} ${pct}% (${dlMb} / ${totalMb} MB)…`;
    }
    const dlKb = Math.round(downloaded / 1024);
    const totalKb = Math.max(1, Math.round(total / 1024));
    return `${prefix} ${pct}% (${dlKb} / ${totalKb} KB)…`;
  }
  if (downloaded > 0) {
    if (downloaded >= 1024 * 1024) {
      return `${prefix} (${(downloaded / (1024 * 1024)).toFixed(1)} MB)…`;
    }
    return `${prefix} (${Math.round(downloaded / 1024)} KB)…`;
  }
  return `${prefix}…`;
}

/**
 * True when this shell can apply a staged Web UI update automatically:
 * - New shells (`canApplyInPlace: true`): instant in-place WebView hot-reload via `ui_apply` on Desktop, Android, and iOS.
 * - Older Desktop shells (`!isTauriMobile()`): falls back cleanly to `@tauri-apps/plugin-process` `relaunch()`.
 * - Older Mobile shells (`isTauriMobile()` without `canApplyInPlace`): cannot self-restart; user restarts manually.
 */
export function canAutoApplyUiUpdate(status: UiStatus | null): boolean {
  if (!status?.enabled || !status.pendingVersion) return false;
  if (status.canApplyInPlace) return true;
  return !isTauriMobile();
}

function stopCountdown() {
  if (countdownTimer !== null) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
  countdownVersion = null;
}

function showCountdownNotice(version: string, seconds: number) {
  const zh = isZhUiLocale();
  showNotice(
    zh ? `界面已更新 · ${seconds} 秒后重载…` : `UI updated · reloading in ${seconds}s…`,
    {
      id: UI_OTA_NOTICE_ID,
      timeoutMs: 0,
      dismissOnClick: false,
      action: {
        label: zh ? "取消" : "Cancel",
        run: () => cancelAutoReload(version),
      },
    },
  );
}

function syncOtaUx() {
  if (!lifecycleActive) return;
  const status = state.status;
  if (!status?.enabled) {
    stopCountdown();
    if (state.countdownSec !== null || state.deferredByBlocker) {
      publish({ countdownSec: null, deferredByBlocker: false });
    }
    dismissNotice(UI_OTA_NOTICE_ID);
    return;
  }

  const phase = status.phase;

  if (state.applying || phase === "applying") {
    stopCountdown();
    if (state.countdownSec !== null || state.deferredByBlocker) {
      publish({ countdownSec: null, deferredByBlocker: false });
    }
    showNotice(isZhUiLocale() ? "正在重载界面…" : "Reloading UI…", {
      id: UI_OTA_NOTICE_ID,
      timeoutMs: 0,
      dismissOnClick: false,
    });
    return;
  }

  if (phase === "downloading") {
    stopCountdown();
    if (state.countdownSec !== null || state.deferredByBlocker) {
      publish({ countdownSec: null, deferredByBlocker: false });
    }
    showNotice(formatUiProgress(status), {
      id: UI_OTA_NOTICE_ID,
      timeoutMs: 0,
      dismissOnClick: false,
    });
    return;
  }

  if (phase === "verifying") {
    stopCountdown();
    if (state.countdownSec !== null || state.deferredByBlocker) {
      publish({ countdownSec: null, deferredByBlocker: false });
    }
    showNotice(isZhUiLocale() ? "正在校验界面更新包…" : "Verifying UI update…", {
      id: UI_OTA_NOTICE_ID,
      timeoutMs: 0,
      dismissOnClick: false,
    });
    return;
  }

  if (status.pendingVersion) {
    const pending = status.pendingVersion;
    if (state.cancelledVersion === pending) {
      stopCountdown();
      if (state.countdownSec !== null || state.deferredByBlocker) {
        publish({ countdownSec: null, deferredByBlocker: false });
      }
      dismissNotice(UI_OTA_NOTICE_ID);
      return;
    }

    if (!canAutoApplyUiUpdate(status)) {
      stopCountdown();
      if (state.countdownSec !== null || state.deferredByBlocker) {
        publish({ countdownSec: null, deferredByBlocker: false });
      }
      const zh = isZhUiLocale();
      showNotice(
        zh
          ? `新界面 ${pending} 已就绪，重启应用即可生效。`
          : `Interface ${pending} is ready. Restart the app to apply.`,
        {
          id: UI_OTA_NOTICE_ID,
          timeoutMs: 0,
          dismissOnClick: false,
          action: {
            label: zh ? "知道了" : "Got it",
            run: () => cancelAutoReload(pending),
          },
        },
      );
      return;
    }

    if (isReloadBlocked()) {
      stopCountdown();
      if (!state.deferredByBlocker || state.countdownSec !== null) {
        publish({ deferredByBlocker: true, countdownSec: null });
      }
      dismissNotice(UI_OTA_NOTICE_ID);
      return;
    }

    // Safe to auto-reload: start (or keep) the calm 3-second cancellable countdown.
    if (countdownTimer !== null && countdownVersion === pending) {
      return;
    }
    stopCountdown();
    countdownVersion = pending;
    let remaining = AUTO_RELOAD_COUNTDOWN_SECONDS;
    publish({ countdownSec: remaining, deferredByBlocker: false });
    showCountdownNotice(pending, remaining);
    countdownTimer = setInterval(() => {
      if (
        !lifecycleActive ||
        state.cancelledVersion === pending ||
        state.status?.pendingVersion !== pending
      ) {
        stopCountdown();
        if (state.countdownSec !== null) publish({ countdownSec: null });
        dismissNotice(UI_OTA_NOTICE_ID);
        return;
      }
      if (isReloadBlocked()) {
        stopCountdown();
        publish({ deferredByBlocker: true, countdownSec: null });
        dismissNotice(UI_OTA_NOTICE_ID);
        return;
      }
      remaining -= 1;
      if (remaining <= 0) {
        stopCountdown();
        publish({ countdownSec: null });
        void applyUiUpdate();
      } else {
        publish({ countdownSec: remaining });
        showCountdownNotice(pending, remaining);
      }
    }, 1000);
    return;
  }

  // Idle / checking / error with no staged pending update.
  stopCountdown();
  if (state.countdownSec !== null || state.deferredByBlocker) {
    publish({ countdownSec: null, deferredByBlocker: false });
  }
  dismissNotice(UI_OTA_NOTICE_ID);
}

/** Apply an incoming `UiStatus` snapshot from polling, `ui_check`, or `"ui-update-progress"`. */
export function handleUiStatusUpdate(status: UiStatus, extraPatch?: Partial<UiState>) {
  const nextApplying =
    status.phase === "applying" ? true : status.phase ? false : state.applying;
  publish({
    ...extraPatch,
    status,
    applying: nextApplying,
  });
  syncOtaUx();
}

/** Cancel the auto-reload countdown for `version` (default: current `pendingVersion`). */
export function cancelAutoReload(version?: string) {
  const target = version ?? state.status?.pendingVersion ?? null;
  stopCountdown();
  publish({
    cancelledVersion: target,
    countdownSec: null,
    deferredByBlocker: false,
  });
  dismissNotice(UI_OTA_NOTICE_ID);
}

export async function refreshUiStatus() {
  if (!isTauri()) return;
  try {
    const status = await invoke<UiStatus>("ui_status");
    handleUiStatusUpdate(status);
  } catch {
    /* older shells remain supported */
  }
}

export async function acknowledgeUiReady() {
  if (!isTauri()) return;
  const version =
    (window as Window & { __OFFDESK_UI_VERSION__?: string }).__OFFDESK_UI_VERSION__ ??
    "bundled";
  try {
    await invoke("ui_ready", { version });
  } catch {
    /* unavailable on older shells */
  }
  await refreshUiStatus();
}

export async function checkUiUpdate(opts?: { silent?: boolean }) {
  const silent = Boolean(opts?.silent);
  if (!isTauri() || state.busy) return;
  lastAutoCheckAtMs = Date.now();
  if (!silent) {
    // Manual check re-arms auto-reload even if the user previously dismissed a countdown.
    publish({ busy: true, message: null, cancelledVersion: null });
  }
  try {
    const zh = isZhUiLocale();
    const status = await invoke<UiStatus>("ui_check");
    if (silent) {
      handleUiStatusUpdate(status);
      return;
    }
    const readyMessage = status.pendingVersion
      ? canAutoApplyUiUpdate(status)
        ? zh
          ? `新界面 ${status.pendingVersion} 已就绪，可立即重载应用。`
          : `Interface ${status.pendingVersion} is ready to reload.`
        : zh
          ? `新界面 ${status.pendingVersion} 已就绪，重启应用即可生效。`
          : `Interface ${status.pendingVersion} is ready. Restart the app to apply.`
      : zh
        ? "当前界面已是最新版本。"
        : "Your interface is up to date.";
    handleUiStatusUpdate(status, { message: readyMessage });
    if (!status.pendingVersion && !status.error) {
      showNotice(readyMessage, { timeoutMs: 2500 });
    }
  } catch (error) {
    if (!silent) {
      const msg = isZhUiLocale()
        ? `检查界面更新失败：${String(error)}`
        : `Could not check for interface updates: ${String(error)}`;
      publish({ message: msg });
      showNotice(msg, { tone: "error", timeoutMs: 3500 });
    }
  } finally {
    if (!silent) {
      publish({ busy: false });
    }
  }
}

/**
 * Silently check for a newly published Web UI OTA when enough time has elapsed
 * since the last check and no update is already staged or applying.
 */
export function maybeAutoCheckUiUpdate(minIntervalMs = AUTO_CHECK_COOLDOWN_MS) {
  if (!lifecycleActive || !isTauri() || state.busy || state.applying) return;
  const status = state.status;
  if (!status?.enabled || status.checking || status.pendingVersion) return;
  const now = Date.now();
  if (lastAutoCheckAtMs > 0 && now - lastAutoCheckAtMs < minIntervalMs) return;
  void checkUiUpdate({ silent: true });
}

/**
 * Apply a staged Web UI update immediately:
 * - Prefers native `ui_apply` (instant in-place WebView reload on Desktop, Android, iOS).
 * - Falls back to `@tauri-apps/plugin-process` `relaunch()` on older Desktop shells.
 * - Returns `"restart-required"` on older Mobile shells without `ui_apply`.
 */
export async function applyUiUpdate(): Promise<ApplyUiResult> {
  if (!isTauri() || state.applying) return "noop";
  const status = state.status;
  if (!status?.enabled || !status.pendingVersion) return "noop";

  stopCountdown();
  publish({ applying: true, countdownSec: null, deferredByBlocker: false });
  showNotice("Reloading UI…", {
    id: UI_OTA_NOTICE_ID,
    timeoutMs: 0,
    dismissOnClick: false,
  });

  if (status.canApplyInPlace) {
    try {
      const applied = await invoke<boolean>("ui_apply");
      if (!applied) {
        publish({ applying: false });
        dismissNotice(UI_OTA_NOTICE_ID);
        return "noop";
      }
      return "applied";
    } catch (error) {
      publish({
        applying: false,
        message: isZhUiLocale()
          ? `界面重载失败：${String(error)}`
          : `Could not reload interface: ${String(error)}`,
      });
      dismissNotice(UI_OTA_NOTICE_ID);
      return "noop";
    }
  }

  if (!isTauriMobile()) {
    try {
      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
      return "relaunch";
    } catch (error) {
      publish({
        applying: false,
        message: isZhUiLocale()
          ? `重启应用失败：${String(error)}`
          : `Could not restart to apply update: ${String(error)}`,
      });
      dismissNotice(UI_OTA_NOTICE_ID);
      return "noop";
    }
  }

  publish({ applying: false });
  dismissNotice(UI_OTA_NOTICE_ID);
  return "restart-required";
}

export const recoverUi = () => invoke<void>("ui_recover");

/**
 * Start the global Web UI OTA lifecycle (mounted once by `<UiUpdateLifecycle />`):
 * - Subscribes to `"ui-update-progress"` Tauri events for real-time byte progress
 * - Subscribes to `reloadGuard` to pause/resume auto-reload safely
 * - Acknowledges current UI version (`ui_ready`) and polls `ui_status` every 15s as fallback
 */
export function startUiUpdateLifecycle(): () => void {
  if (!isTauri()) return () => {};
  stopUiUpdateLifecycle();
  lifecycleActive = true;
  let disposed = false;

  unsubBlocker = subscribeReloadBlocked(() => {
    syncOtaUx();
  });

  void import("@tauri-apps/api/event")
    .then(({ listen }) =>
      listen<UiStatus>("ui-update-progress", (event) => {
        if (disposed || !event?.payload) return;
        handleUiStatusUpdate(event.payload);
      }),
    )
    .then((unlisten) => {
      if (disposed) {
        try {
          Promise.resolve(unlisten()).catch(() => {});
        } catch {
          /* ignore */
        }
      } else {
        unlistenEvent = unlisten;
      }
    })
    .catch(() => {
      /* older shells without event bridge fall back to 15s ui_status poll */
    });

  // A background/occluded WebView may suspend animation frames. Mount + IPC
  // is our startup check; it must not require the user to focus the window.
  // The native shell already triggers a cold-boot `ui_check` at +5s, so record
  // startup time to avoid a duplicate check immediately after boot.
  lastAutoCheckAtMs = Date.now();
  void acknowledgeUiReady();

  pollTimer = setInterval(() => {
    if (typeof document === "undefined" || document.visibilityState === "visible") {
      void refreshUiStatus();
      maybeAutoCheckUiUpdate(AUTO_CHECK_INTERVAL_MS);
    }
  }, 15000);

  if (typeof document !== "undefined") {
    visibilityHandler = () => {
      if (document.visibilityState === "visible") {
        void refreshUiStatus();
        maybeAutoCheckUiUpdate(AUTO_CHECK_COOLDOWN_MS);
      }
    };
    document.addEventListener("visibilitychange", visibilityHandler);
  }

  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    focusHandler = () => {
      void refreshUiStatus();
      maybeAutoCheckUiUpdate(AUTO_CHECK_COOLDOWN_MS);
    };
    window.addEventListener("focus", focusHandler);
  }

  return () => {
    disposed = true;
    stopUiUpdateLifecycle();
  };
}

export function stopUiUpdateLifecycle() {
  lifecycleActive = false;
  stopCountdown();
  if (unsubBlocker) {
    unsubBlocker();
    unsubBlocker = null;
  }
  if (unlistenEvent) {
    const fn = unlistenEvent;
    unlistenEvent = null;
    try {
      Promise.resolve(fn()).catch(() => {});
    } catch {
      /* ignore */
    }
  }
  if (pollTimer !== null) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (visibilityHandler && typeof document !== "undefined") {
    document.removeEventListener("visibilitychange", visibilityHandler);
    visibilityHandler = null;
  }
  if (focusHandler && typeof window !== "undefined" && typeof window.removeEventListener === "function") {
    window.removeEventListener("focus", focusHandler);
    focusHandler = null;
  }
  dismissNotice(UI_OTA_NOTICE_ID);
}

/** Reset module state between unit tests. */
export function resetUiUpdatesForTests() {
  stopUiUpdateLifecycle();
  lastAutoCheckAtMs = 0;
  state = initialState();
  listeners.clear();
}
