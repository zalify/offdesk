import React, { useMemo, useState } from "react";
import { isImeComposingEvent } from "@/lib/imeGuard";
import {
  ArrowUpRight,
  Check,
  CheckSquare,
  Crown,
  FileText,
  Folder,
  MessageSquare,
  Pencil,
  Plus,
  Send,
  Shapes,
  Sparkles,
  Trash2,
  User,
  X,
} from "lucide-react";
import type { CloudTaskItem, LocalAgentTaskRecord } from "@offdesk/shared";
import type { DraftInfo } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import type { UnifiedSpace } from "@/lib/unifiedSpaces";
import {
  Badge,
  Button,
  CardFrame,
  CardPanel,
  IconButton,
  Input,
  StatusDot,
  Tabs,
  TabsList,
  TabsTab,
  UnstyledAction,
  type StatusDotTone,
} from "@/components/odk-ui";
import { cleanConversationTitle } from "./PrecisionAgentIcon.web";
import {
  AgentAvatarBadge,
  PrecisionAgentArchiveDialog,
  PrecisionAgentEditDialog,
  type BotRuntimeEngine,
} from "./PrecisionAgentDialogs.web";
import { PrecisionAgentDossierPanel } from "./PrecisionAgentDossierPanel.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

export type AgentWorkspaceTab = "sessions" | "tasks" | "dossier" | "artifacts";

export interface PrecisionAgentWorkspaceProps {
  agent: PrecisionAgentMember;
  /** Optional full agents list (used to show existing Space Manager when toggling Manager). */
  agents?: readonly PrecisionAgentMember[];
  /** All threads in the workspace (filtered internally to this Agent's 1:N sessions). */
  threads: readonly LocalAgentTaskRecord[];
  /** Optional tasks list so users can dispatch a task directly into a new Agent session. */
  tasks?: readonly CloudTaskItem[];
  /** Optional Hub drafts/artifacts produced across this Agent's sessions. */
  drafts?: readonly DraftInfo[];
  /** Optional unified Spaces list for displaying & editing the Agent's Space. */
  spaces?: readonly UnifiedSpace[];
  /** Optional controlled initial sub-tab. */
  initialTab?: AgentWorkspaceTab;
  /** Open one of this Agent's conversations. */
  onOpenThread: (record: LocalAgentTaskRecord) => void;
  /** Rename one of this Agent's conversations inline from the Chats tab. */
  onRenameThread?: (record: LocalAgentTaskRecord, nextTitle: string) => void;
  /** Spawn a brand-new independent conversation under this Agent. */
  onStartNewSession: (
    agent: PrecisionAgentMember,
    options?: { initialPrompt?: string; title?: string; taskRef?: string },
  ) => Promise<void> | void;
  /** Dispatch a task to this Agent (spawns a dedicated task session). */
  onAssignTask?: (task: CloudTaskItem, agent: PrecisionAgentMember) => void;
  /** Called when the Agent's name/role/keepAwake/isManager is edited. */
  onAgentUpdated?: (
    agentId: string,
    patch: {
      name: string;
      role: string;
      keepAwake?: boolean;
      isManager?: boolean;
    },
  ) => Promise<void> | void;
  /** Called when the Agent is moved to another Space from the Edit dialog. */
  onMoveAgentToSpace?: (
    agentId: string,
    spaceId: string | null,
  ) => Promise<void>;
  /** Called when the user switches this Agent's runtime engine (claude / codex / antigravity). */
  onSwitchAgentRuntime?: (
    agentId: string,
    options: {
      agent: BotRuntimeEngine;
      carryContext: boolean;
      force?: boolean;
    },
  ) => Promise<void>;
  /** Called when the user confirms archiving/removing this Agent. */
  onArchiveAgent?: (agent: PrecisionAgentMember) => Promise<void> | void;
  /** Optional callback to open an artifact/draft in Docs & Canvas. */
  onOpenArtifact?: (draft: DraftInfo) => void;
  /** Optional machine display label. */
  machineName?: string;
}

function formatEngineLabel(engine?: string | null): string {
  const raw = (engine ?? "").toLowerCase();
  if (raw.includes("codex")) return "Codex";
  if (raw.includes("antigravity") || raw === "agy") return "Antigravity";
  if (raw.includes("claude")) return "Claude Code";
  return engine?.trim() || "Claude Code";
}

