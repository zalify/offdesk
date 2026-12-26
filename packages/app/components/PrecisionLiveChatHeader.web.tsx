import { useState } from "react";
import {
  Columns2,
  CopyPlus,
  GitFork,
  Globe,
  MessageSquare,
  PanelRight,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Trash2,
  UserCheck,
} from "lucide-react";
import type { ChatHeading } from "@/lib/chatHeading";
import type { ChatReloadAvailability } from "@/lib/chatReload";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { useI18n } from "@/lib/i18n";
import type {
  PrecisionAgentMember,
  PrecisionStageTab,
} from "./PrecisionDesktopShell.web";
import { ChatTasksMenu, type ChatOverview } from "./PrecisionChatSummary.web";
import { PrecisionChatTitle } from "./PrecisionChatTitle.web";
import { ChatMenuItems } from "./PrecisionChatMenuItems.web";
import {
  PrecisionDeleteChatDialog,
  deleteChatLabel,
  type DeleteChatTarget,
} from "./PrecisionDeleteChatDialog.web";
import {
  DetailBar,
  DetailBarAction,
  DetailBarMenu,
  DetailPane,
  DetailTitle,
  MenuItem,
  MenuSeparator,
  SegmentedControl,
  SegmentedControlItem,
  type DetailPlace,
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
  /** Where the chat stands: the way back on a phone, expanding over the list on a foldable. */
  place: DetailPlace;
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
  /** Only for a side chat: put it back in the main list. */
  onUnnestThread?: (record: LocalAgentTaskRecord) => void;
  /** Number of live agent browser tabs currently open (adds it to ⋯). */
  browserCount?: number;
  /** Opens the floating live Agent Browser window. */
  onOpenBrowser?: () => void;
  /** Opens or toggles the right-side Bot quick-settings drawer (shown when an active Bot is focused). */
  onToggleBotSettings?: () => void;
  /** In-place restart for the active Bot (preserves context by default). */
  onRestartBot?: (
    agent: PrecisionAgentMember,
    opts?: { force?: boolean; fresh?: boolean },
  ) => void;
  /** Shows several conversations side by side (wide desktop windows). */
  onOpenSideBySide?: () => void;
  /** Delete / close a plain conversation or a Bot clone session (confirmed via dialog). */
  onDeleteThread?: (record: LocalAgentTaskRecord) => void;
  /** Spawn a fresh equal clone session for this Bot (1-click header button + menu). */
  onStartAgentThread?: (agent: PrecisionAgentMember) => void;
  /** Fork a Bot's clone session into a brand-new independent Agent (Bot). */
  onForkThreadToBot?: (
    record: LocalAgentTaskRecord,
    sourceAgent: PrecisionAgentMember,
  ) => void;
  /**
   * What the main column shows (desktop, conversation with a live terminal).
   * When set, the header shows an icon-only 终端 / 对话 switch instead of the open-terminal button;
   * a plain shell ("terminal-only") has no chat, so it shows neither.
   */
  mainView?: "terminal" | "chat" | "terminal-only";
  onSelectMainView?: (view: "terminal" | "chat") => void;
}

/**
 * The chat's one header row, on every end: its title, which opens everything about
 * the conversation, and on the right only what is used all the time. The rest is in ⋯.
 */
