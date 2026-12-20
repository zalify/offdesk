import { useEffect } from "react";
import { isDesktopShell } from "@/lib/desktopHub";
import {
  cardVisible,
  checkDesktopUpdate,
  dismissUntilTomorrow,
  restoreDesktopUpdate,
  restartToUpdate,
  useDesktopUpdate,
} from "@/lib/desktopUpdate";
import { useI18n } from "@/lib/i18n";
import { AppUpdateCard } from "./AppUpdateCard.web";

const LAUNCH_CHECK_DELAY_MS = 4_000;
// Releases go out several times a day: look every hour, like the Hub does
const PERIODIC_CHECK_MS = 60 * 60 * 1000;
const FOREGROUND_THROTTLE_MS = 10 * 60 * 1000;

/**
 * Global Tauri desktop app self-updater lifecycle & floating notification card.
 * Checks for signed desktop releases (`latest.json`) on launch and periodically,
 * downloads in the background, updates the macOS/Windows/Linux tray dot, and
 * prompts the user with a one-click Restart-to-Update card when ready.
 */
export function DesktopUpdateNotification() {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const desktop = isDesktopShell();
  const state = useDesktopUpdate();

  useEffect(() => {
    if (!desktop) return;
    void restoreDesktopUpdate();

    let lastTriggerAt = 0;
    const triggerCheck = () => {
      const now = Date.now();
      if (now - lastTriggerAt < FOREGROUND_THROTTLE_MS) return;
      lastTriggerAt = now;
      void checkDesktopUpdate({ silent: true });
    };

    const launchTimer = window.setTimeout(() => {
      lastTriggerAt = Date.now();
      void checkDesktopUpdate({ silent: true });
    }, LAUNCH_CHECK_DELAY_MS);

    const periodicTimer = window.setInterval(() => {
      lastTriggerAt = Date.now();
      void checkDesktopUpdate({ silent: true });
    }, PERIODIC_CHECK_MS);

    const onVisibility = () => {
      if (document.visibilityState === "visible") triggerCheck();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      window.clearTimeout(launchTimer);
      window.clearInterval(periodicTimer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [desktop]);

  if (!desktop || !cardVisible(state, Date.now()) || !state.available) {
    return null;
  }

  const busy = state.phase === "installing" || state.phase === "downloading";
  const pct =
    state.phase === "downloading" && state.progress !== null
      ? Math.round(state.progress * 100)
      : null;

  const note =
    state.phase === "installed"
      ? isZh
        ? "新版本已安装完成，重启 ODK 即可生效。"
        : "The update is installed. Restart ODK to finish."
      : state.phase === "installing"
        ? isZh
          ? "正在安装新版本并准备重启…"
          : "Installing update and preparing to restart…"
        : state.phase === "downloading"
          ? pct !== null
            ? isZh
              ? `正在后台下载桌面端更新（${pct}%）…`
              : `Downloading desktop update (${pct}%)…`
            : isZh
              ? "正在后台下载桌面端更新…"
              : "Downloading desktop update…"
          : isZh
            ? "新版桌面客户端已下载就绪，重启后自动升级，配置与会话保持不变。"
            : "A newer desktop app is downloaded and ready. Restart to upgrade; your sessions and settings stay intact.";

  return (
    <AppUpdateCard
      testId="desktop-update-toast"
      version={state.available}
      current={state.current}
      note={note}
      status={
        state.error ? (
          <p className="m-0 text-xs text-danger" role="alert">
            {state.error}
          </p>
        ) : undefined
      }
      actionLabel={
        state.phase === "installing"
          ? isZh
            ? "正在安装…"
            : "Installing…"
          : isZh
            ? "重启并更新"
            : "Restart to update"
      }
      busy={busy}
      onAction={() => void restartToUpdate()}
      onLater={() => dismissUntilTomorrow()}
    />
  );
}
