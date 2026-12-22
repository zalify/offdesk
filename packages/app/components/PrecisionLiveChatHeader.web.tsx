import React, { useEffect, useState } from "react";
import { isImeComposingEvent } from "@/lib/imeGuard";
import { ArrowLeftRight, GitBranch, Globe, MessageSquare, PanelRight, Pencil, Pin, RotateCw, SlidersHorizontal, Terminal, UserCheck } from "lucide-react";
import { chatReloadActionKey, type ChatReloadAvailability } from "@/lib/chatReload";
import { useOdkUiStore } from "@/lib/odkUiStore";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { formatRuntimeDisplayName } from "@/lib/conversationRuntimeSwitch";
import { canBranch } from "@/lib/threadForks";
import { useI18n } from "@/lib/i18n";
import { isTauri, isTauriMobile } from "@/lib/platform";
import type {
  PrecisionAgentMember,
  PrecisionStageTab,
} from "./PrecisionDesktopShell.web";
import {
  ConversationAgentLogo,
  cleanConversationTitle,
  resolveConversationAgent,
} from "./PrecisionAgentIcon.web";
import { AgentAvatarBadge } from "./PrecisionAgentDialogs.web";
import {
  Button,
  IconButton,
  Input,
  SegmentedControl,
  SegmentedControlItem,
  StatusDot,
  type StatusDotTone,
} from "@/components/odk-ui";

export interface PrecisionLiveChatHeaderProps {
  activeThread: LocalAgentTaskRecord | null;
  activeAgent: PrecisionAgentMember | null;
  displayRef: string;
  dotVariant: string;
  stageOpen: boolean;
  hideHeader: boolean;
  onSelectStageTab: (tab: PrecisionStageTab) => void;
  onToggleStage: () => void;
  onRenameThread?: (record: LocalAgentTaskRecord, nextTitle: string) => void;
  /** Opens the "Hand off to Agent" picker for the active conversation. */
  onHandoffThread?: (record: LocalAgentTaskRecord) => void;
  /** Opens the temporary conversation-scoped runtime switcher (without changing Agent default). */
  onSwitchThreadRuntime?: (record: LocalAgentTaskRecord) => void;
  /** 重载对话: restart the agent on the same session so its MCP servers load again (OFF-197). */
  onReloadThread?: (record: LocalAgentTaskRecord) => void;
  /** Whether 重载对话 shows for a conversation, and why it's disabled. */
  reloadAvailabilityFor?: (record: LocalAgentTaskRecord) => ChatReloadAvailability;
  /** 支线对话: branch this conversation into a side chat nested under it. */
  onBranchThread?: (record: LocalAgentTaskRecord) => void;
  /** Whether the active conversation is pinned to the top quick-switch bar. */
  isPinned?: boolean;
  /** Pin or unpin the active conversation on the top quick-switch bar. */
  onTogglePinThread?: (record: LocalAgentTaskRecord) => void;
  /** `⑂ 派生 N`: the conversations started from this one. */
  derivedChip?: React.ReactNode;
  /** Number of live agent browser tabs currently open (triggers quick-open button). */
  browserCount?: number;
  /** True when at least one agent browser tab is asking for human help (e.g. captcha/login). */
  browserNeedsYou?: boolean;
  /** Opens the floating live Agent Browser window. */
  onOpenBrowser?: () => void;
  /**
   * What the main column shows (desktop, conversation with a live terminal).
   * When set, the header shows a 终端 / 对话 switch instead of the open-terminal button;
   * a plain shell ("terminal-only") has no chat, so it shows neither.
   */
  mainView?: "terminal" | "chat" | "terminal-only";
  onSelectMainView?: (view: "terminal" | "chat") => void;
}

const DOT_TONE: Record<string, StatusDotTone> = {
  run: "run",
  wa: "wa",
  ok: "ok",
  err: "err",
  idle: "idle",
};

/**
 * Pure Coss UI chat header (48px muted frame header) + 40px flush session context strip.
 */
