import React, {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { PanelRight, Plus, Send, Terminal } from "lucide-react";
import {
  isOdkRef,
  type AgentSessionInfo,
  type BrowserStateSnapshot,
  type CloudTaskItem,
  type CloudTaskList,
  type CloudTaskStatus,
  type LocalAgentTaskRecord,
  type LocalAgentTaskStatus,
} from "@offdesk/shared";
import { BootScreen } from "@/components/BootScreen.web";
import {
  getBootstrap,
  getDeviceId,
  listDrafts,
  listTodos,
  type DraftInfo,
  type TodoInfo,
} from "@/lib/api";
import { useCloudWorkspace } from "@/lib/cloudClient";
import { MOCK_CLOUD_TASKS } from "@/lib/cloudMockData";
import { useI18n } from "@/lib/i18n";
import { lazyWithReload } from "@/lib/lazyWithReload";
import {
  localTaskRefStore,
  type LocalTaskRefStore,
} from "@/lib/localTaskRefs";
import {
  enqueueTerminalPrompt,
  steerTerminalPrompt,
} from "@/lib/promptQueueApi";
import { RelayFailoverController } from "@/lib/relayFailover";
import { isTauri, isTauriMobile } from "@/lib/platform";
import {
  getTerminalTranscript,
  mergeTranscriptMessages,
  type TerminalTranscriptMessage,
} from "@/lib/terminalTranscriptApi";
import { useTheme } from "@/lib/theme";
import { usePrecisionHubChat } from "@/lib/usePrecisionHubChat";
import { usePrecisionRemoteFiles } from "@/lib/usePrecisionRemoteFiles";
import {
  formatThreadDisplayRef,
  resolveThreadDotVariant,
  type PrecisionRelayMode,
  type PrecisionRelayStatus,
  type PrecisionStageTab,
} from "./PrecisionDesktopShell.web";
import type {
  FilesMachineOption,
  PrecisionFileNode,
} from "./PrecisionFilesView.web";
import type { TaskDocData } from "./TaskDocStage.web";
import { PrecisionWorkbench } from "./PrecisionWorkbench.web";

export const UI_MODE_STORAGE_KEY = "offdesk:ui-mode";
export type UiMode = "precision" | "legacy";

const LazyTerminalCanvas = lazy(() =>
  lazyWithReload(() =>
    import("./TerminalCanvas.web").then((module) => ({
      default: module.TerminalCanvas,
    })),
  ),
);

function readStoredUiMode(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(UI_MODE_STORAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * Resolve whether the live web entrypoint should render the Precision v3
 * workbench (`"precision"`, default) or the legacy `TerminalCanvas` (`"legacy"`).
 *
 * Precedence:
 * 1. Explicit URL opt-in: `?ui=precision` or `?legacy=0` -> `"precision"`
 * 2. Explicit URL opt-out: `?legacy=1`, `?legacy=true`, or `?ui=legacy` -> `"legacy"`
 * 3. Persisted preference: `localStorage("offdesk:ui-mode") === "legacy"` -> `"legacy"`
 * 4. Default: `"precision"`
 */
export function resolveUiMode(
  search?: string,
  storedMode?: string | null,
): UiMode {
  const rawSearch =
    search !== undefined
      ? search
      : typeof window !== "undefined"
        ? window.location.search
        : "";

  const normalizedSearch = rawSearch.startsWith("?")
    ? rawSearch.slice(1)
    : rawSearch;

  if (normalizedSearch) {
    const params = new URLSearchParams(normalizedSearch);
    const uiParam = params.get("ui")?.trim().toLowerCase();
    const legacyParam = params.get("legacy")?.trim().toLowerCase();

    if (uiParam === "precision" || legacyParam === "0" || legacyParam === "false") {
      return "precision";
    }
    if (uiParam === "legacy" || legacyParam === "1" || legacyParam === "true") {
      return "legacy";
    }
  }

  const effectiveStored =
    storedMode !== undefined ? storedMode : readStoredUiMode();
  if (effectiveStored?.trim().toLowerCase() === "legacy") {
    return "legacy";
  }

  return "precision";
}

export interface CreateLocalSessionInput {
  sessionId?: string;
  title?: string;
  cwd?: string;
  machineId?: string;
  agentKind?: string;
}

/**
 * Seed initial `ODK-*` sessions into an empty `LocalTaskRefStore` so a fresh
 * workspace opens with real persistent `ODK-*` records. Idempotent: if the
 * store already holds records, returns them unchanged.
 */
export function seedDefaultLocalSessions(
  store: LocalTaskRefStore,
): LocalAgentTaskRecord[] {
  const existing = store.list();
  if (existing.length > 0) {
    return existing;
  }

  const localMocks = MOCK_CLOUD_TASKS.filter((task) => task.isLocalOnly);
  return localMocks.map((task) =>
    store.allocate({
      sessionId: task.id,
      title: task.title,
      cwd: "~/workspaces/offdesk",
      machineId: task.machineName ?? "mac-studio-m3",
      agentKind: task.agentName ?? "Claude Code",
      status: task.status,
    }),
  );
}

/**
 * Allocate a fresh persistent `ODK-*` session record in `store`.
 */
export function createLocalSessionRecord(
  store: LocalTaskRefStore,
  input: CreateLocalSessionInput = {},
): LocalAgentTaskRecord {
  const nextSeq = store.getNextSeq();
  const trimmedTitle = input.title?.trim();
  const sessionId =
    input.sessionId?.trim() || `local-session-${nextSeq}-${Date.now()}`;

  return store.allocate({
    sessionId,
    title: trimmedTitle || `New Agent Session #${nextSeq}`,
    cwd: input.cwd?.trim() || "~/workspaces/offdesk",
    machineId: input.machineId?.trim() || "mac-studio-m3",
    agentKind: input.agentKind?.trim() || "Claude Code",
    status: "in-progress",
  });
}

/**
 * Ensure a Cloud or local task has a bound persistent local `ODK-*` session
 * record so clicking `Open Chat` / `Start Chat` focuses a real thread.
 */
export function bindCloudTaskToLocalSession(
  store: LocalTaskRefStore,
  task: CloudTaskItem,
  defaults: { cwd?: string; machineId?: string; agentKind?: string } = {},
): LocalAgentTaskRecord {
  const byId = store.getBySessionId(task.id);
  if (byId) return byId;

  if (isOdkRef(task.ref)) {
    const byRef = store.getByRef(task.ref);
    if (byRef) return byRef;
  }

  const byCloudRef = store.getByCloudRef(task.ref);
  if (byCloudRef) return byCloudRef;

  const allocated = store.allocate({
    sessionId: task.id,
    title: task.title,
    cwd: defaults.cwd ?? "~/workspaces/offdesk",
    machineId: task.machineName ?? defaults.machineId ?? "mac-studio-m3",
    agentKind: task.agentName ?? defaults.agentKind ?? "Claude Code",
    status: task.status,
  });

  if (!task.isLocalOnly && !isOdkRef(task.ref)) {
    const promoted = store.promoteToCloud(allocated.ref, {
      listKey: task.listKey,
      cloudRef: task.ref,
      taskId: task.id,
    });
    if (promoted) return promoted;
  }

  return allocated;
}

/**
 * Promote an existing local `ODK-*` task record to a target Cloud list key.
 */
export function promoteLocalSessionToCloud(
  store: LocalTaskRefStore,
  task: CloudTaskItem,
  targetListKey: string,
  cloudNumber?: number,
): LocalAgentTaskRecord | undefined {
  const existing =
    store.getBySessionId(task.id) ??
    (isOdkRef(task.ref) ? store.getByRef(task.ref) : undefined);

  if (!existing) return undefined;

  const seq = cloudNumber ?? 170 + store.getNextSeq();
  const normalizedKey = targetListKey.trim().toUpperCase();
  const cloudRef = `${normalizedKey}-${seq}`;

  return store.promoteToCloud(existing.ref, {
    listKey: normalizedKey,
    cloudRef,
    taskId: `cloud-${normalizedKey.toLowerCase()}-${seq}`,
  });
}

export interface CloudWorkspaceOverride {
  signedIn?: boolean;
  lists?: CloudTaskList[];
  tasks?: CloudTaskItem[];
  onMoveToCloud?: (
    task: CloudTaskItem,
    targetListKey: string,
  ) => void | Promise<void>;
}

export interface RelayFailoverOverride {
  connected?: boolean;
  machineName?: string;
  mode?: PrecisionRelayMode;
  latencyMs?: number | null;
  onClick?: () => void;
}

export function resolveRelayStatus(
  relayOverride?: RelayFailoverOverride,
  fallbackConnected = true,
): PrecisionRelayStatus {
  const connected = relayOverride?.connected ?? fallbackConnected;
  if (!connected || relayOverride?.mode === "offline") {
    return {
      machineName: relayOverride?.machineName ?? "Offline",
      mode: "offline",
      latencyMs: null,
    };
  }
  return {
    machineName: relayOverride?.machineName ?? "Mac Studio",
    mode: relayOverride?.mode ?? "direct",
    latencyMs:
      relayOverride?.latencyMs !== undefined ? relayOverride.latencyMs : 12,
  };
}

export interface PrecisionLiveBridgeProps {
  /** Optional `LocalTaskRefStore` override (defaults to shared `localTaskRefStore`). */
  taskRefStore?: LocalTaskRefStore;
  /** Optional live Cloud workspace data (`useCloudWorkspace()` integration hook). */
  cloudOverride?: CloudWorkspaceOverride;
  /** Optional live Relay failover state (`RelayFailoverController` integration hook). */
  relayOverride?: RelayFailoverOverride;
  /** Whether to seed default `ODK-*` sessions when the local store is empty. Defaults to `true`. */
  seedIfEmpty?: boolean;
  /** Optional callback for `⌘K` command palette trigger. */
  onOpenCommandPalette?: () => void;
}

interface ThreadChatMessage {
  id: string;
  role: "user" | "agent";
  text: string;
  timestamp: string;
}

function formatClock(date = new Date()): string {
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function mapAgentStatusToLocal(
  status: AgentSessionInfo["status"],
): LocalAgentTaskStatus {
  switch (status) {
    case "starting":
    case "working":
      return "in-progress";
    case "asked":
      return "in-review";
    default:
      return "not-started";
  }
}

function mapTodoStatusToCloud(status: TodoInfo["status"]): CloudTaskStatus {
  if (status === "done") return "done";
  return "not-started";
}

function purgeStaleMockSeedRecords(store: LocalTaskRefStore): void {
  const mockIds = new Set(
    MOCK_CLOUD_TASKS.filter((t) => t.isLocalOnly).map((t) => t.id),
  );
  for (const rec of store.list()) {
    if (mockIds.has(rec.id)) {
      store.remove(rec.id);
    }
  }
}

export function PrecisionLiveBridge({
  taskRefStore = localTaskRefStore,
  cloudOverride,
  relayOverride,
  seedIfEmpty = false,
  onOpenCommandPalette,
}: PrecisionLiveBridgeProps) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";
  const { locale, t } = useI18n();
  const isZh = locale === "zh-CN";

  const records = useSyncExternalStore(
    taskRefStore.subscribe,
    taskRefStore.getSnapshot,
    taskRefStore.getSnapshot,
  );

  const [hubSnapshot, setHubSnapshot] = useState<BrowserStateSnapshot | null>(
    null,
  );
  const [hubTodos, setHubTodos] = useState<TodoInfo[]>([]);
  const [hubDrafts, setHubDrafts] = useState<DraftInfo[]>([]);

  useEffect(() => {
    if (seedIfEmpty) {
      if (taskRefStore.list().length === 0) {
        seedDefaultLocalSessions(taskRefStore);
      }
      return;
    }
    purgeStaleMockSeedRecords(taskRefStore);
  }, [seedIfEmpty, taskRefStore]);

  // Hydrate real data from the connected Mac mini / remote Hub via authenticated api.ts
  const syncFromRealHub = useCallback(async () => {
    try {
      const [snapshot, todos, drafts] = await Promise.all([
        getBootstrap(getDeviceId()).catch(() => null),
        listTodos().catch(() => [] as TodoInfo[]),
        listDrafts().catch(() => [] as DraftInfo[]),
      ]);

      if (snapshot) {
        setHubSnapshot(snapshot);
        const sessions = snapshot.agent_sessions ?? [];
        for (const s of sessions) {
          const existing = taskRefStore.getBySessionId(s.id);
          const nextStatus = mapAgentStatusToLocal(s.status);
          if (!existing) {
            taskRefStore.allocate({
              sessionId: s.id,
              title: s.title || s.cwd || s.agent_kind,
              cwd: s.cwd || "~",
              machineId: s.machine_id,
              agentKind: s.agent_kind,
              status: nextStatus,
            });
          } else {
            taskRefStore.update(s.id, {
              title: s.title || existing.title,
              cwd: s.cwd || existing.cwd,
              machineId: s.machine_id || existing.machineId,
              status: nextStatus,
            });
          }
        }
        // If there are no dedicated agent_sessions yet, also surface live Hub terminals/agent_runs
        if (sessions.length === 0) {
          for (const term of snapshot.terminals ?? []) {
            if (!taskRefStore.getBySessionId(term.id)) {
              taskRefStore.allocate({
                sessionId: term.id,
                title: term.title || term.cwd || "Terminal",
                cwd: term.cwd || "~",
                machineId: term.machine_id,
                agentKind: "terminal",
                status: "in-progress",
              });
            }
          }
        }
      }

      if (Array.isArray(todos)) {
        setHubTodos(todos);
      }
      if (Array.isArray(drafts)) {
        setHubDrafts(drafts);
      }
    } catch {
      // Non-fatal: Hub may be offline or not configured yet
    }
  }, [taskRefStore]);

  useEffect(() => {
    void syncFromRealHub();
  }, [syncFromRealHub]);

  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [composerValue, setComposerValue] = useState("");
  const [transcriptsByThread, setTranscriptsByThread] = useState<
    Record<string, TerminalTranscriptMessage[]>
  >({});
  const [transcriptLoadingId, setTranscriptLoadingId] = useState<string | null>(
    null,
  );
  const [answeredQuestions, setAnsweredQuestions] = useState<
    Record<string, string>
  >({});
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const transcriptTailRef = useRef<Record<string, string>>({});

  const effectiveActiveThread = useMemo(() => {
    if (records.length === 0) return null;
    if (activeThreadId) {
      const found = records.find(
        (r) => r.id === activeThreadId || r.ref === activeThreadId,
      );
      if (found) return found;
    }
    return records[0] ?? null;
  }, [activeThreadId, records]);

  // Fetch & incrementally poll real terminal conversation transcript for the active thread
  const pollActiveTranscript = useCallback(
    async (
      thread: LocalAgentTaskRecord,
      opts?: { initial?: boolean; signal?: AbortSignal },
    ) => {
      if (!thread.machineId || !thread.id) return;
      const after = opts?.initial
        ? undefined
        : transcriptTailRef.current[thread.id];
      if (opts?.initial) {
        setTranscriptLoadingId(thread.id);
      }
      try {
        const res = await getTerminalTranscript(thread.machineId, thread.id, {
          after,
          limit: 200,
          signal: opts?.signal,
        });
        if (res.messages.length > 0) {
          setTranscriptsByThread((prev) => {
            const merged = mergeTranscriptMessages(
              prev[thread.id] ?? [],
              res.messages,
              400,
            );
            const last = merged[merged.length - 1];
            if (last && !last.id.startsWith("optimistic-")) {
              transcriptTailRef.current[thread.id] = last.id;
            }
            return { ...prev, [thread.id]: merged };
          });
        }
      } catch {
        // Terminal may not have a JSONL agent transcript yet (plain shell)
      } finally {
        if (opts?.initial) {
          setTranscriptLoadingId((cur) => (cur === thread.id ? null : cur));
        }
      }
    },
    [],
  );

  useEffect(() => {
    if (!effectiveActiveThread) return;
    const controller = new AbortController();
    const hasExisting =
      (transcriptsByThread[effectiveActiveThread.id]?.length ?? 0) > 0;
    void pollActiveTranscript(effectiveActiveThread, {
      initial: !hasExisting,
      signal: controller.signal,
    });
    const timer = window.setInterval(() => {
      void pollActiveTranscript(effectiveActiveThread, {
        initial: false,
        signal: controller.signal,
      });
    }, 2500);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [effectiveActiveThread?.id, effectiveActiveThread?.machineId, pollActiveTranscript]);

  const activeTranscriptCount = effectiveActiveThread
    ? (transcriptsByThread[effectiveActiveThread.id]?.length ?? 0)
    : 0;

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [effectiveActiveThread?.id, activeTranscriptCount]);

  const cloudWorkspace = useCloudWorkspace({ fallbackToMock: false });
  const hubChat = usePrecisionHubChat({ taskRefStore });

  const resolvedMachines = useMemo(() => {
    if (hubSnapshot && hubSnapshot.machines.length > 0) {
      return hubSnapshot.machines.map((m) => ({
        id: m.id,
        name: m.name || m.id,
        online: true,
      }));
    }
    return hubChat.hubStatus.machines;
  }, [hubChat.hubStatus.machines, hubSnapshot]);

  const primaryMachine = useMemo(
    () =>
      resolvedMachines.find((m) => m.online) ?? resolvedMachines[0] ?? null,
    [resolvedMachines],
  );

  const effectiveHubConnected =
    Boolean(hubSnapshot) || hubChat.hubStatus.connected;

  const remoteFiles = usePrecisionRemoteFiles({
    machineId: primaryMachine?.id ?? hubChat.hubStatus.machineId,
    enabled: effectiveHubConnected,
  });

  const relayControllerRef = useRef<RelayFailoverController | null>(null);
  if (!relayControllerRef.current) {
    const controller = new RelayFailoverController();
    controller.recordProbeSuccess("lan-p2p", 12);
    controller.recordProbeSuccess("cloud-relay", 46);
    relayControllerRef.current = controller;
  }

  useEffect(() => {
    const controller = relayControllerRef.current;
    if (!controller) return;
    if (hubChat.hubStatus.connected && hubChat.hubStatus.latencyMs !== null) {
      controller.recordProbeSuccess("lan-p2p", hubChat.hubStatus.latencyMs);
    }
  }, [hubChat.hubStatus.connected, hubChat.hubStatus.latencyMs]);

  const relayStatus = useMemo(() => {
    if (relayOverride) {
      return resolveRelayStatus(relayOverride, true);
    }
    const controller = relayControllerRef.current!;
    const activeRoute = controller.getActiveRoute();
    const metrics = controller.getMetrics(activeRoute);
    const liveLatency =
      hubChat.hubStatus.latencyMs !== null
        ? Math.round(hubChat.hubStatus.latencyMs)
        : metrics.rttMs !== null
          ? Math.round(metrics.rttMs)
          : null;
    return resolveRelayStatus(
      {
        connected: effectiveHubConnected,
        machineName: primaryMachine?.name ?? (isZh ? "未连接 Hub" : "No Hub"),
        mode: effectiveHubConnected
          ? activeRoute === "lan-p2p"
            ? "direct"
            : "encrypted"
          : "offline",
        latencyMs: effectiveHubConnected ? liveLatency : null,
      },
      effectiveHubConnected,
    );
  }, [
    effectiveHubConnected,
    hubChat.hubStatus.latencyMs,
    isZh,
    primaryMachine?.name,
    relayOverride,
  ]);

  const messagesByThread = hubChat.messagesByThread;

  const filesMachines = useMemo<FilesMachineOption[] | undefined>(() => {
    if (resolvedMachines.length === 0) {
      return undefined;
    }
    const relayMode = relayStatus.mode === "encrypted" ? "encrypted" : "direct";
    return resolvedMachines.map((m) => ({
      id: m.id,
      label: m.name,
      host: m.id,
      online: m.online,
      relayMode,
    }));
  }, [relayStatus.mode, resolvedMachines]);

  const filesTreesByMachine = useMemo<
    Record<string, PrecisionFileNode[]> | undefined
  >(() => {
    const machineId = primaryMachine?.id ?? hubChat.hubStatus.machineId;
    if (!remoteFiles.isLive || !machineId || remoteFiles.entries.length === 0) {
      return undefined;
    }
    return { [machineId]: remoteFiles.entries };
  }, [
    hubChat.hubStatus.machineId,
    primaryMachine?.id,
    remoteFiles.entries,
    remoteFiles.isLive,
  ]);

  const hubConnected = relayStatus.mode !== "offline";

  // Build real Multi-List tasks from Mac mini Hub Todos + optional real offdesk.so Cloud
  const { mergedLists, mergedTasks } = useMemo(() => {
    const hubTaskItems: CloudTaskItem[] = hubTodos.map((todo, idx) => ({
      id: todo.id,
      ref: `ODK-${idx + 1}`,
      listKey: todo.project_group
        ? todo.project_group.toUpperCase().slice(0, 6)
        : "ODK",
      title: todo.title,
      status: mapTodoStatusToCloud(todo.status),
      isLocalOnly: true,
      machineName: primaryMachine?.name,
    }));

    const hubGroupLists = new Map<string, CloudTaskList>();
    hubGroupLists.set("local-odk", {
      id: "local-odk",
      orgSlug: "local",
      key: "ODK",
      name: isZh ? "本机 & Hub 任务" : "Local & Hub Tasks",
      kind: "personal",
      openCount:
        records.length +
        hubTaskItems.filter((t) => t.listKey === "ODK" && t.status !== "done")
          .length,
    });
    for (const todo of hubTodos) {
      if (!todo.project_group) continue;
      const listKey = todo.project_group.toUpperCase().slice(0, 6);
      const listId = `hub:${todo.project_group}`;
      const isOpen = todo.status !== "done";
      const prev = hubGroupLists.get(listId);
      if (prev) {
        if (isOpen) prev.openCount += 1;
      } else {
        hubGroupLists.set(listId, {
          id: listId,
          orgSlug: "hub",
          key: listKey,
          name: todo.project_group,
          kind: "personal",
          openCount: isOpen ? 1 : 0,
        });
      }
    }

    const lists: CloudTaskList[] = [
      ...Array.from(hubGroupLists.values()),
      ...cloudWorkspace.lists.filter((l) => l.id !== "local-odk"),
    ];
    const tasks: CloudTaskItem[] = [...hubTaskItems, ...cloudWorkspace.tasks];
    return { mergedLists: lists, mergedTasks: tasks };
  }, [
    cloudWorkspace.lists,
    cloudWorkspace.tasks,
    hubTodos,
    isZh,
    primaryMachine?.name,
    records.length,
  ]);

  const activeTaskDocData = useMemo<TaskDocData | undefined>(() => {
    const topDraft = hubDrafts[0];
    if (topDraft) {
      return {
        ref: topDraft.project_group
          ? topDraft.project_group.toUpperCase().slice(0, 6)
          : "DOC",
        title: topDraft.title || (isZh ? "未命名文档" : "Untitled Doc"),
        status: "in-progress",
        machineName: primaryMachine?.name,
        specMarkdown: topDraft.content || "",
        checklist: [],
        comments: [],
      };
    }
    return {
      ref: "ODK",
      title: isZh ? "暂无 Hub 文档" : "No Hub Docs Yet",
      status: "not-started",
      machineName: primaryMachine?.name,
      specMarkdown: isZh
        ? "当前连接的 Hub 中还没有文档草稿。你可以在 Agent 对话中生成或同步文档。"
        : "No drafts found on the connected Hub yet. Create or sync docs from an Agent session.",
      checklist: [],
      comments: [],
    };
  }, [hubDrafts, isZh, primaryMachine?.name]);

  const cloudSignedIn =
    cloudOverride?.signedIn ??
    (cloudWorkspace.status === "connected" ||
      hubTodos.length > 0 ||
      effectiveHubConnected);
  const cloudLists = cloudOverride?.lists ?? mergedLists;
  const cloudTasks = cloudOverride?.tasks ?? mergedTasks;

  const handleCreateSession = useCallback(
    (input?: CreateLocalSessionInput) => {
      const created = createLocalSessionRecord(taskRefStore, input);
      setActiveThreadId(created.id);
      return created;
    },
    [taskRefStore],
  );

  const handleOpenTaskChat = useCallback(
    (task: CloudTaskItem) => {
      const bound = bindCloudTaskToLocalSession(taskRefStore, task, {
        machineId: relayStatus.machineName,
      });
      setActiveThreadId(bound.id);
    },
    [relayStatus.machineName, taskRefStore],
  );

  const handleMoveToCloud = useCallback(
    (task: CloudTaskItem, targetListKey: string) => {
      if (cloudOverride?.onMoveToCloud) {
        void cloudOverride.onMoveToCloud(task, targetListKey);
        return;
      }
      if (cloudWorkspace.status === "connected" && isOdkRef(task.ref)) {
        const targetList = cloudWorkspace.lists.find(
          (l) => l.key.toUpperCase() === targetListKey.toUpperCase(),
        );
        void cloudWorkspace
          .promoteLocalTask({
            localRef: task.ref,
            title: task.title,
            targetListId: targetList?.id ?? targetListKey,
          })
          .then((res) => {
            taskRefStore.promoteToCloud(task.ref, {
              listKey: targetListKey.toUpperCase(),
              cloudRef: res.cloudRef,
              taskId: res.taskId,
            });
          })
          .catch(() => {
            promoteLocalSessionToCloud(taskRefStore, task, targetListKey);
          });
        return;
      }
      promoteLocalSessionToCloud(taskRefStore, task, targetListKey);
    },
    [cloudOverride, cloudWorkspace, taskRefStore],
  );

  const handleReferenceFileInChat = useCallback((path: string) => {
    setComposerValue((prev) => {
      const prefix = prev.trim().length > 0 ? `${prev.trim()} ` : "";
      return `${prefix}@${path} `;
    });
  }, []);

  const handleStartAgentInFolder = useCallback(
    (machineId: string, folderPath: string) => {
      void hubChat
        .startSessionInFolder(machineId, folderPath)
        .then((res) => {
          setActiveThreadId(res.localRecord.id);
        });
    },
    [hubChat],
  );

  const sendPromptToLiveTerminal = useCallback(
    async (targetThread: LocalAgentTaskRecord, text: string) => {
      const now = Date.now();
      const optimisticMsg: TerminalTranscriptMessage = {
        id: `optimistic-${now}`,
        role: "user",
        text,
        at_ms: now,
      };
      setTranscriptsByThread((prev) => ({
        ...prev,
        [targetThread.id]: [...(prev[targetThread.id] ?? []), optimisticMsg],
      }));
      try {
        await steerTerminalPrompt(targetThread.id, text, getDeviceId());
      } catch {
        try {
          await enqueueTerminalPrompt(targetThread.id, text);
        } catch {
          // Non-fatal: fall through to hubChat dispatch
          void hubChat.sendMessage(targetThread, text);
          return;
        }
      }
      window.setTimeout(() => {
        void pollActiveTranscript(targetThread, { initial: false });
      }, 650);
      window.setTimeout(() => {
        void pollActiveTranscript(targetThread, { initial: false });
      }, 1800);
    },
    [hubChat, pollActiveTranscript],
  );

  const handleSendMessage = useCallback(
    (thread: LocalAgentTaskRecord | null) => {
      const text = composerValue.trim();
      if (!text) return;

      const targetThread =
        thread ??
        handleCreateSession({
          title: text.slice(0, 64),
          machineId: primaryMachine?.id ?? hubChat.hubStatus.machineId ?? relayStatus.machineName,
        });

      setComposerValue("");
      const isLiveTerminal =
        targetThread.agentKind === "terminal" ||
        Boolean(hubSnapshot?.terminals?.some((t) => t.id === targetThread.id));
      if (isLiveTerminal) {
        void sendPromptToLiveTerminal(targetThread, text);
      } else {
        void hubChat.sendMessage(targetThread, text);
      }
    },
    [
      composerValue,
      handleCreateSession,
      hubChat,
      hubSnapshot?.terminals,
      primaryMachine?.id,
      relayStatus.machineName,
      sendPromptToLiveTerminal,
    ],
  );

  const renderChat = useCallback(
    ({
      activeThread,
      onSelectStageTab,
      stageOpen,
      onToggleStage,
    }: {
      activeThread: LocalAgentTaskRecord | null;
      activeStageTab: PrecisionStageTab;
      onSelectStageTab: (tab: PrecisionStageTab) => void;
      stageOpen: boolean;
      onToggleStage: () => void;
    }) => {
      const displayRef = activeThread
        ? formatThreadDisplayRef(activeThread)
        : "ODK";
      const dotVariant = activeThread
        ? resolveThreadDotVariant(activeThread.status)
        : "idle";
      const threadMessages = activeThread
        ? (messagesByThread[activeThread.id] ?? [])
        : [];
      const transcriptMessages = activeThread
        ? (transcriptsByThread[activeThread.id] ?? [])
        : [];
      const isLoadingTranscript =
        Boolean(activeThread) && transcriptLoadingId === activeThread?.id;

      return (
        <div
          data-testid="precision-live-chat"
          data-theme-mode={isDark ? "dark" : "light"}
          style={{
            display: "flex",
            flexDirection: "column",
            height: "100%",
            minHeight: 0,
            background: "rgb(var(--color-bg-0))",
            color: "rgb(var(--color-fg-0))",
          }}
        >
          {/* Chat Header (Coss CardFrame muted header -> curves into pure white CardPanel below) */}
          <div
            data-tauri-drag-region={isTauri() && !isTauriMobile() ? true : undefined}
            style={
              {
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                height: 48,
                padding: "0 16px",
                flexShrink: 0,
                userSelect: "none",
                ...(isTauri() && !isTauriMobile()
                  ? { WebkitAppRegion: "drag" }
                  : null),
              } as React.CSSProperties
            }
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                minWidth: 0,
              }}
            >
              <span
                className={
                  dotVariant === "idle" ? "odk-dot" : `odk-dot ${dotVariant}`
                }
                aria-hidden="true"
              />
              <span
                style={{
                  fontFamily: "var(--font-mono)",
                  fontSize: 12,
                  fontWeight: 600,
                  color: "rgb(var(--color-fg-1))",
                  flexShrink: 0,
                }}
              >
                {displayRef}
              </span>
              <span
                style={{
                  fontSize: 14,
                  fontWeight: 600,
                  color: "rgb(var(--color-fg-0))",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {activeThread?.title ??
                  (isZh ? "新建本地会话" : "Start a local session")}
              </span>
            </div>

            <div
              style={
                {
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  flexShrink: 0,
                  WebkitAppRegion: "no-drag",
                } as React.CSSProperties
              }
            >
              <button
                type="button"
                data-testid="precision-new-session-btn"
                onClick={() => handleCreateSession()}
                style={
                  {
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 5,
                    height: 30,
                    padding: "0 11px",
                    borderRadius: 8,
                    border: "1px solid rgb(var(--color-line-soft))",
                    background: "rgb(var(--color-bg-2))",
                    color: "rgb(var(--color-fg-0))",
                    fontSize: 13,
                    fontWeight: 500,
                    cursor: "pointer",
                    flexShrink: 0,
                    boxShadow: "0 1px 2px rgb(0 0 0 / 0.05)",
                    WebkitAppRegion: "no-drag",
                  } as React.CSSProperties
                }
                title={isZh ? "新建 ODK 会话" : "New ODK session"}
              >
                <Plus size={13} strokeWidth={2} />
                <span>{isZh ? "新会话" : "New"}</span>
              </button>

              {!stageOpen ? (
                <button
                  type="button"
                  data-testid="precision-stage-expand"
                  onClick={onToggleStage}
                  aria-label={isZh ? "展开右侧工具面板" : "Open stage panel"}
                  title={isZh ? "展开画布 / 文档 / 文件 / 终端" : "Open Canvas / Doc / Files / Terminal"}
                  style={
                    {
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: 30,
                      height: 30,
                      borderRadius: 8,
                      border: "1px solid rgb(var(--color-line-soft))",
                      background: "rgb(var(--color-bg-2))",
                      color: "rgb(var(--color-fg-1))",
                      cursor: "pointer",
                      boxShadow: "0 1px 2px rgb(0 0 0 / 0.05)",
                      WebkitAppRegion: "no-drag",
                    } as React.CSSProperties
                  }
                >
                  <PanelRight size={15} strokeWidth={1.75} />
                </button>
              ) : null}
            </div>
          </div>

          {/* Coss UI Inner White CardPanel (rounded-t-xl 12px flush with -1px overlap) */}
          <div
            style={{
              flex: 1,
              minHeight: 0,
              display: "flex",
              flexDirection: "column",
              margin: "0 -1px -1px -1px",
              borderTop: "1px solid rgb(var(--color-line-soft))",
              borderRadius: "12px 12px 0 0",
              background: "rgb(var(--color-bg-2))",
              backgroundClip: "padding-box",
              boxShadow: "0 -1px 2px rgb(0 0 0 / 0.02)",
              overflow: "hidden",
            }}
          >
          {/* Flat flush session context strip (exact 40px height matching LiveCanvasStage header) */}
          {activeThread ? (
            <div
              style={{
                boxSizing: "border-box",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                height: 40,
                padding: "0 16px",
                borderBottom: "1px solid rgb(var(--color-line-soft))",
                background: "rgb(var(--color-bg-2))",
                fontSize: 12.5,
                lineHeight: "18px",
                color: "rgb(var(--color-fg-2))",
                flexShrink: 0,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  minWidth: 0,
                  overflow: "hidden",
                }}
              >
                <span
                  style={{
                    fontFamily: "var(--font-mono)",
                    fontSize: 11,
                    color: "rgb(var(--color-fg-1))",
                    flexShrink: 0,
                  }}
                >
                  {activeThread.agentKind} · {activeThread.machineId}
                </span>
                <span
                  style={{
                    fontFamily: "var(--font-mono)",
                    fontSize: 11,
                    color: "rgb(var(--color-fg-3))",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {activeThread.cwd}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onSelectStageTab("terminal")}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  border: "none",
                  background: "transparent",
                  color: "var(--color-brand, #4F46E5)",
                  fontSize: 11.5,
                  fontWeight: 500,
                  cursor: "pointer",
                  padding: 0,
                  flexShrink: 0,
                }}
              >
                <Terminal size={12} />
                <span>{t("stage.terminal")}</span>
              </button>
            </div>
          ) : null}

          {/* Chat Thread Stream (real terminal transcript + live agent messages) */}
          <div
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: "auto",
              padding: "16px 16px",
              display: "flex",
              flexDirection: "column",
              gap: 14,
            }}
          >
            {isLoadingTranscript && transcriptMessages.length === 0 ? (
              <div
                style={{
                  padding: "12px 2px",
                  fontSize: 13.5,
                  color: "rgb(var(--color-fg-3))",
                }}
              >
                {isZh ? "正在同步终端对话记录…" : "Syncing terminal conversation…"}
              </div>
            ) : transcriptMessages.length > 0 ? (
              transcriptMessages.map((msg) => {
                const timeStr = msg.at_ms
                  ? formatClock(new Date(msg.at_ms))
                  : "";

                if (msg.role === "user") {
                  return (
                    <div
                      key={msg.id}
                      style={{
                        alignSelf: "flex-end",
                        maxWidth: "86%",
                        padding: "10px 14px",
                        borderRadius: 12,
                        border: "1px solid rgb(var(--color-line-soft))",
                        background: "rgb(var(--color-bg-0))",
                        fontSize: 14,
                        lineHeight: "21px",
                        color: "rgb(var(--color-fg-0))",
                        whiteSpace: "pre-wrap",
                        wordBreak: "break-word",
                      }}
                    >
                      <div>{msg.text}</div>
                      {timeStr ? (
                        <div
                          style={{
                            marginTop: 4,
                            fontSize: 11,
                            fontFamily: "var(--font-mono)",
                            color: "rgb(var(--color-fg-3))",
                            textAlign: "right",
                          }}
                        >
                          {timeStr}
                        </div>
                      ) : null}
                    </div>
                  );
                }

                if (msg.role === "tool") {
                  const cleanedToolText =
                    msg.tool_name &&
                    msg.text
                      .toLowerCase()
                      .startsWith(`${msg.tool_name.toLowerCase()}:`)
                      ? msg.text.slice(msg.tool_name.length + 1).trim()
                      : msg.text;
                  return (
                    <div
                      key={msg.id}
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 8,
                        alignSelf: "stretch",
                      }}
                    >
                      {cleanedToolText || msg.tool_name ? (
                        <div
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 8,
                            maxWidth: "100%",
                            padding: "5px 10px",
                            borderRadius: 8,
                            border: "1px solid rgb(var(--color-line-soft))",
                            background: "rgb(var(--color-bg-0))",
                            fontFamily: "var(--font-mono)",
                            fontSize: 12,
                            color: "rgb(var(--color-fg-2))",
                          }}
                        >
                          <span className="odk-dot" aria-hidden="true" />
                          {msg.tool_name ? (
                            <span
                              style={{
                                fontWeight: 600,
                                color: "rgb(var(--color-fg-1))",
                                flexShrink: 0,
                              }}
                            >
                              {msg.tool_name}
                            </span>
                          ) : null}
                          {cleanedToolText ? (
                            <span
                              style={{
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {cleanedToolText}
                            </span>
                          ) : null}
                        </div>
                      ) : null}

                      {msg.plan && msg.plan.length > 0 ? (
                        <div
                          style={{
                            padding: "10px 12px",
                            borderRadius: 10,
                            border: "1px solid rgb(var(--color-line-soft))",
                            background: "rgb(var(--color-bg-0))",
                            display: "flex",
                            flexDirection: "column",
                            gap: 6,
                          }}
                        >
                          {msg.plan.map((step, sIdx) => (
                            <div
                              key={sIdx}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: 8,
                                fontSize: 13,
                                color:
                                  step.status === "completed"
                                    ? "rgb(var(--color-fg-3))"
                                    : "rgb(var(--color-fg-0))",
                                textDecoration:
                                  step.status === "completed"
                                    ? "line-through"
                                    : "none",
                              }}
                            >
                              <span
                                className={
                                  step.status === "completed"
                                    ? "odk-dot ok"
                                    : step.status === "in_progress"
                                      ? "odk-dot run"
                                      : "odk-dot"
                                }
                              />
                              <span>{step.title}</span>
                            </div>
                          ))}
                        </div>
                      ) : null}

                      {msg.questions && msg.questions.length > 0 && activeThread ? (
                        <div
                          style={{
                            padding: "12px 14px",
                            borderRadius: 12,
                            border: "1px solid rgb(var(--color-line-soft))",
                            background: "rgb(var(--color-bg-0))",
                            display: "flex",
                            flexDirection: "column",
                            gap: 10,
                          }}
                        >
                          {msg.questions.map((q, qIdx) => {
                            const qKey = `${msg.id}:${qIdx}`;
                            const chosen = answeredQuestions[qKey];
                            return (
                              <div
                                key={qKey}
                                style={{
                                  display: "flex",
                                  flexDirection: "column",
                                  gap: 8,
                                }}
                              >
                                <div
                                  style={{
                                    fontSize: 13.5,
                                    fontWeight: 500,
                                    color: "rgb(var(--color-fg-0))",
                                  }}
                                >
                                  {q.question}
                                </div>
                                <div
                                  style={{
                                    display: "flex",
                                    flexWrap: "wrap",
                                    gap: 6,
                                  }}
                                >
                                  {q.options.map((opt) => {
                                    const isSelected = chosen === opt.label;
                                    return (
                                      <button
                                        key={opt.label}
                                        type="button"
                                        className={
                                          isSelected
                                            ? "odk-btn odk-btn--sm odk-btn--primary"
                                            : "odk-btn odk-btn--sm"
                                        }
                                        disabled={Boolean(chosen)}
                                        onClick={() => {
                                          setAnsweredQuestions((prev) => ({
                                            ...prev,
                                            [qKey]: opt.label,
                                          }));
                                          void sendPromptToLiveTerminal(
                                            activeThread,
                                            opt.label,
                                          );
                                        }}
                                      >
                                        {opt.label}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  );
                }

                // Agent prose reply
                return (
                  <div
                    key={msg.id}
                    style={{
                      alignSelf: "stretch",
                      fontSize: 14,
                      lineHeight: "22px",
                      color: "rgb(var(--color-fg-0))",
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                    }}
                  >
                    <div>{msg.text}</div>
                    {timeStr ? (
                      <div
                        style={{
                          marginTop: 4,
                          fontSize: 11,
                          fontFamily: "var(--font-mono)",
                          color: "rgb(var(--color-fg-3))",
                        }}
                      >
                        {timeStr}
                      </div>
                    ) : null}
                  </div>
                );
              })
            ) : threadMessages.length === 0 ? (
              <div
                style={{
                  padding: "12px 2px",
                  fontSize: 13.5,
                  lineHeight: "21px",
                  color: "rgb(var(--color-fg-3))",
                }}
              >
                {t("tasks.defaultRefHint")}
              </div>
            ) : (
              threadMessages.map((msg) => (
                <div
                  key={msg.id}
                  style={{
                    alignSelf: msg.role === "user" ? "flex-end" : "flex-start",
                    maxWidth: "88%",
                    padding: "10px 14px",
                    borderRadius: 12,
                    border: "1px solid rgb(var(--color-line-soft))",
                    background:
                      msg.role === "user"
                        ? "rgb(var(--color-bg-0))"
                        : "rgb(var(--color-bg-1))",
                    fontSize: 14,
                    lineHeight: "21px",
                    color: "rgb(var(--color-fg-0))",
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                  }}
                >
                  <div>{msg.text}</div>
                  <div
                    style={{
                      marginTop: 4,
                      fontSize: 11,
                      fontFamily: "var(--font-mono)",
                      color: "rgb(var(--color-fg-3))",
                    }}
                  >
                    {msg.timestamp}
                  </div>
                </div>
              ))
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSendMessage(activeThread);
            }}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "10px 14px",
              borderTop: "1px solid rgb(var(--color-line-soft))",
              background: "rgb(var(--color-bg-0))",
              flexShrink: 0,
            }}
          >
            <input
              type="text"
              value={composerValue}
              onChange={(e) => setComposerValue(e.target.value)}
              placeholder={
                isZh
                  ? `向 ${displayRef} 发送指令…`
                  : `Message ${displayRef}…`
              }
              aria-label={isZh ? "发送消息" : "Send message"}
              style={{
                flex: 1,
                minWidth: 0,
                height: 36,
                padding: "0 12px",
                borderRadius: 8,
                border: "1px solid rgb(var(--color-line))",
                background: "rgb(var(--color-bg-1))",
                color: "rgb(var(--color-fg-0))",
                fontSize: 13,
                outline: "none",
              }}
            />
            <button
              type="submit"
              disabled={!composerValue.trim()}
              aria-label={isZh ? "发送" : "Send"}
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                width: 36,
                height: 36,
                borderRadius: 8,
                border: "none",
                background: "var(--color-brand, #4F46E5)",
                color: "#FFFFFF",
                opacity: composerValue.trim() ? 1 : 0.45,
                cursor: composerValue.trim() ? "pointer" : "default",
                flexShrink: 0,
              }}
            >
              <Send size={15} strokeWidth={2} />
            </button>
          </form>
          </div>
        </div>
      );
    },
    [
      answeredQuestions,
      composerValue,
      handleCreateSession,
      handleSendMessage,
      isDark,
      isZh,
      messagesByThread,
      sendPromptToLiveTerminal,
      t,
      transcriptLoadingId,
      transcriptsByThread,
    ],
  );

  const renderTerminal = useCallback(
    () => (
      <div
        data-testid="precision-live-terminal-slot"
        style={{ width: "100%", height: "100%", minHeight: 0 }}
      >
        <Suspense fallback={<BootScreen step="hub" />}>
          <LazyTerminalCanvas embedded />
        </Suspense>
      </div>
    ),
    [],
  );

  return (
    <PrecisionWorkbench
      cloudSignedIn={cloudSignedIn}
      hubConnected={hubConnected}
      taskRefStore={taskRefStore}
      threads={records}
      activeThreadId={activeThreadId}
      onSelectThread={(record) => setActiveThreadId(record.id)}
      relay={relayStatus}
      onRelayClick={
        relayOverride?.onClick ??
        (() => {
          void hubChat.refresh();
          void syncFromRealHub();
        })
      }
      cloudLists={cloudLists}
      cloudTasks={cloudTasks}
      cloudWorkspace={cloudWorkspace}
      filesMachines={filesMachines}
      filesTreesByMachine={filesTreesByMachine}
      taskDocData={activeTaskDocData}
      onMoveToCloud={handleMoveToCloud}
      onOpenTaskChat={handleOpenTaskChat}
      renderChat={renderChat}
      renderTerminal={renderTerminal}
      onOpenCommandPalette={onOpenCommandPalette}
      onReferenceFileInChat={handleReferenceFileInChat}
      onStartAgentInFolder={handleStartAgentInFolder}
    />
  );
}

export default PrecisionLiveBridge;
