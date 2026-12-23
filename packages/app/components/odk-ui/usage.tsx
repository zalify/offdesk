"use client";

import * as React from "react";
import { ArrowUpCircle, Check, Cpu, Laptop, RefreshCw } from "lucide-react";
import type {
  MachineModelUsageSnapshot,
  ModelUsageBucket,
  ProviderModelUsage,
  RunAgent,
} from "@offdesk/shared";
import { cn } from "@/lib/cn";
import { upgradeMachineAgentCli } from "@/lib/terminalBotsApi";
import type { CliUpgradeAgent } from "@/lib/upgradeProgressEvents";
import {
  cliUpgradeKey,
  HUB_REMOTE_UPGRADE_UNSUPPORTED,
  isVersionBehind,
  type CliUpgradeState,
  type MachineUpgradeState,
} from "@/lib/useMachineModelUsage";
import { Button } from "./controls";
import { Badge, Spinner } from "./surfaces";

export function providerDisplayName(agent: RunAgent): string {
  switch (agent) {
    case "claude":
      return "Claude Code";
    case "codex":
      return "Codex";
    case "antigravity":
      return "Antigravity";
    default:
      return String(agent);
  }
}

export function providerShortName(agent: RunAgent): string {
  switch (agent) {
    case "claude":
      return "Claude";
    case "codex":
      return "Codex";
    case "antigravity":
      return "AGY";
    default:
      return String(agent);
  }
}

export function usageToneClass(remainingPercent: number): {
  bar: string;
  text: string;
  dot: string;
} {
  if (remainingPercent >= 50) {
    return {
      bar: "bg-emerald-500",
      text: "text-emerald-700 dark:text-emerald-400",
      dot: "bg-emerald-500",
    };
  }
  if (remainingPercent >= 20) {
    return {
      bar: "bg-amber-500",
      text: "text-amber-700 dark:text-amber-400",
      dot: "bg-amber-500",
    };
  }
  return {
    bar: "bg-rose-500",
    text: "text-rose-700 dark:text-rose-400",
    dot: "bg-rose-500",
  };
}

export function formatResetCountdown(
  iso: string | undefined,
  locale: "zh" | "en" = "zh",
): string | null {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return null;
  const diffMs = ts - Date.now();
  if (diffMs <= 0) {
    return locale === "zh" ? "即将重置" : "resetting soon";
  }
  const totalMins = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMins / (60 * 24));
  const hours = Math.floor((totalMins % (60 * 24)) / 60);
  const mins = totalMins % 60;
  if (days > 0) {
    return locale === "zh" ? `${days}天${hours}小时后重置` : `resets in ${days}d ${hours}h`;
  }
  if (hours > 0) {
    return locale === "zh" ? `${hours}小时${mins}分后重置` : `resets in ${hours}h ${mins}m`;
  }
  return locale === "zh" ? `${Math.max(1, mins)}分钟后重置` : `resets in ${Math.max(1, mins)}m`;
}

/**
 * Buckets as they stand now. A snapshot read before a window's reset time is out of date
 * once that time passes: the window started over, so it shows full and says so.
 */
export function currentUsageBuckets(
  provider: Pick<ProviderModelUsage, "buckets" | "updated_at_ms">,
  nowMs: number = Date.now(),
): (ModelUsageBucket & { resetSinceRead?: boolean })[] {
  return provider.buckets.map((bucket) => {
    const resetAt = bucket.resets_at ? Date.parse(bucket.resets_at) : Number.NaN;
    const readAt = provider.updated_at_ms ?? 0;
    if (Number.isFinite(resetAt) && resetAt <= nowMs && readAt > 0 && readAt < resetAt) {
      return { ...bucket, remaining_percent: 100, resetSinceRead: true };
    }
    return bucket;
  });
}

const STALE_USAGE_MS = 30 * 60_000;

/**
 * "数据更新于 1 天前" when a provider's numbers are old. Claude Code's come from its own
 * cache in ~/.claude.json, which it refreshes only now and then.
 */