export function PrecisionLiveChatHeader({
  activeThread,
  activeAgent,
  displayRef,
  dotVariant,
  stageOpen,
  hideHeader,
  onSelectStageTab,
  onToggleStage,
  onRenameThread,
  onHandoffThread,
  onSwitchThreadRuntime,
  onReloadThread,
  reloadAvailabilityFor,
  onBranchThread,
  isPinned = false,
  onTogglePinThread,
  derivedChip,
  browserCount = 0,
  browserNeedsYou = false,
  onOpenBrowser,
  mainView,
  onSelectMainView,
}: PrecisionLiveChatHeaderProps) {
  const { locale } = useI18n();
  const reloadRunning = useOdkUiStore((s) =>
    activeThread
      ? s.actionStates[chatReloadActionKey(activeThread.id)]?.status === "running"
      : false,
  );
  const isZh = locale === "zh-CN";
  const tauriDesktop = isTauri() && !isTauriMobile();
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");

  useEffect(() => {
    setEditingTitle(false);
  }, [activeThread?.id]);

  const startEditingTitle = () => {
    if (!activeThread || !onRenameThread) return;
    setTitleDraft(activeThread.title);
    setEditingTitle(true);
  };

  const commitTitle = () => {
    if (!activeThread || !onRenameThread) {
      setEditingTitle(false);
      return;
    }
    const next = titleDraft.trim();
    setEditingTitle(false);
    if (next && next !== activeThread.title) {
      onRenameThread(activeThread, next);
    }
  };

  const cleanTitle = activeThread
    ? cleanConversationTitle(activeThread.title, isZh ? "新对话" : "New chat")
    : "";
  const showDisplayRef = Boolean(
    displayRef &&
      (!cleanTitle ||
        !cleanTitle.toUpperCase().startsWith(displayRef.toUpperCase())),
  );
  const hasDistinctThreadTitle = Boolean(
    activeAgent &&
      activeThread &&
      cleanTitle &&
      cleanTitle.trim().toLowerCase() !== activeAgent.name.trim().toLowerCase(),
  );

  return (
    <>
      {!hideHeader ? (
        <div
          data-tauri-drag-region={tauriDesktop ? true : undefined}
          className="@container/chathead flex h-12 shrink-0 select-none items-center justify-between gap-2 px-4"
          style={
            tauriDesktop
              ? ({ WebkitAppRegion: "drag" } as React.CSSProperties)
              : undefined
          }
        >
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            {activeAgent ? (
              <>
                <AgentAvatarBadge agent={activeAgent} size="sm" />
                <div className="flex min-w-0 flex-1 flex-col justify-center">
                  {editingTitle && activeThread ? (
                    <Input
                      value={titleDraft}
                      onChange={(e) => setTitleDraft(e.target.value)}
                      onBlur={commitTitle}
                      onKeyDown={(e) => {
                        if (isImeComposingEvent(e)) return;
                        if (e.key === "Enter") {
                          e.preventDefault();
                          commitTitle();
                        } else if (e.key === "Escape") {
                          e.preventDefault();
                          setEditingTitle(false);
                        }
                      }}
                      autoFocus
                      style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                      className="h-7 max-w-[280px] text-sm font-semibold"
                      data-testid="precision-header-rename-input"
                    />
                  ) : (
                    <div
                      className="group/title flex min-w-0 items-center gap-1.5"
                      style={
                        onRenameThread && activeThread
                          ? ({ WebkitAppRegion: "no-drag" } as React.CSSProperties)
                          : undefined
                      }
                    >
                      {hasDistinctThreadTitle && showDisplayRef ? (
                        <span className="shrink-0 font-mono text-xs font-semibold text-foreground-secondary">
                          {displayRef}
                        </span>
                      ) : null}
                      <span
                        data-testid="precision-header-thread-title"
                        onDoubleClick={startEditingTitle}
                        title={
                          onRenameThread && activeThread
                            ? isZh
                              ? "双击修改对话标题"
                              : "Double-click to rename"
                            : hasDistinctThreadTitle
                              ? cleanTitle
                              : activeAgent.name
                        }
                        className="truncate text-[13.5px] font-semibold leading-tight text-foreground"
                      >
                        {hasDistinctThreadTitle ? cleanTitle : activeAgent.name}
                      </span>
                      {onRenameThread && activeThread ? (
                        <IconButton
                          variant="ghost"
                          size="icon-xs"
                          onClick={startEditingTitle}
                          title={isZh ? "修改对话标题" : "Rename conversation"}
                          aria-label={isZh ? "修改对话标题" : "Rename conversation"}
                          data-testid="precision-header-rename-btn"
                          className="h-5 w-5 shrink-0 rounded text-foreground-muted opacity-0 transition-opacity hover:bg-surface-hover/60 hover:text-foreground group-hover/title:opacity-100 focus-visible:opacity-100"
                        >
                          <Pencil size={12} strokeWidth={1.8} />
                        </IconButton>
                      ) : null}
                    </div>
                  )}
                  {hasDistinctThreadTitle || activeAgent.role ? (
                    <div className="flex min-w-0 items-center gap-1 text-[11.5px] leading-tight text-foreground-muted">
                      {hasDistinctThreadTitle ? (
                        <span
                          data-testid="precision-header-agent-name"
                          className="shrink-0 font-medium text-foreground-secondary"
                        >
                          {activeAgent.name}
                        </span>
                      ) : null}
                      {activeAgent.role ? (
                        <span className="truncate">
                          {hasDistinctThreadTitle
                            ? `· ${activeAgent.role}`
                            : activeAgent.role}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </>
            ) : (
              <>
                {activeThread ? (
                  <ConversationAgentLogo
                    agent={resolveConversationAgent(activeThread)}
                    size={15}
                  />
                ) : (
                  <StatusDot
                    tone={DOT_TONE[dotVariant] ?? "idle"}
                    size="xs"
                  />
                )}
                {showDisplayRef ? (
                  <span className="shrink-0 font-mono text-xs font-semibold text-foreground-secondary">
                    {displayRef}
                  </span>
                ) : null}
                {editingTitle && activeThread ? (
                  <Input
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onBlur={commitTitle}
                    onKeyDown={(e) => {
                      if (isImeComposingEvent(e)) return;
                      if (e.key === "Enter") {
                        e.preventDefault();
                        commitTitle();
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        setEditingTitle(false);
                      }
                    }}
                    autoFocus
                    style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                    className="h-7 max-w-[260px] text-sm font-semibold"
                    data-testid="precision-header-rename-input"
                  />
                ) : (
                  <div
                    className="group/title flex min-w-0 items-center gap-1.5"
                    style={
                      onRenameThread && activeThread
                        ? ({ WebkitAppRegion: "no-drag" } as React.CSSProperties)
                        : undefined
                    }
                  >
                    <span
                      data-testid="precision-header-thread-title"
                      onDoubleClick={startEditingTitle}
                      title={
                        onRenameThread && activeThread
                          ? isZh
                            ? "双击修改对话标题"
                            : "Double-click to rename"
                          : activeThread?.title
                      }
                      className="truncate text-sm font-semibold text-foreground"
                    >
                      {activeThread
                        ? cleanTitle
                        : isZh
                          ? "新建对话"
                          : "Start a new chat"}
                    </span>
                    {onRenameThread && activeThread ? (
                      <IconButton
                        variant="ghost"
                        size="icon-xs"
                        onClick={startEditingTitle}
                        title={isZh ? "修改对话标题" : "Rename conversation"}
                        aria-label={isZh ? "修改对话标题" : "Rename conversation"}
                        data-testid="precision-header-rename-btn"
                        className="h-5 w-5 shrink-0 rounded text-foreground-muted opacity-0 transition-opacity hover:bg-surface-hover/60 hover:text-foreground group-hover/title:opacity-100 focus-visible:opacity-100"
                      >
                        <Pencil size={12} strokeWidth={1.8} />
                      </IconButton>
                    ) : null}
                  </div>
                )}
              </>
            )}
          </div>

          <div
            className="inline-flex shrink-0 items-center gap-1.5"
            style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
          >
            {onOpenBrowser && browserCount > 0 ? (
              <Button
                variant={browserNeedsYou ? "primary" : "outline"}
                size="sm"
                data-testid="precision-header-browser-btn"
                aria-label={isZh ? "打开实时浏览器" : "Open live browser"}
                onClick={onOpenBrowser}
                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                title={
                  browserNeedsYou
                    ? isZh
                      ? "智能体浏览器正在等你接管操作（如验证码/登录）"
                      : "An agent browser needs your help"
                    : isZh
                      ? `打开实时浏览器（${browserCount} 个标签）`
                      : `Open live browser (${browserCount})`
                }
              >
                <Globe size={13} strokeWidth={1.85} />
                <span className="hidden @2xl/chathead:inline">
                  {browserNeedsYou
                    ? isZh
                      ? "浏览器 · 等你操作"
                      : "Browser · Needs you"
                    : isZh
                      ? `浏览器${browserCount > 1 ? ` (${browserCount})` : ""}`
                      : `Browser${browserCount > 1 ? ` (${browserCount})` : ""}`}
                </span>
                {browserNeedsYou ? (
                  <StatusDot tone="err" size="xs" />
                ) : null}
              </Button>
            ) : null}

            {derivedChip}

            {activeThread && onTogglePinThread ? (
              <IconButton
                variant={isPinned ? "secondary" : "ghost"}
                size="icon-sm"
                data-testid="precision-header-pin-btn"
                aria-pressed={isPinned}
                aria-label={
                  isPinned
                    ? isZh
                      ? "取消顶部固定"
                      : "Unpin from top bar"
                    : isZh
                      ? "固定到顶部栏"
                      : "Pin to top bar"
                }
                title={
                  isPinned
                    ? isZh
                      ? "取消顶部固定"
                      : "Unpin from top bar"
                    : isZh
                      ? "固定到顶部栏，随时一键切换"
                      : "Pin to top bar for quick switching"
                }
                onClick={() => onTogglePinThread(activeThread)}
                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
              >
                <Pin
                  size={14}
                  strokeWidth={1.85}
                  className={isPinned ? "text-brand" : undefined}
                />
              </IconButton>
            ) : null}

            {activeThread && onBranchThread && canBranch(activeThread) ? (
              <Button
                variant="outline"
                size="sm"
                data-testid="precision-header-branch-btn"
                aria-label={isZh ? "支线" : "Side chat"}
                onClick={() => onBranchThread(activeThread)}
                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                title={
                  isZh
                    ? "开一个支线对话：带着这里的上下文顺手处理别的事，不打断这个对话"
                    : "Open a side chat: handle something else with this chat's context, without interrupting it"
                }
              >
                <GitBranch size={13} strokeWidth={1.8} />
                <span className="hidden @4xl/chathead:inline">{isZh ? "支线" : "Side chat"}</span>
              </Button>
            ) : null}

            {activeThread && onSwitchThreadRuntime ? (
              <Button
                variant="outline"
                size="sm"
                data-testid="precision-header-switch-runtime-btn"
                aria-label={isZh ? "临时切换引擎" : "Switch engine"}
                onClick={() => onSwitchThreadRuntime(activeThread)}
                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                title={
                  isZh
                    ? "临时切换当前对话引擎（不修改智能体默认引擎）"
                    : "Temporarily switch runtime for this chat"
                }
              >
                <ArrowLeftRight size={13} strokeWidth={1.8} />
                <span className="hidden @4xl/chathead:inline">
                  {activeThread.agentKind && activeThread.agentKind !== "terminal"
                    ? formatRuntimeDisplayName(activeThread.agentKind)
                    : isZh
                      ? "切引擎"
                      : "Switch"}
                </span>
              </Button>
            ) : null}

            {(() => {
              if (!activeThread || !onReloadThread || !reloadAvailabilityFor) return null;
              const reload = reloadAvailabilityFor(activeThread);
              if (!reload.shown) return null;
              const label = isZh ? "重载对话" : "Reload chat";
              return (
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="precision-header-reload-btn"
                  aria-label={label}
                  disabled={reloadRunning || Boolean(reload.disabledReason)}
                  onClick={() => onReloadThread(activeThread)}
                  style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                  title={
                    reload.disabledReason ??
                    (isZh
                      ? "重启 Agent 并接上这个对话，重新连接 MCP，历史不丢"
                      : "Restart the agent on this chat to reconnect its MCP servers; history stays")
                  }
                >
                  <RotateCw
                    size={13}
                    strokeWidth={1.8}
                    className={reloadRunning ? "animate-spin" : undefined}
                  />
                  <span className="hidden @4xl/chathead:inline">
                    {reloadRunning ? (isZh ? "重载中…" : "Reloading…") : label}
                  </span>
                </Button>
              );
            })()}

            {activeAgent ? (
              <Button
                variant="outline"
                size="sm"
                data-testid="precision-agent-dossier-btn"
                aria-label={isZh ? "档案与记忆" : "Profile"}
                onClick={() => onSelectStageTab("agent")}
                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                title={
                  isZh ? "打开人设、规则与记忆" : "Open Soul, Rules & Memory"
                }
              >
                <SlidersHorizontal size={13} strokeWidth={1.8} />
                <span className="hidden @4xl/chathead:inline">{isZh ? "档案与记忆" : "Profile"}</span>
              </Button>
            ) : activeThread && onHandoffThread ? (
              <Button
                variant="outline"
                size="sm"
                data-testid="precision-header-handoff-btn"
                aria-label={isZh ? "交给 Agent" : "Hand off"}
                onClick={() => onHandoffThread(activeThread)}
                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                title={
                  isZh
                    ? "将此对话交给已有智能体接管"
                    : "Hand off this chat to an existing Agent"
                }
              >
                <UserCheck size={13} strokeWidth={1.8} />
                <span className="hidden @4xl/chathead:inline">{isZh ? "交给 Agent" : "Hand off"}</span>
              </Button>
            ) : null}

            {mainView === "terminal-only" ? null : activeThread && mainView && onSelectMainView ? (
              <SegmentedControl
                size="sm"
                aria-label={isZh ? "主区域显示" : "Main view"}
                data-testid="precision-main-view-switch"
                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
              >
                <SegmentedControlItem
                  aria-pressed={mainView === "terminal"}
                  onClick={() => onSelectMainView("terminal")}
                  data-testid="precision-main-view-terminal"
                  className="gap-1 px-2 text-xs"
                >
                  <Terminal size={13} strokeWidth={1.8} />
                  <span>{isZh ? "终端" : "Terminal"}</span>
                </SegmentedControlItem>
                <SegmentedControlItem
                  aria-pressed={mainView === "chat"}
                  onClick={() => onSelectMainView("chat")}
                  data-testid="precision-main-view-chat"
                  className="gap-1 px-2 text-xs"
                >
                  <MessageSquare size={13} strokeWidth={1.8} />
                  <span>{isZh ? "对话" : "Chat"}</span>
                </SegmentedControlItem>
              </SegmentedControl>
            ) : activeThread ? (
              <IconButton
                variant="ghost"
                size="icon-sm"
                data-testid="precision-header-terminal-btn"
                onClick={() => onSelectStageTab("terminal")}
                aria-label={isZh ? "打开终端" : "Open terminal"}
                title={
                  activeThread.cwd
                    ? `${isZh ? "打开终端" : "Open terminal"} · ${activeThread.cwd}`
                    : isZh
                      ? "打开终端"
                      : "Open terminal"
                }
                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
              >
                <Terminal size={15} strokeWidth={1.75} />
              </IconButton>
            ) : null}

            {!stageOpen ? (
              <IconButton
                variant="outline"
                size="icon-sm"
                data-testid="precision-stage-expand"
                onClick={onToggleStage}
                aria-label={isZh ? "展开右侧工具面板" : "Open stage panel"}
                title={
                  isZh
                    ? "展开 档案 / 终端"
                    : "Open Profile / Terminal"
                }
                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
              >
                <PanelRight size={15} strokeWidth={1.75} />
              </IconButton>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
