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
import { PanelRight, SlidersHorizontal, Terminal } from "lucide-react";
import {
  formatOdkRef,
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
  assignLocalTaskRef,
  destroyTerminal,
  getBootstrap,
  getDeviceId,
  listDrafts,
  listLocalTaskRefs,
  listTodos,
  promoteLocalTaskRefApi,
  requestControl,
  type DraftInfo,
  type HubLocalTaskRefRecord,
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
  getTerminalPromptQueue,
  removeQueuedTerminalPrompt,
  steerTerminalPrompt,
  type QueuedPromptInfo,
} from "@/lib/promptQueueApi";
import { RelayFailoverController } from "@/lib/relayFailover";
import { isTauri, isTauriMobile } from "@/lib/platform";
import {
  adoptTerminalBot,
  archiveTerminalBot,
  listTerminalBots,
  startAgentRun,
  type TerminalBot,
} from "@/lib/terminalBotsApi";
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
  type PrecisionAgentMember,
  type PrecisionRelayMode,
  type PrecisionRelayStatus,
  type PrecisionStageTab,
} from "./PrecisionDesktopShell.web";
import type {
  FilesMachineOption,
  PrecisionFileNode,
} from "./PrecisionFilesView.web";
import type { TaskDocData } from "./TaskDocStage.web";
import {
  PrecisionChatPane,
  type ChatAgentActivity,
} from "./PrecisionChatPane.web";
import { PrecisionWorkbench } from "./PrecisionWorkbench.web";
import {
  isLocalHubUrl,
  PrecisionConnectionDialog,
} from "./PrecisionConnectionDialog.web";
import { useSecureConnectionStatus } from "@/lib/secureTransport";
import {
  PrecisionNewChatDialog,
  type NewChatSubmitPayload,
} from "./PrecisionNewChatDialog.web";
import {
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from "./ui";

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
  const [hubBots, setHubBots] = useState<TerminalBot[]>([]);
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newChatDefaultAgent, setNewChatDefaultAgent] = useState(false);
  const [connectionDialogOpen, setConnectionDialogOpen] = useState(false);
  const secureConnection = useSecureConnectionStatus();
  const [adoptDialog, setAdoptDialog] = useState<{
    record: LocalAgentTaskRecord;
    name: string;
    role: string;
    saving: boolean;
    error: string | null;
  } | null>(null);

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
      const [snapshot, todos, drafts, bots, hubRefs] = await Promise.all([
        getBootstrap(getDeviceId()).catch(() => null),
        listTodos().catch(() => [] as TodoInfo[]),
        listDrafts().catch(() => [] as DraftInfo[]),
        listTerminalBots({ kind: "all" }).catch(() => [] as TerminalBot[]),
        listLocalTaskRefs().catch(() => null as HubLocalTaskRefRecord[] | null),
      ]);

      if (snapshot) {
        setHubSnapshot(snapshot);
        const sessions = snapshot.agent_sessions ?? [];
        const liveItems: {
          id: string;
          title: string;
          cwd: string;
          machineId: string;
          agentKind: string;
          status: LocalAgentTaskStatus;
          createdAt: number;
        }[] =
          sessions.length > 0
            ? sessions.map((s) => ({
                id: s.id,
                title: s.title || s.cwd || s.agent_kind,
                cwd: s.cwd || "~",
                machineId: s.machine_id,
                agentKind: s.agent_kind,
                status: mapAgentStatusToLocal(s.status),
                createdAt: s.created_at_ms ?? 0,
              }))
            : (snapshot.terminals ?? []).map((term) => ({
                id: term.id,
                title: term.title || term.cwd || "Terminal",
                cwd: term.cwd || "~",
                machineId: term.machine_id,
                agentKind: "terminal",
                status: "in-progress" as const,
                createdAt:
                  (term as { created_at?: number }).created_at ?? 0,
              }));

        // Deterministic chronological order so first-time Hub assignment & fallback match across all devices
        liveItems.sort((a, b) => {
          if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
          return a.id.localeCompare(b.id);
        });

        if (hubRefs !== null) {
          const refBySession = new Map<string, HubLocalTaskRefRecord>();
          for (const r of hubRefs) {
            refBySession.set(r.session_id, r);
          }

          // Assign permanent Hub-side ODK-* refs for any newly created sessions
          for (const item of liveItems) {
            if (!refBySession.has(item.id)) {
              const assigned = await assignLocalTaskRef(item.id, item.title).catch(
                () => null,
              );
              if (assigned) {
                refBySession.set(assigned.session_id, assigned);
              }
            }
          }

          const nowMs = Date.now();
          const reconciled: LocalAgentTaskRecord[] = [];
          for (const item of liveItems) {
            const hubRec = refBySession.get(item.id);
            if (!hubRec || !isOdkRef(hubRec.local_ref)) continue;
            reconciled.push({
              id: item.id,
              ref: hubRec.local_ref,
              title: item.title || hubRec.title,
              cwd: item.cwd,
              machineId: item.machineId,
              agentKind: item.agentKind,
              status: item.status,
              createdAt: hubRec.created_at || item.createdAt || nowMs,
              updatedAt: hubRec.updated_at || nowMs,
              ...(hubRec.promoted_cloud_ref && hubRec.promoted_list_id
                ? {
                    cloudBinding: {
                      cloudRef: hubRec.promoted_cloud_ref,
                      listKey: hubRec.promoted_list_id,
                      taskId: item.id,
                    },
                  }
                : null),
            });
          }
          taskRefStore.reconcile(reconciled);
        } else if (liveItems.length > 0) {
          // Fallback for older Hubs without /api/local-task-refs: deterministic order across devices
          const nowMs = Date.now();
          const fallback: LocalAgentTaskRecord[] = liveItems.map((item, idx) => ({
            id: item.id,
            ref: formatOdkRef(idx + 1),
            title: item.title,
            cwd: item.cwd,
            machineId: item.machineId,
            agentKind: item.agentKind,
            status: item.status,
            createdAt: item.createdAt || nowMs,
            updatedAt: nowMs,
          }));
          taskRefStore.reconcile(fallback);
        }
      }

      if (Array.isArray(todos)) {
        setHubTodos(todos);
      }
      if (Array.isArray(drafts)) {
        setHubDrafts(drafts);
      }
      if (Array.isArray(bots)) {
        setHubBots(bots.filter((b) => !b.archived_at));
      }
    } catch {
      // Non-fatal: Hub may be offline or not configured yet
    }
  }, [taskRefStore]);

  useEffect(() => {
    void syncFromRealHub();
  }, [syncFromRealHub]);

  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [composerDraftsByThread, setComposerDraftsByThread] = useState<
    Record<string, string>
  >({});
  const activeDraftKey = activeThreadId ?? "__new__";
  const composerValue = composerDraftsByThread[activeDraftKey] ?? "";
  const setComposerValueForThread = useCallback(
    (
      threadKey: string,
      next: string | ((prev: string) => string),
    ) => {
      setComposerDraftsByThread((prevMap) => {
        const cur = prevMap[threadKey] ?? "";
        const resolved = typeof next === "function" ? next(cur) : next;
        if (resolved === cur) return prevMap;
        return { ...prevMap, [threadKey]: resolved };
      });
    },
    [],
  );
  const setComposerValue = useCallback(
    (next: string | ((prev: string) => string)) => {
      setComposerValueForThread(activeDraftKey, next);
    },
    [activeDraftKey, setComposerValueForThread],
  );
  const [transcriptsByThread, setTranscriptsByThread] = useState<
    Record<string, TerminalTranscriptMessage[]>
  >({});
  const [transcriptLoadingId, setTranscriptLoadingId] = useState<string | null>(
    null,
  );
  const [answeredQuestions, setAnsweredQuestions] = useState<
    Record<string, string>
  >({});
  const [queuedByThread, setQueuedByThread] = useState<
    Record<string, QueuedPromptInfo[]>
  >({});
  const [pendingTurnSinceByThread, setPendingTurnSinceByThread] = useState<
    Record<string, number>
  >({});
  const [focusedFileTarget, setFocusedFileTarget] = useState<{
    machineId: string;
    path: string;
    cwd?: string;
  } | null>(null);
  const [focusedWorkItemNumber, setFocusedWorkItemNumber] = useState<
    number | null
  >(null);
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
            if (last && last.role === "agent") {
              setPendingTurnSinceByThread((p) => {
                if (!(thread.id in p)) return p;
                const next = { ...p };
                delete next[thread.id];
                return next;
              });
            }
            return { ...prev, [thread.id]: merged };
          });
        }
        // Refresh live agent_runs status + prompt queue in parallel so thinking state never goes stale
        const [freshSnap, queueSnap] = await Promise.all([
          getBootstrap(getDeviceId()).catch(() => null),
          getTerminalPromptQueue(thread.id, opts?.signal).catch(() => null),
        ]);

        if (freshSnap) {
          setHubSnapshot(freshSnap);
          const liveRun = freshSnap.agent_runs?.find(
            (r) => r.terminal_id === thread.id || r.id === thread.id,
          );
          if (
            liveRun &&
            liveRun.status !== "working" &&
            liveRun.status !== "starting"
          ) {
            setPendingTurnSinceByThread((p) => {
              const since = p[thread.id];
              if (since === undefined || Date.now() - since < 3500) return p;
              const next = { ...p };
              delete next[thread.id];
              return next;
            });
          }
        }

        if (queueSnap) {
          const pendingItems = (queueSnap.items ?? []).filter(
            (item) => item.status === "queued",
          );
          setQueuedByThread((prev) => ({
            ...prev,
            [thread.id]: pendingItems,
          }));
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
    const activeHubUrl = secureConnection?.endpoint.hub_url;
    const realIsLocal = activeHubUrl
      ? isLocalHubUrl(activeHubUrl)
      : activeRoute === "lan-p2p";
    return resolveRelayStatus(
      {
        connected: effectiveHubConnected,
        machineName: primaryMachine?.name ?? (isZh ? "未连接 Hub" : "No Hub"),
        mode: effectiveHubConnected
          ? realIsLocal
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
    secureConnection?.endpoint.hub_url,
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

  const handleDeleteThread = useCallback(
    (record: LocalAgentTaskRecord) => {
      taskRefStore.remove(record.id);
      setTranscriptsByThread((prev) => {
        if (!(record.id in prev)) return prev;
        const next = { ...prev };
        delete next[record.id];
        return next;
      });
      delete transcriptTailRef.current[record.id];
      if (activeThreadId === record.id || activeThreadId === record.ref) {
        const remaining = taskRefStore.list();
        setActiveThreadId(remaining[0]?.id ?? null);
      }
      // If backed by a live Hub terminal, also destroy it on the Hub so it does not reappear
      const isLiveTerminal =
        record.agentKind === "terminal" ||
        Boolean(hubSnapshot?.terminals?.some((t) => t.id === record.id));
      if (isLiveTerminal) {
        setHubSnapshot((prev) =>
          prev
            ? {
                ...prev,
                terminals: prev.terminals.filter((t) => t.id !== record.id),
              }
            : prev,
        );
        if (record.machineId) {
          void destroyTerminal(record.machineId, record.id).catch(() => {});
        }
      }
    },
    [activeThreadId, hubSnapshot?.terminals, taskRefStore],
  );

  const agentMembers = useMemo<PrecisionAgentMember[]>(() => {
    return hubBots
      .filter((b) => !b.archived_at)
      .map((bot) => {
        const status: PrecisionAgentMember["status"] =
          bot.reachable === false
            ? "offline"
            : bot.run_status === "working" || bot.run_status === "starting"
              ? "working"
              : bot.run_status === "waiting"
                ? "waiting"
                : "idle";
        return {
          id: bot.id,
          terminalId: bot.terminal_id,
          machineId: bot.machine_id,
          name: bot.name,
          handle: bot.handle,
          role: bot.role,
          isManager: Boolean(bot.is_manager),
          status,
          unread: Boolean(bot.unread),
          cwd: bot.cwd,
        };
      });
  }, [hubBots]);

  const handleSelectAgent = useCallback(
    (agent: PrecisionAgentMember) => {
      if (!taskRefStore.getBySessionId(agent.terminalId)) {
        taskRefStore.allocate({
          sessionId: agent.terminalId,
          title: agent.name,
          cwd: agent.cwd || "~",
          machineId: agent.machineId,
          agentKind: "terminal",
          status: agent.status === "working" ? "in-progress" : "not-started",
        });
      }
      setActiveThreadId(agent.terminalId);
    },
    [taskRefStore],
  );

  const handleAdoptThread = useCallback((record: LocalAgentTaskRecord) => {
    setAdoptDialog({
      record,
      name: record.title.replace(/^[^\w\u4e00-\u9fa5]+/, "").slice(0, 32) || record.ref,
      role: "",
      saving: false,
      error: null,
    });
  }, []);

  const handleSubmitAdopt = useCallback(async () => {
    if (!adoptDialog || adoptDialog.saving) return;
    const trimmedName = adoptDialog.name.trim();
    if (!trimmedName) return;
    setAdoptDialog((prev) => (prev ? { ...prev, saving: true, error: null } : null));
    try {
      const created = await adoptTerminalBot({
        terminal_id: adoptDialog.record.id,
        name: trimmedName,
        role: adoptDialog.role.trim() || undefined,
      });
      setHubBots((prev) => [
        created,
        ...prev.filter((b) => b.id !== created.id && b.terminal_id !== created.terminal_id),
      ]);
      setActiveThreadId(created.terminal_id);
      setAdoptDialog(null);
    } catch (err) {
      setAdoptDialog((prev) =>
        prev
          ? {
              ...prev,
              saving: false,
              error:
                err instanceof Error
                  ? err.message
                  : isZh
                    ? "升格失败，请确认当前对话已绑定远端终端"
                    : "Failed to promote conversation",
            }
          : null,
      );
    }
  }, [adoptDialog, isZh]);

  const handleArchiveAgent = useCallback(async (agent: PrecisionAgentMember) => {
    setHubBots((prev) => prev.filter((b) => b.id !== agent.id));
    try {
      await archiveTerminalBot(agent.id);
    } catch {
      // ignore if already archived
    }
  }, []);

  const handleAgentUpdated = useCallback(
    (agentId: string, patch: { name: string; role: string }) => {
      setHubBots((prev) =>
        prev.map((b) =>
          b.id === agentId ? { ...b, name: patch.name, role: patch.role } : b,
        ),
      );
    },
    [],
  );

  const recentCwds = useMemo(() => {
    const out: string[] = [];
    const activeRec = records.find((r) => r.id === activeThreadId);
    if (activeRec?.cwd) out.push(activeRec.cwd);
    for (const term of hubSnapshot?.terminals ?? []) {
      if (term.cwd) out.push(term.cwd);
    }
    for (const rec of records) {
      if (rec.cwd) out.push(rec.cwd);
    }
    return out;
  }, [activeThreadId, hubSnapshot?.terminals, records]);

  const handleLaunchNewChat = useCallback(
    async (payload: NewChatSubmitPayload) => {
      const deviceId = getDeviceId();
      try {
        await requestControl(payload.machineId, deviceId);
      } catch {
        // Best-effort: Hub may already grant control lease to this device
      }

      const started = await startAgentRun({
        machine_id: payload.machineId,
        agent: payload.engine,
        cwd: payload.cwd,
        label: payload.asAgent?.name || payload.label,
        device_id: deviceId,
        bot: Boolean(payload.asAgent),
        worktree: payload.worktree,
      });

      const term = started.terminal;
      const run = started.run;
      const title =
        payload.asAgent?.name ||
        payload.label ||
        term.title ||
        payload.cwd.split("/").filter(Boolean).pop() ||
        payload.engine;

      if (!taskRefStore.getBySessionId(term.id)) {
        taskRefStore.allocate({
          sessionId: term.id,
          title,
          cwd: term.cwd || payload.cwd,
          machineId: term.machine_id || payload.machineId,
          agentKind: "terminal",
          status: "in-progress",
        });
      }

      setHubSnapshot((prev) =>
        prev
          ? {
              ...prev,
              terminals: [
                term,
                ...(prev.terminals ?? []).filter((t) => t.id !== term.id),
              ],
              agent_runs: [
                run,
                ...(prev.agent_runs ?? []).filter((r) => r.id !== run.id),
              ],
            }
          : prev,
      );

      if (payload.asAgent) {
        try {
          const createdBot = await adoptTerminalBot({
            terminal_id: term.id,
            name: payload.asAgent.name,
            role: payload.asAgent.role,
          });
          setHubBots((prev) => [
            createdBot,
            ...prev.filter(
              (b) =>
                b.id !== createdBot.id && b.terminal_id !== createdBot.terminal_id,
            ),
          ]);
        } catch {
          // Terminal is already live; refresh bots in background
          void syncFromRealHub();
        }
      }

      setActiveThreadId(term.id);
    },
    [syncFromRealHub, taskRefStore],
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
            void promoteLocalTaskRefApi(
              task.ref,
              res.cloudRef,
              targetListKey.toUpperCase(),
            ).catch(() => {});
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

  const handleReferenceFileInChat = useCallback(
    (path: string) => {
      setComposerValue((prev) => {
        const prefix = prev.trim().length > 0 ? `${prev.trim()} ` : "";
        return `${prefix}@${path} `;
      });
    },
    [setComposerValue],
  );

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

  const resolveThreadAgentActivity = useCallback(
    (thread: LocalAgentTaskRecord | null): ChatAgentActivity => {
      if (!thread) return { busy: false, phase: "idle", startedAtMs: null };
      const liveRun = hubSnapshot?.agent_runs?.find(
        (r) => r.terminal_id === thread.id || r.id === thread.id,
      );
      const msgs = transcriptsByThread[thread.id] ?? [];
      const lastMsg = msgs[msgs.length - 1];
      const pendingSince = pendingTurnSinceByThread[thread.id] ?? null;

      // 1. User just sent a prompt and we haven't received a newer agent reply yet
      if (pendingSince !== null) {
        const lastAgentAfterSend =
          lastMsg?.role === "agent" &&
          typeof lastMsg.at_ms === "number" &&
          lastMsg.at_ms >= pendingSince - 1000;
        if (!lastAgentAfterSend && Date.now() - pendingSince < 180_000) {
          return {
            busy: true,
            phase: lastMsg?.role === "tool" ? "tooling" : "thinking",
            startedAtMs: pendingSince,
          };
        }
      }

      // 2. If the transcript already ends with an agent reply (and no pending send),
      // the turn is complete — ignore stale screen-detected "working" from agy/TUI.
      if (lastMsg?.role === "agent") {
        return { busy: false, phase: "idle", startedAtMs: null };
      }

      // 3. Active tool call or fresh user prompt in progress
      if (lastMsg && lastMsg.role === "tool" && !lastMsg.questions?.length) {
        const ageMs = lastMsg.at_ms ? Date.now() - lastMsg.at_ms : 0;
        if (ageMs < 60_000) {
          return {
            busy: true,
            phase: "tooling",
            startedAtMs: lastMsg.at_ms ?? null,
          };
        }
      }

      if (lastMsg && lastMsg.role === "user") {
        const ageMs = lastMsg.at_ms ? Date.now() - lastMsg.at_ms : 0;
        if (ageMs < 60_000) {
          return {
            busy: true,
            phase: "thinking",
            startedAtMs: lastMsg.at_ms ?? null,
          };
        }
      }

      // 4. Only fall back to Hub agent_runs when transcript is empty
      if (
        msgs.length === 0 &&
        liveRun &&
        (liveRun.status === "working" || liveRun.status === "starting")
      ) {
        return {
          busy: true,
          phase: "thinking",
          startedAtMs: null,
        };
      }

      return { busy: false, phase: "idle", startedAtMs: null };
    },
    [hubSnapshot?.agent_runs, pendingTurnSinceByThread, transcriptsByThread],
  );

  const sendPromptToLiveTerminal = useCallback(
    async (
      targetThread: LocalAgentTaskRecord,
      text: string,
      opts?: { forceSteer?: boolean },
    ) => {
      const now = Date.now();
      const activity = resolveThreadAgentActivity(targetThread);

      // When Agent is currently thinking/working (and not explicitly steering),
      // enqueue cleanly so the user sees it in the Queued strip instead of colliding.
      if (activity.busy && !opts?.forceSteer) {
        const tempId = `local-queue-${now}`;
        setQueuedByThread((prev) => ({
          ...prev,
          [targetThread.id]: [
            ...(prev[targetThread.id] ?? []),
            {
              id: tempId,
              terminal_id: targetThread.id,
              machine_id: targetThread.machineId,
              body: text,
              position: (prev[targetThread.id]?.length ?? 0) + 1,
              status: "queued",
              created_at: now,
              updated_at: now,
            },
          ],
        }));
        try {
          const snap = await enqueueTerminalPrompt(targetThread.id, text);
          setQueuedByThread((prev) => ({
            ...prev,
            [targetThread.id]: (snap.items ?? []).filter(
              (item) => item.status === "queued",
            ),
          }));
        } catch {
          // Keep optimistic queued entry visible until next poll
        }
        return;
      }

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
      setPendingTurnSinceByThread((prev) => ({
        ...prev,
        [targetThread.id]: now,
      }));
      try {
        // Acquire control lease on the target machine before steering the PTY
        if (targetThread.machineId) {
          try {
            await requestControl(targetThread.machineId, getDeviceId());
          } catch {
            // Best-effort: Hub may already grant control to this device
          }
        }
        await steerTerminalPrompt(targetThread.id, text, getDeviceId());
      } catch {
        try {
          const snap = await enqueueTerminalPrompt(targetThread.id, text);
          setQueuedByThread((prev) => ({
            ...prev,
            [targetThread.id]: (snap.items ?? []).filter(
              (item) => item.status === "queued",
            ),
          }));
        } catch {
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
    [hubChat, pollActiveTranscript, resolveThreadAgentActivity],
  );

  // Auto-drain queued prompts for CLI agents without Hub agent_run completion hooks (e.g. agy)
  // the moment the active thread finishes thinking and returns to idle.
  const autoDrainedIdsRef = useRef<Set<string>>(new Set());
  const activeAgentActivity = resolveThreadAgentActivity(effectiveActiveThread);
  const activeQueued = effectiveActiveThread
    ? (queuedByThread[effectiveActiveThread.id] ?? [])
    : [];

  useEffect(() => {
    if (
      !effectiveActiveThread ||
      activeAgentActivity.busy ||
      activeQueued.length === 0
    ) {
      return;
    }
    const head = activeQueued[0];
    if (!head || autoDrainedIdsRef.current.has(head.id)) return;
    autoDrainedIdsRef.current.add(head.id);

    setQueuedByThread((prev) => ({
      ...prev,
      [effectiveActiveThread.id]: (prev[effectiveActiveThread.id] ?? []).filter(
        (it) => it.id !== head.id,
      ),
    }));
    if (!head.id.startsWith("local-queue-")) {
      void removeQueuedTerminalPrompt(effectiveActiveThread.id, head.id).catch(
        () => {},
      );
    }
    void sendPromptToLiveTerminal(effectiveActiveThread, head.body, {
      forceSteer: true,
    });
  }, [
    activeAgentActivity.busy,
    activeQueued,
    effectiveActiveThread,
    sendPromptToLiveTerminal,
  ]);

  const handleSendMessage = useCallback(
    (thread: LocalAgentTaskRecord | null, overrideText?: string) => {
      const threadKey = thread?.id ?? activeDraftKey;
      const text = (overrideText ?? composerDraftsByThread[threadKey] ?? "").trim();
      if (!text) return;

      const targetThread =
        thread ??
        handleCreateSession({
          title: text.slice(0, 64),
          machineId: primaryMachine?.id ?? hubChat.hubStatus.machineId ?? relayStatus.machineName,
        });

      setComposerValueForThread(threadKey, "");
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
      activeDraftKey,
      composerDraftsByThread,
      handleCreateSession,
      hubChat,
      hubSnapshot?.terminals,
      primaryMachine?.id,
      relayStatus.machineName,
      sendPromptToLiveTerminal,
      setComposerValueForThread,
    ],
  );

  const renderChat = useCallback(
    ({
      activeThread,
      onSelectStageTab,
      stageOpen,
      onToggleStage,
      hideHeader = false,
    }: {
      activeThread: LocalAgentTaskRecord | null;
      activeStageTab: PrecisionStageTab;
      onSelectStageTab: (tab: PrecisionStageTab) => void;
      stageOpen: boolean;
      onToggleStage: () => void;
      hideHeader?: boolean;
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
      const activeAgent = activeThread
        ? (agentMembers.find((a) => a.terminalId === activeThread.id) ?? null)
        : null;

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
          {/* Chat Header (hidden on phone where PrecisionMobileShell already provides the top bar) */}
          {!hideHeader ? (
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
              {activeAgent ? (
                <>
                  <span
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: 7,
                      background: "var(--color-brand-soft, rgb(79 70 229 / 0.12))",
                      color: "var(--color-brand, #4F46E5)",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 12,
                      fontWeight: 600,
                      flexShrink: 0,
                    }}
                  >
                    {(activeAgent.name.trim()[0] ?? "A").toUpperCase()}
                  </span>
                  <span
                    style={{
                      fontSize: 14,
                      fontWeight: 600,
                      color: "rgb(var(--color-fg-0))",
                      flexShrink: 0,
                    }}
                  >
                    {activeAgent.name}
                  </span>
                  {activeAgent.role ? (
                    <span
                      style={{
                        fontSize: 12.5,
                        color: "rgb(var(--color-fg-3))",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      · {activeAgent.role}
                    </span>
                  ) : null}
                </>
              ) : (
                <>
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
                      (isZh ? "新建对话" : "Start a new chat")}
                  </span>
                </>
              )}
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
              {activeAgent ? (
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="precision-agent-dossier-btn"
                  onClick={() => onSelectStageTab("agent")}
                  style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                  title={isZh ? "打开人设、规则与记忆" : "Open Soul, Rules & Memory"}
                >
                  <SlidersHorizontal size={13} strokeWidth={1.8} />
                  <span>{isZh ? "调教与记忆" : "Profile"}</span>
                </Button>
              ) : null}

              {!stageOpen ? (
                <Button
                  variant="outline"
                  size="icon-sm"
                  data-testid="precision-stage-expand"
                  onClick={onToggleStage}
                  aria-label={isZh ? "展开右侧工具面板" : "Open stage panel"}
                  title={isZh ? "展开画布 / 文档 / 文件 / 终端" : "Open Canvas / Doc / Files / Terminal"}
                  style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                >
                  <PanelRight size={15} strokeWidth={1.75} />
                </Button>
              ) : null}
            </div>
          </div>
          ) : null}

          {/* Coss UI Inner White CardPanel (rounded-t-xl 12px flush with -1px overlap) */}
          <div
            style={{
              flex: 1,
              minHeight: 0,
              display: "flex",
              flexDirection: "column",
              margin: hideHeader ? 0 : "0 -1px -1px -1px",
              borderTop: hideHeader ? "none" : "1px solid rgb(var(--color-line-soft))",
              borderRadius: hideHeader ? 0 : "12px 12px 0 0",
              background: "rgb(var(--color-bg-2))",
              backgroundClip: "padding-box",
              boxShadow: hideHeader ? "none" : "0 -1px 2px rgb(0 0 0 / 0.02)",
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

          <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
            <PrecisionChatPane
              activeThread={activeThread}
              displayRef={displayRef}
              transcriptMessages={transcriptMessages}
              fallbackMessages={threadMessages}
              isLoadingTranscript={isLoadingTranscript}
              agentActivity={resolveThreadAgentActivity(activeThread)}
              queuedPrompts={
                activeThread ? (queuedByThread[activeThread.id] ?? []) : []
              }
              onSteerQueuedPrompt={(itemId, body) => {
                if (!activeThread) return;
                setQueuedByThread((prev) => ({
                  ...prev,
                  [activeThread.id]: (prev[activeThread.id] ?? []).filter(
                    (it) => it.id !== itemId,
                  ),
                }));
                if (!itemId.startsWith("local-queue-")) {
                  void removeQueuedTerminalPrompt(activeThread.id, itemId).catch(
                    () => {},
                  );
                }
                void sendPromptToLiveTerminal(activeThread, body, {
                  forceSteer: true,
                });
              }}
              onRemoveQueuedPrompt={(itemId) => {
                if (!activeThread) return;
                setQueuedByThread((prev) => ({
                  ...prev,
                  [activeThread.id]: (prev[activeThread.id] ?? []).filter(
                    (it) => it.id !== itemId,
                  ),
                }));
                if (!itemId.startsWith("local-queue-")) {
                  void removeQueuedTerminalPrompt(activeThread.id, itemId).catch(
                    () => {},
                  );
                }
              }}
              composerValue={
                composerDraftsByThread[activeThread?.id ?? "__new__"] ?? ""
              }
              onComposerChange={(next) =>
                setComposerValueForThread(activeThread?.id ?? "__new__", next)
              }
              onSend={(finalText) => handleSendMessage(activeThread, finalText)}
              answeredQuestions={answeredQuestions}
              onAnswerQuestion={(msgId, qIdx, optionLabel) => {
                if (!activeThread) return;
                setAnsweredQuestions((prev) => ({
                  ...prev,
                  [`${msgId}:${qIdx}`]: optionLabel,
                }));
                void sendPromptToLiveTerminal(activeThread, optionLabel, {
                  forceSteer: true,
                });
              }}
              onOpenFileLink={(filePath, targetMachineId) => {
                setFocusedFileTarget({
                  machineId: targetMachineId,
                  path: filePath,
                  cwd: activeThread?.cwd,
                });
                onSelectStageTab("files");
              }}
              onOpenWorkItem={(itemNumber) => {
                setFocusedWorkItemNumber(itemNumber);
                onSelectStageTab("task");
              }}
            />
          </div>
          </div>
        </div>
      );
    },
    [
      agentMembers,
      answeredQuestions,
      composerDraftsByThread,
      handleSendMessage,
      isDark,
      isZh,
      messagesByThread,
      queuedByThread,
      resolveThreadAgentActivity,
      sendPromptToLiveTerminal,
      setComposerValueForThread,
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
    <>
      <PrecisionWorkbench
        cloudSignedIn={cloudSignedIn}
        hubConnected={hubConnected}
        taskRefStore={taskRefStore}
        threads={records}
        activeThreadId={activeThreadId}
        onSelectThread={(record) => setActiveThreadId(record.id)}
        onDeleteThread={handleDeleteThread}
        onNewChat={() => {
          setNewChatDefaultAgent(false);
          setNewChatOpen(true);
        }}
        onNewAgent={() => {
          setNewChatDefaultAgent(true);
          setNewChatOpen(true);
        }}
        agents={agentMembers}
        onSelectAgent={handleSelectAgent}
        onAdoptThread={handleAdoptThread}
        onArchiveAgent={handleArchiveAgent}
        onAgentUpdated={handleAgentUpdated}
        relay={relayStatus}
        onRelayClick={
          relayOverride?.onClick ?? (() => setConnectionDialogOpen(true))
        }
        cloudLists={cloudLists}
        cloudTasks={cloudTasks}
        cloudWorkspace={cloudWorkspace}
        filesMachines={filesMachines}
        filesTreesByMachine={filesTreesByMachine}
        focusedFileTarget={focusedFileTarget}
        onClearFocusedFile={() => setFocusedFileTarget(null)}
        focusedWorkItemNumber={focusedWorkItemNumber}
        onSelectWorkItemNumber={setFocusedWorkItemNumber}
        taskDocData={activeTaskDocData}
        hubDrafts={hubDrafts}
        onDraftsChanged={setHubDrafts}
        onMoveToCloud={handleMoveToCloud}
        onOpenTaskChat={handleOpenTaskChat}
        renderChat={renderChat}
        renderTerminal={renderTerminal}
        onOpenCommandPalette={onOpenCommandPalette}
        onReferenceFileInChat={handleReferenceFileInChat}
        onStartAgentInFolder={handleStartAgentInFolder}
      />

      <PrecisionConnectionDialog
        open={connectionDialogOpen}
        onOpenChange={setConnectionDialogOpen}
        machines={resolvedMachines}
      />

      <PrecisionNewChatDialog
        open={newChatOpen}
        onOpenChange={setNewChatOpen}
        defaultPinAsAgent={newChatDefaultAgent}
        machines={resolvedMachines.map((m) => ({
          id: m.id,
          name: m.name,
          online: m.online,
        }))}
        recentCwds={recentCwds}
        defaultMachineId={primaryMachine?.id ?? null}
        defaultCwd={recentCwds[0] ?? "~"}
        onLaunch={handleLaunchNewChat}
      />

      <Dialog
        open={Boolean(adoptDialog)}
        onOpenChange={(open) => {
          if (!open && !adoptDialog?.saving) setAdoptDialog(null);
        }}
        testId="precision-adopt-dialog"
        className="max-w-[400px]"
      >
        {adoptDialog ? (
          <>
            <DialogHeader>
              <DialogTitle>
                {isZh ? "升格为 Agent" : "Promote to Agent"}
              </DialogTitle>
              <DialogDescription>
                {isZh
                  ? "给这位 Agent 起个名字和职责，之后会以圆形头像固定显示在左侧「Agents」横排中，并拥有独立的人设、规则和长期记忆。"
                  : "Give this Agent a name and role. It will be pinned in your Agents bar with its own Soul, Rules, and Memory."}
              </DialogDescription>
            </DialogHeader>
            <DialogBody>
              <Input
                autoFocus
                value={adoptDialog.name}
                onChange={(e) =>
                  setAdoptDialog((prev) =>
                    prev ? { ...prev, name: e.target.value } : null,
                  )
                }
                placeholder={isZh ? "名字（例如：专门写合同的）" : "Name"}
              />
              <Input
                value={adoptDialog.role}
                onChange={(e) =>
                  setAdoptDialog((prev) =>
                    prev ? { ...prev, role: e.target.value } : null,
                  )
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleSubmitAdopt();
                  }
                }}
                placeholder={isZh ? "职责简介（可选）" : "Role summary (optional)"}
              />
              {adoptDialog.error ? (
                <div className="text-[12.5px] text-danger">
                  {adoptDialog.error}
                </div>
              ) : null}
            </DialogBody>
            <DialogFooter>
              <Button
                variant="outline"
                size="sm"
                disabled={adoptDialog.saving}
                onClick={() => setAdoptDialog(null)}
              >
                {isZh ? "取消" : "Cancel"}
              </Button>
              <Button
                variant="default"
                size="sm"
                disabled={adoptDialog.saving || !adoptDialog.name.trim()}
                onClick={() => void handleSubmitAdopt()}
              >
                {adoptDialog.saving
                  ? isZh
                    ? "保存中…"
                    : "Saving…"
                  : isZh
                    ? "确认升格"
                    : "Promote"}
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </Dialog>
    </>
  );
}

export default PrecisionLiveBridge;
