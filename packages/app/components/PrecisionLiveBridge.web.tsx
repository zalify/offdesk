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
import { Plus, Send, Terminal } from "lucide-react";
import {
  isOdkRef,
  type CloudTaskItem,
  type CloudTaskList,
  type LocalAgentTaskRecord,
} from "@offdesk/shared";
import { BootScreen } from "@/components/BootScreen.web";
import { useCloudWorkspace } from "@/lib/cloudClient";
import { MOCK_CLOUD_TASKS } from "@/lib/cloudMockData";
import { useI18n } from "@/lib/i18n";
import { lazyWithReload } from "@/lib/lazyWithReload";
import {
  localTaskRefStore,
  type LocalTaskRefStore,
} from "@/lib/localTaskRefs";
import { RelayFailoverController } from "@/lib/relayFailover";
import { isTauri, isTauriMobile } from "@/lib/platform";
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

export function PrecisionLiveBridge({
  taskRefStore = localTaskRefStore,
  cloudOverride,
  relayOverride,
  seedIfEmpty = true,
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

  useEffect(() => {
    if (seedIfEmpty && taskRefStore.list().length === 0) {
      seedDefaultLocalSessions(taskRefStore);
    }
  }, [seedIfEmpty, taskRefStore]);

  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [composerValue, setComposerValue] = useState("");

  const cloudWorkspace = useCloudWorkspace({ fallbackToMock: true });
  const hubChat = usePrecisionHubChat({ taskRefStore });
  const remoteFiles = usePrecisionRemoteFiles({
    machineId: hubChat.hubStatus.machineId,
    enabled: hubChat.hubStatus.connected,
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
          : 12;
    return resolveRelayStatus(
      {
        connected: true,
        machineName: hubChat.hubStatus.connected
          ? hubChat.hubStatus.machineName
          : "Mac Studio",
        mode: activeRoute === "lan-p2p" ? "direct" : "encrypted",
        latencyMs: liveLatency,
      },
      true,
    );
  }, [
    hubChat.hubStatus.connected,
    hubChat.hubStatus.latencyMs,
    hubChat.hubStatus.machineName,
    relayOverride,
  ]);

  const messagesByThread = hubChat.messagesByThread;

  const filesMachines = useMemo<FilesMachineOption[] | undefined>(() => {
    if (!hubChat.hubStatus.connected || hubChat.hubStatus.machines.length === 0) {
      return undefined;
    }
    const relayMode = relayStatus.mode === "encrypted" ? "encrypted" : "direct";
    return hubChat.hubStatus.machines.map((m) => ({
      id: m.id,
      label: m.name,
      host: m.id,
      online: m.online,
      relayMode,
    }));
  }, [hubChat.hubStatus.connected, hubChat.hubStatus.machines, relayStatus.mode]);

  const filesTreesByMachine = useMemo<
    Record<string, PrecisionFileNode[]> | undefined
  >(() => {
    const machineId = hubChat.hubStatus.machineId;
    if (!remoteFiles.isLive || !machineId || remoteFiles.entries.length === 0) {
      return undefined;
    }
    return { [machineId]: remoteFiles.entries };
  }, [hubChat.hubStatus.machineId, remoteFiles.entries, remoteFiles.isLive]);

  const hubConnected = relayStatus.mode !== "offline";
  const cloudSignedIn =
    cloudOverride?.signedIn ??
    (cloudWorkspace.status === "connected" || cloudWorkspace.isPreview);
  const cloudLists = cloudOverride?.lists ?? cloudWorkspace.lists;
  const cloudTasks = cloudOverride?.tasks ?? cloudWorkspace.tasks;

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

  const handleSendMessage = useCallback(
    (thread: LocalAgentTaskRecord | null) => {
      const text = composerValue.trim();
      if (!text) return;

      const targetThread =
        thread ??
        handleCreateSession({
          title: text.slice(0, 64),
          machineId: hubChat.hubStatus.machineId ?? relayStatus.machineName,
        });

      setComposerValue("");
      void hubChat.sendMessage(targetThread, text);
    },
    [
      composerValue,
      handleCreateSession,
      hubChat,
      relayStatus.machineName,
    ],
  );

  const renderChat = useCallback(
    ({
      activeThread,
      onSelectStageTab,
    }: {
      activeThread: LocalAgentTaskRecord | null;
      activeStageTab: PrecisionStageTab;
      onSelectStageTab: (tab: PrecisionStageTab) => void;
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
          {/* Chat Header (draggable + double-click to maximize on Tauri desktop) */}
          <div
            data-tauri-drag-region={isTauri() && !isTauriMobile() ? true : undefined}
            onDoubleClick={(e) => {
              if (!isTauri() || isTauriMobile()) return;
              const target = e.target as HTMLElement | null;
              if (target?.closest("button, input, textarea, a")) return;
              void import("@tauri-apps/api/window")
                .then(({ getCurrentWindow }) => getCurrentWindow().toggleMaximize())
                .catch(() => {});
            }}
            style={
              {
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                height: 44,
                padding: "0 14px",
                borderBottom: "1px solid rgb(var(--color-line-soft))",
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
                  fontSize: 13,
                  fontWeight: 500,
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

            <button
              type="button"
              data-testid="precision-new-session-btn"
              onClick={() => handleCreateSession()}
              style={
                {
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  height: 28,
                  padding: "0 10px",
                  borderRadius: 6,
                  border: "1px solid rgb(var(--color-line))",
                  background: "rgb(var(--color-bg-1))",
                  color: "rgb(var(--color-fg-0))",
                  fontSize: 12,
                  fontWeight: 500,
                  cursor: "pointer",
                  flexShrink: 0,
                  WebkitAppRegion: "no-drag",
                } as React.CSSProperties
              }
              title={isZh ? "新建 ODK 会话" : "New ODK session"}
            >
              <Plus size={13} strokeWidth={2} />
              <span>{isZh ? "新会话" : "New"}</span>
            </button>
          </div>

          {/* Chat Thread Stream */}
          <div
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: "auto",
              padding: "16px 14px",
              display: "flex",
              flexDirection: "column",
              gap: 12,
            }}
          >
            {activeThread ? (
              <div
                style={{
                  padding: "10px 12px",
                  borderRadius: 8,
                  border: "1px solid rgb(var(--color-line-soft))",
                  background: "rgb(var(--color-bg-1))",
                  fontSize: 12,
                  lineHeight: "18px",
                  color: "rgb(var(--color-fg-2))",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    marginBottom: 4,
                  }}
                >
                  <span
                    style={{
                      fontFamily: "var(--font-mono)",
                      fontSize: 11,
                      color: "rgb(var(--color-fg-1))",
                    }}
                  >
                    {activeThread.agentKind} · {activeThread.machineId}
                  </span>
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
                      fontSize: 11,
                      fontWeight: 500,
                      cursor: "pointer",
                      padding: 0,
                    }}
                  >
                    <Terminal size={12} />
                    <span>{t("stage.terminal")}</span>
                  </button>
                </div>
                <div
                  style={{
                    fontFamily: "var(--font-mono)",
                    fontSize: 11,
                    color: "rgb(var(--color-fg-3))",
                  }}
                >
                  {activeThread.cwd}
                </div>
              </div>
            ) : null}

            {threadMessages.length === 0 ? (
              <div
                style={{
                  padding: "12px 2px",
                  fontSize: 13,
                  lineHeight: "20px",
                  color: "rgb(var(--color-fg-2))",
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
                    padding: "9px 12px",
                    borderRadius: 8,
                    border: "1px solid rgb(var(--color-line-soft))",
                    background:
                      msg.role === "user"
                        ? "rgb(var(--color-bg-2))"
                        : "rgb(var(--color-bg-1))",
                    fontSize: 13,
                    lineHeight: "19px",
                    color: "rgb(var(--color-fg-0))",
                  }}
                >
                  <div>{msg.text}</div>
                  <div
                    style={{
                      marginTop: 4,
                      fontSize: 10,
                      fontFamily: "var(--font-mono)",
                      color: "rgb(var(--color-fg-3))",
                    }}
                  >
                    {msg.timestamp}
                  </div>
                </div>
              ))
            )}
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
      );
    },
    [
      composerValue,
      handleCreateSession,
      handleSendMessage,
      isDark,
      isZh,
      messagesByThread,
      t,
    ],
  );

  const renderTerminal = useCallback(
    () => (
      <div
        data-testid="precision-live-terminal-slot"
        style={{ width: "100%", height: "100%", minHeight: 0 }}
      >
        <Suspense fallback={<BootScreen step="hub" />}>
          <LazyTerminalCanvas />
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
      onRelayClick={relayOverride?.onClick ?? (() => void hubChat.refresh())}
      cloudLists={cloudLists}
      cloudTasks={cloudTasks}
      cloudWorkspace={cloudWorkspace}
      filesMachines={filesMachines}
      filesTreesByMachine={filesTreesByMachine}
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
