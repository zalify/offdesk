import React, { useState } from "react";
import {
  Columns2,
  Globe,
  MessageSquare,
  MoreHorizontal,
  PanelRight,
  Settings,
  Sparkles,
  Terminal,
  Trash2,
  UserCheck,
} from "lucide-react";
import type { ChatHeading } from "@/lib/chatHeading";
import type { ChatReloadAvailability } from "@/lib/chatReload";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { useI18n } from "@/lib/i18n";
import { isTauri, isTauriMobile } from "@/lib/platform";
import type {
  PrecisionAgentMember,
  PrecisionStageTab,
} from "./PrecisionDesktopShell.web";
import { cleanConversationTitle } from "./PrecisionAgentIcon.web";
import type { ChatOverview } from "./PrecisionChatSummary.web";
import { PrecisionChatTitle } from "./PrecisionChatTitle.web";
import { ChatMenuItems } from "./PrecisionChatMenuItems.web";
import {
  Button,
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  IconButton,
  Menu as DropdownMenu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/odk-ui";

export interface PrecisionLiveChatHeaderProps {
  activeThread: LocalAgentTaskRecord | null;
  activeAgent: PrecisionAgentMember | null;
  /** The title's two lines; without a conversation the header says it starts a new one. */
  heading: ChatHeading | null;
  /** What tapping the title lists. */
  overview?: ChatOverview | null;
  stageOpen: boolean;
  hideHeader: boolean;
  /** Expands the chat over the list (foldable). With it the header keeps only that button and ⋯. */
  expandControl?: React.ReactNode;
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
  /** Number of live agent browser tabs currently open (adds it to ⋯). */
  browserCount?: number;
  /** Opens the floating live Agent Browser window. */
  onOpenBrowser?: () => void;
  /** Opens or toggles the right-side Bot quick-settings drawer (shown when an active Bot is focused). */
  onToggleBotSettings?: () => void;
  /** Shows several conversations side by side (wide desktop windows). */
  onOpenSideBySide?: () => void;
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

/**
 * The chat's one header row on desktop and foldable: its title, which opens everything about
 * the conversation, and on the right only what is used all the time. The rest is in ⋯.
 */
export function PrecisionLiveChatHeader({
  activeThread,
  activeAgent,
  heading,
  overview,
  stageOpen,
  hideHeader,
  expandControl,
  onSelectStageTab,
  onToggleStage,
  onRenameThread,
  onAdoptThread,
  onHandoffThread,
  onSwitchThreadRuntime,
  onReloadThread,
  reloadAvailabilityFor,
  onBranchThread,
  browserCount = 0,
  onOpenBrowser,
  onToggleBotSettings,
  onOpenSideBySide,
  onDeleteThread,
  onArchiveAgent,
  mainView,
  onSelectMainView,
}: PrecisionLiveChatHeaderProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const tauriDesktop = isTauri() && !isTauriMobile();
  const [confirmDeleteThread, setConfirmDeleteThread] =
    useState<LocalAgentTaskRecord | null>(null);
  const [confirmArchiveAgent, setConfirmArchiveAgent] =
    useState<PrecisionAgentMember | null>(null);

  const canAdopt = !activeAgent && Boolean(onAdoptThread);
  const canHandoff = !activeAgent && Boolean(onHandoffThread);
  const hasViewItems = Boolean(
    expandControl ||
      (onOpenBrowser && browserCount > 0) ||
      onOpenSideBySide ||
      (activeAgent && onToggleBotSettings),
  );

  return (
    <>
      {!hideHeader ? (
        <div
          data-tauri-drag-region={tauriDesktop ? true : undefined}
          className="flex h-[52px] shrink-0 select-none items-center justify-between gap-2 border-b border-border-outline bg-surface pr-3 pl-4"
          style={
            tauriDesktop
              ? ({ WebkitAppRegion: "drag" } as React.CSSProperties)
              : undefined
          }
        >
          <div className="flex min-w-0 flex-1 items-center">
            {activeThread && heading ? (
              <PrecisionChatTitle
                thread={activeThread}
                agent={activeAgent}
                heading={heading}
                overview={overview}
                onRename={
                  onRenameThread ? (next) => onRenameThread(activeThread, next) : undefined
                }
                onShowSummary={() => onSelectStageTab("summary")}
                isZh={isZh}
              />
            ) : (
              <span
                data-testid="precision-header-thread-title"
                className="truncate text-[14.5px] font-semibold text-foreground"
              >
                {isZh ? "新建对话" : "Start a new chat"}
              </span>
            )}
          </div>

          <div
            className="inline-flex shrink-0 items-center gap-1"
            style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
          >
            {activeThread && mainView && mainView !== "terminal-only" && onSelectMainView ? (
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
            ) : null}

            {expandControl ??
              (activeThread ? (
                <IconButton
                  variant="ghost"
                  size="icon-sm"
                  active={stageOpen}
                  aria-pressed={stageOpen}
                  data-testid="precision-stage-expand"
                  onClick={onToggleStage}
                  aria-label={isZh ? "侧面板" : "Side panel"}
                  title={
                    activeAgent
                      ? isZh
                        ? "侧面板：摘要、产出、文件、档案"
                        : "Side panel: summary, outputs, files, profile"
                      : isZh
                        ? "侧面板：摘要、产出、文件"
                        : "Side panel: summary, outputs, files"
                  }
                >
                  <PanelRight size={17} strokeWidth={1.75} />
                </IconButton>
              ) : null)}

            {activeThread ? (
              <DropdownMenu>
                <MenuTrigger
                  render={
                    <IconButton
                      variant="ghost"
                      size="icon-sm"
                      data-testid="precision-header-more-menu"
                      aria-label={isZh ? "更多对话操作" : "More chat actions"}
                      title={isZh ? "更多对话操作" : "More chat actions"}
                      style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                    />
                  }
                >
                  <MoreHorizontal size={18} strokeWidth={1.85} />
                </MenuTrigger>
                <MenuPopup align="end">
                  {expandControl ? (
                    <>
                      <MenuItem data-testid="precision-stage-expand" onClick={onToggleStage}>
                        <PanelRight size={14} />
                        <span>{isZh ? "侧面板" : "Side panel"}</span>
                      </MenuItem>
                      <MenuItem
                        data-testid="precision-header-terminal-item"
                        onClick={() => onSelectStageTab("terminal")}
                      >
                        <Terminal size={14} />
                        <span>{isZh ? "打开终端" : "Open terminal"}</span>
                      </MenuItem>
                    </>
                  ) : null}
                  {onOpenBrowser && browserCount > 0 ? (
                    <MenuItem data-testid="precision-header-browser-item" onClick={onOpenBrowser}>
                      <Globe size={14} />
                      <span className="flex-1">{isZh ? "实时浏览器" : "Live browser"}</span>
                      <span className="text-[11px] tabular-nums text-foreground-muted">
                        {browserCount}
                      </span>
                    </MenuItem>
                  ) : null}
                  {onOpenSideBySide ? (
                    <MenuItem
                      data-testid="precision-header-side-by-side-item"
                      onClick={onOpenSideBySide}
                    >
                      <Columns2 size={14} />
                      <span>{isZh ? "并排显示多个对话" : "Show chats side by side"}</span>
                    </MenuItem>
                  ) : null}
                  {activeAgent && onToggleBotSettings ? (
                    <MenuItem
                      data-testid="precision-header-agent-settings-item"
                      onClick={onToggleBotSettings}
                    >
                      <Settings size={14} />
                      <span>{isZh ? "智能体设置" : "Agent settings"}</span>
                    </MenuItem>
                  ) : null}
                  {hasViewItems ? <MenuSeparator /> : null}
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
                      <span>{isZh ? "升格为智能体" : "Promote to Agent"}</span>
                    </MenuItem>
                  ) : null}
                  {canHandoff ? (
                    <MenuItem
                      data-testid="precision-header-handoff-item"
                      onClick={() => onHandoffThread?.(activeThread)}
                    >
                      <UserCheck size={14} />
                      <span>{isZh ? "交给智能体接管" : "Hand off to Agent"}</span>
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
                          {isZh ? "删除对话" : "Delete chat"}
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
            {isZh ? "删除对话" : "Delete chat"}
          </DialogTitle>
          <DialogDescription>
            {isZh
              ? `确定要删除「${cleanConversationTitle(confirmDeleteThread?.title ?? "") || confirmDeleteThread?.ref || ""}」吗？删除后对话会结束，无法恢复。`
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
