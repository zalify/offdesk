import React, {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  CheckSquare,
  Copy,
  FileText,
  Folder,
  MessageSquare,
  PanelRightClose,
  Plus,
  Settings,
  SlidersHorizontal,
  Trash2,
  UserPlus,
} from "lucide-react";
import type {
  LocalAgentTaskRecord,
  LocalAgentTaskStatus,
} from "@offdesk/shared";
import { useI18n, type MessageKey } from "@/lib/i18n";
import {
  localTaskRefStore,
  type LocalTaskRefStore,
} from "@/lib/localTaskRefs";
import { detectOS, isTauri, isTauriMobile } from "@/lib/platform";
import { Logo } from "./Primitives.web";
import { PrecisionCommandPalette } from "./PrecisionCommandPalette.web";
import "./Primitives.css";
import "./PrecisionDesktopShell.css";

export const PRECISION_SIDEBAR_WIDTH = 236;
export const PRECISION_CHAT_COLUMN_WIDTH = 468;

export type PrecisionNavItemId = "chat" | "tasks" | "docs" | "files";
export type PrecisionPrimaryView = PrecisionNavItemId | "settings";
export type PrecisionStageTab =
  | "agent"
  | "canvas"
  | "doc"
  | "task"
  | "files"
  | "terminal";

export interface PrecisionAgentMember {
  id: string;
  terminalId: string;
  machineId: string;
  name: string;
  handle?: string;
  role?: string;
  isManager?: boolean;
  status: "working" | "waiting" | "idle" | "offline";
  unread?: boolean;
  cwd?: string | null;
}
export type PrecisionRelayMode =
  | "direct"
  | "encrypted"
  | "autoSwitch"
  | "remoteApproval"
  | "offline";

export interface PrecisionRelayStatus {
  machineName: string;
  mode: PrecisionRelayMode;
  latencyMs?: number | null;
}

export interface PrecisionDesktopShellState {
  activeNav: PrecisionPrimaryView;
  activeStageTab: PrecisionStageTab;
  activeThreadId: string | null;
}

export const PRECISION_NAV_ITEMS: readonly {
  id: PrecisionNavItemId;
  labelKey: MessageKey;
}[] = [
  { id: "chat", labelKey: "nav.chat" },
  { id: "tasks", labelKey: "nav.tasks" },
  { id: "docs", labelKey: "nav.docsCanvas" },
  { id: "files", labelKey: "nav.files" },
] as const;

export const PRECISION_STAGE_TABS: readonly {
  id: PrecisionStageTab;
  labelKey: MessageKey;
}[] = [
  { id: "canvas", labelKey: "stage.canvas" },
  { id: "doc", labelKey: "stage.doc" },
  { id: "task", labelKey: "stage.task" },
  { id: "files", labelKey: "stage.files" },
  { id: "terminal", labelKey: "stage.terminal" },
] as const;

export function createPrecisionShellState(
  initial?: Partial<PrecisionDesktopShellState>,
): PrecisionDesktopShellState {
  return {
    activeNav: initial?.activeNav ?? "chat",
    activeStageTab: initial?.activeStageTab ?? "canvas",
    activeThreadId: initial?.activeThreadId ?? null,
  };
}

export function selectPrecisionNav(
  state: PrecisionDesktopShellState,
  nav: PrecisionPrimaryView,
): PrecisionDesktopShellState {
  if (state.activeNav === nav) return state;
  return { ...state, activeNav: nav };
}

export function selectPrecisionStageTab(
  state: PrecisionDesktopShellState,
  tab: PrecisionStageTab,
): PrecisionDesktopShellState {
  if (state.activeStageTab === tab) return state;
  return { ...state, activeStageTab: tab };
}

export function selectPrecisionThread(
  state: PrecisionDesktopShellState,
  threadId: string,
): PrecisionDesktopShellState {
  if (state.activeThreadId === threadId && state.activeNav === "chat") {
    return state;
  }
  return {
    ...state,
    activeNav: "chat",
    activeThreadId: threadId,
  };
}

export function isSplitChatLayout(activeNav: PrecisionPrimaryView): boolean {
  return activeNav === "chat";
}

export type PrecisionDotVariant = "run" | "wa" | "ok" | "err" | "idle";