export function PrecisionLiveChatHeader({
  activeThread,
  activeAgent,
  heading,
  overview,
  stageOpen,
  hideHeader,
  place,
  onSelectStageTab,
  onToggleStage,
  onRenameThread,
  onAdoptThread,
  onHandoffThread,
  onSwitchThreadRuntime,
  onReloadThread,
  reloadAvailabilityFor,
  onBranchThread,
  onUnnestThread,
  browserCount = 0,
  onOpenBrowser,
  onToggleBotSettings,
  onRestartBot,
  onOpenSideBySide,
  onDeleteThread,
  onStartAgentThread,
  onForkThreadToBot,
  mainView,
  onSelectMainView,
}: PrecisionLiveChatHeaderProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const touch = place.density === "touch";
  // The panel stands beside the chat; on a phone it comes over it, on the view that was asked for
  const phone = Boolean(place.onBack);
  const [deleting, setDeleting] = useState<DeleteChatTarget | null>(null);

  const canAdopt = !activeAgent && Boolean(onAdoptThread);
  const canHandoff = !activeAgent && Boolean(onHandoffThread);
  const hasViewItems = Boolean(
    touch ||
      (onOpenBrowser && browserCount > 0) ||
      onOpenSideBySide ||
      (activeAgent && !phone && onToggleBotSettings) ||
      (activeAgent && onRestartBot),
  );

  return (
    <>
      {!hideHeader ? (
        <DetailPane {...place}>
          <DetailBar
            actions={
              <>
                {heading?.isPrimary && overview ? (
                  <ChatTasksMenu overview={overview} isZh={isZh} />
                ) : null}
                {activeThread && mainView && mainView !== "terminal-only" && onSelectMainView ? (
                  <SegmentedControl
                    size="sm"
                    aria-label={isZh ? "主区域显示" : "Main view"}
                    data-testid="precision-main-view-switch"
                    className="mr-1"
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
                {!touch && activeAgent && onStartAgentThread ? (
                  <DetailBarAction
                    label={isZh ? "新建分身" : "New clone"}
                    data-testid="precision-header-new-clone"
                    onClick={() => onStartAgentThread(activeAgent)}
                  >
                    <CopyPlus />
                  </DetailBarAction>
                ) : null}
                {!touch && activeThread ? (
                  <DetailBarAction
                    label={isZh ? "侧面板" : "Side panel"}
                    active={stageOpen}
                    aria-pressed={stageOpen}
                    data-testid="precision-stage-expand"
                    onClick={onToggleStage}
                  >
                    <PanelRight />
                  </DetailBarAction>
                ) : null}
              </>
            }
            menu={
              activeThread ? (
                <DetailBarMenu testId="precision-header-more-menu">
                  {touch && !phone ? (
                    <MenuItem data-testid="precision-stage-expand" onClick={onToggleStage}>
                      <PanelRight size={14} />
                      <span>{isZh ? "侧面板" : "Side panel"}</span>
                    </MenuItem>
                  ) : null}
                  {touch ? (
                    <MenuItem
                      data-testid="precision-header-terminal-item"
                      onClick={() => onSelectStageTab("terminal")}
                    >
                      <Terminal size={14} />
                      <span>{isZh ? "打开终端" : "Open terminal"}</span>
                    </MenuItem>
                  ) : null}
                  {touch && activeAgent ? (
                    <MenuItem
                      data-testid="precision-header-profile-item"
                      onClick={() => onSelectStageTab("agent")}
                    >
                      <SlidersHorizontal size={14} />
                      <span>{isZh ? "档案与记忆" : "Profile and memory"}</span>
                    </MenuItem>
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
                  {activeAgent && !phone && onToggleBotSettings ? (
                    <MenuItem
                      data-testid="precision-header-agent-settings-item"
                      onClick={onToggleBotSettings}
                    >
                      <Settings size={14} />
                      <span>{isZh ? "智能体设置" : "Agent settings"}</span>
                    </MenuItem>
                  ) : null}
                  {activeAgent && onRestartBot ? (
                    <MenuItem
                      data-testid="precision-header-restart-bot-item"
                      disabled={activeAgent.machineOnline === false}
                      onClick={() => onRestartBot(activeAgent)}
                    >
                      <RotateCcw size={14} />
                      <span className="flex-1">
                        {isZh ? "原地重启智能体" : "Restart agent in place"}
                      </span>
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
                    onNewClone={
                      activeAgent && onStartAgentThread
                        ? () => onStartAgentThread(activeAgent)
                        : undefined
                    }
                    onUnnestThread={onUnnestThread}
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
                  {activeAgent && onForkThreadToBot ? (
                    <MenuItem
                      data-testid="precision-header-fork-bot-item"
                      onClick={() => onForkThreadToBot(activeThread, activeAgent)}
                    >
                      <GitFork size={14} className="text-brand" />
                      <span>
                        {isZh ? "独立分叉为新智能体…" : "Fork into new Agent…"}
                      </span>
                    </MenuItem>
                  ) : null}
                  {onDeleteThread ? (
                    <>
                      <MenuSeparator />
                      <MenuItem
                        variant="destructive"
                        data-testid="precision-header-delete-thread-item"
                        onClick={() => setDeleting({ thread: activeThread, agent: activeAgent })}
                      >
                        <Trash2 size={14} />
                        <span>{deleteChatLabel(activeAgent !== null, isZh)}</span>
                      </MenuItem>
                    </>
                  ) : null}
                </DetailBarMenu>
              ) : undefined
            }
          >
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
              <DetailTitle value={isZh ? "新建对话" : "New chat"} />
            )}
          </DetailBar>
        </DetailPane>
      ) : null}
      <PrecisionDeleteChatDialog
        target={deleting}
        onClose={() => setDeleting(null)}
        onDelete={onDeleteThread}
      />
    </>
  );
}
