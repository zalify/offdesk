import { useEffect, useState, useSyncExternalStore } from "react";
import { useI18n } from "@/lib/i18n";
import {
  isAndroidApp,
  getAndroidUpdateState,
  subscribeAndroidUpdates,
  checkAndroidUpdate,
  installAndroidUpdate,
  dismissAndroidUpdate,
} from "@/lib/androidUpdater";
import { AppUpdateCard } from "./AppUpdateCard.web";

/** Mounted above auth so an outdated App can update even without a working Hub. */
export function AndroidUpdateNotification() {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const state = useSyncExternalStore(
    subscribeAndroidUpdates,
    getAndroidUpdateState,
    getAndroidUpdateState,
  );
  const android = isAndroidApp();

  useEffect(() => {
    if (!android) return;
    const timer = setTimeout(() => void checkAndroidUpdate(true), 5000);
    const onForeground = () => {
      if (document.visibilityState === "visible") void checkAndroidUpdate(true);
    };
    document.addEventListener("visibilitychange", onForeground);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onForeground);
    };
  }, [android]);

  const [current, setCurrent] = useState<string | null>(null);
  const showCard = android && !state.dismissed && !!state.version;
  useEffect(() => {
    if (!showCard) return;
    void import("@tauri-apps/api/app")
      .then(({ getVersion }) => getVersion())
      .then(setCurrent)
      .catch(() => {});
  }, [showCard]);

  if (!showCard || !state.version) return null;

  const progress =
    state.busy === "installing"
      ? isZh
        ? "正在准备更新… 请在系统弹窗中确认并等待下载完成。"
        : "Preparing update… Confirm on Android and wait for the download."
      : null;
  const status = progress ?? state.message;

  return (
    <AppUpdateCard
      testId="android-update-toast"
      version={state.version}
      current={current}
      note={
        isZh
          ? "安装包已签名校验，更新后配对与会话配置保持不变。"
          : "Signed and checked before it installs; pairing is kept."
      }
      status={
        status || state.error ? (
          <div className="flex flex-col gap-1 text-xs leading-relaxed text-foreground">
            {status ? <span role="status">{status}</span> : null}
            {state.error ? (
              <span
                role="alert"
                className="break-words text-destructive-foreground"
              >
                {state.error}
              </span>
            ) : null}
          </div>
        ) : null
      }
      actionLabel={
        state.busy === "installing"
          ? isZh
            ? "正在安装…"
            : "Installing…"
          : isZh
            ? "立即安装"
            : "Install"
      }
      busy={!!state.busy}
      onAction={() => void installAndroidUpdate()}
      onLater={dismissAndroidUpdate}
    />
  );
}
