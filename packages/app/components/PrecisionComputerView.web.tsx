import React, { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Activity,
  FolderOpen,
  Globe,
  Laptop,
  Lock,
  MessageSquare,
  Plug,
  Plus,
  SquareTerminal,
  X,
} from "lucide-react";
import type { AgentBrowserInfo, LocalAgentTaskRecord } from "@offdesk/shared";
import {
  Badge,
  Button,
  IconButton,
  Input,
  MachineModelUsagePanel,
  NoticeBanner,
  SegmentedControl,
  SegmentedControlItem,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  StatusDot,
} from "@/components/odk-ui";
import { cn } from "@/lib/cn";
import {
  browserIsPrivate,
  browserLabel,
  browserNeedsPerson,
} from "@/lib/agentBrowserOverlay";
import { destroyTerminal, getDeviceId } from "@/lib/api";
import { useAgentBrowserTabs } from "@/lib/useAgentBrowserTabs";
import { AgentBrowserPane } from "./AgentBrowserPane.web";
import {
  formatBytes,
  groupComputerTerminals,
  machineBrowsers,
  saveComputerSection,
  summarizeResources,
  useComputerSections,
  useHubBotsCache,
  useHubSnapshotCache,
  type ComputerSection,
  type ComputerTerminalRow,
} from "@/lib/computerView";
import { useLiveMachineStats } from "@/lib/liveMetricsStore";
import type { FilesMachineOption } from "@/lib/precisionFilesHelpers";
import { useMachineModelUsage } from "@/lib/useMachineModelUsage";
import { PrecisionMcpServersView } from "./PrecisionMcpServersView.web";

export interface PrecisionComputerViewProps {
  machines: readonly FilesMachineOption[];
  initialMachineId?: string;
  threads: readonly LocalAgentTaskRecord[];
  hubConnected: boolean;
  isZh: boolean;
  /** Phone layout: the switcher and the sections take a row each. */
  phone?: boolean;
  /** The existing Files view, scoped to one machine (its own machine picker hidden). */
  renderFiles: (machineId: string) => ReactNode;
  onOpenThread: (threadId: string) => void;
}

const SECTION_META: Record<
  ComputerSection,
  { zh: string; en: string; icon: React.ComponentType<{ size?: number; strokeWidth?: number }> }
> = {
  files: { zh: "文件", en: "Files", icon: FolderOpen },
  terminals: { zh: "终端", en: "Terminals", icon: SquareTerminal },
  browser: { zh: "浏览器", en: "Browser", icon: Globe },
  mcp: { zh: "MCP", en: "MCP", icon: Plug },
  status: { zh: "状态", en: "Status", icon: Activity },
};