export function staleUsageNote(
  provider: Pick<ProviderModelUsage, "agent" | "updated_at_ms">,
  locale: "zh" | "en" = "zh",
  nowMs: number = Date.now(),
): string | null {
  const at = provider.updated_at_ms;
  if (!at || nowMs - at < STALE_USAGE_MS) return null;
  const mins = Math.floor((nowMs - at) / 60_000);
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  const age =
    locale === "zh"
      ? days > 0 ? `${days} 天` : hours > 0 ? `${hours} 小时` : `${mins} 分钟`
      : days > 0 ? `${days}d` : hours > 0 ? `${hours}h` : `${mins}m`;
  if (provider.agent === "claude") {
    return locale === "zh"
      ? `数据更新于 ${age}前，Claude Code 只偶尔刷新它`
      : `Updated ${age} ago; Claude Code refreshes it only now and then`;
  }
  return locale === "zh" ? `数据更新于 ${age}前` : `Updated ${age} ago`;
}

export interface MachineModelUsagePanelProps {
  snapshots: readonly MachineModelUsageSnapshot[];
  loading?: boolean;
  refreshing?: boolean;
  error?: string | null;
  latestVersion?: string | null;
  hubSupportsRemoteUpgrade?: boolean;
  upgradingMachines?: Readonly<Record<string, MachineUpgradeState>>;
  cliUpgradeStates?: Readonly<Record<string, CliUpgradeState>>;
  onRefresh?: (machineId?: string) => void | Promise<void>;
  onUpgradeMachine?: (machineId: string, targetVersion?: string) => void | Promise<void>;
  onUpgradeAgentCli?: (machineId: string, agent: CliUpgradeAgent) => void | Promise<void>;
  locale?: "zh" | "en";
  compact?: boolean;
  className?: string;
}

