import React, { useEffect, useState } from "react";
import { isImeComposingEvent } from "@/lib/imeGuard";
import { Globe, Loader2, MessageSquare, MessageSquarePlus, MoreHorizontal, PanelRight, Pencil, Pin, PinOff, Settings, Sparkles, Terminal, Trash2, UserCheck } from "lucide-react";
import type { ChatReloadAvailability } from "@/lib/chatReload";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { useI18n } from "@/lib/i18n";
import { isTauri, isTauriMobile } from "@/lib/platform";
import type {
  PrecisionAgentMember,
  PrecisionStageTab,
} from "./PrecisionDesktopShell.web";
import {
  ConversationAgentLogo,
  cleanConversationTitle,
  isRawCliOrPathTitle,
  resolveConversationAgent,
} from "./PrecisionAgentIcon.web";
import { AgentAvatarBadge } from "./PrecisionAgentDialogs.web";
import { ChatMenuItems, hasChatMenuItems } from "./PrecisionChatMenuItems.web";
import {
  Button,
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  IconButton,
  Input,
  Menu as DropdownMenu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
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
  /** Optional leading control rendered on the far left of the single 48px header row (e.g. foldable list toggle). */
  leadingControl?: React.ReactNode;
  onSelectStageTab: (tab: PrecisionStageTab) => void;
  onToggleStage: () => void;
  onRenameThread?: (record: LocalAgentTaskRecord, nextTitle: string) => void;
  /** Promote this plain conversation/terminal into a named Agent (Bot). */
  onAdoptThread?: (record: LocalAgentTaskRecord) => void;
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
  /** Opens or toggles the right-side Bot quick-settings drawer (shown when an active Bot is focused). */
  onToggleBotSettings?: () => void;
  /** Whether the right-side Bot quick-settings drawer is currently open. */
  botSettingsOpen?: boolean;
  /** Start a new sub-session for the currently active Agent (1-click in Feishu mode). */
  onCreateAgentSession?: () => void;
  /** True while creating a new sub-session for the active Agent. */
  creatingAgentSession?: boolean;
  /** Delete / close a plain conversation or a Bot sub-session (confirmed via dialog). */
  onDeleteThread?: (record: LocalAgentTaskRecord) => void;
  /** Archive / remove the currently active Agent (confirmed via dialog). */
  onArchiveAgent?: (agent: PrecisionAgentMember) => Promise<void> | void;
  /**
   * What the main column shows (desktop, conversation with a live terminal).
   * When set, the header shows an icon-only 终端 / 对话 switch instead of the open-terminal button;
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
 * Pure Coss UI chat header (48px muted frame header), for desktop and foldable.
 * The right side is icon-only: terminal and the side panel (which opens on the profile) stay
 * out, the rest is in ⋯.
 */
export function PrecisionLiveChatHeader({
  activeThread,
  activeAgent,
  displayRef,
  dotVariant,
  stageOpen,
  hideHeader,
  leadingControl,
  onSelectStageTab,
  onToggleStage,
  onRenameThread,
  onAdoptThread,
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
  onToggleBotSettings,
  botSettingsOpen = false,
  onCreateAgentSession,
  creatingAgentSession = false,
  onDeleteThread,
  onArchiveAgent,
  mainView,
  onSelectMainView,
}: PrecisionLiveChatHeaderProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const tauriDesktop = isTauri() && !isTauriMobile();
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [confirmDeleteThread, setConfirmDeleteThread] =
    useState<LocalAgentTaskRecord | null>(null);
  const [confirmArchiveAgent, setConfirmArchiveAgent] =
    useState<PrecisionAgentMember | null>(null);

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

  const rawCleanTitle = activeThread
    ? cleanConversationTitle(activeThread.title, "")
    : "";
  const isUnusableTitle = !rawCleanTitle || isRawCliOrPathTitle(rawCleanTitle);
  const cleanTitle = activeThread
    ? isUnusableTitle
      ? activeAgent?.name || (isZh ? "新对话" : "New chat")
      : rawCleanTitle
    : "";
  const showDisplayRef = Boolean(
    displayRef &&
      (!cleanTitle ||
        !cleanTitle.toUpperCase().startsWith(displayRef.toUpperCase())),
  );
  const hasDistinctThreadTitle = Boolean(
    activeAgent &&
      activeThread &&
      !isUnusableTitle &&
      cleanTitle.trim().toLowerCase() !== activeAgent.name.trim().toLowerCase(),
  );

  const canAdopt = !activeAgent && Boolean(onAdoptThread);
  const canHandoff = !activeAgent && Boolean(onHandoffThread);
  const hasSharedMenuItems = Boolean(
    activeThread &&
      hasChatMenuItems({
        thread: activeThread,
        onSwitchThreadRuntime,
        onReloadThread,
        reloadAvailabilityFor,
        onBranchThread,
      }),
  );

  return (
    <>
      {!hideHeader ? (
        <div
          data-tauri-drag-region={tauriDesktop ? true : undefined}
          className="flex h-12 shrink-0 select-none items-center justify-between gap-2 px-4"
          style={
            tauriDesktop
              ? ({ WebkitAppRegion: "drag" } as React.CSSProperties)
              : undefined
          }
        >
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            {leadingControl ? (
              <div
                className="flex shrink-0 items-center"
                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
              >
                {leadingControl}
              </div>
            ) : null}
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
              <IconButton
                variant={browserNeedsYou ? "primary" : "outline"}
                size="icon-sm"
                data-testid="precision-header-browser-btn"
                aria-label={
                  browserNeedsYou
                    ? isZh
                      ? "打开实时浏览器，等你操作"
                      : "Open live browser, needs you"
                    : isZh
                      ? "打开实时浏览器"
                      : "Open live browser"
                }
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
                <Globe size={15} strokeWidth={1.75} />
                {browserNeedsYou ? (
                  <span className="absolute -top-0.5 -right-0.5 inline-flex">
                    <StatusDot tone="err" size="xs" />
                  </span>
                ) : null}
              </IconButton>
            ) : null}

            {activeAgent && onCreateAgentSession && !leadingControl ? (
              <IconButton
                variant="outline"
                size="icon-sm"
                data-testid="precision-header-new-agent-session"
                disabled={creatingAgentSession}
                onClick={onCreateAgentSession}
                aria-label={
                  isZh
                    ? `给 ${activeAgent.name} 新建会话`
                    : `New chat with ${activeAgent.name}`
                }
                title={
                  isZh
                    ? `给 ${activeAgent.name} 新建会话`
                    : `New chat with ${activeAgent.name}`
                }
                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
              >
                {creatingAgentSession ? (
                  <Loader2 size={14} strokeWidth={1.85} className="animate-spin" />
                ) : (
                  <MessageSquarePlus size={14.5} strokeWidth={1.8} />
                )}
              </IconButton>
            ) : null}

            {derivedChip}

            {mainView === "terminal-only" ? null : activeThread && mainView && onSelectMainView ? (
              <SegmentedControl
                size="sm"
                aria-label={isZh ? "主区域显示" : "Main view"}
                data-testid="precision-main-view-switch"
                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
              >
                <SegmentedControlItem
                  aria-pressed={mainView === "chat"}
                  aria-label={isZh ? "对话" : "Chat"}
                  title={isZh ? "主区域显示对话" : "Show the chat"}
                  onClick={() => onSelectMainView("chat")}
                  data-testid="precision-main-view-chat"
                  className="px-2"
                >
                  <MessageSquare size={14} strokeWidth={1.8} />
                </SegmentedControlItem>
                <SegmentedControlItem
                  aria-pressed={mainView === "terminal"}
                  aria-label={isZh ? "终端" : "Terminal"}
                  title={isZh ? "主区域显示终端" : "Show the terminal"}
                  onClick={() => onSelectMainView("terminal")}
                  data-testid="precision-main-view-terminal"
                  className="px-2"
                >
                  <Terminal size={14} strokeWidth={1.8} />
                </SegmentedControlItem>
              </SegmentedControl>
            ) : activeThread ? (
              <IconButton
                variant="outline"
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

            {activeThread &&
            (onTogglePinThread ||
              canAdopt ||
              canHandoff ||
              hasSharedMenuItems ||
              Boolean(onDeleteThread) ||
              Boolean(activeAgent && onArchiveAgent)) ? (
              <DropdownMenu>
                <MenuTrigger
                  render={
                    <IconButton
                      variant="outline"
                      size="icon-sm"
                      data-testid="precision-header-more-menu"
                      aria-label={isZh ? "更多对话操作" : "More chat actions"}
                      title={isZh ? "更多对话操作" : "More chat actions"}
                      style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                    />
                  }
                >
                  <MoreHorizontal size={15} strokeWidth={1.85} />
                </MenuTrigger>
                <MenuPopup align="end">
                  {/* Beside the list on a foldable, the title needs the room more than these */}
                  {leadingControl && activeAgent && onCreateAgentSession ? (
                    <MenuItem
                      data-testid="precision-header-new-session-item"
                      disabled={creatingAgentSession}
                      onClick={onCreateAgentSession}
                    >
                      <MessageSquarePlus size={14} />
                      <span>
                        {isZh ? `和 ${activeAgent.name} 开新对话` : `New chat with ${activeAgent.name}`}
                      </span>
                    </MenuItem>
                  ) : null}
                  {leadingControl && activeAgent && onToggleBotSettings ? (
                    <MenuItem
                      data-testid="precision-header-agent-settings-item"
                      onClick={onToggleBotSettings}
                    >
                      <Settings size={14} />
                      <span>{isZh ? "智能体快捷设置" : "Agent quick settings"}</span>
                    </MenuItem>
                  ) : null}
                  <ChatMenuItems
                    thread={activeThread}
                    isZh={isZh}
                    onSwitchThreadRuntime={onSwitchThreadRuntime}
                    onReloadThread={onReloadThread}
                    reloadAvailabilityFor={reloadAvailabilityFor}
                    onBranchThread={onBranchThread}
                  />
                  {canAdopt ? (
                    <MenuItem
                      data-testid="precision-header-adopt-item"
                      onClick={() => onAdoptThread?.(activeThread)}
                    >
                      <Sparkles size={14} />
                      <span>{isZh ? "提升为智能体" : "Promote to Agent"}</span>
                    </MenuItem>
                  ) : null}
                  {canHandoff ? (
                    <MenuItem
                      data-testid="precision-header-handoff-item"
                      onClick={() => onHandoffThread?.(activeThread)}
                    >
                      <UserCheck size={14} />
                      <span>{isZh ? "交给 Agent 接管" : "Hand off to Agent"}</span>
                    </MenuItem>
                  ) : null}
                  {onTogglePinThread ? (
                    <MenuItem
                      data-testid="precision-header-pin-item"
                      onClick={() => onTogglePinThread(activeThread)}
                    >
                      {isPinned ? <PinOff size={14} /> : <Pin size={14} />}
                      <span>
                        {isPinned
                          ? isZh
                            ? "取消顶部固定"
                            : "Unpin from top bar"
                          : isZh
                            ? "固定到顶部栏"
                            : "Pin to top bar"}
                      </span>
                    </MenuItem>
                  ) : null}
                  {onDeleteThread &&
                  (!activeAgent || activeThread.id !== activeAgent.terminalId) ? (
                    <>
                      <MenuSeparator />
                      <MenuItem
                        variant="destructive"
                        data-testid="precision-header-delete-thread-item"
                        onClick={() => setConfirmDeleteThread(activeThread)}
                      >
                        <Trash2 size={14} />
                        <span>
                          {activeAgent
                            ? isZh
                              ? "删除当前子会话"
                              : "Delete this sub-chat"
                            : isZh
                              ? "删除会话"
                              : "Delete chat"}
                        </span>
                      </MenuItem>
                    </>
                  ) : null}
                  {activeAgent && onArchiveAgent ? (
                    <>
                      <MenuSeparator />
                      <MenuItem
                        variant="destructive"
                        data-testid="precision-header-archive-agent-item"
                        onClick={() => setConfirmArchiveAgent(activeAgent)}
                      >
                        <Trash2 size={14} />
                        <span>{isZh ? "移除智能体" : "Remove Agent"}</span>
                      </MenuItem>
                    </>
                  ) : null}
                </MenuPopup>
              </DropdownMenu>
            ) : null}

            {activeAgent && onToggleBotSettings && !leadingControl ? (
              <IconButton
                variant="outline"
                size="icon-sm"
                active={botSettingsOpen}
                data-testid="precision-bot-settings-toggle"
                onClick={onToggleBotSettings}
                aria-label={isZh ? "智能体快捷设置" : "Bot quick settings"}
                title={isZh ? "智能体快捷设置" : "Bot quick settings"}
                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
              >
                <Settings size={15} strokeWidth={1.75} />
              </IconButton>
            ) : null}

            {!stageOpen ? (
              <IconButton
                variant="outline"
                size="icon-sm"
                data-testid="precision-stage-expand"
                onClick={onToggleStage}
                aria-label={isZh ? "打开右侧工作台" : "Open workspace panel"}
                title={
                  activeAgent
                    ? isZh
                      ? "打开工作台：产物、文件、任务、档案"
                      : "Open workspace: Artifacts, Files, Tasks, Profile"
                    : isZh
                      ? "打开工作台：产物、文件、任务"
                      : "Open workspace: Artifacts, Files, Tasks"
                }
                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
              >
                <PanelRight size={15} strokeWidth={1.75} />
              </IconButton>
            ) : null}
          </div>
        </div>
      ) : null}

      <Dialog
        open={Boolean(confirmDeleteThread)}
        onOpenChange={(open) => {
          if (!open) setConfirmDeleteThread(null);
        }}
        className="max-w-[400px]"
        data-testid="precision-header-delete-thread-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            {activeAgent
              ? isZh
                ? "删除子会话"
                : "Delete sub-chat"
              : isZh
                ? "删除会话"
                : "Delete conversation"}
          </DialogTitle>
          <DialogDescription>
            {isZh
              ? `确定要删除「${cleanConversationTitle(confirmDeleteThread?.title ?? "") || confirmDeleteThread?.ref || ""}」吗？删除后将结束并移除此会话，无法撤销。`
              : `Delete "${cleanConversationTitle(confirmDeleteThread?.title ?? "") || confirmDeleteThread?.ref || ""}"? This ends and removes the conversation and cannot be undone.`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setConfirmDeleteThread(null)}
          >
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            autoFocus
            data-testid="precision-header-delete-thread-confirm"
            onClick={() => {
              if (!confirmDeleteThread) return;
              const target = confirmDeleteThread;
              setConfirmDeleteThread(null);
              onDeleteThread?.(target);
            }}
          >
            {isZh ? "确认删除" : "Delete"}
          </Button>
        </DialogFooter>
      </Dialog>

      <Dialog
        open={Boolean(confirmArchiveAgent)}
        onOpenChange={(open) => {
          if (!open) setConfirmArchiveAgent(null);
        }}
        className="max-w-[400px]"
        data-testid="precision-header-archive-agent-dialog"
      >
        <DialogHeader>
          <DialogTitle>{isZh ? "移除智能体" : "Remove Agent"}</DialogTitle>
          <DialogDescription>
            {isZh
              ? `确定要将智能体「${confirmArchiveAgent?.name ?? ""}」从当前团队移除（归档）吗？`
              : `Remove (archive) agent "${confirmArchiveAgent?.name ?? ""}" from your team?`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setConfirmArchiveAgent(null)}
          >
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            autoFocus
            data-testid="precision-header-archive-agent-confirm"
            onClick={() => {
              if (!confirmArchiveAgent) return;
              const target = confirmArchiveAgent;
              setConfirmArchiveAgent(null);
              void onArchiveAgent?.(target);
            }}
          >
            {isZh ? "确认移除" : "Remove"}
          </Button>
        </DialogFooter>
      </Dialog>
    </>
  );
}
