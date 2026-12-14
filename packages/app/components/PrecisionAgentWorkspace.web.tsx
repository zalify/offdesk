import React, { useMemo, useState } from "react";
import {
  ArrowUpRight,
  CheckSquare,
  FileText,
  Folder,
  MessageSquare,
  Plus,
  Send,
  Shapes,
  Sparkles,
  User,
} from "lucide-react";
import type { CloudTaskItem, LocalAgentTaskRecord } from "@offdesk/shared";
import type { DraftInfo } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import {
  Badge,
  Button,
  CardFrame,
  CardPanel,
  Input,
  StatusDot,
  Tabs,
  TabsList,
  TabsTab,
  UnstyledAction,
  type StatusDotTone,
} from "@/components/odk-ui";
import { cleanConversationTitle } from "./PrecisionAgentIcon.web";
import { PrecisionAgentDossierPanel } from "./PrecisionAgentDossierPanel.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

export type AgentWorkspaceTab = "sessions" | "tasks" | "dossier" | "artifacts";

export interface PrecisionAgentWorkspaceProps {
  agent: PrecisionAgentMember;
  /** All threads in the workspace (filtered internally to this Agent's 1:N sessions). */
  threads: readonly LocalAgentTaskRecord[];
  /** Optional tasks list so users can dispatch a task directly into a new Agent session. */
  tasks?: readonly CloudTaskItem[];
  /** Optional Hub drafts/artifacts produced across this Agent's sessions. */
  drafts?: readonly DraftInfo[];
  /** Optional controlled initial sub-tab. */
  initialTab?: AgentWorkspaceTab;
  /** Open one of this Agent's conversations. */
  onOpenThread: (record: LocalAgentTaskRecord) => void;
  /** Spawn a brand-new independent conversation under this Agent. */
  onStartNewSession: (
    agent: PrecisionAgentMember,
    options?: { initialPrompt?: string; title?: string; taskRef?: string },
  ) => Promise<void> | void;
  /** Dispatch a task to this Agent (spawns a dedicated task session). */
  onAssignTask?: (task: CloudTaskItem, agent: PrecisionAgentMember) => void;
  /** Called when the Agent's name/role is edited in the Dossier tab. */
  onAgentUpdated?: (
    agentId: string,
    patch: { name: string; role: string },
  ) => void;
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
  threads,
  tasks = [],
  drafts = [],
  initialTab = "sessions",
  onOpenThread,
  onStartNewSession,
  onAssignTask,
  onAgentUpdated,
  onOpenArtifact,
  machineName,
}: PrecisionAgentWorkspaceProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [activeTab, setActiveTab] = useState<AgentWorkspaceTab>(initialTab);
  const [quickPrompt, setQuickPrompt] = useState("");
  const [launching, setLaunching] = useState(false);

  const sessionIdSet = useMemo(() => {
    const set = new Set<string>();
    if (agent.terminalId) set.add(agent.terminalId);
    for (const id of agent.sessionIds ?? []) {
      if (id) set.add(id);
    }
    return set;
  }, [agent.sessionIds, agent.terminalId]);

  const agentThreads = useMemo(() => {
    return threads
      .filter((t) => sessionIdSet.has(t.id))
      .sort((a, b) => {
        const aLive = a.status === "in-progress" || a.status === "in-review" ? 1 : 0;
        const bLive = b.status === "in-progress" || b.status === "in-review" ? 1 : 0;
        if (aLive !== bLive) return bLive - aLive;
        return b.updatedAt - a.updatedAt;
      });
  }, [sessionIdSet, threads]);

  const activeThreads = useMemo(
    () =>
      agentThreads.filter(
        (t) => t.status === "in-progress" || t.status === "in-review",
      ),
    [agentThreads],
  );
  const historyThreads = useMemo(
    () =>
      agentThreads.filter(
        (t) => t.status !== "in-progress" && t.status !== "in-review",
      ),
    [agentThreads],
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

  const threadByTaskRef = useMemo(() => {
    const map = new Map<string, LocalAgentTaskRecord>();
    const refs = agent.sessionTaskRefs ?? {};
    for (const rec of agentThreads) {
      const linkedRef = refs[rec.id];
      if (linkedRef) map.set(linkedRef, rec);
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

  const avatarGlyph = (agent.name.trim()[0] || "A").toUpperCase();
  const engineLabel = formatEngineLabel(agent.engine);

  return (
    <div
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background-secondary"
      data-testid="precision-agent-workspace"
    >
      {/* Top Identity Header */}
      <header className="shrink-0 border-b border-border-outline bg-surface px-5 pt-4 pb-0">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-foreground text-base font-bold text-background shadow-xs">
              {avatarGlyph}
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-[16px] font-semibold tracking-tight text-foreground">
                  {agent.name}
                </h1>
                <Badge variant="outline" size="sm">
                  <StatusDot
                    tone={
                      agent.status === "working"
                        ? "run"
                        : agent.status === "waiting"
                          ? "wa"
                          : agent.status === "offline"
                            ? "offline"
                            : "ok"
                    }
                    className="mr-1"
                  />
                  {engineLabel}
                  {machineName ? ` · ${machineName}` : ""}
                </Badge>
                {agent.cwd ? (
                  <Badge variant="outline" size="sm" className="hidden sm:inline-flex">
                    <Folder size={11} className="mr-1 opacity-70" />
                    {shortenCwd(agent.cwd)}
                  </Badge>
                ) : null}
              </div>
              <p className="mt-0.5 truncate text-[12px] text-foreground-secondary">
                {agent.role?.trim() ||
                  (isZh
                    ? "拥有独立人设、长期记忆与工具能力，可并行处理多条任务对话"
                    : "Independent SOUL, memory & tools across multiple parallel conversations")}
              </p>
            </div>
          </div>

          <Button
            variant="default"
            size="sm"
            disabled={launching}
            onClick={() => void handleQuickLaunch()}
            data-testid="agent-workspace-new-session"
          >
            <Plus size={14} strokeWidth={2.2} />
            <span>
              {launching
                ? isZh
                  ? "正在启动…"
                  : "Starting…"
                : isZh
                  ? "给 TA 开新对话"
                  : "New conversation"}
            </span>
          </Button>
        </div>

        {/* Workspace Sub-tabs */}
        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as AgentWorkspaceTab)}
        >
          <TabsList size="sm" className="gap-1 bg-transparent p-0">
            <TabsTab value="sessions" data-testid="agent-ws-tab-sessions">
              <MessageSquare size={13} className="mr-1.5 opacity-75" />
              <span>{isZh ? "对话" : "Chats"}</span>
              <span className="ml-1.5 rounded-full bg-background-secondary px-1.5 py-0.5 font-mono text-[10px] text-foreground-muted">
                {agentThreads.length}
              </span>
            </TabsTab>
            <TabsTab value="tasks" data-testid="agent-ws-tab-tasks">
              <CheckSquare size={13} className="mr-1.5 opacity-75" />
              <span>{isZh ? "任务" : "Tasks"}</span>
              <span className="ml-1.5 rounded-full bg-background-secondary px-1.5 py-0.5 font-mono text-[10px] text-foreground-muted">
                {openTasks.length}
              </span>
            </TabsTab>
            <TabsTab value="dossier" data-testid="agent-ws-tab-dossier">
              <User size={13} className="mr-1.5 opacity-75" />
              <span>{isZh ? "档案与记忆" : "Profile & Memory"}</span>
            </TabsTab>
            <TabsTab value="artifacts" data-testid="agent-ws-tab-artifacts">
              <Shapes size={13} className="mr-1.5 opacity-75" />
              <span>{isZh ? "产出" : "Artifacts"}</span>
              <span className="ml-1.5 rounded-full bg-background-secondary px-1.5 py-0.5 font-mono text-[10px] text-foreground-muted">
                {agentDrafts.length}
              </span>
            </TabsTab>
          </TabsList>
        </Tabs>
      </header>

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {activeTab === "sessions" ? (
          <div className="mx-auto flex w-full max-w-[820px] flex-col gap-4 px-5 py-5">
            {/* Quick-launch composer bar */}
            <CardFrame className="p-2.5">
              <div className="flex items-center gap-2">
                <Sparkles
                  size={15}
                  className="ml-1 shrink-0 text-brand"
                />
                <Input
                  value={quickPrompt}
                  onChange={(e) => setQuickPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void handleQuickLaunch();
                    }
                  }}
                  placeholder={
                    isZh
                      ? `直接给 ${agent.name} 交代一件新事（回车自动带着 SOUL + 记忆新开一条独立对话）…`
                      : `Give ${agent.name} a new assignment (starts a fresh parallel session with SOUL & memory)…`
                  }
                  className="flex-1 border-0 bg-transparent shadow-none"
                  data-testid="agent-workspace-quick-input"
                />
                <Button
                  variant="default"
                  size="sm"
                  disabled={launching}
                  onClick={() => void handleQuickLaunch()}
                >
                  <Send size={12} />
                  <span>{isZh ? "新开对话" : "Start"}</span>
                </Button>
              </div>
            </CardFrame>

            {/* Active / Running sessions */}
            {activeThreads.length > 0 ? (
              <section className="flex flex-col gap-2">
                <div className="flex items-center justify-between px-0.5 text-[11px] font-semibold text-foreground-muted">
                  <span>
                    {isZh
                      ? `进行中 (${activeThreads.length}) — 并行工作会话`
                      : `Active (${activeThreads.length}) — Parallel sessions`}
                  </span>
                </div>
                {activeThreads.map((rec) => {
                  const taskRef = agent.sessionTaskRefs?.[rec.id];
                  return (
                    <UnstyledAction
                      key={rec.id}
                      onClick={() => onOpenThread(rec)}
                      className="w-full text-left"
                      data-testid={`agent-session-card-${rec.id}`}
                    >
                      <CardFrame className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:border-brand/40">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusDot tone={statusToneForThread(rec.status)} />
                            <span className="truncate text-[13.5px] font-semibold text-foreground">
                              {cleanConversationTitle(rec.title) || rec.ref}
                            </span>
                            {taskRef ? (
                              <Badge variant="info" size="sm">
                                {isZh ? `任务 ${taskRef}` : `Task ${taskRef}`}
                              </Badge>
                            ) : null}
                            <Badge variant="success" size="sm">
                              {rec.status === "in-review"
                                ? isZh
                                  ? "等待确认"
                                  : "Waiting"
                                : isZh
                                  ? "运行中"
                                  : "Running"}
                            </Badge>
                          </div>
                          <p className="mt-1 truncate font-mono text-[11px] text-foreground-muted">
                            {rec.ref} · {shortenCwd(rec.cwd)}
                          </p>
                        </div>
                        <ArrowUpRight
                          size={15}
                          className="shrink-0 text-foreground-muted"
                        />
                      </CardFrame>
                    </UnstyledAction>
                  );
                })}
              </section>
            ) : null}

            {/* History / Idle sessions */}
            <section className="flex flex-col gap-2">
              <div className="flex items-center justify-between px-0.5 text-[11px] font-semibold text-foreground-muted">
                <span>
                  {isZh
                    ? `全部会话 (${historyThreads.length})`
                    : `Conversations (${historyThreads.length})`}
                </span>
              </div>
              {historyThreads.length === 0 && activeThreads.length === 0 ? (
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
              ) : (
                historyThreads.map((rec) => {
                  const taskRef = agent.sessionTaskRefs?.[rec.id];
                  return (
                    <UnstyledAction
                      key={rec.id}
                      onClick={() => onOpenThread(rec)}
                      className="w-full text-left"
                      data-testid={`agent-session-card-${rec.id}`}
                    >
                      <CardFrame className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:border-brand/40">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusDot tone={statusToneForThread(rec.status)} />
                            <span className="truncate text-[13.5px] font-medium text-foreground">
                              {cleanConversationTitle(rec.title) || rec.ref}
                            </span>
                            {taskRef ? (
                              <Badge variant="outline" size="sm">
                                {taskRef}
                              </Badge>
                            ) : null}
                          </div>
                          <p className="mt-1 truncate font-mono text-[11px] text-foreground-muted">
                            {rec.ref} · {shortenCwd(rec.cwd)}
                          </p>
                        </div>
                        <ArrowUpRight
                          size={15}
                          className="shrink-0 text-foreground-muted"
                        />
                      </CardFrame>
                    </UnstyledAction>
                  );
                })
              )}
            </section>
          </div>
        ) : null}

        {activeTab === "tasks" ? (
          <div className="mx-auto flex w-full max-w-[820px] flex-col gap-2.5 px-5 py-5">
            <div className="px-0.5 text-[11px] font-semibold text-foreground-muted">
              {isZh
                ? `可指派给 ${agent.name} 执行的任务 (${openTasks.length})`
                : `Tasks to assign to ${agent.name} (${openTasks.length})`}
            </div>
            {openTasks.length === 0 ? (
              <CardPanel className="py-10 text-center text-[12.5px] text-foreground-muted">
                {isZh ? "当前没有待办任务" : "No open tasks"}
              </CardPanel>
            ) : (
              openTasks.map((task) => {
                const linkedThread = threadByTaskRef.get(task.ref);
                return (
                  <CardFrame
                    key={task.id}
                    className="flex items-center justify-between gap-3 px-4 py-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline" size="sm" className="font-mono">
                          {task.ref}
                        </Badge>
                        <span className="truncate text-[13px] font-medium text-foreground">
                          {task.title}
                        </span>
                      </div>
                      {linkedThread ? (
                        <p className="mt-1 text-[11px] text-brand">
                          {isZh
                            ? "已为该任务开启独立执行对话"
                            : "Dedicated session active"}
                        </p>
                      ) : null}
                    </div>
                    {linkedThread ? (
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => onOpenThread(linkedThread)}
                      >
                        <span>{isZh ? "查看对话" : "Open chat"}</span>
                        <ArrowUpRight size={12} />
                      </Button>
                    ) : onAssignTask ? (
                      <Button
                        variant="default"
                        size="xs"
                        onClick={() => onAssignTask(task, agent)}
                      >
                        <Sparkles size={12} />
                        <span>{isZh ? "开新对话执行" : "Start session"}</span>
                      </Button>
                    ) : null}
                  </CardFrame>
                );
              })
            )}
          </div>
        ) : null}

        {activeTab === "dossier" ? (
          <div className="h-full min-h-0">
            <PrecisionAgentDossierPanel agent={agent} />
          </div>
        ) : null}

        {activeTab === "artifacts" ? (
          <div className="mx-auto flex w-full max-w-[820px] flex-col gap-2.5 px-5 py-5">
            <div className="px-0.5 text-[11px] font-semibold text-foreground-muted">
              {isZh
                ? `${agent.name} 跨对话沉淀的产出 (${agentDrafts.length})`
                : `Artifacts produced by ${agent.name} (${agentDrafts.length})`}
            </div>
            {agentDrafts.length === 0 ? (
              <CardPanel className="py-10 text-center text-[12.5px] text-foreground-muted">
                {isZh
                  ? "该智能体还没有产出文档或线稿"
                  : "No artifacts produced by this agent yet"}
              </CardPanel>
            ) : (
              agentDrafts.map((draft) => (
                <UnstyledAction
                  key={draft.id}
                  onClick={() => onOpenArtifact?.(draft)}
                  className={cn(
                    "w-full text-left",
                    !onOpenArtifact && "cursor-default",
                  )}
                >
                  <CardFrame className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:border-brand/40">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <FileText
                        size={15}
                        className="shrink-0 text-foreground-muted"
                      />
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-medium text-foreground">
                          {draft.title || (isZh ? "未命名产出" : "Untitled")}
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
                  </CardFrame>
                </UnstyledAction>
              ))
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
