import React, { useCallback, useMemo, useState, type ReactNode } from "react";
import {
  CheckSquare,
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderTree,
  GitBranch,
  List,
  Menu,
  MessageSquare,
  PanelRight,
  Plus,
  Settings,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { isTauriMobile } from "@/lib/platform";
import {
  calculateHingeSafeSplit,
  FOLDABLE_HINGE_WIDTH,
  FOLDABLE_RAIL_WIDTH,
  resolveMobileFormFactor,
} from "./FoldableWorkbench.web";
import {
  formatThreadDisplayRef,
  groupThreadsByProject,
  resolveThreadDotVariant,
  SIDEBAR_THREAD_VIEW_STORAGE_KEY,
  sortActiveThreads,
  type PrecisionAgentMember,
  type PrecisionPrimaryView,
  type PrecisionRelayStatus,
  type PrecisionStageTab,
  type SidebarThreadViewMode,
} from "./PrecisionDesktopShell.web";
import { Button } from "./ui";
import { Logo } from "./Primitives.web";

export interface PrecisionMobileShellProps {
  viewportWidth: number;
  viewportHeight: number;
  threads: readonly LocalAgentTaskRecord[];
  activeThreadId: string | null;
  onSelectThread: (record: LocalAgentTaskRecord) => void;
  onNewChat?: () => void;
  onNewChatInCwd?: (cwd: string) => void;
  onNewAgent?: () => void;
  agents?: readonly PrecisionAgentMember[];
  onSelectAgent?: (agent: PrecisionAgentMember) => void;
  relay?: PrecisionRelayStatus;
  onRelayClick?: () => void;
  renderChat?: (ctx: {
    activeThread: LocalAgentTaskRecord | null;
    activeStageTab: PrecisionStageTab;
    onSelectStageTab: (tab: PrecisionStageTab) => void;
    stageOpen: boolean;
    onToggleStage: () => void;
    hideHeader?: boolean;
  }) => ReactNode;
  renderAgentDossier?: (ctx: {
    agent: PrecisionAgentMember;
    activeThread: LocalAgentTaskRecord | null;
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
  renderSettings?: (ctx: { onClose: () => void }) => ReactNode;
}

const DOT_BG: Record<string, string> = {
  run: "bg-brand",
  wa: "bg-warning",
  ok: "bg-success",
  err: "bg-danger",
  idle: "bg-foreground-muted",
};

/**
 * Live Coss UI mobile & foldable shell wired to real Hub Agents, Chats,
 * Docs & Canvas, Tasks, Files, and Terminal.
 * - `< 680px` (phone): Safe-area top bar + slide-over Agents/Chats drawer + full chat + 4-tab bottom bar + bottom stage sheet.
 * - `680px–1024px` (foldable unfolded): 56px thumb rail + hinge-safe dual-pane split (Chat | Stage).
 */
export function PrecisionMobileShell({
  viewportWidth,
  viewportHeight,
  threads,
  activeThreadId,
  onSelectThread,
  onNewChat,
  onNewChatInCwd,
  onNewAgent,
  agents = [],
  onSelectAgent,
  relay,
  onRelayClick,
  renderChat,
  renderAgentDossier,
  renderCanvas,
  renderTaskDoc,
  renderFiles,
  renderTerminal,
  renderMultiList,
  renderSettings,
}: PrecisionMobileShellProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const formFactor = resolveMobileFormFactor(viewportWidth, viewportHeight);
  const isFoldable = formFactor === "foldable";

  const [activeNav, setActiveNav] = useState<PrecisionPrimaryView>("chat");
  const [activeStageTab, setActiveStageTab] = useState<PrecisionStageTab>("task");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [stageSheetOpen, setStageSheetOpen] = useState(false);
  const [foldableStageOpen, setFoldableStageOpen] = useState(false);
  const [threadViewMode, setThreadViewMode] = useState<SidebarThreadViewMode>(
    () => {
      if (typeof window === "undefined") return "recent";
      try {
        const saved = window.localStorage.getItem(
          SIDEBAR_THREAD_VIEW_STORAGE_KEY,
        );
        return saved === "project" ? "project" : "recent";
      } catch {
        return "recent";
      }
    },
  );
  const [collapsedProjects, setCollapsedProjects] = useState<
    Record<string, boolean>
  >({});
  const handleChangeThreadViewMode = useCallback(
    (mode: SidebarThreadViewMode) => {
      setThreadViewMode(mode);
      try {
        window.localStorage.setItem(SIDEBAR_THREAD_VIEW_STORAGE_KEY, mode);
      } catch {
        // Ignore storage errors.
      }
    },
    [],
  );
  const toggleProjectCollapsed = useCallback((projectKey: string) => {
    setCollapsedProjects((prev) => ({
      ...prev,
      [projectKey]: !prev[projectKey],
    }));
  }, []);

  // Android Tauri MainActivity already pads the content View by systemBars/cutout/IME.
  // Adding CSS env(safe-area-inset-*) on top would double-pad the top & bottom bars.
  const nativeSafeAreaHandled =
    isTauriMobile() &&
    typeof navigator !== "undefined" &&
    /Android/i.test(navigator.userAgent);

  const sortedThreads = useMemo(() => sortActiveThreads(threads), [threads]);
  const agentTerminalIds = useMemo(
    () => new Set(agents.map((a) => a.terminalId)),
    [agents],
  );
  const regularThreads = useMemo(
    () => sortedThreads.filter((r) => !agentTerminalIds.has(r.id)),
    [agentTerminalIds, sortedThreads],
  );

  const activeThread = useMemo(() => {
    if (sortedThreads.length === 0) return null;
    if (activeThreadId) {
      const found = sortedThreads.find(
        (r) => r.id === activeThreadId || r.ref === activeThreadId,
      );
      if (found) return found;
    }
    return sortedThreads[0] ?? null;
  }, [activeThreadId, sortedThreads]);

  const activeAgent = useMemo(
    () =>
      activeThread
        ? (agents.find((a) => a.terminalId === activeThread.id) ?? null)
        : null,
    [activeThread, agents],
  );

  const handleOpenStageTab = (tab: PrecisionStageTab) => {
    setActiveStageTab(tab);
    if (isFoldable) {
      setFoldableStageOpen(true);
    } else {
      setStageSheetOpen(true);
    }
  };

  const renderStageBody = () => {
    switch (activeStageTab) {
      case "agent":
        return activeAgent && renderAgentDossier
          ? renderAgentDossier({ agent: activeAgent, activeThread })
          : null;
      case "canvas":
        return renderCanvas?.({ activeThread }) ?? null;
      case "doc":
        return renderTaskDoc?.({ mode: "doc", activeThread, surface: "stage" }) ?? null;
      case "task":
        return renderTaskDoc?.({ mode: "task", activeThread, surface: "stage" }) ?? null;
      case "files":
        return renderFiles?.({ activeThread, surface: "stage" }) ?? null;
      case "terminal":
        return renderTerminal?.({ activeThread }) ?? null;
    }
  };

  const stageTabs: { id: PrecisionStageTab; label: string }[] = [
    ...(activeAgent && renderAgentDossier
      ? [{ id: "agent" as const, label: isZh ? "调教" : "Profile" }]
      : []),
    { id: "task", label: isZh ? "任务" : "Task" },
    { id: "doc", label: isZh ? "文档" : "Doc" },
    { id: "files", label: isZh ? "文件" : "Files" },
    { id: "canvas", label: isZh ? "画布" : "Canvas" },
    { id: "terminal", label: isZh ? "终端" : "Terminal" },
  ];

  const navItems: {
    id: "chat" | "tasks" | "docs" | "files";
    label: string;
    icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  }[] = [
    { id: "chat", label: isZh ? "对话" : "Chat", icon: MessageSquare },
    { id: "tasks", label: isZh ? "任务" : "Tasks", icon: CheckSquare },
    { id: "docs", label: isZh ? "文档" : "Docs", icon: FileText },
    { id: "files", label: isZh ? "文件" : "Files", icon: Folder },
  ];

  // Slide-over drawer (Agents circular rail + New chat + Chats list + Settings/Relay)
  const drawerOverlay = drawerOpen ? (
    <div
      className="fixed inset-0 z-[1100] flex bg-black/35 backdrop-blur-[1px]"
      onClick={() => setDrawerOpen(false)}
      data-testid="precision-mobile-drawer"
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className={cn(
          "flex h-full w-[min(82vw,300px)] flex-col gap-3 border-r border-border-outline bg-background p-3 font-sans text-foreground shadow-2xl",
          !nativeSafeAreaHandled &&
            "pt-[max(12px,env(safe-area-inset-top))] pb-[max(12px,env(safe-area-inset-bottom))]",
        )}
      >
        <div className="flex items-center justify-between px-1">
          <span className="inline-flex items-center gap-2">
            <Logo size={20} title="ODK" />
            <span className="text-[15px] font-semibold tracking-[0.01em]">ODK</span>
          </span>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => {
                setActiveNav("settings");
                setDrawerOpen(false);
              }}
              aria-label={isZh ? "设置" : "Settings"}
            >
              <Settings size={16} strokeWidth={1.8} />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setDrawerOpen(false)}
              aria-label={isZh ? "关闭" : "Close"}
            >
              <X size={16} strokeWidth={1.8} />
            </Button>
          </div>
        </div>

        {/* Horizontal circular Bots bar */}
        {agents.length > 0 || onNewAgent ? (
          <div className="flex shrink-0 flex-col gap-1.5">
            <div className="px-1 text-[11.5px] font-medium text-foreground-muted">
              {`Bots (${agents.length})`}
            </div>
            <div className="flex items-start gap-2 overflow-x-auto pb-1">
              {agents.map((agent) => {
                const active = activeThread?.id === agent.terminalId;
                const initial = (agent.name.trim()[0] ?? "A").toUpperCase();
                return (
                  <button
                    key={agent.id}
                    type="button"
                    onClick={() => {
                      onSelectAgent?.(agent);
                      setActiveNav("chat");
                      setDrawerOpen(false);
                    }}
                    className="flex w-[54px] shrink-0 flex-col items-center gap-1 rounded-xl border-0 bg-transparent p-1 text-center"
                  >
                    <span
                      className={cn(
                        "relative inline-flex h-10 w-10 items-center justify-center rounded-full border text-sm font-semibold shadow-xs",
                        active
                          ? "border-brand bg-brand-soft text-brand"
                          : "border-border-outline bg-surface text-foreground",
                      )}
                    >
                      {initial}
                      <span
                        className={cn(
                          "absolute right-0 bottom-0 h-2.5 w-2.5 rounded-full border-2 border-background",
                          agent.status === "working"
                            ? "bg-brand"
                            : agent.status === "idle"
                              ? "bg-success"
                              : agent.status === "waiting"
                                ? "bg-warning"
                                : "bg-foreground-muted",
                        )}
                      />
                    </span>
                    <span className="w-full truncate text-[11px] font-medium text-foreground-secondary">
                      {agent.name}
                    </span>
                  </button>
                );
              })}
              {onNewAgent ? (
                <button
                  type="button"
                  data-testid="precision-mobile-add-agent-btn"
                  onClick={() => {
                    setDrawerOpen(false);
                    onNewAgent();
                    setActiveNav("chat");
                  }}
                  aria-label={isZh ? "新建 Bot" : "New Bot"}
                  className="flex w-[54px] shrink-0 flex-col items-center gap-1 rounded-xl border-0 bg-transparent p-1 text-center text-foreground-muted"
                >
                  <span
                    className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-dashed border-border-outline bg-surface/60 text-foreground-muted"
                    aria-hidden="true"
                  >
                    <Plus size={16} strokeWidth={2} />
                  </span>
                  <span className="w-full truncate text-[11px] font-medium text-foreground-muted">
                    {isZh ? "添加" : "Add"}
                  </span>
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {onNewChat ? (
          <Button
            variant="default"
            size="sm"
            className="w-full"
            onClick={() => {
              setDrawerOpen(false);
              onNewChat();
              setActiveNav("chat");
            }}
          >
            <Plus size={15} strokeWidth={2} />
            <span>{isZh ? "新对话" : "New chat"}</span>
          </Button>
        ) : null}

        {/* Chats list */}
        <div
          className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto border-t border-border-outline pt-2"
          data-thread-view={threadViewMode}
        >
          <div className="flex items-center justify-between gap-1 px-2 pb-1">
            <span className="text-xs font-medium text-foreground-muted">
              {isZh
                ? `对话 (${regularThreads.length})`
                : `Chats (${regularThreads.length})`}
            </span>
            <div
              className="inline-flex items-center rounded-md border border-border-outline bg-background-secondary/70 p-0.5"
              role="group"
              aria-label={isZh ? "对话分组方式" : "Chat grouping"}
            >
              <button
                type="button"
                aria-pressed={threadViewMode === "recent"}
                title={isZh ? "按最近平铺" : "Recent list"}
                onClick={() => handleChangeThreadViewMode("recent")}
                className={cn(
                  "inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] border-0 transition-colors",
                  threadViewMode === "recent"
                    ? "bg-surface text-foreground shadow-xs"
                    : "bg-transparent text-foreground-muted",
                )}
              >
                <List size={13} strokeWidth={2} />
              </button>
              <button
                type="button"
                aria-pressed={threadViewMode === "project"}
                title={isZh ? "按项目与工作区分组" : "Group by project & worktree"}
                onClick={() => handleChangeThreadViewMode("project")}
                className={cn(
                  "inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] border-0 transition-colors",
                  threadViewMode === "project"
                    ? "bg-surface text-foreground shadow-xs"
                    : "bg-transparent text-foreground-muted",
                )}
              >
                <FolderTree size={13} strokeWidth={2} />
              </button>
            </div>
          </div>

          {threadViewMode === "project"
            ? groupThreadsByProject(regularThreads).map((group) => {
                const isCollapsed = Boolean(collapsedProjects[group.key]);
                const hasMultipleOrNamedWorktrees =
                  group.worktrees.length > 1 ||
                  group.worktrees.some((wt) => wt.name !== null);

                return (
                  <div key={group.key} className="mb-1 flex flex-col gap-0.5">
                    <div className="flex items-center gap-1 rounded-md px-1.5 py-1">
                      <button
                        type="button"
                        onClick={() => toggleProjectCollapsed(group.key)}
                        className="flex min-w-0 flex-1 items-center gap-1.5 border-0 bg-transparent p-0 text-left text-xs font-medium text-foreground-secondary"
                      >
                        {isCollapsed ? (
                          <ChevronRight
                            size={13}
                            strokeWidth={2}
                            className="shrink-0 text-foreground-muted"
                          />
                        ) : (
                          <ChevronDown
                            size={13}
                            strokeWidth={2}
                            className="shrink-0 text-foreground-muted"
                          />
                        )}
                        <Folder
                          size={13}
                          strokeWidth={1.8}
                          className="shrink-0 text-foreground-muted"
                        />
                        <span className="min-w-0 flex-1 truncate">
                          {group.name}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-foreground-muted">
                          {group.totalCount}
                        </span>
                      </button>
                      {onNewChatInCwd ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDrawerOpen(false);
                            onNewChatInCwd(group.cwd);
                            setActiveNav("chat");
                          }}
                          aria-label={
                            isZh
                              ? `在 ${group.name} 新建对话`
                              : `New chat in ${group.name}`
                          }
                          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border-0 bg-transparent text-foreground-muted"
                        >
                          <Plus size={13} strokeWidth={2} />
                        </button>
                      ) : null}
                    </div>

                    {!isCollapsed ? (
                      <div className="flex flex-col gap-0.5 pl-2">
                        {group.worktrees.map((wt) => (
                          <div key={wt.key} className="flex flex-col gap-0.5">
                            {hasMultipleOrNamedWorktrees ? (
                              <div className="flex items-center justify-between gap-1 px-2 pt-1 pb-0.5">
                                <span className="inline-flex min-w-0 items-center gap-1 font-mono text-[10.5px] font-medium text-foreground-muted">
                                  <GitBranch
                                    size={11}
                                    strokeWidth={1.8}
                                    className="shrink-0"
                                  />
                                  <span className="truncate">
                                    {wt.name ?? (isZh ? "主工作区" : "main")}
                                  </span>
                                </span>
                                {onNewChatInCwd ? (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setDrawerOpen(false);
                                      onNewChatInCwd(wt.cwd);
                                      setActiveNav("chat");
                                    }}
                                    className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border-0 bg-transparent text-foreground-muted"
                                  >
                                    <Plus size={12} strokeWidth={2} />
                                  </button>
                                ) : null}
                              </div>
                            ) : null}

                            {wt.threads.map((rec) => {
                              const active = activeThread?.id === rec.id;
                              const ref = formatThreadDisplayRef(rec);
                              const dot = resolveThreadDotVariant(rec.status);
                              return (
                                <button
                                  key={rec.id}
                                  type="button"
                                  onClick={() => {
                                    onSelectThread(rec);
                                    setActiveNav("chat");
                                    setDrawerOpen(false);
                                  }}
                                  className={cn(
                                    "flex min-h-[38px] w-full shrink-0 items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-[13px]",
                                    active
                                      ? "border-border-outline bg-surface font-medium text-foreground shadow-xs"
                                      : "border-transparent bg-transparent text-foreground-secondary",
                                  )}
                                >
                                  <span
                                    className={cn(
                                      "h-1.5 w-1.5 shrink-0 rounded-full",
                                      DOT_BG[dot],
                                    )}
                                  />
                                  <span className="shrink-0 font-mono text-[11px] font-semibold text-foreground-muted">
                                    {ref}
                                  </span>
                                  <span className="truncate">{rec.title}</span>
                                </button>
                              );
                            })}
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })
            : regularThreads.map((rec) => {
                const active = activeThread?.id === rec.id;
                const ref = formatThreadDisplayRef(rec);
                const dot = resolveThreadDotVariant(rec.status);
                return (
                  <button
                    key={rec.id}
                    type="button"
                    onClick={() => {
                      onSelectThread(rec);
                      setActiveNav("chat");
                      setDrawerOpen(false);
                    }}
                    className={cn(
                      "flex min-h-[38px] w-full shrink-0 items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[13px]",
                      active
                        ? "border-border-outline bg-surface font-medium text-foreground shadow-xs"
                        : "border-transparent bg-transparent text-foreground-secondary",
                    )}
                  >
                    <span
                      className={cn(
                        "h-1.5 w-1.5 shrink-0 rounded-full",
                        DOT_BG[dot],
                      )}
                    />
                    <span className="shrink-0 font-mono text-[11px] font-semibold text-foreground-muted">
                      {ref}
                    </span>
                    <span className="truncate">{rec.title}</span>
                  </button>
                );
              })}
        </div>

        {/* Relay status footer — shows live WLAN Direct vs Cloud Relay & opens switcher */}
        {relay ? (
          <button
            type="button"
            onClick={() => {
              setDrawerOpen(false);
              onRelayClick?.();
            }}
            className="flex h-10 shrink-0 items-center justify-between gap-2 rounded-lg border border-border-outline bg-surface px-2.5 text-xs text-foreground-secondary shadow-xs"
          >
            <span className="inline-flex min-w-0 items-center gap-2">
              <span
                className={cn(
                  "h-2 w-2 shrink-0 rounded-full",
                  relay.mode === "offline" ? "bg-danger" : "bg-success",
                )}
              />
              <span className="truncate font-medium text-foreground">
                {relay.machineName}
              </span>
            </span>
            <span className="shrink-0 rounded-md bg-background px-1.5 py-0.5 text-[10.5px] font-medium text-foreground-muted">
              {relay.mode === "offline"
                ? isZh
                  ? "离线"
                  : "Offline"
                : relay.mode === "direct"
                  ? isZh
                    ? "WLAN 直连"
                    : "LAN"
                  : isZh
                    ? "云端中继"
                    : "Relay"}
            </span>
          </button>
        ) : null}
      </aside>
    </div>
  ) : null;

  // ── Foldable unfolded layout (680px–1024px): 56px rail + hinge-safe split ──
  if (isFoldable) {
    const split = calculateHingeSafeSplit(viewportWidth, {
      railWidth: FOLDABLE_RAIL_WIDTH,
      hingeWidth: FOLDABLE_HINGE_WIDTH,
    });

    return (
      <div
        data-testid="precision-mobile-foldable"
        className="flex h-[100dvh] w-screen overflow-hidden bg-background font-sans text-foreground"
      >
        {/* 56px thumb rail */}
        <aside
          style={{ width: split.railWidth }}
          className={cn(
            "flex shrink-0 flex-col items-center justify-between border-r border-border-outline bg-background py-3",
            !nativeSafeAreaHandled &&
              "pt-[max(12px,env(safe-area-inset-top))] pb-[max(12px,env(safe-area-inset-bottom))]",
          )}
        >
          <div className="flex flex-col items-center gap-2">
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open drawer"
            >
              <Menu size={18} strokeWidth={1.8} />
            </Button>
            {onNewChat ? (
              <Button
                variant="default"
                size="icon-sm"
                onClick={onNewChat}
                aria-label={isZh ? "新对话" : "New chat"}
              >
                <Plus size={16} strokeWidth={2} />
              </Button>
            ) : null}
            <div className="my-1 h-px w-6 bg-border-outline" />
            {navItems.map(({ id, label, icon: Icon }) => {
              const current = activeNav === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveNav(id)}
                  title={label}
                  className={cn(
                    "inline-flex h-10 w-10 items-center justify-center rounded-xl border transition-colors",
                    current
                      ? "border-border-outline bg-surface text-brand shadow-xs"
                      : "border-transparent bg-transparent text-foreground-muted",
                  )}
                >
                  <Icon size={18} strokeWidth={1.8} />
                </button>
              );
            })}
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => setActiveNav("settings")}
            aria-label={isZh ? "设置" : "Settings"}
          >
            <Settings size={17} strokeWidth={1.8} />
          </Button>
        </aside>

        {/* Main foldable body */}
        {activeNav === "chat" ? (
          <div className="flex min-w-0 flex-1 overflow-hidden p-2">
            <section
              style={foldableStageOpen ? { width: split.leftPaneWidth } : undefined}
              className={cn(
                "flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border-outline bg-surface shadow-xs",
                foldableStageOpen ? "shrink-0" : "min-w-0 flex-1",
              )}
            >
              {renderChat?.({
                activeThread,
                activeStageTab,
                onSelectStageTab: handleOpenStageTab,
                stageOpen: foldableStageOpen,
                onToggleStage: () => setFoldableStageOpen((prev) => !prev),
              })}
            </section>
            {foldableStageOpen ? (
              <>
                <div style={{ width: split.hingeWidth }} className="shrink-0" aria-hidden="true" />
                <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border-outline bg-background shadow-xs">
                  <div className="flex h-12 shrink-0 items-center justify-between gap-1 px-2.5">
                    <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
                      {stageTabs.map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setActiveStageTab(tab.id)}
                          className={cn(
                            "inline-flex h-7 shrink-0 items-center rounded-md border px-2.5 text-xs font-medium",
                            activeStageTab === tab.id
                              ? "border-border-outline bg-surface text-foreground shadow-xs"
                              : "border-transparent bg-transparent text-foreground-secondary",
                          )}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => setFoldableStageOpen(false)}
                      aria-label={isZh ? "收起右侧面板" : "Collapse stage"}
                    >
                      <X size={14} strokeWidth={1.8} />
                    </Button>
                  </div>
                  <div className="-mx-px -mb-px min-h-0 flex-1 overflow-hidden rounded-t-xl border-t border-border-outline bg-surface">
                    {renderStageBody()}
                  </div>
                </section>
              </>
            ) : null}
          </div>
        ) : (
          <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface">
            {activeNav === "tasks"
              ? renderMultiList?.({
                  activeThread,
                  onOpenThread: (id) => {
                    const matched = sortedThreads.find((r) => r.id === id || r.ref === id);
                    if (matched) onSelectThread(matched);
                    setActiveNav("chat");
                  },
                })
              : activeNav === "docs"
                ? renderTaskDoc?.({ mode: "doc", activeThread, surface: "nav" })
                : activeNav === "files"
                  ? renderFiles?.({ activeThread, surface: "nav" })
                  : renderSettings?.({ onClose: () => setActiveNav("chat") })}
          </main>
        )}

        {drawerOverlay}
      </div>
    );
  }

  // ── Phone layout (< 680px): Top bar + active view + 4-tab bottom bar ─────
  return (
    <div
      data-testid="precision-mobile-phone"
      className="flex h-[100dvh] w-screen flex-col overflow-hidden bg-surface font-sans text-foreground"
    >
      {/* Safe-area top bar */}
      <header
        className={cn(
          "box-border flex shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-background px-3 py-2",
          !nativeSafeAreaHandled && "pt-[max(8px,env(safe-area-inset-top))]",
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => setDrawerOpen(true)}
            aria-label={isZh ? "打开侧边栏" : "Open menu"}
            data-testid="precision-mobile-menu-btn"
          >
            <Menu size={18} strokeWidth={1.8} />
          </Button>
          <div className="flex min-w-0 items-center gap-1.5">
            {activeAgent ? (
              <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-soft text-xs font-semibold text-brand">
                {(activeAgent.name.trim()[0] ?? "A").toUpperCase()}
              </span>
            ) : null}
            <span className="truncate text-sm font-semibold text-foreground">
              {activeNav === "chat"
                ? activeAgent?.name ?? activeThread?.title ?? "ODK"
                : activeNav === "tasks"
                  ? isZh
                    ? "任务"
                    : "Tasks"
                  : activeNav === "docs"
                    ? isZh
                      ? "文档与画布"
                      : "Docs & Canvas"
                    : activeNav === "files"
                      ? isZh
                        ? "文件"
                        : "Files"
                      : isZh
                        ? "设置"
                        : "Settings"}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {activeNav === "chat" && activeAgent && renderAgentDossier ? (
            <Button
              variant="outline"
              size="icon-sm"
              onClick={() => handleOpenStageTab("agent")}
              aria-label={isZh ? "调教与记忆" : "Profile"}
            >
              <SlidersHorizontal size={15} strokeWidth={1.8} />
            </Button>
          ) : null}
          {activeNav === "chat" ? (
            <Button
              variant="outline"
              size="icon-sm"
              onClick={() => setStageSheetOpen(true)}
              aria-label={isZh ? "打开工具抽屉" : "Open stage"}
            >
              <PanelRight size={15} strokeWidth={1.8} />
            </Button>
          ) : null}
        </div>
      </header>

      {/* Main view */}
      <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {activeNav === "chat"
          ? renderChat?.({
              activeThread,
              activeStageTab,
              onSelectStageTab: handleOpenStageTab,
              stageOpen: false,
              onToggleStage: () => setStageSheetOpen(true),
              hideHeader: true,
            })
          : activeNav === "tasks"
            ? renderMultiList?.({
                activeThread,
                onOpenThread: (id) => {
                  const matched = sortedThreads.find((r) => r.id === id || r.ref === id);
                  if (matched) onSelectThread(matched);
                  setActiveNav("chat");
                },
              })
            : activeNav === "docs"
              ? renderTaskDoc?.({ mode: "doc", activeThread, surface: "stage" })
              : activeNav === "files"
                ? renderFiles?.({ activeThread, surface: "stage" })
                : renderSettings?.({ onClose: () => setActiveNav("chat") })}
      </main>

      {/* 4-tab bottom navigation bar */}
      <nav
        aria-label="Mobile navigation"
        className={cn(
          "grid shrink-0 grid-cols-4 border-t border-border-outline bg-background px-2 py-1.5",
          !nativeSafeAreaHandled && "pb-[max(8px,env(safe-area-inset-bottom))]",
        )}
      >
        {navItems.map(({ id, label, icon: Icon }) => {
          const active = activeNav === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveNav(id)}
              className={cn(
                "flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-lg border-0 bg-transparent text-[11px] font-medium",
                active ? "text-brand" : "text-foreground-muted",
              )}
            >
              <Icon size={18} strokeWidth={active ? 2 : 1.75} />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      {/* Phone Stage Bottom Sheet (Task / Doc / Files / Canvas / Profile / Terminal) */}
      {stageSheetOpen ? (
        <div
          className="fixed inset-0 z-[1100] flex flex-col justify-end bg-black/35 backdrop-blur-[1px]"
          onClick={() => setStageSheetOpen(false)}
          data-testid="precision-mobile-stage-sheet"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={cn(
              "flex h-[82vh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-border-outline bg-background shadow-2xl",
              !nativeSafeAreaHandled && "pb-[env(safe-area-inset-bottom)]",
            )}
          >
            <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border-outline px-3">
              <div className="flex items-center gap-1 overflow-x-auto">
                {stageTabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveStageTab(tab.id)}
                    className={cn(
                      "inline-flex h-7 shrink-0 items-center rounded-md border px-2.5 text-xs font-medium",
                      activeStageTab === tab.id
                        ? "border-border-outline bg-surface text-foreground shadow-xs"
                        : "border-transparent bg-transparent text-foreground-secondary",
                    )}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={() => setStageSheetOpen(false)}
                aria-label={isZh ? "关闭" : "Close"}
              >
                <X size={15} />
              </Button>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden bg-surface">
              {renderStageBody()}
            </div>
          </div>
        </div>
      ) : null}

      {drawerOverlay}
    </div>
  );
}

export default PrecisionMobileShell;
