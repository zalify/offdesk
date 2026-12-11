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
import {
  formatOdkRef,
  isOdkRef,
  type BrowserStateSnapshot,
  type CloudTaskItem,
  type CloudTaskList,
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
  renameTerminal,
  requestControl,
  terminalWsUrl,
  type DraftInfo,
  type HubLocalTaskRefRecord,
  type TodoInfo,
} from "@/lib/api";
import { useCloudWorkspace } from "@/lib/cloudClient";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { lazyWithReload } from "@/lib/lazyWithReload";
import {
  localTaskRefStore,
  type LocalTaskRefStore,
} from "@/lib/localTaskRefs";
import {
  bindCloudTaskToLocalSession,
  createLocalSessionRecord,
  mapAgentStatusToLocal,
  mapTodoStatusToCloud,
  promoteLocalSessionToCloud,
  purgeStaleMockSeedRecords,
  resolveRelayStatus,
  resolveUiMode,
  seedDefaultLocalSessions,
  UI_MODE_STORAGE_KEY,
  type CloudWorkspaceOverride,
  type CreateLocalSessionInput,
  type RelayFailoverOverride,
  type UiMode,
} from "@/lib/precisionSessionHelpers";
import { RelayFailoverController } from "@/lib/relayFailover";
import { useSecureConnectionStatus } from "@/lib/secureTransport";
import {
  adoptTerminalBot,
  archiveTerminalBot,
  listTerminalBots,
  startAgentRun,
  type TerminalBot,
} from "@/lib/terminalBotsApi";
import { useTheme } from "@/lib/theme";
import { usePrecisionHubChat } from "@/lib/usePrecisionHubChat";
import { usePrecisionRemoteFiles } from "@/lib/usePrecisionRemoteFiles";
import { usePrecisionTranscripts } from "@/lib/usePrecisionTranscripts";
import {
  formatThreadDisplayRef,
  resolveThreadDotVariant,
  type PrecisionAgentMember,
  type PrecisionStageTab,
} from "./PrecisionDesktopShell.web";
import type {
  FilesMachineOption,
  PinnedFolderItem,
  PrecisionFileNode,
} from "./PrecisionFilesView.web";
import type { TaskDocData } from "./TaskDocStage.web";
import { PrecisionChatPane } from "./PrecisionChatPane.web";
import { PrecisionWorkbench } from "./PrecisionWorkbench.web";
import {
  isLocalHubUrl,
  PrecisionConnectionDialog,
} from "./PrecisionConnectionDialog.web";
import {
  PrecisionNewChatDialog,
  type NewChatSubmitPayload,
} from "./PrecisionNewChatDialog.web";
import {
  PrecisionAdoptAgentDialog,
  type AdoptAgentDialogState,
} from "./PrecisionAdoptAgentDialog.web";
import { resolveConversationAgent } from "./PrecisionAgentIcon.web";
import { PrecisionLiveChatHeader } from "./PrecisionLiveChatHeader.web";

export {
  UI_MODE_STORAGE_KEY,
  resolveUiMode,
  seedDefaultLocalSessions,
  createLocalSessionRecord,
  bindCloudTaskToLocalSession,
  promoteLocalSessionToCloud,
  resolveRelayStatus,
  type UiMode,
  type CreateLocalSessionInput,
  type CloudWorkspaceOverride,
  type RelayFailoverOverride,
};

