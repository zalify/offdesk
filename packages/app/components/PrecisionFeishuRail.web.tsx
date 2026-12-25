"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Archive,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  CopyPlus,
  FolderInput,
  ListFilter,
  MessageSquarePlus,
  Plus,
  RotateCcw,
  Search,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  SquareTerminal,
  Trash2,
  Users,
  X,
} from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import type { ImInboxRow } from "@/lib/imInboxModel";
import type { ImInboxCollapsedMap } from "@/lib/imInboxFolders";
import { useOdkUiStore } from "@/lib/odkUiStore";
import type { UnifiedSpace } from "@/lib/unifiedSpaces";
import { isImeComposingEvent } from "@/lib/imeGuard";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import {
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FloatingMenuItem,
  FloatingMenuSurface,
  IconButton,
  Input,
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
  Spinner,
  UnstyledAction,
} from "@/components/odk-ui";
import { PrecisionAgentList } from "./PrecisionAgentList.web";
import { InboxSegments } from "./PrecisionInboxParts.web";
import { MAIN_NAV_ITEMS, MainNavButton, isMainNavActive } from "./PrecisionMainNav.web";
import { PrecisionSidebarInbox } from "./PrecisionSidebarInbox.web";
import { PrecisionArchiveBotDialog } from "./PrecisionArchiveBotDialog.web";
import { AgentPortrait } from "./AgentPortrait.web";
import type { PrecisionAgentMember, PrecisionPrimaryView } from "./PrecisionDesktopShell.web";

export interface PrecisionFeishuRailProps {
  tauriDesktop: boolean;
  dragRegionStyle?: React.CSSProperties;
  noDragRegionStyle?: React.CSSProperties;
  activeNav: PrecisionPrimaryView;
  onSelectNav: (nav: PrecisionPrimaryView) => void;
  /** Conversations that wait for the user, on 消息. */
  unreadAttentionCount: number;
  /** The avatar at the top, with the spaces, settings and feedback behind it. */
  accountMenu: React.ReactNode;
}

/**
 * Column 1 of the desktop shell: the avatar and the four pages. Tapping 消息 while it
 * shows goes to the next conversation that waits for the user.
 */
export function PrecisionFeishuRail({
  tauriDesktop,
  dragRegionStyle,
  noDragRegionStyle,
  activeNav,
  onSelectNav,
  unreadAttentionCount,
  accountMenu,
}: PrecisionFeishuRailProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  return (
    <aside
      className="box-border flex h-full w-[60px] shrink-0 flex-col items-center gap-2 border-r border-border-outline/80 bg-sidebar py-2 select-none"
      style={dragRegionStyle}
      data-tauri-drag-region={tauriDesktop ? true : undefined}
      data-testid="precision-feishu-rail"
      aria-label={isZh ? "主导航栏" : "Primary navigation"}
    >
      <div style={noDragRegionStyle}>{accountMenu}</div>
      <nav
        className="flex flex-col items-center gap-1.5"
        style={noDragRegionStyle}
        aria-label={isZh ? "页面" : "Pages"}
      >
        {MAIN_NAV_ITEMS.map((item) => (
          <MainNavButton
            key={item.id}
            item={item}
            active={isMainNavActive(item.id, activeNav)}
            badge={item.id === "chat" ? unreadAttentionCount : 0}
            onSelect={onSelectNav}
            look="rail"
          />
        ))}
      </nav>
    </aside>
  );
}

