import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { isImeComposingEvent } from "@/lib/imeGuard";
import {
  ArrowUpRight,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Crown,
  FileText,
  Folder,
  MessageSquare,
  PanelRight,
  Pencil,
  Shapes,
  Sparkles,
  Trash2,
  User,
  Wrench,
  X,
} from "lucide-react";
import type { CloudTaskItem, LocalAgentTaskRecord } from "@offdesk/shared";
import type { DraftInfo } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import {
  agentStartEngine,
  newThreadComposerKey,
  readThreadComposerPrefs,
  startOptionsFromPrefs,
} from "@/lib/composerEngineControls";
import { useOdkUiStore } from "@/lib/odkUiStore";
import { cn } from "@/lib/cn";
import type { UnifiedSpace } from "@/lib/unifiedSpaces";
import {
  splitThreadFeed,
  threadsToPreview,
  type ThreadFeedLiveStatus,
  type ThreadFeedPreview,
} from "@/lib/agentThreadFeed";
import { isTaskEnded } from "@/lib/taskStatus";
import { tasksForAgent } from "@/lib/agentTasks";
import { formatThreadActivityAge } from "@/lib/precisionThreadGrouping";
import {
  useAgentThreadPreviews,
  useThreadBotAsks,
} from "@/lib/useAgentThreadFeed";
import {
  fulfillBotAskSecret,
  isBotAskAlreadyClosedError,
  type BotAskInfo,
  type FulfillBotAskSecretPayload,
} from "@/lib/botAsksApi";
import { odkQueryKeys, setSharedQueryData } from "@/lib/queryClient";
import { BotAskCard } from "./BotAskCard.web";
import {
  Badge,
  Button,
  CardFrame,
  CardPanel,
  ConfirmDialog,
  IconButton,
  Input,
  StatusDot,
  Tabs,
  TabsList,
  TabsTab,
  UnstyledAction,
  type StatusDotTone,
} from "@/components/odk-ui";
import { PrecisionChatComposer, type ChatQueuedPrompt } from "./PrecisionChatComposer.web";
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
const NO_QUEUED_PROMPTS: readonly ChatQueuedPrompt[] = [];