const LazyTerminalView = lazy(() =>
  lazyWithReload(() =>
    import("./TerminalView.web").then((module) => ({
      default: module.TerminalView,
    })),
  ),
);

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
  const [newChatDefaultCwd, setNewChatDefaultCwd] = useState<string | null>(
    null,
  );
  const [connectionDialogOpen, setConnectionDialogOpen] = useState(false);
  const secureConnection = useSecureConnectionStatus();
  const [adoptDialog, setAdoptDialog] = useState<AdoptAgentDialogState | null>(
    null,
  );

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
        const customTitleById = new Map<string, string>();
        for (const term of snapshot.terminals ?? []) {
          const custom = term.custom_title?.trim();
          if (custom) customTitleById.set(term.id, custom);
        }
        const existingById = new Map(
          taskRefStore.list().map((r) => [r.id, r]),
        );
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
                title:
                  customTitleById.get(s.id) || s.title || s.cwd || s.agent_kind,
                cwd: s.cwd || "~",
                machineId: s.machine_id,
                agentKind: s.agent_kind,
                status: mapAgentStatusToLocal(s.status),
                createdAt: s.created_at_ms ?? 0,
              }))
            : (snapshot.terminals ?? []).map((term) => {
                // Infer agent brand from the underlying PTY title (not custom_title),
                // so renaming a conversation keeps its colorful agent logo.
                const inferred = resolveConversationAgent({
                  agentKind:
                    (term as { agent_kind?: string }).agent_kind ?? "terminal",
                  title: term.title,
                });
                const prevKind = existingById.get(term.id)?.agentKind;
                const agentKind =
                  inferred !== "terminal"
                    ? inferred
                    : prevKind && prevKind !== "terminal"
                      ? prevKind
                      : "terminal";
                return {
                  id: term.id,
                  title:
                    term.custom_title?.trim() ||
                    term.title ||
                    term.cwd ||
                    "Terminal",
                  cwd: term.cwd || "~",
                  machineId: term.machine_id,
                  agentKind,
                  status: "in-progress" as const,
                  createdAt:
                    (term as { created_at?: number }).created_at ?? 0,
                };
              });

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
  const [focusedFileTarget, setFocusedFileTarget] = useState<{
    machineId: string;
    path: string;
    cwd?: string;
  } | null>(null);
  const [focusedWorkItemNumber, setFocusedWorkItemNumber] = useState<
    number | null
  >(null);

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

  const cloudWorkspace = useCloudWorkspace({ fallbackToMock: false });
  const hubChat = usePrecisionHubChat({ taskRefStore });

  const {
    transcriptsByThread,
    transcriptLoadingId,
    answeredQuestions,
    queuedByThread,
    resolveThreadAgentActivity,
    sendPromptToLiveTerminal,
    steerQueuedItem,
    removeQueuedItem,
    interruptThread,
    answerQuestion,
    clearThreadTranscript,
  } = usePrecisionTranscripts({
    activeThread: effectiveActiveThread,
    hubSnapshot,
    onHubSnapshot: setHubSnapshot,
    onFallbackSend: (thread, text) => {
      void hubChat.sendMessage(thread, text);
    },
  });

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

  const filesPinnedFolders = useMemo<PinnedFolderItem[]>(() => {
    const defaultMachineId = primaryMachine?.id ?? hubChat.hubStatus.machineId;
    if (!defaultMachineId) return [];
    const seen = new Set<string>();
    const items: PinnedFolderItem[] = [];
    for (const rec of records) {
      const cwd = rec.cwd?.trim();
      const mId = rec.machineId || defaultMachineId;
      if (!cwd || cwd === "~") continue;
      const key = `${mId}::${cwd}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const parts = cwd.replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean);
      const label = parts[parts.length - 1] ?? cwd;
      items.push({
        id: `pin-${items.length}-${label}`,
        label,
        path: cwd,
        machineId: mId,
      });
      if (items.length >= 6) break;
    }
    return items;
  }, [hubChat.hubStatus.machineId, primaryMachine?.id, records]);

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

  const handleRenameThread = useCallback(
    async (record: LocalAgentTaskRecord, nextTitle: string) => {
      const trimmed = nextTitle.trim();
      if (!trimmed || trimmed === record.title) return;
      const preservedAgentKind = resolveConversationAgent(record);
      taskRefStore.update(record.id, {
        title: trimmed,
        ...(preservedAgentKind !== "terminal"
          ? { agentKind: preservedAgentKind }
          : null),
      });
      setHubSnapshot((prev) =>
        prev
          ? {
              ...prev,
              terminals: (prev.terminals ?? []).map((t) =>
                t.id === record.id ? { ...t, custom_title: trimmed } : t,
              ),
              agent_sessions: (prev.agent_sessions ?? []).map((s) =>
                s.id === record.id ? { ...s, title: trimmed } : s,
              ),
            }
          : prev,
      );
      const targetMachineId = record.machineId || primaryMachine?.id;
      if (targetMachineId) {
        await renameTerminal(targetMachineId, record.id, trimmed).catch(
          () => {},
        );
      }
      await assignLocalTaskRef(record.id, trimmed).catch(() => {});
    },
    [primaryMachine?.id, taskRefStore],
  );

  const handleDeleteThread = useCallback(
    (record: LocalAgentTaskRecord) => {
      taskRefStore.remove(record.id);
      clearThreadTranscript(record.id);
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
        const targetMachineId = record.machineId || primaryMachine?.id;
        if (targetMachineId) {
          const deviceId = getDeviceId();
          void (async () => {
            try {
              await requestControl(targetMachineId, deviceId);
            } catch {
              // Best-effort control acquisition before destroy
            }
            await destroyTerminal(targetMachineId, record.id, deviceId).catch(
              () => {},
            );
          })();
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

  const handleSendCanvasInstruction = useCallback(
    (instruction: string, artboardLabel: string) => {
      const prompt = `[Canvas · ${artboardLabel}] ${instruction}`;
      handleSendMessage(effectiveActiveThread, prompt);
    },
    [effectiveActiveThread, handleSendMessage],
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
          className="flex h-full min-h-0 flex-col bg-background-secondary text-foreground"
        >
          <PrecisionLiveChatHeader
            activeThread={activeThread}
            activeAgent={activeAgent}
            displayRef={displayRef}
            dotVariant={dotVariant}
            stageOpen={stageOpen}
            hideHeader={hideHeader}
            onSelectStageTab={onSelectStageTab}
            onToggleStage={onToggleStage}
            onRenameThread={handleRenameThread}
          />

          <div
            className={cn(
              "flex min-h-0 flex-1 flex-col overflow-hidden bg-surface",
              !hideHeader &&
                "-mx-px -mb-px rounded-t-xl border-t border-border-outline shadow-xs",
            )}
          >
            <div className="flex min-h-0 flex-1 flex-col">
              <PrecisionChatPane
                activeThread={activeThread}
                displayRef={displayRef}
                activeBotName={activeAgent?.name ?? null}
                transcriptMessages={transcriptMessages}
                fallbackMessages={threadMessages}
                isLoadingTranscript={isLoadingTranscript}
                agentActivity={resolveThreadAgentActivity(activeThread)}
                queuedPrompts={
                  activeThread ? (queuedByThread[activeThread.id] ?? []) : []
                }
                onSteerQueuedPrompt={(itemId, body) => {
                  if (activeThread) steerQueuedItem(activeThread, itemId, body);
                }}
                onRemoveQueuedPrompt={(itemId) => {
                  if (activeThread) removeQueuedItem(activeThread, itemId);
                }}
                onInterrupt={() => {
                  if (activeThread) void interruptThread(activeThread);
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
                  if (activeThread) {
                    answerQuestion(activeThread, msgId, qIdx, optionLabel);
                  }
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
      handleRenameThread,
      handleSendMessage,
      interruptThread,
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
    ({ activeThread }: { activeThread: LocalAgentTaskRecord | null }) => {
      if (!activeThread) {
        return (
          <div
            data-testid="precision-live-terminal-slot"
            className="flex h-full min-h-0 w-full items-center justify-center bg-surface p-6 font-mono text-xs text-foreground-muted"
          >
            {isZh ? "请先选择一个对话" : "Select a conversation first"}
          </div>
        );
      }

      const matchedTerm = (hubSnapshot?.terminals ?? []).find(
        (term) => term.id === activeThread.id,
      );
      const machineId =
        matchedTerm?.machine_id ??
        activeThread.machineId ??
        primaryMachine?.id ??
        "";
      const terminalId = matchedTerm?.id ?? activeThread.id;
      const cols = matchedTerm?.cols ?? 120;
      const rows = matchedTerm?.rows ?? 36;
      const cwd = matchedTerm?.cwd ?? activeThread.cwd;

      if (!machineId || !terminalId) {
        return (
          <div
            data-testid="precision-live-terminal-slot"
            className="flex h-full min-h-0 w-full items-center justify-center bg-surface p-6 font-mono text-xs text-foreground-muted"
          >
            {isZh ? "当前会话没有关联终端" : "No live terminal attached"}
          </div>
        );
      }

      const wsUrl = terminalWsUrl(machineId, terminalId, getDeviceId());

      return (
        <div
          data-testid="precision-live-terminal-slot"
          className="box-border flex h-full min-h-0 w-full flex-col overflow-hidden bg-[#111214] p-2"
        >
          <Suspense fallback={<BootScreen step="hub" />}>
            <LazyTerminalView
              key={`${machineId}:${terminalId}`}
              machineId={machineId}
              terminalId={terminalId}
              wsUrl={wsUrl}
              cols={cols}
              rows={rows}
              displayMode="immersive"
              isController
              isActive
              canType
              canResizeTerminal
              cwd={cwd}
              style={{ width: "100%", height: "100%" }}
            />
          </Suspense>
        </div>
      );
    },
    [hubSnapshot?.terminals, isZh, primaryMachine?.id],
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
        onRenameThread={handleRenameThread}
        onNewChat={() => {
          setNewChatDefaultAgent(false);
          setNewChatDefaultCwd(null);
          setNewChatOpen(true);
        }}
        onNewChatInCwd={(cwd) => {
          setNewChatDefaultAgent(false);
          setNewChatDefaultCwd(cwd);
          setNewChatOpen(true);
        }}
        onNewAgent={() => {
          setNewChatDefaultAgent(true);
          setNewChatDefaultCwd(null);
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
        filesPinnedFolders={filesPinnedFolders}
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
        onSendCanvasInstruction={handleSendCanvasInstruction}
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
        defaultCwd={newChatDefaultCwd ?? recentCwds[0] ?? "~"}
        onLaunch={handleLaunchNewChat}
      />

      <PrecisionAdoptAgentDialog
        state={adoptDialog}
        onChangeState={setAdoptDialog}
        onSubmit={handleSubmitAdopt}
      />
    </>
  );
}

export default PrecisionLiveBridge;