export function resolveThreadDotVariant(
  status: LocalAgentTaskStatus,
): PrecisionDotVariant {
  switch (status) {
    case "in-progress":
      return "run";
    case "in-review":
      return "wa";
    case "done":
      return "ok";
    case "not-started":
    default:
      return "idle";
  }
}

export function formatThreadDisplayRef(record: LocalAgentTaskRecord): string {
  return record.cloudBinding?.cloudRef ?? record.ref;
}

const STATUS_SORT_WEIGHT: Record<LocalAgentTaskStatus, number> = {
  "in-progress": 0,
  "in-review": 1,
  "not-started": 2,
  done: 3,
};

export function sortActiveThreads(
  records: readonly LocalAgentTaskRecord[],
): LocalAgentTaskRecord[] {
  return [...records].sort((a, b) => {
    const statusDiff =
      STATUS_SORT_WEIGHT[a.status] - STATUS_SORT_WEIGHT[b.status];
    if (statusDiff !== 0) return statusDiff;
    if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
    return a.ref.localeCompare(b.ref);
  });
}

export function getRelayDotVariant(
  mode: PrecisionRelayMode,
): PrecisionDotVariant {
  switch (mode) {
    case "direct":
    case "encrypted":
      return "ok";
    case "autoSwitch":
    case "remoteApproval":
      return "wa";
    case "offline":
    default:
      return "err";
  }
}

export function getRelayModeLabelKey(mode: PrecisionRelayMode): MessageKey {
  switch (mode) {
    case "direct":
      return "relay.direct";
    case "encrypted":
      return "relay.encrypted";
    case "autoSwitch":
      return "relay.autoSwitch";
    case "remoteApproval":
      return "relay.remoteApproval";
    case "offline":
    default:
      return "relay.notConnected";
  }
}

export function formatRelayStatusLabel(
  relay: PrecisionRelayStatus,
  t: (key: MessageKey) => string,
): string {
  const modeLabel = t(getRelayModeLabelKey(relay.mode));
  if (
    relay.mode !== "offline" &&
    typeof relay.latencyMs === "number" &&
    Number.isFinite(relay.latencyMs)
  ) {
    return `${relay.machineName} · ${modeLabel} ${Math.round(relay.latencyMs)}ms`;
  }
  return `${relay.machineName} · ${modeLabel}`;
}

export function resolveActiveThread(
  threads: readonly LocalAgentTaskRecord[],
  activeThreadId: string | null,
): LocalAgentTaskRecord | null {
  if (threads.length === 0) return null;
  if (activeThreadId) {
    const matched = threads.find(
      (rec) => rec.id === activeThreadId || rec.ref === activeThreadId,
    );
    if (matched) return matched;
  }
  return threads[0] ?? null;
}

export interface PrecisionDesktopShellProps {
  /** Controlled active nav item; omit for uncontrolled internal state. */
  activeNav?: PrecisionPrimaryView;
  defaultNav?: PrecisionPrimaryView;
  onSelectNav?: (nav: PrecisionPrimaryView) => void;

  /** Controlled active right-stage tab when in chat split view. */
  activeStageTab?: PrecisionStageTab;
  defaultStageTab?: PrecisionStageTab;
  onSelectStageTab?: (tab: PrecisionStageTab) => void;
  /** Whether the right-side supplementary stage is open by default. Defaults to `false`. */
  defaultStageOpen?: boolean;

  /** Controlled active thread id or ODK ref. */
  activeThreadId?: string | null;
  defaultThreadId?: string | null;
  onSelectThread?: (record: LocalAgentTaskRecord) => void;
  /** Called when the user deletes a conversation from the sidebar context menu. */
  onDeleteThread?: (record: LocalAgentTaskRecord) => void;
  /** Called when the user clicks "+ New chat" in the left sidebar. */
  onNewChat?: () => void;

  /** Slack-style AI Members (Hub TerminalBots) displayed above regular threads. */
  agents?: readonly PrecisionAgentMember[];
  /** Called when the user selects an AI Member to open its direct chat. */
  onSelectAgent?: (agent: PrecisionAgentMember) => void;
  /** Called when the user promotes a regular conversation into an AI Member. */
  onAdoptThread?: (record: LocalAgentTaskRecord) => void;
  /** Called when the user archives an AI Member from its context menu. */
  onArchiveAgent?: (agent: PrecisionAgentMember) => void;
  /** Render-prop for the AI Member dossier (Soul / Rules / Memory) stage. */
  renderAgentDossier?: (ctx: {
    agent: PrecisionAgentMember;
    activeThread: LocalAgentTaskRecord | null;
  }) => ReactNode;