function UsageBucketRow({
  bucket,
  locale,
  compact,
}: {
  bucket: ModelUsageBucket & { resetSinceRead?: boolean };
  locale: "zh" | "en";
  compact?: boolean;
}) {
  const pct = Math.max(0, Math.min(100, Math.round(bucket.remaining_percent)));
  const tone = usageToneClass(pct);
  const reset = bucket.resetSinceRead
    ? locale === "zh" ? "已重置" : "reset"
    : formatResetCountdown(bucket.resets_at, locale);

  return (
    <div className={cn("flex flex-col", compact ? "gap-1" : "gap-1.5")}>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="truncate font-medium text-foreground-secondary">
          {bucket.label}
        </span>
        <div className="flex shrink-0 items-center gap-2 tabular-nums">
          {reset ? (
            <span className="text-[11px] text-foreground-muted">{reset}</span>
          ) : null}
          <span className={cn("font-semibold", tone.text)}>{pct}%</span>
        </div>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
        <div
          className={cn("h-full rounded-full transition-all duration-300", tone.bar)}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function ProviderUsageBlock({
  machineId,
  machineOnline,
  provider,
  cliUpgradeState,
  onUpgradeAgentCli,
  locale,
  compact,
}: {
  machineId: string;
  machineOnline: boolean;
  provider: ProviderModelUsage;
  cliUpgradeState?: CliUpgradeState;
  onUpgradeAgentCli?: (machineId: string, agent: CliUpgradeAgent) => void | Promise<void>;
  locale: "zh" | "en";
  compact?: boolean;
}) {
  const isZh = locale === "zh";
  const [localUpdating, setLocalUpdating] = React.useState(false);
  const [localNote, setLocalNote] = React.useState<string | null>(null);
  const metaParts: string[] = [];
  if (provider.plan) metaParts.push(provider.plan);
  if (provider.account) metaParts.push(provider.account);
  const canUpgradeCli =
    machineOnline &&
    (provider.agent === "claude" ||
      provider.agent === "codex" ||
      provider.agent === "antigravity");

  const currentCliVersion =
    (cliUpgradeState?.status === "upgraded" && cliUpgradeState.toVersion) ||
    provider.cli_version ||
    null;
  const latestCliVersion = provider.latest_cli_version || null;
  const cliIsBehind = Boolean(
    latestCliVersion && isVersionBehind(currentCliVersion, latestCliVersion),
  );
  const cliConfirmedLatest = Boolean(
    (latestCliVersion && currentCliVersion && !cliIsBehind) ||
      cliUpgradeState?.status === "already_latest",
  );
  const isUpdating =
    localUpdating || cliUpgradeState?.status === "updating";

  const handleUpgradeCli = async () => {
    if (!canUpgradeCli || isUpdating) return;
    const agent = provider.agent as CliUpgradeAgent;
    if (onUpgradeAgentCli) {
      await onUpgradeAgentCli(machineId, agent);
      return;
    }
    setLocalUpdating(true);
    setLocalNote(null);
    try {
      await upgradeMachineAgentCli(machineId, agent);
      setLocalNote(
        isZh
          ? "已触发 CLI 检查更新，后台执行中…"
          : "CLI update check triggered…",
      );
    } catch (err) {
      setLocalNote(
        err instanceof Error
          ? err.message
          : isZh
            ? "更新失败（需升级节点至最新版本）"
            : "Update failed (upgrade node first)",
      );
    } finally {
      setLocalUpdating(false);
    }
  };

  const activeSessions = provider.active_session_count ?? 0;

  let statusLine: { text: string; tone: "muted" | "success" | "error" } | null =
    null;
  if (cliUpgradeState) {
    switch (cliUpgradeState.status) {
      case "updating":
        statusLine = {
          text: isZh
            ? "正在检查并更新 CLI，完成后将实时显示结果…"
            : "Checking and updating CLI…",
          tone: "muted",
        };
        break;
      case "already_latest": {
        const ver = cliUpgradeState.toVersion || currentCliVersion;
        statusLine = {
          text: isZh
            ? `已是最新版本${ver ? ` (v${ver})` : ""}，无需更新`
            : `Already up to date${ver ? ` (v${ver})` : ""}`,
          tone: "success",
        };
        break;
      }
      case "upgraded": {
        const toVer = cliUpgradeState.toVersion || currentCliVersion;
        const fromVer = cliUpgradeState.fromVersion;
        const restartHint =
          activeSessions > 0
            ? isZh
              ? `；当前有 ${activeSessions} 个进行中的对话仍运行旧版，不会自动重启（新开对话或休眠再唤醒 Bot 后生效）`
              : `; ${activeSessions} active session(s) stay on the previous version (start a new chat or hibernate/wake Bot to apply)`
            : isZh
              ? "；已打开的旧对话不会自动重启，新开对话或休眠再唤醒 Bot 后生效"
              : "; open sessions do not auto-restart (new chats or hibernated/woken Bots use the new version)";
        statusLine = {
          text: isZh
            ? `已升级至${toVer ? ` v${toVer}` : "最新版"}${fromVer ? `（原 v${fromVer}）` : ""}${restartHint}`
            : `Updated to${toVer ? ` v${toVer}` : " latest"}${fromVer ? ` (from v${fromVer})` : ""}${restartHint}`,
          tone: "success",
        };
        break;
      }
      case "completed": {
        const ver = cliUpgradeState.toVersion || currentCliVersion;
        statusLine = {
          text: isZh
            ? `CLI 更新检查已完成${ver ? ` (v${ver})` : ""}；已打开的旧对话不会自动重启`
            : `CLI update finished${ver ? ` (v${ver})` : ""}; open sessions do not auto-restart`,
          tone: "muted",
        };
        break;
      }
      case "error":
        statusLine = {
          text: isZh
            ? `更新失败：${cliUpgradeState.message || "请检查节点连接后重试"}`
            : `Update failed: ${cliUpgradeState.message || "Please retry"}`,
          tone: "error",
        };
        break;
    }
  } else if (localNote) {
    statusLine = { text: localNote, tone: "muted" };
  }

  return (
    <div
      className={cn(
        "flex flex-col rounded-lg border border-border-outline bg-background",
        compact ? "gap-2 p-2.5" : "gap-2.5 p-3",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0 whitespace-nowrap text-xs font-semibold text-foreground-primary">
            {providerDisplayName(provider.agent)}
          </span>
          {currentCliVersion ? (
            <Badge variant="mono" size="sm" className="text-[10.5px]">
              v{currentCliVersion}
            </Badge>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {provider.credits_balance ? (
            <Badge variant="mono" size="sm">
              Credits {provider.credits_balance}
            </Badge>
          ) : null}
          {canUpgradeCli ? (
            isUpdating ? (
              <Button variant="ghost" size="xs" disabled>
                <Spinner className="size-3" />
                <span>{isZh ? "更新中…" : "Updating…"}</span>
              </Button>
            ) : cliIsBehind && latestCliVersion ? (
              <Button
                variant="outline"
                size="xs"
                onClick={() => void handleUpgradeCli()}
              >
                <ArrowUpCircle size={12} strokeWidth={1.8} />
                <span>
                  {isZh ? `升级 v${latestCliVersion}` : `Update v${latestCliVersion}`}
                </span>
              </Button>
            ) : cliConfirmedLatest ? (
              <div className="inline-flex items-center gap-1">
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                  <Check size={11} strokeWidth={2.2} />
                  <span>{isZh ? "已最新" : "Latest"}</span>
                </span>
                <Button
                  variant="ghost"
                  size="xs"
                  title={isZh ? "重新检查并更新 CLI" : "Recheck CLI update"}
                  aria-label={isZh ? "重新检查并更新 CLI" : "Recheck CLI update"}
                  onClick={() => void handleUpgradeCli()}
                  className="px-1.5 text-foreground-muted"
                >
                  <RefreshCw size={11} strokeWidth={1.8} />
                </Button>
              </div>
            ) : (
              <Button
                variant="ghost"
                size="xs"
                onClick={() => void handleUpgradeCli()}
              >
                <RefreshCw size={11} strokeWidth={1.8} />
                <span>{isZh ? "检查更新" : "Check update"}</span>
              </Button>
            )
          ) : null}
        </div>
        {metaParts.length > 0 ? (
          <span className="w-full truncate text-[11px] text-foreground-muted">
            {metaParts.join(" · ")}
          </span>
        ) : null}
      </div>
      {statusLine ? (
        <div
          className={cn(
            "text-[11px] leading-relaxed",
            statusLine.tone === "error"
              ? "text-rose-600 dark:text-rose-400"
              : statusLine.tone === "success"
                ? "text-emerald-700 dark:text-emerald-400"
                : "text-foreground-muted",
          )}
        >
          {statusLine.text}
        </div>
      ) : null}

      {provider.buckets.length > 0 ? (
        <div className={cn("flex flex-col", compact ? "gap-1.5" : "gap-2")}>
          {currentUsageBuckets(provider).map((bucket) => (
            <UsageBucketRow
              key={bucket.id}
              bucket={bucket}
              locale={locale}
              compact={compact}
            />
          ))}
          {staleUsageNote(provider, locale) ? (
            <div className="text-[11px] text-foreground-muted" data-testid="usage-stale-note">
              {staleUsageNote(provider, locale)}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="text-xs text-foreground-muted">
          {provider.error ||
            (locale === "zh" ? "暂无可用配额数据" : "No quota data available")}
        </div>
      )}
    </div>
  );
}

/**
 * Full per-machine LLM remaining usage panel.
 * Used in Settings ("机器与配额") and in the Connection / Machines dialog.
 */
export function MachineModelUsagePanel({
  snapshots,
  loading = false,
  refreshing = false,
  error = null,
  latestVersion = null,
  hubSupportsRemoteUpgrade = true,
  upgradingMachines = {},
  cliUpgradeStates = {},
  onRefresh,
  onUpgradeMachine,
  onUpgradeAgentCli,
  locale = "zh",
  compact = false,
  className,
}: MachineModelUsagePanelProps) {
  const isZh = locale === "zh";
  const [confirmingId, setConfirmingId] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!confirmingId) return;
    const timer = setTimeout(() => setConfirmingId(null), 5000);
    return () => clearTimeout(timer);
  }, [confirmingId]);

  if (loading && snapshots.length === 0) {
    return (
      <div
        className={cn(
          "flex items-center gap-2 py-4 text-xs text-foreground-muted",
          className,
        )}
      >
        <Spinner className="size-3.5" />
        <span>{isZh ? "正在读取各机器大模型剩余配额…" : "Loading model usage…"}</span>
      </div>
    );
  }

  if (error && snapshots.length === 0) {
    const isOldHub = /\b(404|405)\b|method not allowed/i.test(error);
    return (
      <div className={cn("py-3 text-xs text-foreground-muted", className)}>
        {isOldHub
          ? isZh
            ? "当前 Hub 版本过旧（需升级至 v0.49.5+），暂不支持大模型剩余配额上报。"
            : "Current Hub is outdated (upgrade to v0.49.5+) and does not support model usage reporting yet."
          : isZh
            ? `读取配额失败：${error}`
            : `Failed to load model usage: ${error}`}
      </div>
    );
  }

  if (snapshots.length === 0) {
    return (
      <div className={cn("py-3 text-xs text-foreground-muted", className)}>
        {isZh ? "暂无已注册机器。" : "No machines registered."}
      </div>
    );
  }

  return (
    <div
      className={cn(
        "@container flex flex-col",
        compact ? "gap-3" : "gap-4 divide-y divide-border *:not-last:pb-4",
        className,
      )}
    >
      {snapshots.map((snap) => {
        const providers = snap.usage?.providers ?? [];
        const upgradeState = upgradingMachines[snap.machine_id];
        const canUpgrade =
          Boolean(onUpgradeMachine) &&
          snap.online &&
          Boolean(latestVersion) &&
          isVersionBehind(snap.node_version, latestVersion);
        const isConfirming = confirmingId === snap.machine_id;
        const body = (
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <Laptop size={14} strokeWidth={1.8} className="shrink-0 text-foreground-secondary" />
                <span className="truncate text-sm font-semibold text-foreground-primary">
                  {snap.machine_name}
                </span>
                <span
                  className={cn(
                    "h-1.5 w-1.5 shrink-0 rounded-full",
                    snap.online ? "bg-success" : "bg-foreground-muted",
                  )}
                />
                {snap.node_version ? (
                  <Badge variant="mono" size="sm">
                    v{snap.node_version}
                  </Badge>
                ) : null}
              </div>
              <div className="ml-auto flex shrink-0 items-center gap-1.5">
                {upgradeState?.status === "upgrading" ? (
                  <Badge variant="brand" size="sm" className="gap-1.5">
                    <Spinner className="size-3" />
                    <span>
                      {isZh
                        ? `正在升级至 v${upgradeState.targetVersion}…`
                        : `Upgrading to v${upgradeState.targetVersion}…`}
                    </span>
                  </Badge>
                ) : canUpgrade ? (
                  <Button
                    variant={isConfirming ? "primary" : "outline"}
                    size="sm"
                    disabled={!hubSupportsRemoteUpgrade}
                    title={
                      !hubSupportsRemoteUpgrade
                        ? isZh
                          ? "需先将 Hub 升级至 v0.49.6+ 后才支持远程一键升级节点"
                          : "Upgrade Hub to v0.49.6+ first to enable remote node upgrades"
                        : undefined
                    }
                    onClick={() => {
                      if (!isConfirming) {
                        setConfirmingId(snap.machine_id);
                        return;
                      }
                      setConfirmingId(null);
                      void onUpgradeMachine?.(snap.machine_id, latestVersion ?? undefined);
                    }}
                  >
                    <ArrowUpCircle size={13} strokeWidth={1.8} />
                    <span>
                      {isConfirming
                        ? isZh
                          ? `确认升级 v${latestVersion}`
                          : `Confirm v${latestVersion}`
                        : isZh
                          ? `升级 v${latestVersion}`
                          : `Update v${latestVersion}`}
                    </span>
                  </Button>
                ) : null}
                {onRefresh && snap.online ? (
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={refreshing}
                    onClick={() => void onRefresh(snap.machine_id)}
                  >
                    <RefreshCw size={12} className={cn(refreshing && "animate-spin")} />
                    <span>{isZh ? "刷新" : "Refresh"}</span>
                  </Button>
                ) : null}
              </div>
            </div>
            {upgradeState?.status === "error" ? (
              <div className="text-xs text-rose-600 dark:text-rose-400">
                {upgradeState.message === HUB_REMOTE_UPGRADE_UNSUPPORTED
                  ? isZh
                    ? "当前 Hub 版本低于 v0.49.6，暂不支持远程升级节点。请先在 Hub 宿主机升级 Offdesk.app 或运行 curl -fsSL https://offdesk.so/install | sh。"
                    : "Current Hub is older than v0.49.6 and does not support remote node upgrades. Update Hub locally first."
                  : isZh
                    ? `升级失败：${upgradeState.message || "请稍后重试"}`
                    : `Upgrade failed: ${upgradeState.message || "Please try again"}`}
              </div>
            ) : null}

            {!snap.online ? (
              <div className="text-xs text-foreground-muted">
                {isZh ? "机器离线，上线后自动上报大模型剩余配额。" : "Machine offline."}
              </div>
            ) : !snap.usage ? (
              <div className="text-xs text-foreground-muted">
                {isZh
                  ? "当前节点尚未上报配额（旧版本节点需升级 offdesk-node，或点击刷新）。"
                  : "No usage reported yet (upgrade offdesk-node or click Refresh)."}
              </div>
            ) : providers.length === 0 ? (
              <div className="text-xs text-foreground-muted">
                {isZh
                  ? "未检测到已登录的 Claude Code / Codex / Antigravity 账号。"
                  : "No logged-in Claude Code, Codex, or Antigravity accounts detected."}
              </div>
            ) : (
              <div className={cn("grid gap-2", compact ? "grid-cols-1" : "grid-cols-1 @xl:grid-cols-2")}>
                {providers.map((provider) => (
                  <ProviderUsageBlock
                    key={provider.agent}
                    machineId={snap.machine_id}
                    machineOnline={snap.online}
                    provider={provider}
                    cliUpgradeState={
                      cliUpgradeStates[cliUpgradeKey(snap.machine_id, provider.agent)]
                    }
                    onUpgradeAgentCli={onUpgradeAgentCli}
                    locale={locale}
                    compact={compact}
                  />
                ))}
              </div>
            )}
          </div>
        );

        if (compact) {
          return (
            <div
              key={snap.machine_id}
              className="rounded-xl border border-border-outline bg-surface-subtle/60 p-3"
            >
              {body}
            </div>
          );
        }

        // Already inside a card: machines are sections with a hairline, not cards in a card
        return <div key={snap.machine_id}>{body}</div>;
      })}
    </div>
  );
}

export interface InlineMachineUsageStripProps {
  snapshot?: MachineModelUsageSnapshot;
  loading?: boolean;
  locale?: "zh" | "en";
  className?: string;
}

/**
 * Compact inline quota strip shown when picking a machine in New Chat dialog.
 */
export function InlineMachineUsageStrip({
  snapshot,
  loading = false,
  locale = "zh",
  className,
}: InlineMachineUsageStripProps) {
  const isZh = locale === "zh";

  if (loading && !snapshot) {
    return (
      <div
        className={cn(
          "flex items-center gap-1.5 text-[11px] text-foreground-muted",
          className,
        )}
      >
        <Spinner className="size-3" />
        <span>{isZh ? "读取该机模型余量…" : "Checking model quota…"}</span>
      </div>
    );
  }

  if (!snapshot) return null;

  if (!snapshot.online) {
    return (
      <div className={cn("text-[11px] text-foreground-muted", className)}>
        {isZh ? "该机器离线，暂无法读取模型余量" : "Machine offline — quota unavailable"}
      </div>
    );
  }

  const providers = snapshot.usage?.providers ?? [];
  if (!snapshot.usage) {
    return (
      <div className={cn("text-[11px] text-foreground-muted", className)}>
        {isZh
          ? "该机节点版本暂未上报模型余量"
          : "Node has not reported model quota yet"}
      </div>
    );
  }

  if (providers.length === 0) return null;

  return (
    <div className={cn("flex flex-wrap items-center gap-1.5", className)}>
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-foreground-muted">
        <Cpu size={11} strokeWidth={1.8} />
        <span>{isZh ? "剩余配额" : "Quota"}</span>
      </span>
      {providers.map((provider) => {
        const buckets = currentUsageBuckets(provider);
        const primary = buckets[0];
        if (!primary) return null;
        const lowest = buckets.reduce(
          (min, b) => (b.remaining_percent < min ? b.remaining_percent : min),
          primary.remaining_percent,
        );
        const tone = usageToneClass(lowest);
        const summary = buckets
          .slice(0, 2)
          .map((b) => `${b.label} ${Math.round(b.remaining_percent)}%`)
          .join(" / ");
        return (
          <Badge key={provider.agent} variant="mono" size="sm" className="gap-1.5 tabular-nums">
            <span className={cn("h-1.5 w-1.5 rounded-full", tone.dot)} />
            <span>
              {providerShortName(provider.agent)} {summary}
            </span>
          </Badge>
        );
      })}
    </div>
  );
}
