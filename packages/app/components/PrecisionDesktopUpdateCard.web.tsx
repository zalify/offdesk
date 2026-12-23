import React, { useEffect } from "react";
import { Download, RefreshCw, RotateCw } from "lucide-react";
import type { ManagedHubInfo } from "@/lib/api";
import { useBundledServices } from "@/lib/bundledServices";
import { isDesktopShell } from "@/lib/desktopHub";
import {
  checkDesktopUpdate,
  restoreDesktopUpdate,
  restartToUpdate,
  useDesktopUpdate,
} from "@/lib/desktopUpdate";
import { useI18n } from "@/lib/i18n";
import { managedUpdateLine } from "@/lib/managedUpdate";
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
 *
 * On the hub machine it also shows the Hub and Node this app manages: they
 * run a copy outside the app that follows Hub releases on its own, so their
 * versions are not the app's. `hubManaged` is the hub's live account of its
 * last update (GET /api/version); without it, what the app found at launch.
 */
export function PrecisionDesktopUpdateCard({
  className,
  hubManaged,
}: {
  className?: string;
  hubManaged?: ManagedHubInfo | null;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const desktop = isDesktopShell();
  const state = useDesktopUpdate();
  const services = useBundledServices();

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

  const managedHere = Boolean(services?.done && services.bundled && services.hub_version);
  const autoFollow = hubManaged?.auto_follow ?? services?.auto_follow ?? false;
  const lastUpdate = managedUpdateLine(hubManaged?.last ?? services?.last_update ?? null, {
    zh: isZh,
    updating: hubManaged?.updating ?? false,
  });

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
      actions={
        <>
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
        </>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex min-w-0 items-center gap-2 text-xs text-foreground-secondary">
          <StatusDot tone={dotTone} size="xs" />
          <span className="break-words">{statusText}</span>
        </div>
        {state.current ? (
          <Badge variant="secondary" size="sm" className="shrink-0 font-mono">
            App v{state.current}
          </Badge>
        ) : null}
      </div>

      {managedHere && services ? (
        <div className="flex flex-col gap-1" data-testid="desktop-update-managed-services">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 break-words text-xs text-foreground-secondary">
              {autoFollow
                ? isZh
                  ? "本机 Hub / Node：自动跟随 Hub 发版，不等 App 更新。"
                  : "Hub and Node on this machine follow Hub releases on their own, without an app update."
                : isZh
                  ? "本机 Hub / Node：自动更新已关闭（OFFDESK_NO_AUTO_UPDATE）。"
                  : "Hub and Node on this machine: automatic updates are off (OFFDESK_NO_AUTO_UPDATE)."}
            </span>
            <span className="inline-flex shrink-0 flex-wrap gap-1">
              <Badge variant="secondary" size="sm" className="font-mono">
                Hub v{services.hub_version}
              </Badge>
              {services.node_version ? (
                <Badge variant="secondary" size="sm" className="font-mono">
                  Node v{services.node_version}
                </Badge>
              ) : null}
            </span>
          </div>
          {lastUpdate ? (
            <p
              className={
                lastUpdate.tone === "danger"
                  ? "m-0 text-xs text-danger"
                  : "m-0 text-xs text-foreground-secondary"
              }
              role={lastUpdate.tone === "danger" ? "alert" : undefined}
            >
              {lastUpdate.text}
            </p>
          ) : null}
          {services.error ? (
            <p className="m-0 text-xs text-danger" role="alert">
              {services.error}
            </p>
          ) : null}
        </div>
      ) : null}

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
    </SectionCard>
  );
}