type AgentPanelTab = Exclude<AgentWorkspaceTab, "sessions">;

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
  /** Opens the side panel on this tab; "sessions" keeps only the thread feed. */
  initialTab?: AgentWorkspaceTab;
  /**
   * "page" is the Agent's whole page; "column" is the narrow thread feed kept
   * beside an open thread, without the header's profile actions.
   */
  layout?: "page" | "column";
  /** The thread open beside the feed, highlighted in it. */
  selectedThreadId?: string | null;
  /** Shows a back button in the header (phones, where the page owns the top bar). */
  onBack?: () => void;
  /** Open one of this Agent's conversations. */
  onOpenThread: (record: LocalAgentTaskRecord) => void;
  /** Rename one of this Agent's conversations inline. */
  onRenameThread?: (record: LocalAgentTaskRecord, nextTitle: string) => void;
  /** Delete one of this Agent's conversations (destroys backing terminal). */
  onDeleteThread?: (record: LocalAgentTaskRecord) => void;
  /** Spawn a brand-new independent conversation (a new thread) under this Agent. */
  onStartNewSession: (
    agent: PrecisionAgentMember,
    options?: {
      initialPrompt?: string;
      title?: string;
      taskRef?: string;
      model?: string;
      effort?: string;
    },
  ) => Promise<void> | void;
  /** Send a message that starts with `@agent` to that Agent instead. */
  onDispatchToAgent?: (
    agent: PrecisionAgentMember,
    body: string,
  ) => Promise<void> | void;
  /** Dispatch a task to this Agent (spawns a dedicated task session). */
  onAssignTask?: (task: CloudTaskItem, agent: PrecisionAgentMember) => void;
  /** Called when the Agent's name/role/keepAwake/isManager is edited. */
  onAgentUpdated?: (
    agentId: string,
    patch: {
      name: string;
      role: string;
      group?: string | null;
      keepAwake?: boolean;
      injectNotes?: boolean;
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
  onArchiveAgent?: (
    agent: PrecisionAgentMember,
    options?: { force?: boolean },
  ) => Promise<unknown> | void;
  /** Optional callback to open an artifact/draft in Docs & Canvas. */
  onOpenArtifact?: (draft: DraftInfo) => void;
  /** Opens @botfather Studio focused on tuning or tidying this Bot. */
  onOpenBotFather?: (opts: {
    botId: string;
    mode?: "debug" | "tidy";
    handoffContext?: string[];
  }) => void;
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

interface ThreadCardProps {
  rec: LocalAgentTaskRecord;
  live: ThreadFeedLiveStatus;
  preview: ThreadFeedPreview | undefined;
  asks: BotAskInfo[];
  taskRef?: string;
  scopeLabel?: string | null;
  selected: boolean;
  compact: boolean;
  sleeping: boolean;
  waking: boolean;
  ageLabel: string | null;
  isZh: boolean;
  answeringAskId: string | null;
  askError?: string | null;
  renaming: boolean;
  renameDraft: string;
  onRenameDraft: (next: string) => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onStartRename?: () => void;
  onRequestDelete?: () => void;
  onOpen: () => void;
  onAnswer: (ask: BotAskInfo, payload: { option_id?: string }) => void;
  onFulfillSecret?: (
    ask: BotAskInfo,
    payload: FulfillBotAskSecretPayload,
  ) => Promise<void> | void;
}

function ThreadCard({
  rec,
  live,
  preview,
  asks,
  taskRef,
  scopeLabel,
  selected,
  compact,
  sleeping,
  waking,
  ageLabel,
  isZh,
  answeringAskId,
  askError,
  renaming,
  renameDraft,
  onRenameDraft,
  onCommitRename,
  onCancelRename,
  onStartRename,
  onRequestDelete,
  onOpen,
  onAnswer,
  onFulfillSecret,
}: ThreadCardProps) {
  const title = cleanConversationTitle(rec.title) || rec.ref;
  const finished = isTaskEnded(rec.status);
  const waiting = live === "waiting" || asks.length > 0;
  const working = !waiting && live === "working";
  const ask = asks[0] ?? null;
  const question = ask ? null : preview?.question ?? null;

  return (
    <CardFrame
      className={cn(
        "transition-shadow",
        selected && "ring-2 ring-brand/40",
      )}
      data-testid={`agent-session-card-${rec.id}`}
      data-thread-state={waiting ? "waiting" : working ? "working" : finished ? "done" : "idle"}
    >
      <CardPanel className={cn("flex flex-col gap-2", compact ? "px-3 py-2.5" : "px-4 py-3")}>
        {renaming ? (
          <div className="flex min-w-0 items-center gap-2">
            <Input
              size="sm"
              value={renameDraft}
              onChange={(e) => onRenameDraft(e.target.value)}
              onKeyDown={(e) => {
                if (isImeComposingEvent(e)) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  onCommitRename();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  onCancelRename();
                }
              }}
              autoFocus
              className="min-w-0 flex-1"
              placeholder={isZh ? "输入话题名称…" : "Thread title…"}
              data-testid={`agent-session-rename-input-${rec.id}`}
            />
            <IconButton
              variant="ghost"
              size="icon-xs"
              onClick={onCommitRename}
              title={isZh ? "保存名称" : "Save title"}
              aria-label={isZh ? "保存名称" : "Save title"}
              data-testid={`agent-session-rename-save-${rec.id}`}
            >
              <Check size={13} />
            </IconButton>
            <IconButton
              variant="ghost"
              size="icon-xs"
              onClick={onCancelRename}
              title={isZh ? "取消" : "Cancel"}
              aria-label={isZh ? "取消" : "Cancel"}
            >
              <X size={13} />
            </IconButton>
          </div>
        ) : (
          <UnstyledAction
            onClick={onOpen}
            className="block min-w-0 text-left"
            data-testid={`agent-session-open-${rec.id}`}
          >
            <div className="flex min-w-0 items-center gap-2">
              <span
                className={cn(
                  "min-w-0 flex-1 truncate text-[13.5px] text-foreground",
                  finished ? "font-medium" : "font-semibold",
                )}
              >
                {title}
              </span>
              {scopeLabel ? (
                <Badge
                  variant="brand"
                  size="sm"
                  data-testid={`agent-session-scope-${rec.id}`}
                >
                  {scopeLabel}
                </Badge>
              ) : null}
              {waking ? (
                <Badge variant="info" size="sm" data-testid={`agent-session-waking-${rec.id}`}>
                  {isZh ? "唤醒中" : "Waking"}
                </Badge>
              ) : null}
              {sleeping ? (
                <Badge variant="secondary" size="sm" data-testid={`agent-session-sleeping-${rec.id}`}>
                  {isZh ? "休眠" : "Sleeping"}
                </Badge>
              ) : null}
              {waiting ? (
                <Badge variant="warning" size="sm">
                  {isZh ? "待你决定" : "Needs you"}
                </Badge>
              ) : working ? (
                <Badge variant="success" size="sm">
                  <StatusDot tone="run" className="mr-1" />
                  {isZh ? "进行中" : "Working"}
                </Badge>
              ) : finished ? (
                <Badge variant="secondary" size="sm">
                  {isZh ? "已完成" : "Done"}
                </Badge>
              ) : null}
            </div>
            {preview?.reply || preview?.doing ? (
              <div className="mt-1.5 border-l-2 border-border-outline pl-2.5 text-[12.5px] leading-relaxed text-foreground-secondary">
                {preview.reply ? (
                  <p className={cn(compact ? "line-clamp-2" : "line-clamp-3")}>
                    {preview.reply}
                  </p>
                ) : null}
                {preview.doing ? (
                  <p className="mt-0.5 truncate font-mono text-[11px] text-foreground-muted">
                    {isZh ? "正在执行 " : "Running "}
                    {preview.doing}
                  </p>
                ) : null}
              </div>
            ) : null}
          </UnstyledAction>
        )}

        {ask ? (
          ask.secret_spec ? (
            <BotAskCard
              ask={ask}
              isZh={isZh}
              busy={answeringAskId === ask.id}
              error={askError}
              testId={`agent-session-secret-ask-${rec.id}`}
              onFulfillSecret={onFulfillSecret}
            />
          ) : (
            <div className="flex flex-col gap-1.5" data-testid={`agent-session-ask-${rec.id}`}>
              <p className="text-[12.5px] font-medium text-foreground">{ask.question}</p>
              <div className="flex flex-wrap gap-1.5">
                {ask.options.map((option) => (
                  <Button
                    key={option.id}
                    variant={ask.recommended === option.id ? "default" : "outline"}
                    size="xs"
                    disabled={answeringAskId === ask.id}
                    onClick={() => onAnswer(ask, { option_id: option.id })}
                    data-testid={`agent-session-ask-option-${option.id}`}
                  >
                    {option.label}
                  </Button>
                ))}
                {ask.allow_free_text ? (
                  <Button variant="outline" size="xs" onClick={onOpen}>
                    {isZh ? "我来说…" : "Reply…"}
                  </Button>
                ) : null}
              </div>
            </div>
          )
        ) : question ? (
          <div className="flex flex-col gap-1.5">
            <p className="text-[12.5px] font-medium text-foreground">{question}</p>
            <div>
              <Button variant="outline" size="xs" onClick={onOpen}>
                {isZh ? "去回答" : "Answer"}
              </Button>
            </div>
          </div>
        ) : null}

        <div className="flex min-w-0 items-center gap-2 text-[11px] text-foreground-muted">
          {ageLabel ? <span className="shrink-0">{ageLabel}</span> : null}
          {taskRef ? (
            <Badge variant="outline" size="sm" className="shrink-0 font-mono">
              {taskRef}
            </Badge>
          ) : null}
          {!compact ? (
            <span className="min-w-0 truncate font-mono">{shortenCwd(rec.cwd)}</span>
          ) : null}
          <span className="flex-1" />
          {onStartRename && !renaming ? (
            <IconButton
              variant="ghost"
              size="icon-xs"
              onClick={onStartRename}
              title={isZh ? "重命名话题" : "Rename thread"}
              aria-label={isZh ? "重命名话题" : "Rename thread"}
              data-testid={`agent-session-rename-${rec.id}`}
            >
              <Pencil size={12} />
            </IconButton>
          ) : null}
          {onRequestDelete && !renaming ? (
            <IconButton
              variant="ghost"
              size="icon-xs"
              onClick={onRequestDelete}
              title={isZh ? "删除对话" : "Delete chat"}
              aria-label={isZh ? "删除对话" : "Delete chat"}
              data-testid={`agent-session-delete-${rec.id}`}
              className="text-foreground-muted hover:text-destructive"
            >
              <Trash2 size={12} />
            </IconButton>
          ) : null}
          {!selected ? (
            <Button
              variant="outline"
              size="xs"
              onClick={onOpen}
              className="shrink-0 gap-1"
              data-testid={`agent-session-view-${rec.id}`}
            >
              <span>{isZh ? "查看话题" : "Open"}</span>
              <ArrowUpRight size={12} />
            </Button>
          ) : null}
        </div>
      </CardPanel>
    </CardFrame>
  );
}

export function PrecisionAgentWorkspace({
  agent,
  agents = [],
  threads,
  tasks = [],
  drafts = [],
  spaces = [],
  initialTab = "sessions",
  layout = "page",
  selectedThreadId = null,
  onBack,
  onOpenThread,
  onRenameThread,
  onDeleteThread,
  onStartNewSession,
  onDispatchToAgent,
  onAssignTask,
  onAgentUpdated,
  onMoveAgentToSpace,
  onSwitchAgentRuntime,
  onArchiveAgent,
  onOpenArtifact,
  onOpenBotFather,
  machineName,
}: PrecisionAgentWorkspaceProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const compact = layout === "column";
  const [panelTab, setPanelTab] = useState<AgentPanelTab | null>(
    initialTab === "sessions" || compact ? null : initialTab,
  );
  const composerKey = newThreadComposerKey(agent.id, agent.engine);
  // In the shared store: the feed is remounted when it moves beside an open thread
  const draft = useOdkUiStore((s) => s.composerDraftsByThread[composerKey] ?? "");
  const setDraft = useOdkUiStore((s) => s.setComposerDraft);
  const focusedDossierTab = useOdkUiStore((s) => s.focusedDossierTab);
  const [attachNotice, setAttachNotice] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [showFinished, setShowFinished] = useState(false);
  const [renamingThreadId, setRenamingThreadId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [deleteTargetThread, setDeleteTargetThread] =
    useState<LocalAgentTaskRecord | null>(null);
  const [launching, setLaunching] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const feedRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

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

  const sessionIdSet = useMemo(() => {
    const set = new Set<string>();
    if (agent.terminalId) set.add(agent.terminalId);
    for (const id of agent.sessionIds ?? []) {
      if (id) set.add(id);
    }
    return set;
  }, [agent.sessionIds, agent.terminalId]);

  const resolveLiveStatus = (rec: LocalAgentTaskRecord): ThreadFeedLiveStatus => {
    const live = agent.sessionStatuses?.[rec.id];
    if (live) return live;
    if (rec.id === agent.terminalId && agent.sleepState === "waking") {
      return "working";
    }
    if (rec.status === "in-review") return "waiting";
    return "idle";
  };

  const agentThreads = useMemo(
    () => threads.filter((t) => sessionIdSet.has(t.id)),
    [sessionIdSet, threads],
  );
  const feed = useMemo(() => splitThreadFeed(agentThreads), [agentThreads]);
  const previewTargets = useMemo(() => threadsToPreview(feed), [feed]);
  const previews = useAgentThreadPreviews(previewTargets);
  const botAsks = useThreadBotAsks();
  const [fulfillingSecretAskId, setFulfillingSecretAskId] = useState<string | null>(null);
  const [secretAskError, setSecretAskError] = useState<string | null>(null);

  const handleFulfillSecretAsk = async (
    ask: BotAskInfo,
    payload: FulfillBotAskSecretPayload,
  ) => {
    setFulfillingSecretAskId(ask.id);
    setSecretAskError(null);
    const drop = () =>
      setSharedQueryData<BotAskInfo[]>(
        odkQueryKeys.hubBotAsks(),
        (prev) => prev.filter((item) => item.id !== ask.id),
        [],
      );
    try {
      await fulfillBotAskSecret(ask.id, payload);
      drop();
    } catch (err) {
      if (isBotAskAlreadyClosedError(err)) {
        drop();
      } else {
        setSecretAskError(err instanceof Error ? err.message : String(err));
        throw err;
      }
    } finally {
      setFulfillingSecretAskId(null);
    }
  };

  // Keep the newest thread in view, next to the composer, like a chat.
  useLayoutEffect(() => {
    const el = feedRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [agent.id, feed.open.length]);

  const agentDrafts = useMemo(() => {
    return drafts.filter(
      (d) => d.source_terminal_id && sessionIdSet.has(d.source_terminal_id),
    );
  }, [drafts, sessionIdSet]);

  const openTasks = useMemo(
    () => tasks.filter((t) => !isTaskEnded(t.status)),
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

  const { own: ownTasks, free: freeTasks } = useMemo(
    () =>
      tasksForAgent(openTasks, {
        name: agent.name,
        taskRefs: new Set(threadsByTaskRef.keys()),
      }),
    [agent.name, openTasks, threadsByTaskRef],
  );
  const taskSections = [
    {
      key: "own",
      title: isZh
        ? `${agent.name} 的任务 (${ownTasks.length})`
        : `${agent.name}'s tasks (${ownTasks.length})`,
      tasks: ownTasks,
    },
    {
      key: "free",
      title: isZh
        ? `可以指派给 ${agent.name} (${freeTasks.length})`
        : `Can be given to ${agent.name} (${freeTasks.length})`,
      tasks: freeTasks,
    },
  ].filter((section) => section.tasks.length > 0);

  const spaceNameById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const s of spaces) {
      map[s.id] = s.name;
      if (s.localSpaceId) map[s.localSpaceId] = s.name;
    }
    return map;
  }, [spaces]);

  /** `finalText` is the draft with its attachments; false keeps both in the box. */
  const handleSend = async (finalText: string): Promise<boolean> => {
    if (launching) return false;
    setLaunching(true);
    setSendError(null);
    try {
      await onStartNewSession(agent, {
        initialPrompt: finalText,
        title: draft.trim().slice(0, 48) || undefined,
        ...startOptionsFromPrefs(readThreadComposerPrefs(composerKey)),
      });
      // Opening the thread can take a while: keep what was typed meanwhile
      setDraft(composerKey, (prev) => (prev === draft ? "" : prev));
      return true;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      setSendError(isZh ? `没能开新话题：${detail}` : `Couldn't start the thread: ${detail}`);
      return false;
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

  const renderCard = (rec: LocalAgentTaskRecord) => {
    const live = resolveLiveStatus(rec);
    const scopeEntry = agent.sessionScopes?.[rec.id];
    const scopeLabel = scopeEntry
      ? scopeEntry.scopeLabel ??
        (scopeEntry.scopeKey.startsWith("c:")
          ? scopeEntry.scopeKey.slice(2)
          : scopeEntry.scopeKey)
      : null;
    return (
      <ThreadCard
        key={rec.id}
        rec={rec}
        live={live}
        preview={previews.get(rec.id)}
        asks={botAsks.asksFor(rec.id)}
        taskRef={agent.sessionTaskRefs?.[rec.id]}
        scopeLabel={scopeLabel}
        selected={rec.id === selectedThreadId}
        compact={compact}
        sleeping={
          rec.id === agent.terminalId &&
          agent.machineOnline !== false &&
          (agent.sleepState === "hibernated" || agent.sleepState === "hibernating")
        }
        waking={rec.id === agent.terminalId && agent.sleepState === "waking"}
        ageLabel={formatThreadActivityAge(rec.updatedAt, nowMs, isZh)}
        isZh={isZh}
        answeringAskId={fulfillingSecretAskId ?? botAsks.answeringId}
        askError={secretAskError ?? botAsks.error}
        renaming={renamingThreadId === rec.id}
        renameDraft={renameDraft}
        onRenameDraft={setRenameDraft}
        onCommitRename={() => commitThreadRename(rec)}
        onCancelRename={cancelThreadRename}
        onStartRename={onRenameThread ? () => startRenamingThread(rec) : undefined}
        onRequestDelete={
          onDeleteThread ? () => setDeleteTargetThread(rec) : undefined
        }
        onOpen={() => onOpenThread(rec)}
        onAnswer={(ask, payload) => void botAsks.answer(ask, payload)}
        onFulfillSecret={handleFulfillSecretAsk}
      />
    );
  };

  const panelOpen = panelTab !== null && !compact;

  return (
    <div
      className="@container flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background-secondary"
      data-testid="precision-agent-workspace"
      data-layout={layout}
    >
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 bg-background-secondary px-3.5 @[600px]:px-5">
        <div className="flex min-w-0 items-center gap-2">
          {onBack ? (
            <IconButton
              variant="ghost"
              size="icon-sm"
              onClick={onBack}
              aria-label={isZh ? "返回智能体列表" : "Back to Agents"}
              data-testid="agent-workspace-back"
              className="-ml-1.5 shrink-0"
            >
              <ChevronLeft size={19} strokeWidth={2} />
            </IconButton>
          ) : null}
          <AgentAvatarBadge agent={agent} size="sm" />
          <h1 className="truncate text-[14px] font-semibold tracking-tight text-foreground">
            {agent.name}
          </h1>
          {agent.isManager && !compact ? (
            <UnstyledAction
              onClick={() => setEditOpen(true)}
              title={isZh ? "项目管理者（点击编辑）" : "Project Manager (click to edit)"}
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
          {!compact ? (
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
          ) : null}
        </div>

        {!compact ? (
          <div className="flex shrink-0 items-center gap-1">
            {onOpenBotFather ? (
              <Button
                variant="outline"
                size="xs"
                onClick={() =>
                  onOpenBotFather({ botId: agent.id, mode: "debug" })
                }
                data-testid="agent-workspace-botfather-btn"
                className="gap-1"
              >
                <Wrench size={12} strokeWidth={1.9} />
                <span className="hidden @[520px]:inline">
                  {isZh ? "调试 / 整理" : "Debug / Tidy"}
                </span>
                <span className="@[520px]:hidden">
                  {isZh ? "调试" : "Debug"}
                </span>
              </Button>
            ) : null}
            <Button
              variant={panelOpen ? "default" : "outline"}
              size="xs"
              onClick={() => setPanelTab((prev) => (prev ? null : "tasks"))}
              data-testid="agent-workspace-panel-toggle"
              className="gap-1"
            >
              <PanelRight size={12} strokeWidth={1.9} />
              <span className="hidden @[520px]:inline">
                {isZh ? "档案 · 任务 · 产出" : "Profile · Tasks · Artifacts"}
              </span>
              <span className="@[520px]:hidden">{isZh ? "档案" : "Profile"}</span>
            </Button>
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
          </div>
        ) : null}
      </header>

      <div className="-mx-px -mb-px flex min-h-0 flex-1 overflow-hidden rounded-t-xl border-t border-border-outline bg-surface">
        {/* Thread feed: oldest at top, newest beside the composer */}
        <div
          className={cn(
            "min-h-0 min-w-0 flex-1 flex-col",
            panelOpen ? "hidden @[760px]:flex" : "flex",
          )}
          data-testid="agent-thread-feed"
        >
          <div
            ref={feedRef}
            className="min-h-0 flex-1 overflow-y-auto bg-background-secondary/35"
          >
            <div
              className={cn(
                "mx-auto flex min-h-full w-full max-w-[820px] flex-col justify-end gap-2.5",
                compact ? "px-2.5 py-3" : "px-3.5 py-4 @[600px]:px-6",
              )}
            >
              {feed.finished.length > 0 ? (
                <div className="flex flex-col gap-2.5">
                  <div className="flex justify-center">
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => setShowFinished((v) => !v)}
                      className="gap-1 rounded-full"
                      data-testid="agent-thread-feed-finished-toggle"
                    >
                      {showFinished ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                      <span>
                        {isZh
                          ? `已完成 ${feed.finished.length} 个话题`
                          : `${feed.finished.length} finished`}
                      </span>
                    </Button>
                  </div>
                  {showFinished ? feed.finished.map(renderCard) : null}
                </div>
              ) : null}

              {feed.open.length === 0 && feed.finished.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-1.5 py-10 text-center">
                  <Sparkles size={20} className="text-foreground-muted" />
                  <p className="text-[14px] font-semibold text-foreground">
                    {isZh
                      ? `和 ${agent.name} 开始第一个话题`
                      : `Start your first thread with ${agent.name}`}
                  </p>
                  {agent.role?.trim() ? (
                    <p className="max-w-[420px] text-[12px] text-foreground-muted">
                      {agent.role.trim()}
                    </p>
                  ) : null}
                </div>
              ) : null}

              {feed.open.map(renderCard)}

              {botAsks.error ? (
                <p className="px-1 text-[12px] text-danger">{botAsks.error}</p>
              ) : null}
            </div>
          </div>

          {/* Composer: every message starts a new thread */}
          <PrecisionChatComposer
            newThread
            threadKey={composerKey}
            machineId={agent.machineId}
            displayRef={agent.name}
            isZh={isZh}
            agentBrand={agentStartEngine(agent.engine)}
            agentActivity={{
              busy: false,
              phase: "idle",
              sending: launching,
              sendError,
            }}
            queuedPrompts={NO_QUEUED_PROMPTS}
            composerValue={draft}
            onComposerChange={(next) => {
              setDraft(composerKey, next);
              setSendError(null);
            }}
            onSend={handleSend}
            agents={agents}
            activeAgentId={agent.id}
            currentSpaceId={agent.spaceId}
            spaceNameById={spaceNameById}
            onDispatchToAgent={onDispatchToAgent}
            attachNotice={attachNotice}
            onAttachNoticeChange={setAttachNotice}
            autoFocus={!compact && agentThreads.length === 0}
            hint={
              <>
                {isZh ? "每条消息开一个新话题" : "Each message starts a new thread"}
                <span className="hidden @[480px]:inline">
                  {isZh ? "；要接着聊，点话题回复" : "; to continue one, open it and reply"}
                </span>
              </>
            }
            dockClassName="px-0 sm:px-0"
            contentClassName={cn(
              "max-w-[820px]",
              compact ? "px-2.5" : "px-3.5 @[600px]:px-6",
            )}
          />
        </div>

        {/* Side panel: tasks, profile and artifacts, beside the feed */}
        {panelOpen ? (
          <aside
            className="flex min-h-0 w-full flex-col border-border-outline @[760px]:w-[360px] @[760px]:shrink-0 @[760px]:border-l"
            data-testid="agent-workspace-panel"
          >
            <div className="flex shrink-0 items-center gap-2 border-b border-border-outline/70 px-3 py-2">
              <Tabs
                value={panelTab}
                onValueChange={(v) => setPanelTab(v as AgentPanelTab)}
                className="min-w-0 flex-1"
              >
                <TabsList size="sm" className="w-full">
                  <TabsTab
                    value="tasks"
                    data-testid="agent-ws-tab-tasks"
                    className="flex-1 gap-1.5 whitespace-nowrap px-2 text-xs"
                  >
                    <CheckSquare size={12.5} className="opacity-75" />
                    <span>{isZh ? "任务" : "Tasks"}</span>
                    <span className="font-mono text-[10px] text-foreground-muted">
                      {ownTasks.length}
                    </span>
                  </TabsTab>
                  <TabsTab
                    value="dossier"
                    data-testid="agent-ws-tab-dossier"
                    className="flex-1 gap-1.5 whitespace-nowrap px-2 text-xs"
                  >
                    <User size={12.5} className="opacity-75" />
                    <span>{isZh ? "档案" : "Profile"}</span>
                  </TabsTab>
                  <TabsTab
                    value="artifacts"
                    data-testid="agent-ws-tab-artifacts"
                    className="flex-1 gap-1.5 whitespace-nowrap px-2 text-xs"
                  >
                    <Shapes size={12.5} className="opacity-75" />
                    <span>{isZh ? "产出" : "Artifacts"}</span>
                    <span className="font-mono text-[10px] text-foreground-muted">
                      {agentDrafts.length}
                    </span>
                  </TabsTab>
                </TabsList>
              </Tabs>
              <IconButton
                variant="ghost"
                size="icon-xs"
                onClick={() => setPanelTab(null)}
                aria-label={isZh ? "关闭" : "Close"}
                title={isZh ? "关闭" : "Close"}
                data-testid="agent-workspace-panel-close"
              >
                <X size={13} />
              </IconButton>
            </div>
            {agent.role?.trim() || agentSpace || agent.cwd || machineName ? (
              <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border-outline/70 px-3 py-2 text-[11.5px] text-foreground-secondary">
                {agent.role?.trim() ? (
                  <span className="w-full truncate">{agent.role.trim()}</span>
                ) : null}
                {agentSpace ? (
                  <UnstyledAction
                    onClick={() => setEditOpen(true)}
                    className="inline-flex items-center gap-1 rounded-md border border-border-outline bg-background-secondary/70 px-1.5 py-0.5 text-[11px] font-medium text-foreground-secondary hover:text-foreground"
                  >
                    <span
                      className="size-1.5 rounded-full"
                      style={{ backgroundColor: agentSpace.color || "#2563eb" }}
                    />
                    <span className="max-w-[90px] truncate">{agentSpace.name}</span>
                  </UnstyledAction>
                ) : null}
                {agent.cwd ? (
                  <span className="inline-flex items-center gap-1 rounded-md border border-border-outline/70 bg-background-secondary/50 px-1.5 py-0.5 font-mono text-[10.5px] text-foreground-muted">
                    <Folder size={10} className="opacity-70" />
                    <span className="max-w-[140px] truncate">{shortenCwd(agent.cwd)}</span>
                  </span>
                ) : null}
                {machineName ? (
                  <span className="font-mono text-[10.5px] text-foreground-muted">
                    {machineName}
                  </span>
                ) : null}
              </div>
            ) : null}
            <div className="min-h-0 flex-1 overflow-y-auto bg-background-secondary/35">
        {panelTab === "tasks" ? (
          <div className="mx-auto flex w-full flex-col gap-2.5 px-3 py-3">
            {taskSections.length === 0 ? (
              <CardFrame>
                <CardPanel className="py-10 text-center text-[12.5px] text-foreground-muted">
                  {isZh ? "当前没有待办任务" : "No open tasks"}
                </CardPanel>
              </CardFrame>
            ) : (
              taskSections.map((section) => (
              <React.Fragment key={section.key}>
              <div className="px-1 text-[12px] font-medium text-foreground-muted">
                {section.title}
              </div>
              <CardFrame>
                <div className="flex flex-col gap-1">
                  {section.tasks.map((task) => {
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
                              variant={section.key === "own" ? "outline" : "default"}
                              size="xs"
                              onClick={() => onAssignTask(task, agent)}
                              className="shrink-0"
                            >
                              <Sparkles size={12} />
                              <span>
                                {section.key === "own"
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
              </React.Fragment>
              ))
            )}
          </div>
        ) : null}

        {panelTab === "dossier" ? (
          <div className="h-full min-h-0">
            <PrecisionAgentDossierPanel
              agent={agent}
              activeTerminalId={selectedThreadId ?? null}
              activeThreadTitle={
                selectedThreadId
                  ? threads.find((t) => t.id === selectedThreadId)?.title ?? null
                  : null
              }
              initialTab={focusedDossierTab?.tab}
              initialTabSeq={focusedDossierTab?.seq}
              onEditProfile={() => setEditOpen(true)}
              onOpenBotFather={onOpenBotFather}
            />
          </div>
        ) : null}

        {panelTab === "artifacts" ? (
          <div className="mx-auto flex w-full flex-col gap-2.5 px-3 py-3">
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
          </aside>
        ) : null}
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

      {/* Delete individual conversation confirmation */}
      {onDeleteThread ? (
        <ConfirmDialog
          testId="agent-session-delete-confirm"
          open={deleteTargetThread !== null}
          onClose={() => setDeleteTargetThread(null)}
          onConfirm={() => {
            if (deleteTargetThread) onDeleteThread(deleteTargetThread);
          }}
          title={
            isZh
              ? `删除「${cleanConversationTitle(deleteTargetThread?.title ?? "", agent.name)}」？`
              : `Delete “${cleanConversationTitle(deleteTargetThread?.title ?? "", agent.name)}”?`
          }
          description={
            isZh
              ? "对话和它的终端会关闭，无法恢复。智能体和其他对话不受影响。"
              : "The chat and its terminal are closed. This can't be undone. The Agent and its other chats stay."
          }
          action={isZh ? "删除" : "Delete"}
        />
      ) : null}
    </div>
  );
}