  /** Explicit thread records; when omitted, reads from `taskRefStore` / `localTaskRefStore`. */
  threads?: readonly LocalAgentTaskRecord[];
  taskRefStore?: LocalTaskRefStore;

  /** Bottom Relay status pill data. Defaults to `Mac Studio · Direct 12ms`. */
  relay?: PrecisionRelayStatus;
  onRelayClick?: () => void;

  /** Command palette (`⌘K`) trigger callback. */
  onOpenCommandPalette?: () => void;

  /** Render-prop slots */
  renderChat?: (ctx: {
    activeThread: LocalAgentTaskRecord | null;
    activeStageTab: PrecisionStageTab;
    onSelectStageTab: (tab: PrecisionStageTab) => void;
    stageOpen: boolean;
    onToggleStage: () => void;
  }) => ReactNode;
  renderCanvas?: (ctx: { activeThread: LocalAgentTaskRecord | null }) => ReactNode;
  renderTaskDoc?: (ctx: {
    mode: "doc" | "task";
    activeThread: LocalAgentTaskRecord | null;
  }) => ReactNode;
  renderFiles?: (ctx: {
    activeThread: LocalAgentTaskRecord | null;
    surface: "stage" | "nav";
  }) => ReactNode;
  renderTerminal?: (ctx: { activeThread: LocalAgentTaskRecord | null }) => ReactNode;
  renderMultiList?: (ctx: {
    activeThread: LocalAgentTaskRecord | null;
    onOpenThread: (threadId: string) => void;
  }) => ReactNode;
  renderSettings?: (ctx: { onClose: () => void }) => ReactNode;

  className?: string;
}

const DEFAULT_RELAY_STATUS: PrecisionRelayStatus = {
  machineName: "Mac Studio",
  mode: "direct",
  latencyMs: 12,
};

const NAV_ICONS: Record<
  PrecisionNavItemId,
  React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>
> = {
  chat: MessageSquare,
  tasks: CheckSquare,
  docs: FileText,
  files: Folder,
};

function dotClass(variant: PrecisionDotVariant): string {
  return variant === "idle" ? "odk-dot" : `odk-dot ${variant}`;
}

