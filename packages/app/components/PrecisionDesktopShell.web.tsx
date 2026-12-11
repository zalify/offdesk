import React, {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Maximize2, Minimize2, PanelRightClose } from "lucide-react";
import type {
  LocalAgentTaskRecord,
  LocalAgentTaskStatus,
} from "@offdesk/shared";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { DEFAULT_ACCENT_PRESET, type AccentPreset } from "@/lib/themes";
import {
  localTaskRefStore,
  type LocalTaskRefStore,
} from "@/lib/localTaskRefs";
import { detectOS, isTauri, isTauriMobile } from "@/lib/platform";
import { cn } from "@/lib/cn";
import { PrecisionCommandPalette } from "./PrecisionCommandPalette.web";
import { PrecisionSidebar } from "./PrecisionSidebar.web";
import { IconButton, Tabs, TabsList, TabsTab } from "@/components/odk-ui";

export const PRECISION_SIDEBAR_WIDTH = 236;
export const PRECISION_CHAT_COLUMN_WIDTH = 468;

export type PrecisionNavItemId = "chat" | "bots" | "tasks" | "docs" | "files";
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
  { id: "bots", labelKey: "nav.bots" },
  { id: "tasks", labelKey: "nav.tasks" },
  { id: "docs", labelKey: "nav.docsCanvas" },
  { id: "files", labelKey: "nav.files" },
] as const;

export const PRECISION_STAGE_TABS: readonly {
  id: PrecisionStageTab;
  labelKey: MessageKey;
}[] = [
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
    activeStageTab: initial?.activeStageTab ?? "doc",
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
  return activeNav === "chat" || activeNav === "bots";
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

import {
  groupThreadsByProject,
  resolveActiveThread,
  SIDEBAR_THREAD_VIEW_STORAGE_KEY,
  type SidebarThreadViewMode,
  type ThreadProjectGroup,
  type ThreadWorktreeBucket,
} from "@/lib/precisionThreadGrouping";

export {
  groupThreadsByProject,
  resolveActiveThread,
  SIDEBAR_THREAD_VIEW_STORAGE_KEY,
  type SidebarThreadViewMode,
  type ThreadProjectGroup,
  type ThreadWorktreeBucket,
};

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
  /** Called when the user renames a conversation title. */
  onRenameThread?: (record: LocalAgentTaskRecord, nextTitle: string) => void;
  /** Called when the user clicks "+ New chat" in the left sidebar. */
  onNewChat?: () => void;
  /** Called when the user clicks the per-project/worktree `+` button in grouped view. */
  onNewChatInCwd?: (cwd: string) => void;
  /** Called when the user clicks the circular `+` button at the end of the Agents strip. */
  onNewAgent?: () => void;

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

  /** Quick Light/Dark & Accent controls in the bottom-left sidebar footer. */
  resolvedTheme?: "light" | "dark";
  onToggleTheme?: () => void;
  accent?: AccentPreset;
  onSelectAccent?: (accent: AccentPreset) => void;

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
    surface?: "stage" | "nav";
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
  renderTasksSidebar?: () => ReactNode;
  renderSettings?: (ctx: { onClose: () => void }) => ReactNode;

  className?: string;
}

const DEFAULT_RELAY_STATUS: PrecisionRelayStatus = {
  machineName: "Mac Studio",
  mode: "direct",
  latencyMs: 12,
};

const SLOT_EMPTY_CLASS =
  "flex flex-1 items-center justify-center p-6 font-mono text-xs text-foreground-muted";