export interface PrecisionFeishuStreamColumnProps {
  unifiedSpaces: readonly UnifiedSpace[];
  activeSpaceId: string;
  scopedAgents: readonly PrecisionAgentMember[];
  threads: readonly LocalAgentTaskRecord[];
  botGroups: readonly BotGroupSummary[];
  pinnedThreadIds: readonly string[];
  onTogglePinThread: (threadId: string) => void;
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  activeThreadId: string | null;
  activeBotGroupId: string | null;
  selectedAgentId: string | null;
  onSelectThread: (record: LocalAgentTaskRecord) => void;
  onSelectAgent: (agent: PrecisionAgentMember) => void;
  onSelectAgentThread: (
    agent: PrecisionAgentMember,
    record: LocalAgentTaskRecord,
  ) => void;
  onStartAgentThread?: (agent: PrecisionAgentMember) => void;
  onOpenAgentProfile?: (agent: PrecisionAgentMember) => void;
  onArchiveAgent?: (
    agent: PrecisionAgentMember,
    options?: { force?: boolean },
  ) => Promise<unknown> | void;
  onForkThreadToBot?: (
    record: LocalAgentTaskRecord,
    sourceAgent: PrecisionAgentMember,
  ) => void;
  archivedAgents?: readonly PrecisionAgentMember[];
  archivedAgentsLoading?: boolean;
  onLoadArchivedAgents?: () => Promise<void> | void;
  onRestoreAgent?: (agentId: string) => Promise<unknown> | void;
  onSetAgentGroup?: (agentId: string, group: string | null) => Promise<void> | void;
  onRenameThread?: (record: LocalAgentTaskRecord, nextTitle: string) => void;
  onHandoffThread?: (record: LocalAgentTaskRecord) => void;
  onAdoptThread?: (record: LocalAgentTaskRecord) => void;
  onDeleteThread?: (record: LocalAgentTaskRecord) => void;
  onSelectBotGroup: (group: BotGroupSummary) => void;
  onHoverRow?: (row: ImInboxRow, buttons: number) => void;
  onHoverLeave?: () => void;
  /** Search has its own place in the Mac's top strip; elsewhere it is a button here. */
  onTriggerCommandPalette?: () => void;
  connection?: { machineName: string; online: boolean } | null;
  onOpenConnection?: () => void;
  onNewChat?: () => void;
  onNewTerminal?: () => void;
  onNewBotGroup: () => void;
  onNewAgent?: () => void;
  onNewTask?: () => void;
  isManageTeamOpen?: boolean;
  onOpenManageTeam?: () => void;
  /** Optional initial column tab (primarily for deterministic SSR tests). */
  defaultColumnTab?: "chat" | "bots";
  defaultCollapsedMap?: ImInboxCollapsedMap;
  /** Optional initial archived section expanded state (for SSR tests). */
  defaultArchivedOpen?: boolean;
  footerNotice?: React.ReactNode;
  noDragRegionStyle?: React.CSSProperties;
}

function formatArchivedDateLabel(
  archivedAt: number | null | undefined,
  isZh: boolean,
): string {
  if (!archivedAt || !Number.isFinite(archivedAt)) {
    return isZh ? "已归档" : "Archived";
  }
  const ms = archivedAt < 1e12 ? archivedAt * 1000 : archivedAt;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) {
    return isZh ? "已归档" : "Archived";
  }
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return isZh ? `归档于 ${yyyy}-${mm}-${dd}` : `Archived ${yyyy}-${mm}-${dd}`;
}