export function PrecisionDesktopShell({
  activeNav: controlledNav,
  defaultNav = "chat",
  onSelectNav,
  activeStageTab: controlledStageTab,
  defaultStageTab = "canvas",
  onSelectStageTab,
  defaultStageOpen = false,
  activeThreadId: controlledThreadId,
  defaultThreadId = null,
  onSelectThread,
  onDeleteThread,
  onNewChat,
  agents = [],
  onSelectAgent,
  onAdoptThread,
  onArchiveAgent,
  renderAgentDossier,
  threads: providedThreads,
  taskRefStore = localTaskRefStore,
  relay = DEFAULT_RELAY_STATUS,
  onRelayClick,
  onOpenCommandPalette,
  renderChat,
  renderCanvas,
  renderTaskDoc,
  renderFiles,
  renderTerminal,
  renderMultiList,
  renderSettings,
  className,
}: PrecisionDesktopShellProps) {
  const { locale, t } = useI18n();
  const isZh = locale === "zh-CN";

  const [stageOpen, setStageOpen] = useState<boolean>(defaultStageOpen);
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);
  const [contextMenu, setContextMenu] = useState<
    | { kind: "thread"; x: number; y: number; record: LocalAgentTaskRecord }
    | { kind: "agent"; x: number; y: number; agent: PrecisionAgentMember }
    | null
  >(null);

  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (onOpenCommandPalette) {
          onOpenCommandPalette();
        } else {
          setPaletteOpen((prev) => !prev);
        }
      }
    };
    window.addEventListener("keydown", onGlobalKeyDown);
    return () => window.removeEventListener("keydown", onGlobalKeyDown);
  }, [onOpenCommandPalette]);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("click", close);
    window.addEventListener("contextmenu", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("contextmenu", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [contextMenu]);

  const [internalState, setInternalState] = useState<PrecisionDesktopShellState>(
    () =>
      createPrecisionShellState({
        activeNav: defaultNav,
        activeStageTab: defaultStageTab,
        activeThreadId: defaultThreadId,
      }),
  );

  const activeNav = controlledNav ?? internalState.activeNav;
  const activeStageTab = controlledStageTab ?? internalState.activeStageTab;
  const activeThreadId =
    controlledThreadId !== undefined
      ? controlledThreadId
      : internalState.activeThreadId;

  const storeSnapshot = useSyncExternalStore(
    taskRefStore.subscribe,
    taskRefStore.getSnapshot,
    taskRefStore.getSnapshot,
  );

  const sortedThreads = useMemo(
    () => sortActiveThreads(providedThreads ?? storeSnapshot),
    [providedThreads, storeSnapshot],
  );

  const agentTerminalIds = useMemo(
    () => new Set(agents.map((a) => a.terminalId)),
    [agents],
  );

  const regularThreads = useMemo(
    () => sortedThreads.filter((rec) => !agentTerminalIds.has(rec.id)),
    [agentTerminalIds, sortedThreads],
  );

  const activeThread = useMemo(
    () => resolveActiveThread(sortedThreads, activeThreadId),
    [sortedThreads, activeThreadId],
  );

  const activeAgent = useMemo(
    () =>
      activeThread
        ? (agents.find((a) => a.terminalId === activeThread.id) ?? null)
        : null,
    [activeThread, agents],
  );

  const handleSelectNav = useCallback(
    (nav: PrecisionPrimaryView) => {
      if (controlledNav === undefined) {
        setInternalState((prev) => selectPrecisionNav(prev, nav));
      }
      onSelectNav?.(nav);
    },
    [controlledNav, onSelectNav],
  );

  const handleSelectStageTab = useCallback(
    (tab: PrecisionStageTab) => {
      setStageOpen(true);
      if (controlledStageTab === undefined) {
        setInternalState((prev) => selectPrecisionStageTab(prev, tab));
      }
      onSelectStageTab?.(tab);
    },
    [controlledStageTab, onSelectStageTab],
  );

  const handleToggleStage = useCallback(() => {
    setStageOpen((prev) => !prev);
  }, []);

  const handleSelectThread = useCallback(
    (record: LocalAgentTaskRecord) => {
      if (controlledThreadId === undefined || controlledNav === undefined) {
        setInternalState((prev) => selectPrecisionThread(prev, record.id));
      }
      if (controlledNav !== "chat") {
        onSelectNav?.("chat");
      }
      onSelectThread?.(record);
    },
    [controlledNav, controlledThreadId, onSelectNav, onSelectThread],
  );

  const handleOpenThreadById = useCallback(
    (threadId: string) => {
      const matched = sortedThreads.find(
        (rec) => rec.id === threadId || rec.ref === threadId,
      );
      if (matched) {
        handleSelectThread(matched);
        return;
      }
      if (controlledThreadId === undefined || controlledNav === undefined) {
        setInternalState((prev) => selectPrecisionThread(prev, threadId));
      }
      onSelectNav?.("chat");
    },
    [controlledNav, controlledThreadId, handleSelectThread, onSelectNav, sortedThreads],
  );

  const relayLabel = formatRelayStatusLabel(relay, t);
  const relayDotVariant = getRelayDotVariant(relay.mode);
  const splitMode = isSplitChatLayout(activeNav);
  const tauriDesktop = isTauri() && !isTauriMobile();
  const isMacTauri = tauriDesktop && detectOS() === "macos";

  const renderStageContent = () => {
    switch (activeStageTab) {
      case "agent":
        return activeAgent && renderAgentDossier ? (
          renderAgentDossier({ agent: activeAgent, activeThread })
        ) : (
          <div className="odk-shell-slot-empty">
            {isZh ? "选择一个 AI 同事查看档案与记忆" : "Select an AI member to view profile & memory"}
          </div>
        );
      case "canvas":
        return renderCanvas ? (
          renderCanvas({ activeThread })
        ) : (
          <div className="odk-shell-slot-empty">{t("stage.canvas")}</div>
        );
      case "doc":
        return renderTaskDoc ? (
          renderTaskDoc({ mode: "doc", activeThread })
        ) : (
          <div className="odk-shell-slot-empty">{t("stage.doc")}</div>
        );
      case "task":
        return renderTaskDoc ? (
          renderTaskDoc({ mode: "task", activeThread })
        ) : (
          <div className="odk-shell-slot-empty">{t("stage.task")}</div>
        );
      case "files":
        return renderFiles ? (
          renderFiles({ activeThread, surface: "stage" })
        ) : (
          <div className="odk-shell-slot-empty">{t("stage.files")}</div>
        );
      case "terminal":
        return renderTerminal ? (
          renderTerminal({ activeThread })
        ) : (
          <div className="odk-shell-slot-empty">{t("stage.terminal")}</div>
        );
    }
  };

  const shellClassName = [
    "odk-shell",
    tauriDesktop ? "odk-shell-tauri" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className={shellClassName}
      data-testid="precision-desktop-shell"
      data-active-nav={activeNav}
      data-active-stage={activeStageTab}
    >
      {/* 236px Inset Sidebar */}
      <aside
        className="odk-shell-sidebar"
        aria-label="Primary navigation"
        data-testid="precision-sidebar"
      >
        {isMacTauri ? (
          <div
            className="odk-shell-mac-traffic-gutter"
            data-tauri-drag-region
            aria-hidden="true"
          />
        ) : null}

        <div
          className="odk-shell-brand"
          data-tauri-drag-region={tauriDesktop ? true : undefined}
        >
          <div className="odk-shell-brand-lockup">
            <Logo size={22} title="Offdesk" />
            <span className="odk-shell-brand-name">offdesk</span>
          </div>
          <button
            type="button"
            className="odk-shell-cmdk"
            onClick={() => {
              if (onOpenCommandPalette) {
                onOpenCommandPalette();
              } else {
                setPaletteOpen(true);
              }
            }}
            aria-label={t("nav.searchPlaceholder")}
            title={t("nav.searchPlaceholder")}
            data-testid="precision-cmdk-trigger"
          >
            ⌘K
          </button>
        </div>

        {agents.length > 0 ? (
          <div
            className="odk-shell-agents-strip"
            data-testid="precision-agents-list"
          >
            <div className="odk-shell-agents-strip-label">
              {`Agents (${agents.length})`}
            </div>
            <div className="odk-shell-agents-rail" role="list" aria-label="Agents">
              {agents.map((agent) => {
                const isActive = activeThread?.id === agent.terminalId;
                const initial = (agent.name.trim()[0] ?? "A").toUpperCase();
                return (
                  <button
                    key={agent.id}
                    type="button"
                    role="listitem"
                    className="odk-shell-agent-chip"
                    data-active={isActive ? "true" : "false"}
                    data-testid={`precision-agent-${agent.id}`}
                    onClick={() => {
                      if (onSelectAgent) {
                        onSelectAgent(agent);
                      } else {
                        handleOpenThreadById(agent.terminalId);
                      }
                      if (controlledNav === undefined) {
                        setInternalState((prev) => selectPrecisionNav(prev, "chat"));
                      }
                      onSelectNav?.("chat");
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setContextMenu({
                        kind: "agent",
                        x: e.clientX,
                        y: e.clientY,
                        agent,
                      });
                    }}
                    title={agent.role ? `${agent.name} · ${agent.role}` : agent.name}
                  >
                    <span className="odk-shell-agent-avatar" aria-hidden="true">
                      {initial}
                      <span
                        className="odk-shell-agent-presence"
                        data-state={agent.status}
                      />
                      {agent.unread ? (
                        <span className="odk-shell-agent-unread" aria-label="Unread" />
                      ) : null}
                    </span>
                    <span className="odk-shell-agent-caption">{agent.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {onNewChat ? (
          <button
            type="button"
            className="odk-shell-new-chat-btn"
            data-testid="precision-new-session-btn"
            onClick={() => {
              onNewChat();
              handleSelectNav("chat");
            }}
            title={isZh ? "发起新对话" : "Start a new chat"}
          >
            <Plus size={15} strokeWidth={2} />
            <span>{isZh ? "新对话" : "New chat"}</span>
          </button>
        ) : null}

        <nav className="odk-shell-nav" aria-label="Workflow">
          {PRECISION_NAV_ITEMS.map(({ id, labelKey }) => {
            const Icon = NAV_ICONS[id];
            const isCurrent = activeNav === id;
            return (
              <button
                key={id}
                type="button"
                className="odk-shell-nav-item"
                aria-current={isCurrent ? "page" : undefined}
                data-testid={`precision-nav-${id}`}
                onClick={() => handleSelectNav(id)}
              >
                <Icon
                  size={15}
                  strokeWidth={1.8}
                  className="odk-shell-nav-icon"
                />
                <span>{t(labelKey)}</span>
              </button>
            );
          })}
        </nav>

        <div
          className="odk-shell-threads"
          role="list"
          aria-label="Active threads"
          data-testid="precision-threads-list"
        >
          <div className="odk-shell-threads-label">
            {isZh
              ? `对话 (${regularThreads.length})`
              : `Chats (${regularThreads.length})`}
          </div>
          {regularThreads.map((record) => {
            const isActive = activeThread?.id === record.id;
            const displayRef = formatThreadDisplayRef(record);
            const dotVariant = resolveThreadDotVariant(record.status);
            return (
              <button
                key={record.id}
                type="button"
                role="listitem"
                className="odk-shell-thread"
                data-active={isActive ? "true" : "false"}
                data-testid={`precision-thread-${record.ref}`}
                onClick={() => handleSelectThread(record)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setContextMenu({
                    kind: "thread",
                    x: e.clientX,
                    y: e.clientY,
                    record,
                  });
                }}
                title={`${displayRef} · ${record.title}`}
              >
                <span className={dotClass(dotVariant)} aria-hidden="true" />
                <span className="odk-shell-thread-ref">{displayRef}</span>
                <span className="odk-shell-thread-title">{record.title}</span>
              </button>
            );
          })}
        </div>

        <div className="odk-shell-footer">
          <button
            type="button"
            className="odk-shell-relay-pill"
            onClick={onRelayClick}
            title={relayLabel}
            data-testid="precision-relay-pill"
          >
            <span className={dotClass(relayDotVariant)} aria-hidden="true" />
            <span className="odk-shell-relay-text">{relayLabel}</span>
          </button>

          <button
            type="button"
            className="odk-shell-settings-btn"
            aria-label={t("nav.settings")}
            title={t("nav.settings")}
            aria-current={activeNav === "settings" ? "page" : undefined}
            data-testid="precision-nav-settings"
            onClick={() => handleSelectNav("settings")}
          >
            <Settings size={15} strokeWidth={1.8} />
          </button>
        </div>
      </aside>

      {/* Rounded Main Panel */}
      <main className="odk-shell-main" data-testid="precision-main-panel">
        {splitMode ? (
          <div className="odk-shell-split" data-testid="precision-chat-split">
            <section
              className={
                stageOpen
                  ? "odk-shell-chat"
                  : "odk-shell-chat odk-shell-chat--expanded"
              }
              aria-label={t("nav.chat")}
              data-testid="precision-chat-column"
            >
              {renderChat ? (
                renderChat({
                  activeThread,
                  activeStageTab,
                  onSelectStageTab: handleSelectStageTab,
                  stageOpen,
                  onToggleStage: handleToggleStage,
                })
              ) : (
                <div className="odk-shell-slot-empty">{t("nav.chat")}</div>
              )}
            </section>

            {stageOpen ? (
              <section
                className="odk-shell-stage"
                aria-label="Live stage"
                data-testid="precision-live-stage"
              >
                <div
                  className="odk-shell-stage-bar"
                  data-tauri-drag-region={tauriDesktop ? true : undefined}
                >
                  <div
                    className="odk-shell-segmented"
                    role="tablist"
                    aria-label="Live stage views"
                  >
                    {activeAgent && renderAgentDossier ? (
                      <button
                        key="agent"
                        type="button"
                        role="tab"
                        aria-selected={activeStageTab === "agent"}
                        className="odk-shell-seg-tab"
                        data-testid="precision-stage-tab-agent"
                        onClick={() => handleSelectStageTab("agent")}
                      >
                        {isZh ? "调教" : "Profile"}
                      </button>
                    ) : null}
                    {PRECISION_STAGE_TABS.map(({ id, labelKey }) => {
                      const selected = activeStageTab === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          role="tab"
                          aria-selected={selected}
                          className="odk-shell-seg-tab"
                          data-testid={`precision-stage-tab-${id}`}
                          onClick={() => handleSelectStageTab(id)}
                        >
                          {t(labelKey)}
                        </button>
                      );
                    })}
                  </div>
                  <div
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 8,
                      minWidth: 0,
                      WebkitAppRegion: "no-drag",
                    } as React.CSSProperties}
                  >
                    {activeThread ? (
                      <span
                        className="odk-shell-stage-meta"
                        data-testid="precision-stage-thread-ref"
                      >
                        {formatThreadDisplayRef(activeThread)}
                      </span>
                    ) : null}
                    <button
                      type="button"
                      className="odk-btn odk-btn--xs odk-btn--ghost"
                      onClick={handleToggleStage}
                      aria-label="Collapse stage"
                      title="Collapse stage"
                      data-testid="precision-stage-collapse"
                      style={{ width: 28, height: 28, padding: 0 }}
                    >
                      <PanelRightClose size={15} strokeWidth={1.75} />
                    </button>
                  </div>
                </div>

                <div
                  className="odk-shell-stage-body"
                  role="tabpanel"
                  data-testid={`precision-stage-panel-${activeStageTab}`}
                >
                  {renderStageContent()}
                </div>
              </section>
            ) : null}
          </div>
        ) : (
          <div
            className="odk-shell-full-view"
            data-testid={`precision-view-${activeNav}`}
          >
            {activeNav === "tasks" ? (
              renderMultiList ? (
                renderMultiList({
                  activeThread,
                  onOpenThread: handleOpenThreadById,
                })
              ) : (
                <div className="odk-shell-slot-empty">{t("nav.tasks")}</div>
              )
            ) : activeNav === "docs" ? (
              renderTaskDoc ? (
                renderTaskDoc({ mode: "doc", activeThread })
              ) : (
                <div className="odk-shell-slot-empty">
                  {t("nav.docsCanvas")}
                </div>
              )
            ) : activeNav === "files" ? (
              renderFiles ? (
                renderFiles({ activeThread, surface: "nav" })
              ) : (
                <div className="odk-shell-slot-empty">{t("nav.files")}</div>
              )
            ) : renderSettings ? (
              renderSettings({ onClose: () => handleSelectNav("chat") })
            ) : (
              <div className="odk-shell-slot-empty">{t("nav.settings")}</div>
            )}
          </div>
        )}
      </main>

      {/* Coss UI Right-Click Context Menu for Sidebar AI Members & Conversations */}
      {contextMenu ? (
        <div
          role="menu"
          data-testid="precision-thread-context-menu"
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          style={{
            position: "fixed",
            left: Math.min(contextMenu.x, typeof window !== "undefined" ? window.innerWidth - 204 : contextMenu.x),
            top: Math.min(contextMenu.y, typeof window !== "undefined" ? window.innerHeight - 150 : contextMenu.y),
            zIndex: 1000,
            minWidth: 188,
            padding: 4,
            borderRadius: 12,
            border: "1px solid rgb(var(--color-line-soft))",
            background: "rgb(var(--color-bg-2))",
            boxShadow: "0 10px 30px rgb(0 0 0 / 0.14), 0 1px 2px rgb(0 0 0 / 0.06)",
            display: "flex",
            flexDirection: "column",
            gap: 2,
          }}
        >
          {contextMenu.kind === "agent" ? (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.agent;
                  setContextMenu(null);
                  if (onSelectAgent) onSelectAgent(target);
                  else handleOpenThreadById(target.terminalId);
                  handleSelectStageTab("agent");
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  width: "100%",
                  padding: "7px 10px",
                  border: 0,
                  borderRadius: 8,
                  background: "transparent",
                  color: "rgb(var(--color-fg-0))",
                  fontFamily: "var(--font-sans)",
                  fontSize: 13,
                  fontWeight: 500,
                  cursor: "pointer",
                  textAlign: "left",
                }}
              >
                <SlidersHorizontal size={14} strokeWidth={1.75} style={{ color: "rgb(var(--color-fg-2))" }} />
                <span>{isZh ? "调教与记忆" : "Profile & Memory"}</span>
              </button>

              {onArchiveAgent ? (
                <>
                  <div
                    style={{
                      height: 1,
                      margin: "2px 6px",
                      background: "rgb(var(--color-line-soft))",
                    }}
                  />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const target = contextMenu.agent;
                      setContextMenu(null);
                      onArchiveAgent(target);
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      width: "100%",
                      padding: "7px 10px",
                      border: 0,
                      borderRadius: 8,
                      background: "transparent",
                      color: "rgb(var(--color-err))",
                      fontFamily: "var(--font-sans)",
                      fontSize: 13,
                      fontWeight: 500,
                      cursor: "pointer",
                      textAlign: "left",
                    }}
                  >
                    <Trash2 size={14} strokeWidth={1.75} />
                    <span>{isZh ? "移出 Agents" : "Archive Agent"}</span>
                  </button>
                </>
              ) : null}
            </>
          ) : (
            <>
              {onAdoptThread ? (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="precision-context-adopt-thread"
                  onClick={() => {
                    const target = contextMenu.record;
                    setContextMenu(null);
                    onAdoptThread(target);
                  }}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    width: "100%",
                    padding: "7px 10px",
                    border: 0,
                    borderRadius: 8,
                    background: "transparent",
                    color: "rgb(var(--color-fg-0))",
                    fontFamily: "var(--font-sans)",
                    fontSize: 13,
                    fontWeight: 500,
                    cursor: "pointer",
                    textAlign: "left",
                  }}
                >
                  <UserPlus size={14} strokeWidth={1.75} style={{ color: "var(--color-brand, #4F46E5)" }} />
                  <span>{isZh ? "升格为 Agent" : "Promote to Agent"}</span>
                </button>
              ) : null}

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const refText = formatThreadDisplayRef(contextMenu.record);
                  void navigator.clipboard?.writeText(refText).catch(() => {});
                  setContextMenu(null);
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  width: "100%",
                  padding: "7px 10px",
                  border: 0,
                  borderRadius: 8,
                  background: "transparent",
                  color: "rgb(var(--color-fg-0))",
                  fontFamily: "var(--font-sans)",
                  fontSize: 13,
                  fontWeight: 500,
                  cursor: "pointer",
                  textAlign: "left",
                }}
              >
                <Copy size={14} strokeWidth={1.75} style={{ color: "rgb(var(--color-fg-2))" }} />
                <span>
                  {isZh
                    ? `复制编号 (${formatThreadDisplayRef(contextMenu.record)})`
                    : `Copy ref (${formatThreadDisplayRef(contextMenu.record)})`}
                </span>
              </button>

              <div
                style={{
                  height: 1,
                  margin: "2px 6px",
                  background: "rgb(var(--color-line-soft))",
                }}
              />

              <button
                type="button"
                role="menuitem"
                data-testid="precision-context-delete-thread"
                onClick={() => {
                  const target = contextMenu.record;
                  setContextMenu(null);
                  if (onDeleteThread) {
                    onDeleteThread(target);
                  } else {
                    taskRefStore.remove(target.id);
                  }
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  width: "100%",
                  padding: "7px 10px",
                  border: 0,
                  borderRadius: 8,
                  background: "transparent",
                  color: "rgb(var(--color-err))",
                  fontFamily: "var(--font-sans)",
                  fontSize: 13,
                  fontWeight: 500,
                  cursor: "pointer",
                  textAlign: "left",
                }}
              >
                <Trash2 size={14} strokeWidth={1.75} />
                <span>{isZh ? "删除对话" : "Delete conversation"}</span>
              </button>
            </>
          )}
        </div>
      ) : null}
      {/* Coss UI Command Palette (⌘K) */}
      <PrecisionCommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        agents={agents}
        threads={sortedThreads}
        onSelectAgent={(agent) => {
          if (onSelectAgent) onSelectAgent(agent);
          else handleOpenThreadById(agent.terminalId);
        }}
        onSelectThread={handleSelectThread}
        onNewChat={() => onNewChat?.()}
        onSelectNav={handleSelectNav}
      />
    </div>
  );
}