function statusToneForThread(
  status: LocalAgentTaskRecord["status"],
): StatusDotTone {
  switch (status) {
    case "in-progress":
      return "run";
    case "in-review":
      return "wa";
    case "done":
      return "ok";
    default:
      return "idle";
  }
}

function shortenCwd(cwd?: string | null): string {
  if (!cwd) return "~";
  const parts = cwd.split("/").filter(Boolean);
  if (parts.length <= 2) return cwd;
  return `…/${parts.slice(-2).join("/")}`;
}

export function PrecisionAgentWorkspace({
  agent,
  agents = [],
  threads,
  tasks = [],
  drafts = [],
  spaces = [],
  initialTab = "sessions",
  onOpenThread,
  onRenameThread,
  onStartNewSession,
  onAssignTask,
  onAgentUpdated,
  onMoveAgentToSpace,
  onSwitchAgentRuntime,
  onArchiveAgent,
  onOpenArtifact,
  machineName,
}: PrecisionAgentWorkspaceProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [activeTab, setActiveTab] = useState<AgentWorkspaceTab>(initialTab);
  const [quickPrompt, setQuickPrompt] = useState("");
  const [renamingThreadId, setRenamingThreadId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  const startRenamingThread = (rec: LocalAgentTaskRecord) => {
    if (!onRenameThread) return;
    setRenamingThreadId(rec.id);
    setRenameDraft(cleanConversationTitle(rec.title) || rec.ref);
  };

  const cancelThreadRename = () => {
    setRenamingThreadId(null);
    setRenameDraft("");
  };

  const commitThreadRename = (rec: LocalAgentTaskRecord) => {
    const next = renameDraft.trim();
    const current = cleanConversationTitle(rec.title) || rec.ref;
    setRenamingThreadId(null);
    if (onRenameThread && next && next !== current) {
      onRenameThread(rec, next);
    }
  };
  const [launching, setLaunching] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);

  const sessionIdSet = useMemo(() => {
    const set = new Set<string>();
    if (agent.terminalId) set.add(agent.terminalId);
    for (const id of agent.sessionIds ?? []) {
      if (id) set.add(id);
    }
    return set;
  }, [agent.sessionIds, agent.terminalId]);

  const resolveLiveStatus = (
    rec: LocalAgentTaskRecord,
  ): "working" | "waiting" | "idle" => {
    const live = agent.sessionStatuses?.[rec.id];
    if (live) return live;
    if (rec.id === agent.terminalId && agent.sleepState === "waking") {
      return "working";
    }
    if (rec.status === "in-review") return "waiting";
    return "idle";
  };

  const agentThreads = useMemo(() => {
    const rank = (s: "working" | "waiting" | "idle") =>
      s === "waiting" ? 2 : s === "working" ? 1 : 0;
    return threads
      .filter((t) => sessionIdSet.has(t.id))
      .sort((a, b) => {
        const ra = rank(resolveLiveStatus(a));
        const rb = rank(resolveLiveStatus(b));
        if (ra !== rb) return rb - ra;
        return b.updatedAt - a.updatedAt;
      });
  }, [agent.sessionStatuses, sessionIdSet, threads]);

  const activeThreads = useMemo(
    () =>
      agentThreads.filter((t) => {
        const s = resolveLiveStatus(t);
        return s === "working" || s === "waiting";
      }),
    [agent.sessionStatuses, agentThreads],
  );
  const historyThreads = useMemo(
    () => agentThreads.filter((t) => resolveLiveStatus(t) === "idle"),
    [agent.sessionStatuses, agentThreads],
  );

  const agentDrafts = useMemo(() => {
    return drafts.filter(
      (d) => d.source_terminal_id && sessionIdSet.has(d.source_terminal_id),
    );
  }, [drafts, sessionIdSet]);

  const openTasks = useMemo(
    () => tasks.filter((t) => t.status !== "done"),
    [tasks],
  );

  const threadsByTaskRef = useMemo(() => {
    const map = new Map<string, LocalAgentTaskRecord[]>();
    const refs = agent.sessionTaskRefs ?? {};
    for (const rec of agentThreads) {
      const linkedRef = refs[rec.id];
      if (!linkedRef) continue;
      const list = map.get(linkedRef) ?? [];
      list.push(rec);
      map.set(linkedRef, list);
    }
    return map;
  }, [agent.sessionTaskRefs, agentThreads]);

  const handleQuickLaunch = async () => {
    if (launching) return;
    const trimmed = quickPrompt.trim();
    setLaunching(true);
    try {
      await onStartNewSession(agent, {
        initialPrompt: trimmed || undefined,
        title: trimmed ? trimmed.slice(0, 48) : undefined,
      });
      setQuickPrompt("");
    } finally {
      setLaunching(false);
    }
  };

  const engineLabel = formatEngineLabel(agent.engine);
  const agentSpace = useMemo(
    () =>
      agent.spaceId
        ? spaces.find(
            (s) =>
              s.id === agent.spaceId ||
              s.localSpaceId === agent.spaceId ||
              s.cloudListId === agent.spaceId,
          ) ?? null
        : null,
    [agent.spaceId, spaces],
  );
  const latestThread = agentThreads[0] ?? null;

  return (
    <div
      className="@container flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background-secondary"
      data-testid="precision-agent-workspace"
    >
      {/* Unified h-12 top bar (aligns flush with Master column's h-12 Space strip) */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 bg-background-secondary px-3.5 @[600px]:px-5">
        <div className="flex min-w-0 items-center gap-2">
          <AgentAvatarBadge agent={agent} size="sm" />
          <h1 className="truncate text-[14px] font-semibold tracking-tight text-foreground">
            {agent.name}
          </h1>
          {agent.isManager ? (
            <UnstyledAction
              onClick={() => setEditOpen(true)}
              title={
                isZh
                  ? "空间管理者（点击编辑）"
                  : "Space Manager (click to edit)"
              }
              className="shrink-0 rounded-full transition-opacity hover:opacity-80"
              data-testid="agent-workspace-manager-badge"
            >
              <Badge variant="warning" size="sm">
                <Crown size={10} className="mr-0.5" />
                Manager
              </Badge>
            </UnstyledAction>
          ) : null}
          {agent.handle ? (
            <span className="hidden truncate font-mono text-[11.5px] text-foreground-muted @[500px]:inline">
              @{agent.handle}
            </span>
          ) : null}
          <UnstyledAction
            onClick={() => setEditOpen(true)}
            title={isZh ? "点击切换运行引擎或编辑资料" : "Switch runtime or edit agent"}
            className="hidden shrink-0 rounded-full transition-opacity hover:opacity-80 @[420px]:inline-flex"
            data-testid="agent-workspace-engine-badge"
          >
            <Badge variant="outline" size="sm">
              <StatusDot
                tone={
                  agent.status === "working"
                    ? "run"
                    : agent.status === "waiting"
                      ? "wa"
                      : agent.status === "offline"
                        ? "offline"
                        : agent.sleepState === "hibernated" ||
                            agent.sleepState === "hibernating"
                          ? "idle"
                          : "ok"
                }
                className="mr-1"
              />
              {engineLabel}
            </Badge>
          </UnstyledAction>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {latestThread ? (
            <Button
              variant="outline"
              size="xs"
              onClick={() => onOpenThread(latestThread)}
              data-testid="agent-workspace-open-latest"
              className="hidden gap-1 @[460px]:inline-flex"
            >
              <MessageSquare size={12} strokeWidth={1.9} />
              <span>{isZh ? "进入对话" : "Chat"}</span>
            </Button>
          ) : null}
          <IconButton
            variant="ghost"
            size="icon-xs"
            onClick={() => setEditOpen(true)}
            aria-label={isZh ? "编辑智能体资料" : "Edit agent"}
            title={isZh ? "编辑智能体资料" : "Edit agent"}
            data-testid="agent-workspace-edit-btn"
          >
            <Pencil size={13} strokeWidth={1.85} />
          </IconButton>
          {onArchiveAgent ? (
            <IconButton
              variant="ghost"
              size="icon-xs"
              onClick={() => setArchiveOpen(true)}
              aria-label={isZh ? "移除智能体" : "Archive agent"}
              title={isZh ? "移除智能体" : "Archive agent"}
              data-testid="agent-workspace-archive-btn"
              className="text-foreground-muted hover:text-danger"
            >
              <Trash2 size={13} strokeWidth={1.85} />
            </IconButton>
          ) : null}
          <Button
            variant="primary"
            size="xs"
            disabled={launching}
            onClick={() => void handleQuickLaunch()}
            data-testid="agent-workspace-new-session"
            className="ml-0.5 gap-1"
          >
            <Plus size={13} strokeWidth={2.2} />
            <span>
              {launching
                ? isZh
                  ? "启动中…"
                  : "Starting…"
                : isZh
                  ? "新对话"
                  : "New"}
            </span>
          </Button>
        </div>
      </header>

      {/* Raised white surface body (matches Tasks detail & Stage cards) */}
      <div className="-mx-px -mb-px flex min-h-0 flex-1 flex-col overflow-hidden rounded-t-xl border-t border-border-outline bg-surface">
        {/* Compact role / metadata + single-row scrollable sub-tabs */}
        <div className="shrink-0 border-b border-border-outline/70 px-3.5 pt-2.5 pb-2 @[600px]:px-5">
          {agent.role?.trim() || agentSpace || agent.cwd || machineName ? (
            <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
              <p className="min-w-0 flex-1 truncate text-[12px] text-foreground-secondary">
                {agent.role?.trim() ||
                  (isZh
                    ? "独立人设、长期记忆与工具权限，支持多对话并行"
                    : "Independent SOUL, memory & tools across parallel chats")}
              </p>
              <div className="flex shrink-0 items-center gap-1.5">
                {agentSpace ? (
                  <UnstyledAction
                    onClick={() => setEditOpen(true)}
                    className="inline-flex items-center gap-1 rounded-md border border-border-outline bg-background-secondary/70 px-1.5 py-0.5 text-[11px] font-medium text-foreground-secondary hover:text-foreground"
                  >
                    <span
                      className="size-1.5 rounded-full"
                      style={{ backgroundColor: agentSpace.color || "#2563eb" }}
                    />
                    <span className="max-w-[90px] truncate">
                      {agentSpace.name}
                    </span>
                  </UnstyledAction>
                ) : null}
                {agent.cwd ? (
                  <span className="hidden items-center gap-1 rounded-md border border-border-outline/70 bg-background-secondary/50 px-1.5 py-0.5 font-mono text-[10.5px] text-foreground-muted @[520px]:inline-flex">
                    <Folder size={10} className="opacity-70" />
                    <span className="max-w-[140px] truncate">
                      {shortenCwd(agent.cwd)}
                    </span>
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="overflow-x-auto overflow-y-hidden">
            <Tabs
              value={activeTab}
              onValueChange={(v) => setActiveTab(v as AgentWorkspaceTab)}
            >
              <TabsList size="sm" className="w-max">
                <TabsTab
                  value="sessions"
                  data-testid="agent-ws-tab-sessions"
                  className="shrink-0 gap-1.5 whitespace-nowrap px-2.5 text-xs"
                >
                  <MessageSquare size={12.5} className="opacity-75" />
                  <span>{isZh ? "对话" : "Chats"}</span>
                  <span className="rounded-full bg-foreground/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-foreground-muted">
                    {agentThreads.length}
                  </span>
                </TabsTab>
                <TabsTab
                  value="tasks"
                  data-testid="agent-ws-tab-tasks"
                  className="shrink-0 gap-1.5 whitespace-nowrap px-2.5 text-xs"
                >
                  <CheckSquare size={12.5} className="opacity-75" />
                  <span>{isZh ? "任务" : "Tasks"}</span>
                  <span className="rounded-full bg-foreground/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-foreground-muted">
                    {openTasks.length}
                  </span>
                </TabsTab>
                <TabsTab
                  value="dossier"
                  data-testid="agent-ws-tab-dossier"
                  className="shrink-0 gap-1.5 whitespace-nowrap px-2.5 text-xs"
                >
                  <User size={12.5} className="opacity-75" />
                  <span>{isZh ? "档案" : "Profile"}</span>
                </TabsTab>
                <TabsTab
                  value="artifacts"
                  data-testid="agent-ws-tab-artifacts"
                  className="shrink-0 gap-1.5 whitespace-nowrap px-2.5 text-xs"
                >
                  <Shapes size={12.5} className="opacity-75" />
                  <span>{isZh ? "产出" : "Artifacts"}</span>
                  <span className="rounded-full bg-foreground/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-foreground-muted">
                    {agentDrafts.length}
                  </span>
                </TabsTab>
              </TabsList>
            </Tabs>
          </div>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto bg-background-secondary/35">
          {activeTab === "sessions" ? (
            <div className="mx-auto flex w-full max-w-[820px] flex-col gap-4 px-3.5 py-3.5 @[600px]:gap-5 @[600px]:px-5 @[600px]:py-4">
              {/* Quick-launch bar — compact so it never overflows on phone or foldable */}
              <div className="flex items-center gap-1.5">
                <div className="min-w-0 flex-1">
                  <Input
                    size="sm"
                    value={quickPrompt}
                    onChange={(e) => setQuickPrompt(e.target.value)}
                    onKeyDown={(e) => {
                      if (isImeComposingEvent(e)) return;
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void handleQuickLaunch();
                      }
                    }}
                    placeholder={
                      isZh
                        ? `给 ${agent.name} 交代新事，回车新开对话…`
                        : `Assign ${agent.name} a new parallel session…`
                    }
                    data-testid="agent-workspace-quick-input"
                  />
                </div>
                <Button
                  variant="default"
                  size="sm"
                  disabled={launching}
                  onClick={() => void handleQuickLaunch()}
                  className="h-8 shrink-0 gap-1 px-3"
                >
                  <Send size={12} />
                  <span>{isZh ? "派活" : "Start"}</span>
                </Button>
              </div>

            {/* Active / Running sessions */}
            {activeThreads.length > 0 ? (
              <section className="flex flex-col gap-2">
                <div className="flex items-center justify-between px-1 text-[12px] font-medium text-foreground-muted">
                  <span>
                    {isZh
                      ? `进行中 (${activeThreads.length})`
                      : `Active (${activeThreads.length})`}
                  </span>
                </div>
                <CardFrame>
                  <div className="flex flex-col gap-1">
                    {activeThreads.map((rec) => {
                      const taskRef = agent.sessionTaskRefs?.[rec.id];
                      const liveStatus = resolveLiveStatus(rec);
                      const isWaiting = liveStatus === "waiting";
                      const isWakingPrimary =
                        rec.id === agent.terminalId &&
                        agent.sleepState === "waking";
                      const isRenaming = renamingThreadId === rec.id;
                      return (
                        <CardPanel
                          key={rec.id}
                          className="flex flex-row items-center justify-between gap-2 px-4 py-3 transition-colors hover:bg-surface-hover/50"
                          data-testid={`agent-session-card-${rec.id}`}
                        >
                          {isRenaming ? (
                            <div className="flex min-w-0 flex-1 items-center gap-2">
                              <StatusDot tone={isWaiting ? "wa" : "online"} />
                              <Input
                                size="sm"
                                value={renameDraft}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (isImeComposingEvent(e)) return;
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    commitThreadRename(rec);
                                  } else if (e.key === "Escape") {
                                    e.preventDefault();
                                    cancelThreadRename();
                                  }
                                }}
                                autoFocus
                                className="min-w-0 flex-1"
                                placeholder={isZh ? "输入会话名称…" : "Chat title…"}
                                data-testid={`agent-session-rename-input-${rec.id}`}
                              />
                              <IconButton
                                variant="ghost"
                                size="icon-xs"
                                onClick={() => commitThreadRename(rec)}
                                title={isZh ? "保存名称" : "Save title"}
                                aria-label={isZh ? "保存名称" : "Save title"}
                                data-testid={`agent-session-rename-save-${rec.id}`}
                              >
                                <Check size={13} />
                              </IconButton>
                              <IconButton
                                variant="ghost"
                                size="icon-xs"
                                onClick={cancelThreadRename}
                                title={isZh ? "取消" : "Cancel"}
                                aria-label={isZh ? "取消" : "Cancel"}
                              >
                                <X size={13} />
                              </IconButton>
                            </div>
                          ) : (
                            <>
                              <UnstyledAction
                                onClick={() => onOpenThread(rec)}
                                className="block min-w-0 flex-1 text-left"
                              >
                                <div className="flex min-w-0 items-center gap-2">
                                  <StatusDot
                                    tone={isWaiting ? "wa" : "online"}
                                  />
                                  <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold text-foreground">
                                    {cleanConversationTitle(rec.title) || rec.ref}
                                  </span>
                                  {isWakingPrimary ? (
                                    <Badge
                                      variant="info"
                                      size="sm"
                                      data-testid={`agent-session-waking-${rec.id}`}
                                    >
                                      {isZh ? "唤醒中" : "Waking"}
                                    </Badge>
                                  ) : null}
                                  {isWaiting ? (
                                    <Badge variant="warning" size="sm">
                                      {isZh ? "等待决策" : "Needs decision"}
                                    </Badge>
                                  ) : null}
                                </div>
                                <div className="mt-1 flex items-center gap-1.5 font-mono text-[11px] text-foreground-muted">
                                  {taskRef ? (
                                    <>
                                      <span className="shrink-0 font-medium text-foreground-secondary">
                                        {taskRef}
                                      </span>
                                      <span aria-hidden="true" className="opacity-50">
                                        ·
                                      </span>
                                    </>
                                  ) : null}
                                  <span className="truncate">
                                    {shortenCwd(rec.cwd)}
                                  </span>
                                </div>
                              </UnstyledAction>
                              <div className="flex shrink-0 items-center gap-1">
                                {onRenameThread ? (
                                  <IconButton
                                    variant="ghost"
                                    size="icon-xs"
                                    onClick={() => startRenamingThread(rec)}
                                    title={isZh ? "重命名会话" : "Rename chat"}
                                    aria-label={isZh ? "重命名会话" : "Rename chat"}
                                    data-testid={`agent-session-rename-${rec.id}`}
                                  >
                                    <Pencil size={13} />
                                  </IconButton>
                                ) : null}
                                <IconButton
                                  variant="ghost"
                                  size="icon-xs"
                                  onClick={() => onOpenThread(rec)}
                                  title={isZh ? "打开会话" : "Open chat"}
                                  aria-label={isZh ? "打开会话" : "Open chat"}
                                >
                                  <ArrowUpRight
                                    size={15}
                                    className="text-foreground-muted"
                                  />
                                </IconButton>
                              </div>
                            </>
                          )}
                        </CardPanel>
                      );
                    })}
                  </div>
                </CardFrame>
              </section>
            ) : null}

            {/* History / Idle sessions */}
            {historyThreads.length > 0 || activeThreads.length === 0 ? (
              <section className="flex flex-col gap-2">
                <div className="flex items-center justify-between px-1 text-[12px] font-medium text-foreground-muted">
                  <span>
                    {isZh
                      ? `空闲 / 历史会话 (${historyThreads.length})`
                      : `Idle / History (${historyThreads.length})`}
                  </span>
                </div>
                {historyThreads.length === 0 ? (
                  <CardFrame>
                    <CardPanel className="flex flex-col items-center justify-center gap-2 py-10 text-center">
                      <Sparkles size={20} className="text-foreground-muted" />
                      <p className="text-[13px] font-medium text-foreground">
                        {isZh
                          ? `${agent.name} 还没有活跃对话`
                          : `No conversations for ${agent.name} yet`}
                      </p>
                      <p className="text-[12px] text-foreground-muted">
                        {isZh
                          ? "在上方输入任务，或点击「给 TA 开新对话」开启第一条独立工作会话"
                          : "Type above or click New conversation to start a dedicated session"}
                      </p>
                    </CardPanel>
                  </CardFrame>
                ) : (
                  <CardFrame>
                    <div className="flex flex-col gap-1">
                      {historyThreads.map((rec) => {
                        const taskRef = agent.sessionTaskRefs?.[rec.id];
                        const isSleepingPrimary =
                          rec.id === agent.terminalId &&
                          agent.machineOnline !== false &&
                          (agent.sleepState === "hibernated" ||
                            agent.sleepState === "hibernating");
                        const isRenaming = renamingThreadId === rec.id;
                        return (
                          <CardPanel
                            key={rec.id}
                            className="flex flex-row items-center justify-between gap-2 px-4 py-3 transition-colors hover:bg-surface-hover/50"
                            data-testid={`agent-session-card-${rec.id}`}
                          >
                            {isRenaming ? (
                              <div className="flex min-w-0 flex-1 items-center gap-2">
                                <StatusDot tone="idle" />
                                <Input
                                  size="sm"
                                  value={renameDraft}
                                  onChange={(e) => setRenameDraft(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (isImeComposingEvent(e)) return;
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      commitThreadRename(rec);
                                    } else if (e.key === "Escape") {
                                      e.preventDefault();
                                      cancelThreadRename();
                                    }
                                  }}
                                  autoFocus
                                  className="min-w-0 flex-1"
                                  placeholder={isZh ? "输入会话名称…" : "Chat title…"}
                                  data-testid={`agent-session-rename-input-${rec.id}`}
                                />
                                <IconButton
                                  variant="ghost"
                                  size="icon-xs"
                                  onClick={() => commitThreadRename(rec)}
                                  title={isZh ? "保存名称" : "Save title"}
                                  aria-label={isZh ? "保存名称" : "Save title"}
                                  data-testid={`agent-session-rename-save-${rec.id}`}
                                >
                                  <Check size={13} />
                                </IconButton>
                                <IconButton
                                  variant="ghost"
                                  size="icon-xs"
                                  onClick={cancelThreadRename}
                                  title={isZh ? "取消" : "Cancel"}
                                  aria-label={isZh ? "取消" : "Cancel"}
                                >
                                  <X size={13} />
                                </IconButton>
                              </div>
                            ) : (
                              <>
                                <UnstyledAction
                                  onClick={() => onOpenThread(rec)}
                                  className="block min-w-0 flex-1 text-left"
                                >
                                  <div className="flex min-w-0 items-center gap-2">
                                    <StatusDot tone="idle" />
                                    <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-foreground">
                                      {cleanConversationTitle(rec.title) || rec.ref}
                                    </span>
                                    {isSleepingPrimary ? (
                                      <Badge
                                        variant="secondary"
                                        size="sm"
                                        data-testid={`agent-session-sleeping-${rec.id}`}
                                      >
                                        {isZh ? "休眠" : "Sleeping"}
                                      </Badge>
                                    ) : null}
                                    {taskRef ? (
                                      <Badge variant="outline" size="sm">
                                        {taskRef}
                                      </Badge>
                                    ) : null}
                                  </div>
                                  <div className="mt-1 flex items-center gap-1.5 font-mono text-[11px] text-foreground-muted">
                                    <span>{rec.ref}</span>
                                    <span aria-hidden="true" className="opacity-50">
                                      ·
                                    </span>
                                    <span className="truncate">
                                      {shortenCwd(rec.cwd)}
                                    </span>
                                  </div>
                                </UnstyledAction>
                                <div className="flex shrink-0 items-center gap-1">
                                  {onRenameThread ? (
                                    <IconButton
                                      variant="ghost"
                                      size="icon-xs"
                                      onClick={() => startRenamingThread(rec)}
                                      title={isZh ? "重命名会话" : "Rename chat"}
                                      aria-label={isZh ? "重命名会话" : "Rename chat"}
                                      data-testid={`agent-session-rename-${rec.id}`}
                                    >
                                      <Pencil size={13} />
                                    </IconButton>
                                  ) : null}
                                  <IconButton
                                    variant="ghost"
                                    size="icon-xs"
                                    onClick={() => onOpenThread(rec)}
                                    title={isZh ? "打开会话" : "Open chat"}
                                    aria-label={isZh ? "打开会话" : "Open chat"}
                                  >
                                    <ArrowUpRight
                                      size={15}
                                      className="text-foreground-muted"
                                    />
                                  </IconButton>
                                </div>
                              </>
                            )}
                          </CardPanel>
                        );
                      })}
                    </div>
                  </CardFrame>
                )}
              </section>
            ) : null}
          </div>
        ) : null}

        {activeTab === "tasks" ? (
          <div className="mx-auto flex w-full max-w-[820px] flex-col gap-2.5 px-3.5 py-3.5 @[600px]:px-5 @[600px]:py-4">
            <div className="px-1 text-[12px] font-medium text-foreground-muted">
              {isZh
                ? `可指派给 ${agent.name} 执行的任务 (${openTasks.length})`
                : `Tasks to assign to ${agent.name} (${openTasks.length})`}
            </div>
            {openTasks.length === 0 ? (
              <CardFrame>
                <CardPanel className="py-10 text-center text-[12.5px] text-foreground-muted">
                  {isZh ? "当前没有待办任务" : "No open tasks"}
                </CardPanel>
              </CardFrame>
            ) : (
              <CardFrame>
                <div className="flex flex-col gap-1">
                  {openTasks.map((task) => {
                    const linkedThreads = threadsByTaskRef.get(task.ref) ?? [];
                    return (
                      <CardPanel
                        key={task.id}
                        className="flex flex-col gap-2.5 px-4 py-3.5"
                      >
                        <div className="flex flex-row items-center justify-between gap-4">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge
                                variant="outline"
                                size="sm"
                                className="font-mono"
                              >
                                {task.ref}
                              </Badge>
                              <span className="truncate text-[13px] font-medium text-foreground">
                                {task.title}
                              </span>
                              {linkedThreads.length > 0 ? (
                                <Badge variant="info" size="sm">
                                  <MessageSquare size={10} className="mr-1" />
                                  {isZh
                                    ? `${linkedThreads.length} 个对话`
                                    : `${linkedThreads.length} ${linkedThreads.length === 1 ? "chat" : "chats"}`}
                                </Badge>
                              ) : null}
                            </div>
                          </div>
                          {onAssignTask ? (
                            <Button
                              variant={linkedThreads.length > 0 ? "outline" : "default"}
                              size="xs"
                              onClick={() => onAssignTask(task, agent)}
                              className="shrink-0"
                            >
                              <Sparkles size={12} />
                              <span>
                                {linkedThreads.length > 0
                                  ? isZh
                                    ? "再开新对话"
                                    : "New chat"
                                  : isZh
                                    ? "开新对话执行"
                                    : "Start session"}
                              </span>
                            </Button>
                          ) : null}
                        </div>

                        {linkedThreads.length > 0 ? (
                          <div className="flex flex-col gap-1 border-t border-border-outline/70 pt-2">
                            {linkedThreads.map((lt) => (
                              <UnstyledAction
                                key={lt.id}
                                onClick={() => onOpenThread(lt)}
                                className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-surface-hover/60"
                              >
                                <span className="flex min-w-0 items-center gap-2">
                                  <StatusDot
                                    tone={statusToneForThread(lt.status)}
                                  />
                                  <span className="truncate text-[12px] text-foreground-secondary">
                                    {cleanConversationTitle(lt.title) || lt.ref}
                                  </span>
                                </span>
                                <ArrowUpRight
                                  size={13}
                                  className="shrink-0 text-foreground-muted"
                                />
                              </UnstyledAction>
                            ))}
                          </div>
                        ) : null}
                      </CardPanel>
                    );
                  })}
                </div>
              </CardFrame>
            )}
          </div>
        ) : null}

        {activeTab === "dossier" ? (
          <div className="h-full min-h-0">
            <PrecisionAgentDossierPanel
              agent={agent}
              onEditProfile={() => setEditOpen(true)}
            />
          </div>
        ) : null}

        {activeTab === "artifacts" ? (
          <div className="mx-auto flex w-full max-w-[820px] flex-col gap-2.5 px-3.5 py-3.5 @[600px]:px-5 @[600px]:py-4">
            <div className="px-1 text-[12px] font-medium text-foreground-muted">
              {isZh
                ? `${agent.name} 跨对话沉淀的产出 (${agentDrafts.length})`
                : `Artifacts produced by ${agent.name} (${agentDrafts.length})`}
            </div>
            {agentDrafts.length === 0 ? (
              <CardFrame>
                <CardPanel className="py-10 text-center text-[12.5px] text-foreground-muted">
                  {isZh
                    ? "该智能体还没有产出文档或线稿"
                    : "No artifacts produced by this agent yet"}
                </CardPanel>
              </CardFrame>
            ) : (
              <CardFrame>
                <div className="flex flex-col gap-1">
                  {agentDrafts.map((draft) => (
                    <UnstyledAction
                      key={draft.id}
                      onClick={() => onOpenArtifact?.(draft)}
                      className={cn(
                        "block w-full text-left",
                        !onOpenArtifact && "cursor-default",
                      )}
                    >
                      <CardPanel className="flex flex-row items-center justify-between gap-4 px-4 py-3.5 transition-colors hover:bg-surface-hover/50">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <FileText
                            size={15}
                            className="shrink-0 text-foreground-muted"
                          />
                          <div className="min-w-0">
                            <div className="truncate text-[13px] font-medium text-foreground">
                              {draft.title ||
                                (isZh ? "未命名产出" : "Untitled")}
                            </div>
                            <div className="mt-0.5 truncate text-[11px] text-foreground-muted">
                              {draft.tags?.length
                                ? draft.tags.join(" · ")
                                : draft.project_group || "ODK"}
                            </div>
                          </div>
                        </div>
                        <ArrowUpRight
                          size={14}
                          className="shrink-0 text-foreground-muted"
                        />
                      </CardPanel>
                    </UnstyledAction>
                  ))}
                </div>
              </CardFrame>
            )}
          </div>
        ) : null}
        </div>
      </div>

      {/* Edit Agent Profile (Name, Avatar Emoji/Color, Role, Space, Manager, Keep-Awake) */}
      <PrecisionAgentEditDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        agent={agent}
        agents={agents}
        spaces={spaces}
        onSaveProfile={onAgentUpdated}
        onMoveAgentToSpace={onMoveAgentToSpace}
        onSwitchRuntime={onSwitchAgentRuntime}
      />

      {/* Archive / Remove Agent Confirmation with explicit resource impact summary */}
      {onArchiveAgent ? (
        <PrecisionAgentArchiveDialog
          open={archiveOpen}
          onOpenChange={setArchiveOpen}
          agent={agent}
          onConfirmArchive={onArchiveAgent}
        />
      ) : null}
    </div>
  );
}