export function PrecisionDesktopShell({
  activeNav: controlledNav,
  defaultNav = "chat",
  onSelectNav,
  activeStageTab: controlledStageTab,
  defaultStageTab = "doc",
  onSelectStageTab,
  defaultStageOpen = false,
  activeThreadId: controlledThreadId,
  defaultThreadId = null,
  onSelectThread,
  onDeleteThread,
  onRenameThread,
  onNewChat,
  onNewChatInCwd,
  onNewAgent,
  agents = [],
  onSelectAgent,
  onAdoptThread,
  onArchiveAgent,
  renderAgentDossier,
  threads: providedThreads,
  taskRefStore = localTaskRefStore,
  relay = DEFAULT_RELAY_STATUS,
  onRelayClick,
  resolvedTheme = "light",
  onToggleTheme,
  accent = DEFAULT_ACCENT_PRESET,
  onSelectAccent,
  onOpenCommandPalette,
  renderChat,
  renderCanvas,
  renderTaskDoc,
  renderFiles,
  renderTerminal,
  renderMultiList,
  renderTasksSidebar,
  renderSettings,
  className,
}: PrecisionDesktopShellProps) {
  const { locale, t } = useI18n();
  const isZh = locale === "zh-CN";

  const [stageOpen, setStageOpen] = useState<boolean>(defaultStageOpen);
  const [stageMaximized, setStageMaximized] = useState<boolean>(false);
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);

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
      if (nav === "bots" && !activeAgent && agents.length > 0) {
        const firstBot = agents[0];
        if (onSelectAgent) {
          onSelectAgent(firstBot);
        } else if (controlledThreadId === undefined) {
          setInternalState((prev) => ({
            ...prev,
            activeNav: "bots",
            activeThreadId: firstBot.terminalId,
          }));
        }
      } else if (nav === "chat" && activeAgent && regularThreads.length > 0) {
        const firstChat = regularThreads[0];
        if (controlledThreadId === undefined) {
          setInternalState((prev) => selectPrecisionThread(prev, firstChat.id));
        }
        onSelectThread?.(firstChat);
      }
    },
    [
      activeAgent,
      agents,
      controlledNav,
      controlledThreadId,
      onSelectAgent,
      onSelectNav,
      onSelectThread,
      regularThreads,
    ],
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
    setStageOpen((prev) => {
      if (prev) setStageMaximized(false);
      return !prev;
    });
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

  const handleTriggerCommandPalette = useCallback(() => {
    if (onOpenCommandPalette) {
      onOpenCommandPalette();
    } else {
      setPaletteOpen(true);
    }
  }, [onOpenCommandPalette]);

  const handleSelectAgentClick = useCallback(
    (agent: PrecisionAgentMember) => {
      if (onSelectAgent) {
        onSelectAgent(agent);
      } else if (controlledThreadId === undefined) {
        setInternalState((prev) => ({
          ...prev,
          activeNav: "bots",
          activeThreadId: agent.terminalId,
        }));
      }
      if (controlledNav === undefined) {
        setInternalState((prev) => selectPrecisionNav(prev, "bots"));
      }
      onSelectNav?.("bots");
    },
    [controlledNav, controlledThreadId, onSelectAgent, onSelectNav],
  );

  const handleOpenAgentProfile = useCallback(
    (agent: PrecisionAgentMember) => {
      handleSelectAgentClick(agent);
      handleSelectStageTab("agent");
    },
    [handleSelectAgentClick, handleSelectStageTab],
  );

  const handleDeleteThread = useCallback(
    (record: LocalAgentTaskRecord) => {
      if (onDeleteThread) {
        onDeleteThread(record);
      } else {
        taskRefStore.remove(record.id);
      }
    },
    [onDeleteThread, taskRefStore],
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
          <div className={SLOT_EMPTY_CLASS}>
            {isZh ? "选择一个 AI 同事查看档案与记忆" : "Select an AI member to view profile & memory"}
          </div>
        );
      case "canvas":
        return renderCanvas ? (
          renderCanvas({ activeThread })
        ) : (
          <div className={SLOT_EMPTY_CLASS}>{t("stage.canvas")}</div>
        );
      case "doc":
        return renderTaskDoc ? (
          renderTaskDoc({ mode: "doc", activeThread, surface: "stage" })
        ) : (
          <div className={SLOT_EMPTY_CLASS}>{t("stage.doc")}</div>
        );
      case "task":
        return renderTaskDoc ? (
          renderTaskDoc({ mode: "task", activeThread, surface: "stage" })
        ) : (
          <div className={SLOT_EMPTY_CLASS}>{t("stage.task")}</div>
        );
      case "files":
        return renderFiles ? (
          renderFiles({ activeThread, surface: "stage" })
        ) : (
          <div className={SLOT_EMPTY_CLASS}>{t("stage.files")}</div>
        );
      case "terminal":
        return renderTerminal ? (
          renderTerminal({ activeThread })
        ) : (
          <div className={SLOT_EMPTY_CLASS}>{t("stage.terminal")}</div>
        );
    }
  };

  const dragRegionStyle = tauriDesktop
    ? ({ WebkitAppRegion: "drag" } as React.CSSProperties)
    : undefined;
  const noDragRegionStyle = tauriDesktop
    ? ({ WebkitAppRegion: "no-drag" } as React.CSSProperties)
    : undefined;

  return (
    <div
      className={cn(
        "box-border flex h-full min-h-0 w-full overflow-hidden bg-sidebar py-2 pr-2 pl-0 font-sans text-foreground",
        className,
      )}
      data-testid="precision-desktop-shell"
      data-active-nav={activeNav}
      data-active-stage={activeStageTab}
    >
      <PrecisionSidebar
        tauriDesktop={tauriDesktop}
        isMacTauri={isMacTauri}
        dragRegionStyle={dragRegionStyle}
        noDragRegionStyle={noDragRegionStyle}
        navItems={PRECISION_NAV_ITEMS}
        activeNav={activeNav}
        onSelectNav={handleSelectNav}
        agents={agents}
        activeThread={activeThread}
        regularThreads={regularThreads}
        formatThreadRef={formatThreadDisplayRef}
        onTriggerCommandPalette={handleTriggerCommandPalette}
        onSelectAgent={handleSelectAgentClick}
        onOpenAgentProfile={handleOpenAgentProfile}
        onNewAgent={onNewAgent}
        onArchiveAgent={onArchiveAgent}
        onNewChat={onNewChat}
        onNewChatInCwd={onNewChatInCwd}
        onSelectThread={handleSelectThread}
        onRenameThread={onRenameThread}
        onAdoptThread={onAdoptThread}
        onDeleteThread={handleDeleteThread}
        renderTasksSidebar={renderTasksSidebar}
        relayLabel={relayLabel}
        relayDotVariant={relayDotVariant}
        onRelayClick={onRelayClick}
        resolvedTheme={resolvedTheme}
        onToggleTheme={onToggleTheme}
        accent={accent}
        onSelectAccent={onSelectAccent}
      />

      {/* Rounded Main Panel (Coss UI surface elevation: distinct from recessed sidebar) */}
      <main
        className="box-border flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border-outline bg-background-secondary bg-clip-padding shadow-sm"
        data-testid="precision-main-panel"
      >
        {splitMode ? (
          <div
            className="flex min-h-0 min-w-0 flex-1"
            data-testid="precision-chat-split"
          >
            <section
              className={cn(
                "box-border flex min-h-0 flex-col overflow-hidden bg-background-secondary",
                stageOpen && stageMaximized
                  ? "hidden"
                  : stageOpen
                    ? "w-[468px] shrink-0 border-r border-border-outline"
                    : "odk-shell-chat--expanded w-auto flex-1 border-r-0",
              )}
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
                <div className={SLOT_EMPTY_CLASS}>{t("nav.chat")}</div>
              )}
            </section>

            {stageOpen ? (
              <section
                className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background-secondary"
                aria-label="Live stage"
                data-testid="precision-live-stage"
              >
                <div
                  className="box-border flex h-12 shrink-0 items-center justify-between gap-3 bg-transparent px-4"
                  style={dragRegionStyle}
                  data-tauri-drag-region={tauriDesktop ? true : undefined}
                >
                  <Tabs
                    value={activeStageTab}
                    onValueChange={(val) =>
                      handleSelectStageTab(val as PrecisionStageTab)
                    }
                    style={noDragRegionStyle}
                  >
                    <TabsList
                      size="sm"
                      aria-label="Live stage views"
                      style={noDragRegionStyle}
                    >
                      {activeAgent && renderAgentDossier ? (
                        <TabsTab
                          key="agent"
                          value="agent"
                          style={noDragRegionStyle}
                          data-testid="precision-stage-tab-agent"
                          className="h-7 px-[11px] text-[13px]"
                        >
                          {isZh ? "调教" : "Profile"}
                        </TabsTab>
                      ) : null}
                      {PRECISION_STAGE_TABS.map(({ id, labelKey }) => (
                        <TabsTab
                          key={id}
                          value={id}
                          style={noDragRegionStyle}
                          data-testid={`precision-stage-tab-${id}`}
                          className="h-7 px-[11px] text-[13px]"
                        >
                          {t(labelKey)}
                        </TabsTab>
                      ))}
                    </TabsList>
                  </Tabs>
                  <div
                    className="inline-flex min-w-0 items-center gap-2"
                    style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                  >
                    {activeThread ? (
                      <span
                        className="truncate font-mono text-xs text-foreground-muted"
                        data-testid="precision-stage-thread-ref"
                      >
                        {formatThreadDisplayRef(activeThread)}
                      </span>
                    ) : null}
                    <IconButton
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => setStageMaximized((prev) => !prev)}
                      aria-label={
                        stageMaximized
                          ? isZh
                            ? "还原分屏"
                            : "Restore split"
                          : isZh
                            ? "放大至全宽"
                            : "Expand to full width"
                      }
                      title={
                        stageMaximized
                          ? isZh
                            ? "还原分屏"
                            : "Restore split"
                          : isZh
                            ? "放大至全宽"
                            : "Expand to full width"
                      }
                      data-testid="precision-stage-maximize"
                    >
                      {stageMaximized ? (
                        <Minimize2 size={14} strokeWidth={1.8} />
                      ) : (
                        <Maximize2 size={14} strokeWidth={1.8} />
                      )}
                    </IconButton>
                    <IconButton
                      variant="ghost"
                      size="icon-xs"
                      onClick={handleToggleStage}
                      aria-label="Collapse stage"
                      title="Collapse stage"
                      data-testid="precision-stage-collapse"
                    >
                      <PanelRightClose size={15} strokeWidth={1.75} />
                    </IconButton>
                  </div>
                </div>

                <div
                  className="-mx-px -mb-px flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-t-xl border-t border-border-outline bg-surface bg-clip-padding shadow-[0_-1px_2px_rgb(0_0_0/0.02)]"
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
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
            data-testid={`precision-view-${activeNav}`}
          >
            {activeNav === "tasks" ? (
              renderMultiList ? (
                renderMultiList({
                  activeThread,
                  onOpenThread: handleOpenThreadById,
                })
              ) : (
                <div className={SLOT_EMPTY_CLASS}>{t("nav.tasks")}</div>
              )
            ) : activeNav === "docs" ? (
              renderTaskDoc ? (
                renderTaskDoc({ mode: "doc", activeThread, surface: "nav" })
              ) : (
                <div className={SLOT_EMPTY_CLASS}>
                  {t("nav.docsCanvas")}
                </div>
              )
            ) : activeNav === "files" ? (
              renderFiles ? (
                renderFiles({ activeThread, surface: "nav" })
              ) : (
                <div className={SLOT_EMPTY_CLASS}>{t("nav.files")}</div>
              )
            ) : renderSettings ? (
              renderSettings({ onClose: () => handleSelectNav("chat") })
            ) : (
              <div className={SLOT_EMPTY_CLASS}>{t("nav.settings")}</div>
            )}
          </div>
        )}
      </main>

      {/* Coss UI Command Palette (⌘K) */}
      <PrecisionCommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        agents={agents}
        threads={sortedThreads}
        onSelectAgent={handleSelectAgentClick}
        onSelectThread={handleSelectThread}
        onNewChat={() => onNewChat?.()}
        onSelectNav={handleSelectNav}
      />
    </div>
  );
}