function formatAgo(ms: number | null | undefined, isZh: boolean): string | null {
  if (!ms) return null;
  const diff = Math.max(0, Date.now() - ms);
  const min = Math.floor(diff / 60_000);
  if (min < 1) return isZh ? "刚刚" : "now";
  if (min < 60) return isZh ? `${min} 分钟前` : `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return isZh ? `${h} 小时前` : `${h}h ago`;
  return isZh ? `${Math.floor(h / 24)} 天前` : `${Math.floor(h / 24)}d ago`;
}

/**
 * 电脑 (Computer): one machine's files, terminals, agent browser tabs and status.
 * The nav id stays "files"; the Files section is the old Files page unchanged.
 */
export function PrecisionComputerView({
  machines,
  initialMachineId,
  threads,
  hubConnected,
  isZh,
  phone = false,
  renderFiles,
  onOpenThread,
}: PrecisionComputerViewProps) {
  const [machineId, setMachineId] = useState<string>(
    () => initialMachineId ?? machines[0]?.id ?? "",
  );
  useEffect(() => {
    if (machines.length === 0) return;
    if (!machineId || !machines.some((m) => m.id === machineId)) {
      setMachineId(machines[0].id);
    }
  }, [machineId, machines]);
  const machine = machines.find((m) => m.id === machineId) ?? machines[0] ?? null;

  const savedSections = useComputerSections(hubConnected);
  const [localSection, setLocalSection] = useState<ComputerSection | null>(null);
  useEffect(() => setLocalSection(null), [machineId]);
  const section: ComputerSection = localSection ?? savedSections[machineId] ?? "files";
  const selectSection = (next: ComputerSection) => {
    setLocalSection(next);
    if (machineId) void saveComputerSection(machineId, next).catch(() => undefined);
  };

  const snapshot = useHubSnapshotCache();
  const bots = useHubBotsCache();
  const groups = useMemo(
    () =>
      groupComputerTerminals({
        machineId,
        terminals: snapshot?.terminals ?? [],
        bots,
        threads,
      }),
    [bots, machineId, snapshot?.terminals, threads],
  );
  const browsers = useMemo(
    () => machineBrowsers(snapshot?.agent_browsers, machineId),
    [machineId, snapshot?.agent_browsers],
  );

  const counts: Partial<Record<ComputerSection, number>> = {
    terminals: groups.total,
    browser: browsers.length,
  };

  const machineItems = useMemo(
    () => Object.fromEntries(machines.map((m) => [m.id, m.label])),
    [machines],
  );

  const header = (
    <div
      className={cn(
        "flex shrink-0 gap-2 border-b border-border-outline bg-background-secondary px-3 py-2",
        phone ? "flex-col items-stretch" : "flex-wrap items-center",
      )}
    >
      <Select
        value={machineId}
        items={machineItems}
        onValueChange={(val) => {
          if (typeof val === "string" && val) setMachineId(val);
        }}
      >
        <SelectTrigger
          size="sm"
          data-testid="computer-machine-select"
          aria-label={isZh ? "切换电脑" : "Switch computer"}
          className={cn("w-auto min-w-0 gap-1.5 bg-surface", phone ? "max-w-full" : "max-w-[220px]")}
        >
          <Laptop size={13} strokeWidth={1.85} className="shrink-0 text-foreground-muted" />
          <StatusDot tone={machine?.online ? "online" : "offline"} size="xs" />
          <span className="min-w-0 flex-1 truncate text-left">
            <SelectValue>{machine?.label ?? (isZh ? "选择电脑" : "Select computer")}</SelectValue>
          </span>
          {machine ? (
            <span className="shrink-0 text-foreground-muted">
              {machine.online
                ? machine.relayMode === "direct"
                  ? isZh
                    ? "直连"
                    : "Direct"
                  : isZh
                    ? "中转"
                    : "Relay"
                : isZh
                  ? "离线"
                  : "Offline"}
            </span>
          ) : null}
        </SelectTrigger>
        <SelectPopup>
          {machines.map((m) => (
            <SelectItem key={m.id} value={m.id}>
              <span className="inline-flex min-w-0 items-center gap-2">
                <StatusDot tone={m.online ? "online" : "offline"} size="xs" />
                <span className="truncate">{m.label}</span>
              </span>
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>

      <SegmentedControl size="sm" className={phone ? "w-full" : "shrink-0"}>
        {(Object.keys(SECTION_META) as ComputerSection[]).map((id) => {
          const meta = SECTION_META[id];
          const Icon = meta.icon;
          const count = counts[id];
          return (
            <SegmentedControlItem
              key={id}
              data-testid={`computer-section-${id}`}
              aria-pressed={section === id}
              aria-label={isZh ? meta.zh : meta.en}
              title={isZh ? meta.zh : meta.en}
              onClick={() => selectSection(id)}
              className={cn("relative gap-1 px-2 sm:gap-1.5 sm:px-2.5", phone && "flex-1")}
            >
              <Icon size={12} strokeWidth={1.8} />
              {/* Phone: five tabs fit only as icons, the open one with its name */}
              {!phone || section === id ? <span>{isZh ? meta.zh : meta.en}</span> : null}
              {count && (!phone || section === id) ? (
                <span className="font-mono text-[11px] text-foreground-muted">{count}</span>
              ) : null}
              {id === "terminals" && groups.waiting > 0 ? (
                <span
                  aria-label={isZh ? "有终端在等你回复" : "A terminal is waiting on you"}
                  className="absolute right-1 top-1 size-1.5 rounded-full bg-destructive"
                />
              ) : null}
            </SegmentedControlItem>
          );
        })}
      </SegmentedControl>
    </div>
  );

  let body: ReactNode;
  if (!machine) {
    body = (
      <EmptyState
        text={isZh ? "还没有连接任何电脑" : "No computer is connected yet"}
      />
    );
  } else if (section === "files") {
    body = <div className="flex min-h-0 flex-1 flex-col">{renderFiles(machine.id)}</div>;
  } else if (section === "terminals") {
    body = (
      <ComputerTerminals
        machineId={machine.id}
        groups={groups}
        isZh={isZh}
        onOpenThread={onOpenThread}
      />
    );
  } else if (section === "mcp") {
    body = (
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-4">
        <PrecisionMcpServersView isZh={isZh} machines={machines} machineId={machine.id} />
      </div>
    );
  } else if (section === "browser") {
    body = (
      <ComputerBrowsers
        machineId={machine.id}
        browsers={browsers}
        rowsByTerminal={[...groups.agents, ...groups.chats, ...groups.background]}
        isZh={isZh}
        onOpenThread={onOpenThread}
      />
    );
  } else {
    body = (
      <ComputerStatus
        machine={machine}
        snapshotStats={
          snapshot?.machine_stats?.find((s) => s.machine_id === machine.id)?.stats ?? null
        }
        isZh={isZh}
      />
    );
  }

  return (
    <section
      data-testid="precision-computer-view"
      className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-background-secondary text-foreground"
    >
      {header}
      {body}
    </section>
  );
}

function EmptyState({ text, hint }: { text: string; hint?: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-1 px-6 py-12 text-center">
      <div className="text-sm font-medium text-foreground-secondary">{text}</div>
      {hint ? <div className="max-w-xs text-xs text-foreground-muted">{hint}</div> : null}
    </div>
  );
}

function GroupLabel({ children }: { children: ReactNode }) {
  return (
    <div className="px-1 pb-1.5 pt-3 text-[11px] font-medium uppercase tracking-wide text-foreground-muted first:pt-0">
      {children}
    </div>
  );
}

function ComputerTerminals({
  machineId,
  groups,
  isZh,
  onOpenThread,
}: {
  machineId: string;
  groups: ReturnType<typeof groupComputerTerminals>;
  isZh: boolean;
  onOpenThread: (threadId: string) => void;
}) {
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [endingIds, setEndingIds] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!confirmingId) return;
    const timer = setTimeout(() => setConfirmingId(null), 5000);
    return () => clearTimeout(timer);
  }, [confirmingId]);

  const end = async (terminalId: string) => {
    setConfirmingId(null);
    setError(null);
    setEndingIds((prev) => new Set(prev).add(terminalId));
    try {
      await destroyTerminal(machineId, terminalId, getDeviceId() || undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setEndingIds((prev) => {
        const next = new Set(prev);
        next.delete(terminalId);
        return next;
      });
    }
  };

  if (groups.total === 0) {
    return (
      <EmptyState
        text={isZh ? "这台电脑上没有终端" : "No terminals on this computer"}
        hint={isZh ? "智能体、对话和后台进程开的终端都会出现在这里" : "Terminals opened by agents, chats and background jobs show up here"}
      />
    );
  }

  const renderRow = (row: ComputerTerminalRow) => {
    const ago = formatAgo(row.terminal.last_activity_ms, isZh);
    const confirming = confirmingId === row.terminal.id;
    return (
      <div
        key={row.terminal.id}
        data-testid={`computer-terminal-${row.terminal.id}`}
        className="flex flex-col gap-2 rounded-xl border border-border-outline bg-surface px-3 py-2.5 @md:flex-row @md:items-center"
      >
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-[13px] font-medium">{row.name}</span>
            {row.waiting ? (
              <Badge variant="danger" size="sm" className="shrink-0">
                {isZh ? "等你回复" : "Waiting on you"}
              </Badge>
            ) : null}
            {!row.terminal.reachable ? (
              <Badge variant="neutral" size="sm" className="shrink-0">
                {isZh ? "已断开" : "Unreachable"}
              </Badge>
            ) : null}
          </div>
          <div className="mt-0.5 flex min-w-0 items-center gap-2 text-[11.5px] text-foreground-muted">
            <span className="truncate font-mono">{row.cwd || "~"}</span>
            {ago ? <span className="shrink-0">{ago}</span> : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {row.threadId ? (
            <Button variant="outline" size="xs" onClick={() => onOpenThread(row.threadId!)}>
              {isZh ? "打开对话" : "Open chat"}
            </Button>
          ) : null}
          <Button
            variant={confirming ? "destructive" : "outline"}
            size="xs"
            disabled={endingIds.has(row.terminal.id)}
            data-testid={`computer-terminal-end-${row.terminal.id}`}
            onClick={() =>
              confirming ? void end(row.terminal.id) : setConfirmingId(row.terminal.id)
            }
          >
            {endingIds.has(row.terminal.id)
              ? isZh
                ? "结束中…"
                : "Ending…"
              : confirming
                ? isZh
                  ? "确认结束"
                  : "Confirm end"
                : isZh
                  ? "结束"
                  : "End"}
          </Button>
        </div>
      </div>
    );
  };

  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-4">
      <div className="mx-auto flex max-w-[860px] flex-col gap-2">
        {error ? (
          <NoticeBanner
            tone="danger"
            data-testid="computer-terminal-error-banner"
            title={isZh ? "结束终端失败" : "Couldn't end the terminal"}
            description={error}
          />
        ) : null}
        {groups.agents.length > 0 ? (
          <>
            <GroupLabel>{isZh ? `智能体 · ${groups.agents.length}` : `Agents · ${groups.agents.length}`}</GroupLabel>
            {groups.agents.map(renderRow)}
          </>
        ) : null}
        {groups.chats.length > 0 ? (
          <>
            <GroupLabel>{isZh ? `对话 · ${groups.chats.length}` : `Chats · ${groups.chats.length}`}</GroupLabel>
            {groups.chats.map(renderRow)}
          </>
        ) : null}
        {groups.background.length > 0 ? (
          <>
            <GroupLabel>{isZh ? `后台 · ${groups.background.length}` : `Background · ${groups.background.length}`}</GroupLabel>
            {groups.background.map(renderRow)}
          </>
        ) : null}
      </div>
    </div>
  );
}

function ComputerBrowsers({
  machineId,
  browsers,
  rowsByTerminal,
  isZh,
  onOpenThread,
}: {
  machineId: string;
  browsers: readonly AgentBrowserInfo[];
  rowsByTerminal: readonly ComputerTerminalRow[];
  isZh: boolean;
  onOpenThread: (threadId: string) => void;
}) {
  const [rememberedId, setRememberedId] = useState<string | null>(null);
  const deviceId = getDeviceId() || null;
  const openerById = useMemo(
    () => new Map(rowsByTerminal.map((row) => [row.terminal.id, row])),
    [rowsByTerminal],
  );
  const browserList = useMemo(() => [...browsers], [browsers]);
  const {
    selectedBrowserId,
    selected,
    showForm,
    setAdding,
    address,
    setAddress,
    opening,
    error,
    setError,
    closingIds,
    submit,
    closeTab,
  } = useAgentBrowserTabs({
    machineId,
    browsers: browserList,
    rememberedId,
    deviceId,
    onSelect: setRememberedId,
  });

  const selectedOpener = selected?.opener_terminal_id
    ? openerById.get(selected.opener_terminal_id)
    : undefined;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface">
      <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border-outline bg-background-secondary px-3 py-1.5">
        {browserList.map((browser) => {
          const active = browser.id === selectedBrowserId && !showForm;
          const opener = browser.opener_terminal_id
            ? openerById.get(browser.opener_terminal_id)
            : undefined;
          const needsYou = browserNeedsPerson(browser);
          const closing = closingIds.has(browser.id);
          return (
            <div
              key={browser.id}
              data-testid={`computer-browser-${browser.id}`}
              className={cn(
                "flex max-w-[260px] shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-xs transition-colors",
                active
                  ? "border-border-outline bg-surface text-foreground shadow-xs"
                  : "border-transparent bg-transparent text-foreground-muted hover:bg-surface/60 hover:text-foreground",
              )}
            >
              <Button
                variant="ghost"
                size="xs"
                onClick={() => {
                  setAdding(false);
                  setRememberedId(browser.id);
                }}
                className="h-5 min-w-0 flex-1 justify-start gap-1.5 px-1 text-xs font-medium"
              >
                {needsYou ? (
                  <StatusDot tone="err" size="xs" />
                ) : browserIsPrivate(browser) ? (
                  <Lock size={11} className="shrink-0 opacity-75" />
                ) : (
                  <Globe size={11} className="shrink-0 opacity-70" />
                )}
                <span className="truncate">{browserLabel(browser)}</span>
                {opener ? (
                  <span className="hidden shrink-0 text-[10.5px] text-foreground-muted sm:inline">
                    · {opener.name}
                  </span>
                ) : null}
              </Button>
              <IconButton
                variant="ghost"
                size="icon-xs"
                disabled={closing}
                aria-label={isZh ? "关闭标签页" : "Close tab"}
                onClick={(e) => {
                  e.stopPropagation();
                  void closeTab(browser);
                }}
                className="h-4 w-4 shrink-0 text-foreground-muted hover:text-foreground"
              >
                <X size={11} />
              </IconButton>
            </div>
          );
        })}

        <Button
          variant="ghost"
          size="xs"
          data-testid="computer-browser-new-tab"
          onClick={() => {
            setError(null);
            setAdding((v) => !v);
          }}
          className="shrink-0 gap-1"
        >
          <Plus size={12} />
          <span>{isZh ? "打开网页" : "Open URL"}</span>
        </Button>

        {selectedOpener?.threadId ? (
          <Button
            variant="outline"
            size="xs"
            onClick={() => onOpenThread(selectedOpener.threadId!)}
            className="ml-auto shrink-0 gap-1"
          >
            <MessageSquare size={12} />
            <span>
              {isZh ? `回到 ${selectedOpener.name}` : `Chat · ${selectedOpener.name}`}
            </span>
          </Button>
        ) : null}
      </div>

      {error ? (
        <div className="shrink-0 px-3 pt-2">
          <NoticeBanner
            tone="danger"
            data-testid="computer-browser-error-banner"
            title={isZh ? "操作失败" : "That didn't work"}
            description={error}
          />
        </div>
      ) : null}

      {showForm ? (
        <form
          onSubmit={submit}
          className="mx-auto flex w-full max-w-[520px] flex-1 flex-col items-center justify-center gap-4 p-6"
        >
          <div className="flex flex-col items-center gap-1 text-center">
            <Globe size={28} className="text-brand" />
            <div className="text-sm font-semibold">
              {browsers.length === 0
                ? isZh
                  ? "当前没有打开的浏览器标签"
                  : "No browser tabs open"
                : isZh
                  ? "打开新网页"
                  : "Open a new page"}
            </div>
            <div className="text-xs text-foreground-muted">
              {isZh
                ? "智能体用 offdesk browser 打开网页后会实时出现在这里，你也可以手动输入网址打开"
                : "Pages opened by an agent appear here live, or enter any URL below"}
            </div>
          </div>
          <div className="flex w-full items-center gap-2">
            <Input
              value={address}
              onChange={(e) => {
                setAddress(e.target.value);
                setError(null);
              }}
              placeholder="https://example.com"
              className="flex-1 font-mono text-xs"
              data-testid="computer-browser-url-input"
            />
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={opening}
              data-testid="computer-browser-url-submit"
            >
              {opening ? (isZh ? "打开中…" : "Opening…") : isZh ? "打开" : "Open"}
            </Button>
            {browsers.length > 0 ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setAdding(false)}
              >
                {isZh ? "取消" : "Cancel"}
              </Button>
            ) : null}
          </div>
        </form>
      ) : selected ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <AgentBrowserPane key={selected.id} browser={selected} visible />
        </div>
      ) : null}
    </div>
  );
}

function MetricTile({
  label,
  value,
  detail,
  alert,
}: {
  label: string;
  value: string;
  detail?: string;
  alert?: string | null;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-xl border border-border-outline bg-surface px-3.5 py-3">
      <span className="text-[11.5px] text-foreground-muted">{label}</span>
      <span className="truncate text-lg font-semibold tabular-nums">{value}</span>
      {detail ? <span className="truncate text-[11.5px] text-foreground-muted">{detail}</span> : null}
      {alert ? <span className="text-[11.5px] font-medium text-destructive">{alert}</span> : null}
    </div>
  );
}

function ComputerStatus({
  machine,
  snapshotStats,
  isZh,
}: {
  machine: FilesMachineOption;
  snapshotStats: Parameters<typeof summarizeResources>[0] | null;
  isZh: boolean;
}) {
  const liveStats = useLiveMachineStats();
  const stats = liveStats[machine.id] ?? snapshotStats;
  const resources = stats ? summarizeResources(stats) : null;
  const usage = useMachineModelUsage(true);
  const usageSnapshot = usage.byMachineId[machine.id];

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-4">
      <div className="mx-auto flex max-w-[860px] flex-col gap-3">
        {resources ? (
          <div className="grid grid-cols-3 gap-2">
            <MetricTile label="CPU" value={`${resources.cpuPercent}%`} />
            <MetricTile
              label={isZh ? "内存" : "Memory"}
              value={`${resources.memoryPercent}%`}
              detail={`${formatBytes(resources.memoryUsed)} / ${formatBytes(resources.memoryTotal)}`}
              alert={resources.memoryPercent >= 90 ? (isZh ? "内存快用完了" : "Memory almost full") : null}
            />
            {resources.diskPercent !== null && resources.diskTotal !== null && resources.diskUsed !== null ? (
              <MetricTile
                label={isZh ? "磁盘" : "Disk"}
                value={`${resources.diskPercent}%`}
                detail={`${formatBytes(resources.diskUsed)} / ${formatBytes(resources.diskTotal)}`}
                alert={resources.diskPercent >= 80 ? (isZh ? "剩余不到 20%" : "Under 20% free") : null}
              />
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-border-outline bg-surface px-3.5 py-2.5 text-xs">
          <span className="text-foreground-muted">{isZh ? "连接" : "Connection"}</span>
          <span className="inline-flex items-center gap-1.5 font-medium">
            <StatusDot tone={machine.online ? "online" : "offline"} size="xs" />
            {machine.online
              ? machine.relayMode === "direct"
                ? isZh
                  ? "直连"
                  : "Direct"
                : isZh
                  ? "加密中转"
                  : "Encrypted relay"
              : isZh
                ? "离线"
                : "Offline"}
          </span>
          {machine.host ? <span className="font-mono text-foreground-muted">{machine.host}</span> : null}
        </div>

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
      </div>
    </div>
  );
}
