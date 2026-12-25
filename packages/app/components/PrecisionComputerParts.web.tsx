import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Globe, Lock, MessageSquare, Plus, Square, SquareTerminal, X } from "lucide-react";
import type { AgentBrowserInfo, ResourceStats } from "@offdesk/shared";
import {
  Badge,
  Button,
  ConfirmDialog,
  DetailBar,
  DetailBarAction,
  DetailBarButton,
  DetailBarMenu,
  DetailBody,
  DetailMessage,
  DetailRows,
  DetailStep,
  DetailTitle,
  Input,
  ListEmpty,
  ListRow,
  ListSectionHeading,
  MachineModelUsagePanel,
  MenuItem,
  NoticeBanner,
  PaneLoading,
  StatusDot,
} from "@/components/odk-ui";
import { browserIsPrivate, browserLabel, browserNeedsPerson } from "@/lib/agentBrowserOverlay";
import { destroyTerminal, getDeviceId, terminalWsUrl } from "@/lib/api";
import {
  formatBytes,
  formatUsed,
  summarizeResources,
  type ComputerTerminalGroups,
  type ComputerTerminalRow,
} from "@/lib/computerView";
import type { FilesMachineOption } from "@/lib/precisionFilesHelpers";
import { useAgentBrowserTabs } from "@/lib/useAgentBrowserTabs";
import { useMachineModelUsage } from "@/lib/useMachineModelUsage";
import { AgentBrowserPane } from "./AgentBrowserPane.web";

import { lazyComponent } from "@/lib/lazyWithReload";
const LazyPrecisionTerminalSlot = lazyComponent(() =>
  import("./PrecisionTerminalSlot.web").then((m) => ({ default: m.PrecisionTerminalSlot })),
);