/** Column 2 of the desktop shell: 消息 and 智能体, under one row of controls. */
export function PrecisionFeishuStreamColumn({
  unifiedSpaces,
  activeSpaceId,
  scopedAgents,
  threads,
  botGroups,
  pinnedThreadIds,
  onTogglePinThread,
  threadLiveActivityById,
  activeThreadId,
  activeBotGroupId,
  selectedAgentId,
  onSelectThread,
  onSelectAgent,
  onSelectAgentThread,
  onStartAgentThread,
  onOpenAgentProfile,
  onArchiveAgent,
  onForkThreadToBot,
  archivedAgents = [],
  archivedAgentsLoading = false,
  onLoadArchivedAgents,
  onRestoreAgent,
  onSetAgentGroup,
  onRenameThread,
  onHandoffThread,
  onAdoptThread,
  onDeleteThread,
  onSelectBotGroup,
  onHoverRow,
  onHoverLeave,
  onTriggerCommandPalette,
  connection,
  onOpenConnection,
  onNewChat,
  onNewTerminal,
  onNewBotGroup,
  onNewAgent,
  onNewTask,
  isManageTeamOpen = false,
  onOpenManageTeam,
  defaultColumnTab = "chat",
  defaultCollapsedMap,
  defaultArchivedOpen = false,
  footerNotice,
  noDragRegionStyle,
}: PrecisionFeishuStreamColumnProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [columnTab, setColumnTab] = useState<"chat" | "bots">(defaultColumnTab);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [archivedOpen, setArchivedOpen] = useState(defaultArchivedOpen);
  const [restoringAgentId, setRestoringAgentId] = useState<string | null>(null);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  // 消息 was tapped again: its list is what should show
  const jumpSeq = useOdkUiStore((s) => s.inboxJumpSeq);
  const [seenJumpSeq, setSeenJumpSeq] = useState(jumpSeq);
  if (seenJumpSeq !== jumpSeq) {
    setSeenJumpSeq(jumpSeq);
    setColumnTab("chat");
  }
  useEffect(() => {
    if (columnTab === "bots" && onLoadArchivedAgents) {
      void onLoadArchivedAgents();
    }
  }, [columnTab, onLoadArchivedAgents]);
  const activeSpace = unifiedSpaces.find(
    (sp) =>
      sp.id === activeSpaceId ||
      sp.localSpaceId === activeSpaceId ||
      sp.cloudListId === activeSpaceId,
  );
  const [teamContextMenu, setTeamContextMenu] = useState<{
    x: number;
    y: number;
    agent: PrecisionAgentMember;
  } | null>(null);
  const [assignGroupTarget, setAssignGroupTarget] =
    useState<PrecisionAgentMember | null>(null);
  const [assignGroupDraft, setAssignGroupDraft] = useState("");
  const [archiveAgentTarget, setArchiveAgentTarget] =
    useState<PrecisionAgentMember | null>(null);

  useEffect(() => {
    if (!teamContextMenu) return;
    const close = () => setTeamContextMenu(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setTeamContextMenu(null);
    };
    window.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [teamContextMenu]);

  const namedBotGroups = useMemo(() => {
    const names = new Set<string>();
    const activeSpace = unifiedSpaces.find(
      (sp) =>
        sp.id === activeSpaceId ||
        sp.localSpaceId === activeSpaceId ||
        sp.cloudListId === activeSpaceId,
    );
    for (const g of activeSpace?.botGroupOrder ?? []) {
      const trimmed = g.trim();
      if (trimmed) names.add(trimmed);
    }
    for (const a of scopedAgents) {
      const trimmed = a.group?.trim();
      if (trimmed) names.add(trimmed);
    }
    return Array.from(names);
  }, [activeSpaceId, scopedAgents, unifiedSpaces]);

  return (
    <>
      <section
        className="box-border flex h-full w-[296px] shrink-0 flex-col overflow-hidden border-r border-border-outline/80 bg-sidebar/95"
        data-testid="precision-feishu-stream-column"
        aria-label={isZh ? "消息列表" : "Messages"}
      >
        <header
          className="flex h-[50px] shrink-0 items-center justify-between gap-1.5 px-3"
          style={noDragRegionStyle}
          data-testid="precision-list-header"
        >
          <InboxSegments value={columnTab} onChange={setColumnTab} />
          <div className="flex shrink-0 items-center gap-0.5">
            {onTriggerCommandPalette ? (
              <IconButton
                variant="ghost"
                size="icon-sm"
                onClick={onTriggerCommandPalette}
                aria-label={isZh ? "搜索 (⌘K)" : "Search (⌘K)"}
                title={isZh ? "搜索 (⌘K)" : "Search (⌘K)"}
                data-testid="precision-cmdk-trigger"
                className="text-foreground-secondary"
              >
                <Search size={16} strokeWidth={1.8} />
              </IconButton>
            ) : null}
            {columnTab === "chat" ? (
              <IconButton
                variant="ghost"
                size="icon-sm"
                active={unreadOnly}
                aria-pressed={unreadOnly}
                onClick={() => setUnreadOnly((v) => !v)}
                aria-label={isZh ? "只看未读" : "Unread only"}
                title={isZh ? "只看未读" : "Unread only"}
                data-testid="desktop-im-unread-only"
                className={unreadOnly ? "text-brand" : "text-foreground-secondary"}
              >
                <ListFilter size={16} strokeWidth={1.8} />
              </IconButton>
            ) : null}
            <Menu open={createMenuOpen} onOpenChange={setCreateMenuOpen}>
              <MenuTrigger
                render={
                  <IconButton
                    variant="ghost"
                    size="icon-sm"
                    aria-label={isZh ? "新建" : "Create"}
                    title={isZh ? "新建" : "Create"}
                    data-testid="precision-feishu-create-trigger"
                    className="text-foreground-secondary"
                  />
                }
              >
                <Plus size={17} strokeWidth={1.8} />
              </MenuTrigger>
              <MenuPopup
                side="bottom"
                align="end"
                sideOffset={6}
                data-testid="precision-feishu-create-menu"
                className="w-48"
              >
                {onNewChat ? (
                  <MenuItem
                    data-testid="precision-feishu-create-chat"
                    onClick={onNewChat}
                  >
                    <MessageSquarePlus size={14} />
                    <span>{isZh ? "新对话" : "New chat"}</span>
                    <MenuShortcut>⌘N</MenuShortcut>
                  </MenuItem>
                ) : null}
                <MenuItem
                  data-testid="precision-feishu-create-group"
                  onClick={onNewBotGroup}
                >
                  <Users size={14} />
                  <span>{isZh ? "新建群聊" : "New group chat"}</span>
                </MenuItem>
                {onNewAgent ? (
                  <MenuItem
                    data-testid="precision-feishu-create-agent"
                    onClick={onNewAgent}
                  >
                    <Sparkles size={14} />
                    <span>{isZh ? "新建智能体" : "New agent"}</span>
                  </MenuItem>
                ) : null}
                {onNewTerminal || onNewTask ? <MenuSeparator /> : null}
                {onNewTerminal ? (
                  <MenuItem
                    data-testid="precision-feishu-create-terminal"
                    onClick={onNewTerminal}
                  >
                    <SquareTerminal size={14} />
                    <span>{isZh ? "新建终端" : "New terminal"}</span>
                  </MenuItem>
                ) : null}
                {onNewTask ? (
                  <MenuItem
                    data-testid="precision-feishu-create-task"
                    onClick={onNewTask}
                  >
                    <CheckSquare size={14} />
                    <span>{isZh ? "新建任务" : "New task"}</span>
                    <MenuShortcut>⌘T</MenuShortcut>
                  </MenuItem>
                ) : null}
              </MenuPopup>
            </Menu>
          </div>
        </header>

        {columnTab === "chat" ? (
          <PrecisionSidebarInbox
            threads={threads}
            agents={scopedAgents}
            botGroups={botGroups}
            pinnedThreadIds={pinnedThreadIds}
            onTogglePinThread={onTogglePinThread}
            threadLiveActivityById={threadLiveActivityById}
            activeThreadId={isManageTeamOpen || activeBotGroupId ? null : activeThreadId}
            activeBotGroupId={isManageTeamOpen ? null : activeBotGroupId}
            selectedAgentId={isManageTeamOpen || activeBotGroupId ? null : selectedAgentId}
            onSelectThread={onSelectThread}
            onSelectAgent={onSelectAgent}
            onSelectAgentThread={onSelectAgentThread}
            onSelectBotGroup={onSelectBotGroup}
            onStartAgentThread={onStartAgentThread}
            onOpenAgentProfile={onOpenAgentProfile}
            onForkThreadToBot={onForkThreadToBot}
            onRenameThread={onRenameThread}
            onHandoffThread={onHandoffThread}
            onAdoptThread={onAdoptThread}
            onDeleteThread={onDeleteThread}
            onHoverRow={onHoverRow}
            onHoverLeave={onHoverLeave}
            unreadOnly={unreadOnly}
            onShowAll={() => setUnreadOnly(false)}
            connection={connection}
            onOpenConnection={onOpenConnection}
            defaultCollapsedMap={defaultCollapsedMap}
          />
        ) : (
          <>
            <PrecisionAgentList
              density="dense"
              agents={scopedAgents}
              threadLiveActivityById={threadLiveActivityById}
              selectedAgentId={isManageTeamOpen ? null : selectedAgentId}
              groupOrder={activeSpace?.botGroupOrder}
              onSelectAgent={onSelectAgent}
              onOpenActions={(agent, at) => setTeamContextMenu({ ...at, agent })}
              onNewAgent={onNewAgent}
              defaultCollapsedMap={defaultCollapsedMap}
            />
            {onLoadArchivedAgents || onRestoreAgent || archivedAgents.length > 0 ? (
              <div
                data-testid="precision-feishu-archived-section"
                data-open={archivedOpen ? "true" : "false"}
                className="shrink-0 border-t border-border-outline/60 px-2.5 pt-1.5 pb-1"
              >
                <UnstyledAction
                  data-testid="precision-feishu-archived-toggle"
                  aria-expanded={archivedOpen}
                  onClick={() => {
                    const next = !archivedOpen;
                    setArchivedOpen(next);
                    if (next && onLoadArchivedAgents) {
                      void onLoadArchivedAgents();
                    }
                  }}
                  className="flex w-full items-center justify-between gap-1 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-surface-hover/70 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <span className="flex min-w-0 flex-1 items-center gap-1.5">
                    {archivedOpen ? (
                      <ChevronDown
                        size={12}
                        strokeWidth={2}
                        className="shrink-0 text-foreground-muted"
                        aria-hidden="true"
                      />
                    ) : (
                      <ChevronRight
                        size={12}
                        strokeWidth={2}
                        className="shrink-0 text-foreground-muted"
                        aria-hidden="true"
                      />
                    )}
                    <Archive
                      size={11}
                      strokeWidth={2}
                      className="shrink-0 text-foreground-muted"
                      aria-hidden="true"
                    />
                    <span className="min-w-0 truncate text-[11px] font-medium text-foreground-muted">
                      {isZh ? "已归档智能体" : "Archived Agents"}
                    </span>
                    {archivedAgents.length > 0 ? (
                      <span className="shrink-0 font-mono text-[10px] tabular-nums text-foreground-muted/85">
                        {archivedAgents.length}
                      </span>
                    ) : null}
                  </span>
                  {archivedAgentsLoading ? (
                    <Spinner className="size-3 shrink-0 text-foreground-muted" />
                  ) : null}
                </UnstyledAction>

                {archivedOpen ? (
                  <div
                    data-testid="precision-feishu-archived-list"
                    className="mt-0.5 flex max-h-[220px] flex-col gap-0.5 overflow-y-auto"
                  >
                    {archivedAgentsLoading && archivedAgents.length === 0 ? (
                      <div className="px-3 py-2 text-[11px] text-foreground-muted">
                        {isZh ? "加载中…" : "Loading…"}
                      </div>
                    ) : archivedAgents.length === 0 ? (
                      <div
                        data-testid="precision-feishu-archived-empty"
                        className="px-3 py-2 text-[11px] text-foreground-muted/85"
                      >
                        {isZh ? "暂无已归档智能体" : "No archived agents"}
                      </div>
                    ) : (
                      archivedAgents.map((bot) => {
                        const restoring = restoringAgentId === bot.id;
                        return (
                          <div
                            key={bot.id}
                            data-testid={`precision-feishu-archived-agent-${bot.id}`}
                            className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-foreground-muted transition-colors hover:bg-surface-hover/50"
                          >
                            <span className="size-6 shrink-0 overflow-hidden rounded-full opacity-65 grayscale">
                              <AgentPortrait agent={bot} />
                            </span>
                            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                              <div className="flex min-w-0 items-center gap-1">
                                <span className="truncate text-[12px] font-medium text-foreground-secondary">
                                  {bot.name}
                                </span>
                                {bot.handle ? (
                                  <span className="shrink-0 font-mono text-[10px] text-foreground-muted">
                                    @{bot.handle}
                                  </span>
                                ) : null}
                              </div>
                              <span className="truncate text-[10.5px] text-foreground-muted/85">
                                {formatArchivedDateLabel(bot.archivedAt, isZh)}
                              </span>
                            </div>
                            {onRestoreAgent ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="xs"
                                disabled={restoring}
                                data-testid={`precision-feishu-restore-agent-${bot.id}`}
                                onClick={async () => {
                                  if (restoring) return;
                                  setRestoringAgentId(bot.id);
                                  try {
                                    await onRestoreAgent(bot.id);
                                  } finally {
                                    setRestoringAgentId((prev) =>
                                      prev === bot.id ? null : prev,
                                    );
                                  }
                                }}
                                className="h-6 shrink-0 gap-1 px-2 text-[11px]"
                              >
                                {restoring ? (
                                  <Spinner className="size-3" />
                                ) : (
                                  <RotateCcw size={11} strokeWidth={2} />
                                )}
                                <span>{isZh ? "恢复" : "Restore"}</span>
                              </Button>
                            ) : null}
                          </div>
                        );
                      })
                    )}
                  </div>
                ) : null}
              </div>
            ) : null}
            {onOpenManageTeam ? (
              <div className="shrink-0 px-2.5 pt-1.5 pb-2.5">
                <UnstyledAction
                  onClick={onOpenManageTeam}
                  data-testid="precision-nav-bots"
                  aria-current={isManageTeamOpen ? "page" : undefined}
                  className={cn(
                    "flex h-8 w-full items-center justify-center gap-1.5 rounded-lg px-2 text-[12.5px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isManageTeamOpen
                      ? "bg-brand/10 text-brand"
                      : "text-foreground-secondary hover:bg-accent hover:text-foreground",
                  )}
                >
                  <Settings2 size={14} strokeWidth={1.8} />
                  <span>{isZh ? "管理智能体" : "Manage agents"}</span>
                </UnstyledAction>
              </div>
            ) : null}
          </>
        )}

        {footerNotice ? <div className="shrink-0 px-2.5 pt-1 pb-2">{footerNotice}</div> : null}
      </section>

      {/* Bot Right-Click / More Context Menu in Team Roster */}
      {teamContextMenu ? (() => {
        const target = teamContextMenu.agent;
        const margin = 8;
        const left =
          typeof window !== "undefined"
            ? Math.min(
                Math.max(margin, teamContextMenu.x),
                Math.max(margin, window.innerWidth - 216 - margin),
              )
            : teamContextMenu.x;
        const top =
          typeof window !== "undefined"
            ? Math.min(
                Math.max(margin, teamContextMenu.y),
                Math.max(margin, window.innerHeight - 300 - margin),
              )
            : teamContextMenu.y;

        return (
          <FloatingMenuSurface
            data-testid="precision-feishu-team-context-menu"
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
            className="fixed z-[1000] max-h-[calc(100vh-16px)] min-w-[196px] overflow-y-auto"
            style={{ left, top }}
          >
            {onStartAgentThread ? (
              <FloatingMenuItem
                data-testid="precision-feishu-team-ctx-new-chat"
                onClick={() => {
                  setTeamContextMenu(null);
                  onStartAgentThread(target);
                }}
              >
                <CopyPlus strokeWidth={1.75} />
                <span>{isZh ? "新建分身" : "New clone"}</span>
              </FloatingMenuItem>
            ) : null}

            {onOpenAgentProfile ? (
              <FloatingMenuItem
                data-testid="precision-feishu-team-ctx-profile"
                onClick={() => {
                  setTeamContextMenu(null);
                  onOpenAgentProfile(target);
                }}
              >
                <SlidersHorizontal strokeWidth={1.75} />
                <span>{isZh ? "档案与记忆" : "Profile & Memory"}</span>
              </FloatingMenuItem>
            ) : null}

            {onSetAgentGroup ? (
              <>
                <MenuSeparator />
                <div className="px-2 py-1 text-[11px] font-medium text-foreground-muted">
                  {isZh ? "移动到分组" : "Move to group"}
                </div>
                {namedBotGroups.map((groupName) => {
                  const isCurrentGroup =
                    (target.group?.trim() ?? "") === groupName;
                  return (
                    <FloatingMenuItem
                      key={groupName}
                      data-testid={`precision-feishu-team-ctx-group-${groupName}`}
                      onClick={() => {
                        setTeamContextMenu(null);
                        if (!isCurrentGroup) {
                          void onSetAgentGroup(target.id, groupName);
                        }
                      }}
                    >
                      <Check
                        size={13}
                        strokeWidth={2}
                        className={cn(
                          "shrink-0",
                          isCurrentGroup ? "opacity-100" : "opacity-0",
                        )}
                      />
                      <span className="truncate">{groupName}</span>
                    </FloatingMenuItem>
                  );
                })}
                <FloatingMenuItem
                  data-testid="precision-feishu-team-ctx-new-group"
                  onClick={() => {
                    setTeamContextMenu(null);
                    setAssignGroupTarget(target);
                    setAssignGroupDraft(target.group?.trim() ?? "");
                  }}
                >
                  <FolderInput strokeWidth={1.75} />
                  <span>{isZh ? "新建分组…" : "New group…"}</span>
                </FloatingMenuItem>
                {target.group?.trim() ? (
                  <FloatingMenuItem
                    data-testid="precision-feishu-team-ctx-clear-group"
                    onClick={() => {
                      setTeamContextMenu(null);
                      void onSetAgentGroup(target.id, null);
                    }}
                  >
                    <X strokeWidth={1.75} />
                    <span>{isZh ? "移出分组" : "Remove from group"}</span>
                  </FloatingMenuItem>
                ) : null}
              </>
            ) : null}

            {onArchiveAgent ? (
              <>
                <MenuSeparator />
                <FloatingMenuItem
                  variant="destructive"
                  data-testid="precision-feishu-team-ctx-archive"
                  onClick={() => {
                    setTeamContextMenu(null);
                    setArchiveAgentTarget(target);
                  }}
                >
                  <Trash2 strokeWidth={1.75} />
                  <span>{isZh ? "移除智能体" : "Remove Agent"}</span>
                </FloatingMenuItem>
              </>
            ) : null}
          </FloatingMenuSurface>
        );
      })() : null}

      {/* Assign Bot Group Dialog */}
      <Dialog
        open={Boolean(assignGroupTarget)}
        onOpenChange={(open) => {
          if (!open) setAssignGroupTarget(null);
        }}
        className="max-w-[380px]"
        data-testid="precision-feishu-assign-group-dialog"
      >
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            if (!assignGroupTarget || !onSetAgentGroup) return;
            const next = assignGroupDraft.trim();
            void onSetAgentGroup(assignGroupTarget.id, next || null);
            setAssignGroupTarget(null);
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {isZh ? "设置智能体分组" : "Assign Agent Group"}
            </DialogTitle>
          </DialogHeader>
          <DialogBody>
            <Input
              value={assignGroupDraft}
              onChange={(e) => setAssignGroupDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && isImeComposingEvent(e)) {
                  e.preventDefault();
                }
              }}
              placeholder={isZh ? "例如：核心研发 / 增长团队" : "e.g. Core / Growth"}
              autoFocus
            />
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setAssignGroupTarget(null)}
            >
              {isZh ? "取消" : "Cancel"}
            </Button>
            <Button type="submit" variant="default" size="sm">
              {isZh ? "保存" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>

      {/* Safe Archive Bot Confirmation Dialog (with embed warning & force confirmation) */}
      {onArchiveAgent ? (
        <PrecisionArchiveBotDialog
          open={Boolean(archiveAgentTarget)}
          onOpenChange={(open) => {
            if (!open) setArchiveAgentTarget(null);
          }}
          agent={archiveAgentTarget}
          onConfirmArchive={onArchiveAgent}
        />
      ) : null}
    </>
  );
}
