import React, { useEffect } from "react";
import { Download, RefreshCw, RotateCw } from "lucide-react";
import { isDesktopShell } from "@/lib/desktopHub";
import {
  checkDesktopUpdate,
  restoreDesktopUpdate,
  restartToUpdate,
  useDesktopUpdate,
} from "@/lib/desktopUpdate";
import { useI18n } from "@/lib/i18n";
import {
  Badge,
  Button,
  SectionCard,
  StatusDot,
  type StatusDotTone,
} from "@/components/odk-ui";

/**
 * Settings card for the native Tauri Desktop App updater (macOS / Windows / Linux).
 * Displays the installed shell version, checks `latest.json` on demand, shows
 * download progress, and triggers in-place install + relaunch.
 */
export function PrecisionDesktopUpdateCard({
  className,
}: {
  className?: string;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const desktop = isDesktopShell();
  const state = useDesktopUpdate();

  useEffect(() => {
    if (!desktop) return;
    void restoreDesktopUpdate();
  }, [desktop]);

  if (!desktop) return null;

  const inProgress =
    state.checking ||
    state.phase === "downloading" ||
    state.phase === "installing";
  const percent =
    state.phase === "downloading" && state.progress !== null
      ? Math.round(state.progress * 100)
      : null;
  const readyToRestart =
    Boolean(state.available) &&
    (state.phase === "ready" || state.phase === "installed");

  let statusText: string;
  if (state.phase === "installing") {
    statusText = isZh
      ? "正在安装桌面端更新并准备重启…"
      : "Installing desktop update and preparing to restart…";
  } else if (state.phase === "downloading") {
    statusText =
      percent !== null
        ? isZh
          ? `正在下载 ODK ${state.available}（${percent}%）…`
          : `Downloading ODK ${state.available} (${percent}%)…`
        : isZh
          ? `正在下载 ODK ${state.available}…`
          : `Downloading ODK ${state.available}…`;
  } else if (state.checking) {
    statusText = isZh
      ? "正在检查桌面端新版本…"
      : "Checking for desktop app updates…";
  } else if (readyToRestart && state.available) {
    statusText =
      state.phase === "installed"
        ? isZh
          ? `ODK ${state.available} 已安装完成，重启即可生效。`
          : `ODK ${state.available} is installed. Restart to finish.`
        : isZh
          ? `新版本 ODK ${state.available} 已下载就绪，重启即可自动升级。`
          : `ODK ${state.available} is downloaded and ready to install.`;
  } else if (state.message) {
    statusText = isZh
      ? "当前桌面端已是最新版本。"
      : state.message;
  } else {
    statusText = isZh
      ? "可随时检查桌面端原生壳新版本（含底层安全与系统集成更新）。"
      : "Check for signed native desktop app releases.";
  }

  const dotTone: StatusDotTone = state.error
    ? "err"
    : inProgress
      ? "run"
      : readyToRestart
        ? "wa"
        : "ok";

  return (
    <SectionCard
      data-testid="desktop-update-settings"
      title={isZh ? "桌面端应用更新" : "Desktop app updates"}
      description={
        isZh
          ? "升级 macOS / Windows / Linux 原生壳版本（区别于上方界面热更新）。"
          : "Upgrade the native Tauri desktop shell (separate from Web UI hot updates)."
      }
      icon={
        <Download
          size={15}
          strokeWidth={1.8}
          aria-hidden="true"
          className="shrink-0 text-foreground-secondary"
        />
      }
      className={className}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex min-w-0 items-center gap-2 text-xs text-foreground-secondary">
          <StatusDot tone={dotTone} size="xs" />
          <span className="break-words">{statusText}</span>
        </div>
        {state.current ? (
          <Badge variant="secondary" size="sm" className="shrink-0 font-mono">
            v{state.current}
          </Badge>
        ) : null}
      </div>

      {state.phase === "downloading" && percent !== null ? (
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
          <div
            className="h-full rounded-full bg-brand transition-[width] duration-200"
            style={{ width: `${Math.max(4, Math.min(100, percent))}%` }}
          />
        </div>
      ) : null}

      {state.error ? (
        <p className="m-0 text-xs text-danger" role="alert">
          {state.error}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        {readyToRestart ? (
          <Button
            variant="primary"
            size="sm"
            disabled={inProgress}
            onClick={() => void restartToUpdate()}
            data-testid="desktop-update-restart-btn"
          >
            <RotateCw size={13} strokeWidth={1.8} aria-hidden="true" />
            <span>
              {isZh
                ? `重启并升级到 v${state.available}`
                : `Restart & update to v${state.available}`}
            </span>
          </Button>
        ) : null}

        <Button
          variant="outline"
          size="sm"
          disabled={inProgress}
          onClick={() => void checkDesktopUpdate({ silent: false })}
          data-testid="desktop-update-check-btn"
        >
          <RefreshCw
            size={13}
            strokeWidth={1.8}
            aria-hidden="true"
            className={inProgress ? "animate-spin" : undefined}
          />
          <span>{isZh ? "检查桌面端更新" : "Check desktop updates"}</span>
        </Button>
      </div>
    </SectionCard>
  );
}