function formatAgo(ms: number | null | undefined, isZh: boolean): string | null {
  if (!ms) return null;
  const min = Math.floor(Math.max(0, Date.now() - ms) / 60_000);
  if (min < 1) return isZh ? "刚刚" : "now";
  if (min < 60) return isZh ? `${min} 分钟前` : `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return isZh ? `${h} 小时前` : `${h}h ago`;
  return isZh ? `${Math.floor(h / 24)} 天前` : `${Math.floor(h / 24)}d ago`;
}

export function terminalMeta(row: ComputerTerminalRow, isZh: boolean): string {
  return [row.cwd || "~", formatAgo(row.terminal.last_activity_ms, isZh)]
    .filter(Boolean)
    .join(" · ");
}

export function connectionLabel(machine: FilesMachineOption, isZh: boolean): string {
  if (!machine.online) return isZh ? "离线" : "Offline";
  if (machine.relayMode === "direct") return isZh ? "直连" : "Direct";
  return isZh ? "加密中转" : "Encrypted relay";
}

// ── Terminals ───────────────────────────────────────────────────────────────

/** The terminals running on a computer; pressing one opens it in their place. */
export function ComputerTerminals({
  machine,
  groups,
  openId,
  onOpenIdChange,
  creating,
  createError,
  isZh,
  onCreate,
  onOpenThread,
}: {
  machine: FilesMachineOption;
  groups: ComputerTerminalGroups;
  /** The one that is open; `null` shows the list. */
  openId: string | null;
  onOpenIdChange: (terminalId: string | null) => void;
  creating: boolean;
  createError: string | null;
  isZh: boolean;
  onCreate: () => void;
  onOpenThread: (threadId: string) => void;
}) {
  const [ending, setEnding] = useState<ComputerTerminalRow | null>(null);
  const [endError, setEndError] = useState<string | null>(null);
  const open =
    [...groups.agents, ...groups.chats, ...groups.background].find(
      (row) => row.terminal.id === openId,
    ) ?? null;

  const end = async (row: ComputerTerminalRow) => {
    setEndError(null);
    try {
      await destroyTerminal(machine.id, row.terminal.id, getDeviceId() || undefined);
      onOpenIdChange(null);
    } catch (err) {
      setEndError(err instanceof Error ? err.message : String(err));
    }
  };

  const problem = createError ?? endError;
  const notice = problem ? (
    <NoticeBanner
      tone="danger"
      data-testid="computer-terminal-error"
      className="mx-3 mt-3 shrink-0"
      title={
        createError
          ? isZh
            ? "终端没有打开"
            : "Couldn't open a terminal"
          : isZh
            ? "终端没有结束"
            : "Couldn't end the terminal"
      }
      description={problem}
    />
  ) : null;

  const renderGroup = (label: string, rows: readonly ComputerTerminalRow[]) =>
    rows.length === 0 ? null : (
      <React.Fragment key={label}>
        <ListSectionHeading label={label} />
        {rows.map((row) => (
          <ListRow
            key={row.terminal.id}
            testId={`computer-terminal-${row.terminal.id}`}
            icon={<SquareTerminal />}
            title={row.name}
            meta={terminalMeta(row, isZh)}
            trailing={
              row.waiting ? (
                <Badge variant="danger" size="sm" className="shrink-0">
                  {isZh ? "等你回复" : "Waiting on you"}
                </Badge>
              ) : row.terminal.reachable ? undefined : (
                <Badge variant="neutral" size="sm" className="shrink-0">
                  {isZh ? "已断开" : "Unreachable"}
                </Badge>
              )
            }
            onOpen={() => onOpenIdChange(row.terminal.id)}
          />
        ))}
      </React.Fragment>
    );

  return (
    <>
      {open ? (
        <>
          <DetailStep onBack={() => onOpenIdChange(null)}>
            <DetailBar
              actions={
                open.threadId ? (
                  <DetailBarAction
                    label={isZh ? "打开对话" : "Open the chat"}
                    data-testid="computer-terminal-open-chat"
                    onClick={() => onOpenThread(open.threadId!)}
                  >
                    <MessageSquare />
                  </DetailBarAction>
                ) : null
              }
              menu={
                <DetailBarMenu testId="computer-terminal-more">
                  <MenuItem
                    variant="destructive"
                    data-testid="computer-terminal-end"
                    onClick={() => setEnding(open)}
                  >
                    <Square />
                    <span>{isZh ? "结束终端" : "End terminal"}</span>
                  </MenuItem>
                </DetailBarMenu>
              }
            >
              <DetailTitle value={open.name} testId="computer-terminal-name" />
            </DetailBar>
          </DetailStep>
          {notice}
          <div
            data-testid="computer-terminal-screen"
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            <React.Suspense fallback={<PaneLoading />}>
              <LazyPrecisionTerminalSlot
                key={`${machine.id}:${open.terminal.id}`}
                machineId={machine.id}
                terminalId={open.terminal.id}
                wsUrl={terminalWsUrl(machine.id, open.terminal.id, getDeviceId())}
                cols={open.terminal.cols || 120}
                rows={open.terminal.rows || 32}
                cwd={open.terminal.cwd || undefined}
                isZh={isZh}
                autoFocus
              />
            </React.Suspense>
          </div>
        </>
      ) : (
        <>
          <DetailBar
            actions={
              <DetailBarButton
                busy={creating}
                disabled={!machine.online || creating}
                data-testid="computer-terminal-new"
                onClick={onCreate}
              >
                {creating ? null : <Plus />}
                {isZh ? "新建" : "New"}
              </DetailBarButton>
            }
          >
            <DetailTitle value={isZh ? "终端" : "Terminals"} />
          </DetailBar>
          {notice}
          <DetailRows testId="computer-terminals">
            {groups.total === 0 ? (
              <ListEmpty testId="computer-terminals-empty">
                {isZh
                  ? "没有在运行的终端。智能体和对话用的终端也会出现在这里。"
                  : "No terminals are running. The ones agents and chats use appear here too."}
              </ListEmpty>
            ) : (
              <>
                {renderGroup(isZh ? "智能体" : "Agents", groups.agents)}
                {renderGroup(isZh ? "对话" : "Chats", groups.chats)}
                {renderGroup(isZh ? "其他终端" : "Other terminals", groups.background)}
              </>
            )}
          </DetailRows>
        </>
      )}
      <ConfirmDialog
        title={isZh ? `结束「${ending?.name}」？` : `End “${ending?.name}”?`}
        description={isZh ? "里面正在运行的程序会停止。" : "Whatever is running in it will stop."}
        action={isZh ? "结束" : "End"}
        open={ending !== null}
        onClose={() => setEnding(null)}
        onConfirm={() => (ending ? end(ending) : undefined)}
      />
    </>
  );
}

// ── Browser ─────────────────────────────────────────────────────────────────

/** The web pages open on a computer; pressing one opens it in their place, live. */
export function ComputerBrowsers({
  machineId,
  browsers,
  openers,
  isZh,
  onOpenThread,
}: {
  machineId: string;
  browsers: readonly AgentBrowserInfo[];
  /** The terminals whose agents may have opened them. */
  openers: readonly ComputerTerminalRow[];
  isZh: boolean;
  onOpenThread: (threadId: string) => void;
}) {
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [showing, setShowing] = useState(false);
  const openerById = useMemo(
    () => new Map(openers.map((row) => [row.terminal.id, row])),
    [openers],
  );
  const pages = useMemo(() => [...browsers], [browsers]);
  // It also follows the windows a page opens, and comes back when they close
  const tabs = useAgentBrowserTabs({
    machineId,
    browsers: pages,
    rememberedId: pickedId,
    deviceId: getDeviceId() || null,
    onSelect: useCallback((id: string) => setPickedId(id), []),
  });
  const { awaitingId, selected } = tabs;
  useEffect(() => {
    if (awaitingId) setShowing(true);
  }, [awaitingId]);

  const notice = tabs.error ? (
    <NoticeBanner
      tone="danger"
      data-testid="computer-browser-error"
      className="mx-3 mt-3 shrink-0"
      title={tabs.error}
    />
  ) : null;
  const openerOf = (page: AgentBrowserInfo) =>
    page.opener_terminal_id ? openerById.get(page.opener_terminal_id) : undefined;

  if (showing && (selected || awaitingId)) {
    const threadId = selected ? openerOf(selected)?.threadId : null;
    return (
      <>
        <DetailStep onBack={() => setShowing(false)}>
          <DetailBar
            actions={
              selected ? (
                <>
                  {threadId ? (
                    <DetailBarAction
                      label={isZh ? "打开对话" : "Open the chat"}
                      onClick={() => onOpenThread(threadId)}
                    >
                      <MessageSquare />
                    </DetailBarAction>
                  ) : null}
                  <DetailBarButton
                    busy={tabs.closingIds.has(selected.id)}
                    disabled={tabs.closingIds.has(selected.id)}
                    data-testid="computer-browser-close"
                    onClick={() => {
                      setShowing(false);
                      void tabs.closeTab(selected);
                    }}
                  >
                    <X />
                    {isZh ? "关掉网页" : "Close page"}
                  </DetailBarButton>
                </>
              ) : null
            }
          >
            <DetailTitle value={selected ? browserLabel(selected) : isZh ? "网页" : "Page"} />
          </DetailBar>
        </DetailStep>
        {notice}
        {selected ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <AgentBrowserPane key={selected.id} browser={selected} visible />
          </div>
        ) : (
          <DetailMessage loading />
        )}
      </>
    );
  }

  return (
    <>
      <DetailBar>
        <DetailTitle value={isZh ? "浏览器" : "Browser"} />
      </DetailBar>
      {notice}
      <DetailRows testId="computer-browsers">
        <form onSubmit={tabs.submit} className="flex shrink-0 items-center gap-2 px-3 pt-1.5 pb-2">
          <Input
            value={tabs.address}
            onChange={(e) => {
              tabs.setAddress(e.target.value);
              tabs.setError(null);
            }}
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            placeholder={isZh ? "输入网址" : "Web address"}
            aria-label={isZh ? "网址" : "Web address"}
            className="min-w-0 flex-1"
            data-testid="computer-browser-url"
          />
          <Button
            type="submit"
            variant="outline"
            disabled={tabs.opening || !tabs.address.trim()}
            data-testid="computer-browser-open"
          >
            {tabs.opening ? (isZh ? "打开中…" : "Opening…") : isZh ? "打开" : "Open"}
          </Button>
        </form>
        {pages.length === 0 ? (
          <ListEmpty testId="computer-browsers-empty">
            {isZh
              ? "没有打开的网页。智能体打开的网页会实时出现在这里。"
              : "No pages are open. Pages agents open appear here, live."}
          </ListEmpty>
        ) : (
          pages.map((page) => (
            <ListRow
              key={page.id}
              testId={`computer-browser-${page.id}`}
              icon={browserIsPrivate(page) ? <Lock /> : <Globe />}
              title={browserLabel(page)}
              meta={[openerOf(page)?.name, page.url].filter(Boolean).join(" · ")}
              trailing={
                browserNeedsPerson(page) ? (
                  <Badge variant="danger" size="sm" className="shrink-0">
                    {isZh ? "等你操作" : "Needs you"}
                  </Badge>
                ) : undefined
              }
              onOpen={() => {
                setPickedId(page.id);
                setShowing(true);
              }}
            />
          ))
        )}
      </DetailRows>
    </>
  );
}

// ── State and usage ─────────────────────────────────────────────────────────

function Metric({
  label,
  value,
  detail,
  alert,
}: {
  label: string;
  value: string;
  detail?: string;
  /** What is wrong, in place of the detail. */
  alert?: string | null;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-2xl border border-border-outline bg-surface px-3.5 py-3">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="truncate text-lg font-semibold tabular-nums">{value}</span>
      {alert ? (
        <span className="text-xs text-danger">{alert}</span>
      ) : detail ? (
        <span className="text-xs text-muted-foreground tabular-nums">{detail}</span>
      ) : null}
    </div>
  );
}

export function ComputerStatus({
  machine,
  stats,
  isZh,
}: {
  machine: FilesMachineOption;
  stats: ResourceStats | null;
  isZh: boolean;
}) {
  const resources = machine.online && stats ? summarizeResources(stats) : null;
  const usage = useMachineModelUsage(true);
  const usageSnapshot = usage.byMachineId[machine.id];
  return (
    <>
      <DetailBar>
        <DetailTitle value={isZh ? "状态和用量" : "Status and usage"} />
      </DetailBar>
      <DetailBody className="gap-3">
        <div
          data-testid="computer-status"
          className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm"
        >
          <StatusDot tone={machine.online ? "online" : "offline"} size="xs" />
          <span className="font-medium">{connectionLabel(machine, isZh)}</span>
        </div>
        {resources ? (
          <div className="grid grid-cols-3 gap-2">
            <Metric label="CPU" value={`${resources.cpuPercent}%`} />
            <Metric
              label={isZh ? "内存" : "Memory"}
              value={`${resources.memoryPercent}%`}
              detail={formatUsed(resources.memoryUsed, resources.memoryTotal)}
              alert={resources.memoryPercent >= 90 ? (isZh ? "快用完了" : "Almost full") : null}
            />
            {resources.diskPercent !== null &&
            resources.diskTotal !== null &&
            resources.diskUsed !== null ? (
              <Metric
                label={isZh ? "磁盘" : "Disk"}
                value={`${resources.diskPercent}%`}
                detail={formatUsed(resources.diskUsed, resources.diskTotal)}
                alert={
                  resources.diskPercent >= 90
                    ? isZh
                      ? `只剩 ${formatBytes(resources.diskTotal - resources.diskUsed)}`
                      : `${formatBytes(resources.diskTotal - resources.diskUsed)} left`
                    : null
                }
              />
            ) : null}
          </div>
        ) : (
          <p data-testid="computer-no-stats" className="m-0 text-xs text-muted-foreground">
            {machine.online
              ? isZh
                ? "还没收到这台电脑的用量"
                : "This computer has not reported its usage yet"
              : isZh
                ? "连上后，在这里看它的用量"
                : "Its usage shows once it is back"}
          </p>
        )}
        {usageSnapshot ? (
          <MachineModelUsagePanel
            snapshots={[usageSnapshot]}
            loading={usage.loading}
            refreshing={usage.refreshing}
            error={usage.error}
            latestVersion={usage.latestVersion}
            hubSupportsRemoteUpgrade={usage.hubSupportsRemoteUpgrade}
            upgradingMachines={usage.upgradingMachines}
            cliUpgradeStates={usage.cliUpgradeStates}
            onRefresh={usage.refresh}
            onUpgradeMachine={usage.upgradeMachine}
            onUpgradeAgentCli={usage.upgradeAgentCli}
            locale={isZh ? "zh" : "en"}
          />
        ) : null}
      </DetailBody>
    </>
  );
}
