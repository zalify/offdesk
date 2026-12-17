import React, { useSyncExternalStore } from "react";
import { RefreshCw, RotateCw } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import {
  applyUiUpdate,
  canAutoApplyUiUpdate,
  cancelAutoReload,
  checkUiUpdate,
  formatUiProgress,
  getUiDownloadPercent,
  getUiUpdateState,
  subscribeUiUpdates,
} from "@/lib/uiUpdates";
import {
  Badge,
  Button,
  SectionCard,
  StatusDot,
  type StatusDotTone,
} from "@/components/odk-ui";

export function PrecisionUiUpdateCard({ className }: { className?: string }) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const { status, busy, message, countdownSec, applying, deferredByBlocker } =
    useSyncExternalStore(
      subscribeUiUpdates,
      getUiUpdateState,
      getUiUpdateState,
    );

  if (!status?.enabled) return null;

  const phase = status.phase;
  const percent = getUiDownloadPercent(status);
  const inProgress =
    busy ||
    applying ||
    status.checking ||
    phase === "checking" ||
    phase === "downloading" ||
    phase === "verifying" ||
    phase === "applying";
  const showProgressBar = phase === "downloading" || phase === "verifying";
  const canApply = canAutoApplyUiUpdate(status);

  let statusText: string;
  if (applying || phase === "applying") {
    statusText = isZh ? "正在重新加载界面…" : "Reloading interface…";
  } else if (phase === "downloading") {
    statusText = formatUiProgress(status, isZh);
  } else if (phase === "verifying") {
    statusText = isZh ? "正在校验界面更新包…" : "Verifying UI update…";
  } else if (busy || status.checking || phase === "checking") {
    statusText = isZh
      ? "正在检查界面更新…"
      : "Checking for interface updates…";
  } else if (status.pendingVersion) {
    if (countdownSec !== null) {
      statusText = isZh
        ? `新界面 ${status.pendingVersion} 已就绪 · ${countdownSec} 秒后自动重载…`
        : `Interface ${status.pendingVersion} is ready · reloading in ${countdownSec}s…`;
    } else if (canApply) {
      statusText = deferredByBlocker
        ? isZh
          ? `新界面 ${status.pendingVersion} 已就绪（等待当前编辑完成后重载）。`
          : `Interface ${status.pendingVersion} is ready (waiting for active edits to finish).`
        : isZh
          ? `新界面 ${status.pendingVersion} 已就绪，可立即重载应用。`
          : `Interface ${status.pendingVersion} is ready to reload.`;
    } else {
      statusText = isZh
        ? `新界面 ${status.pendingVersion} 已就绪，重启应用即可生效。`
        : `Interface ${status.pendingVersion} is ready. Restart the app to apply.`;
    }
  } else {
    statusText =
      message ??
      (isZh
        ? "当前界面已是最新，更新无需重新安装 App。"
        : "Interface updates install without replacing the app.");
  }

  const dotTone: StatusDotTone = status.error
    ? "err"
    : inProgress
      ? "run"
      : status.pendingVersion
        ? "wa"
        : "ok";

  return (
    <SectionCard
      data-testid="ui-update-settings"
      title={isZh ? "界面热更新" : "Interface updates"}
      description={
        isZh
          ? "无需重装 App，后台自动拉取并平滑切换最新界面。"
          : "Install signed Web UI updates without replacing the native app."
      }
      icon={
        <RefreshCw
          size={15}
          strokeWidth={1.8}
          aria-hidden="true"
          className="shrink-0 text-foreground-secondary"
        />
      }
      action={
        <Badge variant="outline" className="h-6 shrink-0 rounded-full px-2.5 text-[11.5px]">
          <StatusDot tone={dotTone} />
          <span className="font-mono">{status.channel}</span>
        </Badge>
      }
      panelClassName="flex flex-col gap-3.5"
      className={className}
    >
      {/* Version & status inset strip */}
      <div className="flex flex-col gap-1.5 rounded-xl border border-border-outline bg-background-secondary/70 px-3.5 py-2.5">
        <div className="font-mono text-[11.5px] text-foreground-muted">
          {isZh ? "当前界面" : "Interface"}: {status.currentVersion} · {status.channel}
        </div>
        <div
          role="status"
          aria-live="polite"
          className="font-sans text-xs leading-relaxed text-foreground-secondary"
        >
          {statusText}
        </div>

        {showProgressBar ? (
          <div
            data-testid="ui-update-progress-bar"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent ?? undefined}
            className="mt-1 h-1.5 w-full max-w-[280px] overflow-hidden rounded-full bg-border-outline"
          >
            <div
              className="h-full rounded-full bg-brand transition-[width] duration-150 ease-out"
              style={{ width: percent !== null ? `${percent}%` : "40%" }}
            />
          </div>
        ) : null}
      </div>

      {/* Action buttons */}
      <div className="flex flex-wrap items-center gap-2">
        {status.pendingVersion && canApply ? (
          <Button
            variant="default"
            size="sm"
            data-testid="ui-update-reload-now"
            disabled={applying}
            onClick={() => void applyUiUpdate()}
            aria-label="Reload to apply interface update"
          >
            <RotateCw size={13} strokeWidth={1.9} aria-hidden="true" />
            <span>
              {applying
                ? isZh
                  ? "正在重载…"
                  : "Reloading…"
                : isZh
                  ? "立即重载应用"
                  : "Reload now"}
            </span>
          </Button>
        ) : null}

        {countdownSec !== null && status.pendingVersion ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => cancelAutoReload(status.pendingVersion ?? undefined)}
            aria-label="Cancel automatic reload"
          >
            {isZh ? "取消" : "Cancel"}
          </Button>
        ) : null}

        <Button
          variant="outline"
          size="sm"
          disabled={inProgress}
          onClick={() => void checkUiUpdate()}
          aria-label="Check interface updates"
        >
          <RefreshCw
            size={13}
            strokeWidth={1.8}
            aria-hidden="true"
            className={inProgress ? "animate-spin" : undefined}
          />
          <span>{isZh ? "检查界面更新" : "Check interface updates"}</span>
        </Button>
      </div>
    </SectionCard>
  );
}
