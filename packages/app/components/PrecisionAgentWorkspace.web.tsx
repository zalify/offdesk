import React, { useMemo, useState } from "react";
import { isImeComposingEvent } from "@/lib/imeGuard";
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

  const resolveLiveStatus = (
    rec: LocalAgentTaskRecord,
  ): "working" | "waiting" | "idle" => {
    const live = agent.sessionStatuses?.[rec.id];
    if (live) return live;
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

  const avatarGlyph = (agent.name.trim()[0] || "A").toUpperCase();
  const engineLabel = formatEngineLabel(agent.engine);

  return (
    <div
      className="@container flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background-secondary"
      data-testid="precision-agent-workspace"
    >
      {/* Top Identity Header */}
      <header className="shrink-0 border-b border-border-outline bg-surface px-4 pt-3.5 pb-3 @[600px]:px-6 @[600px]:pt-5 @[600px]:pb-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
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
        <div className="mt-3 overflow-x-auto @[600px]:mt-4">
          <Tabs
            value={activeTab}
            onValueChange={(v) => setActiveTab(v as AgentWorkspaceTab)}
          >
            <TabsList size="sm" className="w-fit">
              <TabsTab
                value="sessions"
                data-testid="agent-ws-tab-sessions"
                className="gap-1.5 px-2.5"
              >
                <MessageSquare size={13} className="opacity-75" />
                <span>{isZh ? "对话" : "Chats"}</span>
                <span className="rounded-full bg-foreground/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-foreground-muted">
                  {agentThreads.length}
                </span>
              </TabsTab>
              <TabsTab
                value="tasks"
                data-testid="agent-ws-tab-tasks"
                className="gap-1.5 px-2.5"
              >
                <CheckSquare size={13} className="opacity-75" />
                <span>{isZh ? "任务" : "Tasks"}</span>
                <span className="rounded-full bg-foreground/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-foreground-muted">
                  {openTasks.length}
                </span>
              </TabsTab>
              <TabsTab
                value="dossier"
                data-testid="agent-ws-tab-dossier"
                className="gap-1.5 px-2.5"
              >
                <User size={13} className="opacity-75" />
                <span>{isZh ? "档案与记忆" : "Profile & Memory"}</span>
              </TabsTab>
              <TabsTab
                value="artifacts"
                data-testid="agent-ws-tab-artifacts"
                className="gap-1.5 px-2.5"
              >
                <Shapes size={13} className="opacity-75" />
                <span>{isZh ? "产出" : "Artifacts"}</span>
                <span className="rounded-full bg-foreground/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-foreground-muted">
                  {agentDrafts.length}
                </span>
              </TabsTab>
            </TabsList>
          </Tabs>
        </div>
      </header>

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {activeTab === "sessions" ? (
          <div className="mx-auto flex w-full max-w-[820px] flex-col gap-4 px-4 py-4 @[600px]:gap-5 @[600px]:px-6 @[600px]:py-5">
            {/* Quick-launch bar — native Coss UI Input + Button */}
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <Input
                  size="lg"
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
                      ? `给 ${agent.name} 交代一件新事，回车带着 SOUL 与记忆新开独立对话…`
                      : `Give ${agent.name} a new assignment to start a parallel session…`
                  }
                  data-testid="agent-workspace-quick-input"
                />
              </div>
              <Button
                variant="default"
                size="default"
                disabled={launching}
                onClick={() => void handleQuickLaunch()}
                className="shrink-0"
              >
                <Send size={13} />
                <span>{isZh ? "新开对话" : "Start"}</span>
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
                      return (
                        <UnstyledAction
                          key={rec.id}
                          onClick={() => onOpenThread(rec)}
                          className="block w-full text-left"
                          data-testid={`agent-session-card-${rec.id}`}
                        >
                          <CardPanel className="flex flex-row items-center justify-between gap-4 px-4 py-3.5 transition-colors hover:bg-surface-hover/50">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <StatusDot tone={isWaiting ? "wa" : "run"} />
                                <span className="truncate text-[13.5px] font-semibold text-foreground">
                                  {cleanConversationTitle(rec.title) || rec.ref}
                                </span>
                                {taskRef ? (
                                  <Badge variant="info" size="sm">
                                    {isZh ? `任务 ${taskRef}` : `Task ${taskRef}`}
                                  </Badge>
                                ) : null}
                                <Badge
                                  variant={isWaiting ? "warning" : "success"}
                                  size="sm"
                                >
                                  {isWaiting
                                    ? isZh
                                      ? "等待决策"
                                      : "Needs decision"
                                    : isZh
                                      ? "运行中"
                                      : "Running"}
                                </Badge>
                              </div>
                              <div className="mt-1 flex items-center gap-2 font-mono text-[11px] text-foreground-muted">
                                <span className="truncate">
                                  {shortenCwd(rec.cwd)}
                                </span>
                              </div>
                            </div>
                            <ArrowUpRight
                              size={15}
                              className="shrink-0 text-foreground-muted"
                            />
                          </CardPanel>
                        </UnstyledAction>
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
                        return (
                          <UnstyledAction
                            key={rec.id}
                            onClick={() => onOpenThread(rec)}
                            className="block w-full text-left"
                            data-testid={`agent-session-card-${rec.id}`}
                          >
                            <CardPanel className="flex flex-row items-center justify-between gap-4 px-4 py-3.5 transition-colors hover:bg-surface-hover/50">
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <StatusDot
                                    tone={statusToneForThread(rec.status)}
                                  />
                                  <span className="truncate text-[13.5px] font-medium text-foreground">
                                    {cleanConversationTitle(rec.title) || rec.ref}
                                  </span>
                                  {taskRef ? (
                                    <Badge variant="outline" size="sm">
                                      {taskRef}
                                    </Badge>
                                  ) : null}
                                </div>
                                <div className="mt-1 flex items-center gap-2 font-mono text-[11px] text-foreground-muted">
                                  <span>{rec.ref}</span>
                                  <span>·</span>
                                  <span className="truncate">
                                    {shortenCwd(rec.cwd)}
                                  </span>
                                </div>
                              </div>
                              <ArrowUpRight
                                size={15}
                                className="shrink-0 text-foreground-muted"
                              />
                            </CardPanel>
                          </UnstyledAction>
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
          <div className="mx-auto flex w-full max-w-[820px] flex-col gap-2.5 px-6 py-5">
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
            <PrecisionAgentDossierPanel agent={agent} />
          </div>
        ) : null}

        {activeTab === "artifacts" ? (
          <div className="mx-auto flex w-full max-w-[820px] flex-col gap-2.5 px-6 py-5">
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
  );
}
