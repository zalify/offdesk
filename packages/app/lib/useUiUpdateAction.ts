import { useCallback, useSyncExternalStore } from "react";
import {
  applyUiUpdate,
  canAutoApplyUiUpdate,
  checkUiUpdate,
  formatUiProgress,
  getUiUpdateState,
  subscribeUiUpdates,
} from "./uiUpdates";

export interface UiUpdateAction {
  /** Whether the native Tauri Web UI OTA bridge is enabled on this shell. */
  enabled: boolean;
  /** Checking, downloading, verifying or applying. */
  inProgress: boolean;
  /** A downloaded UI bundle is waiting; one tap reloads into it. */
  readyToApply: boolean;
  hasError: boolean;
  /** Tooltip / aria-label describing what a tap will do. */
  title: string;
  /** Apply a ready update, else check for one, else (no OTA) reload the page. */
  trigger: () => void;
}

/** Shared one-tap OTA button state for the desktop sidebar and the mobile drawer. */
export function useUiUpdateAction(isZh: boolean): UiUpdateAction {
  const uiUpdateState = useSyncExternalStore(
    subscribeUiUpdates,
    getUiUpdateState,
    getUiUpdateState,
  );
  const status = uiUpdateState.status;
  const phase = status?.phase;
  const inProgress = Boolean(
    uiUpdateState.busy ||
      uiUpdateState.applying ||
      status?.checking ||
      phase === "checking" ||
      phase === "downloading" ||
      phase === "verifying" ||
      phase === "applying",
  );
  const readyToApply = Boolean(
    status?.enabled && status.pendingVersion && canAutoApplyUiUpdate(status),
  );
  const title = inProgress
    ? status && phase === "downloading"
      ? formatUiProgress(status, isZh)
      : isZh
        ? "正在检查/更新界面…"
        : "Checking for UI update…"
    : readyToApply && status?.pendingVersion
      ? isZh
        ? `发现新界面版本 ${status.pendingVersion}，点击立即更新`
        : `UI update ${status.pendingVersion} ready — click to reload`
      : status?.error
        ? isZh
          ? `更新检查失败：${status.error}（点击重试）`
          : `Update failed: ${status.error} (click to retry)`
        : uiUpdateState.message
          ? uiUpdateState.message
          : status?.enabled
            ? isZh
              ? `检查界面更新（当前 ${status.currentVersion}）`
              : `Check for UI update (${status.currentVersion})`
            : isZh
              ? "检查界面更新 / 刷新"
              : "Check for UI update / Reload";

  const enabled = Boolean(status?.enabled);
  const trigger = useCallback(() => {
    if (inProgress) return;
    if (readyToApply) {
      void applyUiUpdate();
      return;
    }
    if (enabled) {
      void checkUiUpdate();
      return;
    }
    if (typeof window !== "undefined") {
      window.location.reload();
    }
  }, [enabled, inProgress, readyToApply]);

  return {
    enabled,
    inProgress,
    readyToApply,
    hasError: Boolean(status?.error),
    title,
    trigger,
  };
}
