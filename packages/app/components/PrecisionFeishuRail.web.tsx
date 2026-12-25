"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  FolderInput,
  FolderPlus,
  LayoutTemplate,
  MessageSquare,
  MessageSquarePlus,
  Monitor,
  MoreHorizontal,
  Plus,
  Search,
  Settings,
  Settings2,
  Shapes,
  SlidersHorizontal,
  Sparkles,
  SquareTerminal,
  Trash2,
  Users,
  X,
} from "lucide-react";
import type { LocalAgentTaskRecord, SpaceInfo } from "@offdesk/shared";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import { humanizeImStatus, type ImInboxRow } from "@/lib/imInboxModel";
import {
  formatBotDueCountdown,
  getBotDuePillClassName,
} from "@/lib/botDueStatus";
import {
  IM_INBOX_COLLAPSED_STORAGE_KEY,
  IM_INBOX_FOLDERS_SYNC_EVENT,
  loadImInboxCollapsedMap,
  saveImInboxCollapsedMap,
  summarizeTeamGroup,
  toggleImInboxCollapsed,
  type ImInboxCollapsedMap,
} from "@/lib/imInboxFolders";
import { ORG_OVERVIEW_SCOPE_ID, type UnifiedSpace } from "@/lib/unifiedSpaces";
import { useCloudInvitations } from "@/lib/cloudInvitations";
import { isImeComposingEvent } from "@/lib/imeGuard";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import {
  Badge,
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
  Logo,
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
  Popover,
  MenuPopoverPopup,
  PopoverTrigger,
  Separator,
  StatusDot,
  UnstyledAction,
} from "@/components/odk-ui";
import { FeedbackEntryButton } from "./PrecisionFeedback.web";
import { WorkspaceSquareLogo } from "./PrecisionWorkspaceLogo.web";
import { PrecisionSidebarInbox } from "./PrecisionSidebarInbox.web";
import { AgentPortrait } from "./AgentPortrait.web";
import type {
  PrecisionAgentMember,
  PrecisionDotVariant,
  PrecisionNavItemId,
  PrecisionPrimaryView,
} from "./PrecisionDesktopShell.web";

export const PRECISION_FEISHU_RAIL_WIDTH = 56;
export const PRECISION_FEISHU_STREAM_WIDTH = 296;

export interface PrecisionFeishuRailProps {
  tauriDesktop: boolean;
  dragRegionStyle?: React.CSSProperties;
  noDragRegionStyle?: React.CSSProperties;
  activeNav: PrecisionPrimaryView;
  onSelectNav: (nav: PrecisionPrimaryView) => void;
  unreadAttentionCount: number;
  orgName?: string;
  orgLogo?: string | null;
  relayLabel: string;
  relayDotVariant: PrecisionDotVariant;
  onRelayClick?: () => void;
  onSwitchToClassic: () => void;
}

const RAIL_ITEMS: readonly {
  id: PrecisionNavItemId;
  zhLabel: string;
  enLabel: string;
  Icon: React.ComponentType<{
    size?: number;
    strokeWidth?: number;
    className?: string;
  }>;
}[] = [
  { id: "chat", zhLabel: "消息", enLabel: "Chat", Icon: MessageSquare },
  { id: "tasks", zhLabel: "任务", enLabel: "Tasks", Icon: CheckSquare },
  { id: "docs", zhLabel: "产出", enLabel: "Docs", Icon: Shapes },
  { id: "files", zhLabel: "电脑", enLabel: "Files", Icon: Monitor },
] as const;

/**
 * Column 1 (56px) of the 3-column Feishu/WeChat desktop shell:
 * compact vertical icon rail with unread badge, relay status dot,
 * feedback trigger, 1-click Classic fallback toggle, and settings.
 */
export function PrecisionFeishuRail({
  tauriDesktop,
  dragRegionStyle,
  noDragRegionStyle,
  activeNav,
  onSelectNav,
  unreadAttentionCount,
  orgName,
  orgLogo,
  relayLabel,
  relayDotVariant,
  onRelayClick,
  onSwitchToClassic,
}: PrecisionFeishuRailProps) {
  const { locale, t } = useI18n();
  const isZh = locale === "zh-CN";
  const settingsAttention = useCloudInvitations().length > 0;

  return (
    <aside
      className="box-border flex h-full w-[56px] shrink-0 flex-col items-center justify-between border-r border-border-outline/80 bg-sidebar py-2.5 select-none"
      style={dragRegionStyle}
      data-tauri-drag-region={tauriDesktop ? true : undefined}
      data-testid="precision-feishu-rail"
      aria-label={isZh ? "主导航栏" : "Primary navigation"}
    >
      {/* Top: Brand Mark + Primary Nav Icons */}
      <div
        className="flex flex-col items-center gap-3"
        style={noDragRegionStyle}
      >
        <div className="flex items-center justify-center">
          {orgLogo ? (
            <WorkspaceSquareLogo
              kind="org"
              name={orgName?.trim() || "Offdesk"}
              logo={orgLogo}
              size="md"
            />
          ) : (
            <Logo size={28} title="Offdesk" />
          )}
        </div>

        <nav
          className="flex flex-col items-center gap-1"
          aria-label="Workflow"
        >
          {RAIL_ITEMS.map(({ id, zhLabel, enLabel, Icon }) => {
            const isCurrent =
              id === "chat"
                ? activeNav === "chat" || activeNav === "bots"
                : activeNav === id;
            const label = isZh ? zhLabel : enLabel;
            const badgeCount = id === "chat" ? unreadAttentionCount : 0;
            return (
              <UnstyledAction
                key={id}
                onClick={() => onSelectNav(id)}
                aria-current={isCurrent ? "page" : undefined}
                aria-label={label}
                title={label}
                data-testid={`precision-nav-${id}`}
                data-active={isCurrent ? "true" : "false"}
                className={cn(
                  "relative flex w-[44px] flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isCurrent
                    ? "bg-brand/12 text-brand"
                    : "text-foreground-muted hover:bg-surface-hover/80 hover:text-foreground",
                )}
              >
                <Icon
                  size={17}
                  strokeWidth={isCurrent ? 2.1 : 1.75}
                  className="shrink-0"
                />
                <span className="text-[10px] leading-none font-medium">
                  {label}
                </span>
                {badgeCount > 0 ? (
                  <span
                    data-testid="precision-nav-chat-unread-count"
                    className="pointer-events-none absolute top-0.5 right-0.5 inline-flex h-[15px] min-w-[15px] items-center justify-center rounded-full bg-red-500 px-1 font-mono text-[9px] font-semibold leading-none text-white ring-2 ring-sidebar"
                  >
                    {badgeCount > 99 ? "99+" : badgeCount}
                  </span>
                ) : null}
              </UnstyledAction>
            );
          })}
        </nav>
      </div>

      {/* Bottom: Relay Dot, Feedback, 1-Click Classic Fallback, Settings */}
      <div
        className="flex flex-col items-center gap-1"
        style={noDragRegionStyle}
      >
        <IconButton
          variant="ghost"
          size="icon-sm"
          onClick={onRelayClick}
          aria-label={relayLabel}
          title={relayLabel}
          data-testid="precision-relay-pill"
          className="size-8 rounded-lg text-foreground-muted hover:bg-surface-hover/70 hover:text-foreground"
        >
          <StatusDot tone={relayDotVariant} size="sm" />
        </IconButton>

        <FeedbackEntryButton
          isZh={isZh}
          size="icon-sm"
          iconSize={15}
          className="size-8 rounded-lg text-foreground-muted hover:bg-surface-hover/70 hover:text-foreground"
        />

        <UnstyledAction
          onClick={onSwitchToClassic}
          aria-label={isZh ? "切回经典工作台" : "Switch to Classic workbench"}
          title={isZh ? "切回经典工作台" : "Switch to Classic workbench"}
          data-testid="desktop-shell-mode-toggle"
          className="flex w-[44px] flex-col items-center justify-center gap-0.5 rounded-lg py-1 text-foreground-muted transition-colors hover:bg-surface-hover/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <LayoutTemplate size={15} strokeWidth={1.8} />
          <span className="text-[9.5px] leading-none font-medium">
            {isZh ? "经典" : "Classic"}
          </span>
        </UnstyledAction>

        <IconButton
          variant="ghost"
          size="icon-sm"
          active={activeNav === "settings"}
          aria-label={t("nav.settings")}
          title={t("nav.settings")}
          aria-current={activeNav === "settings" ? "page" : undefined}
          data-testid="precision-nav-settings"
          onClick={() => onSelectNav("settings")}
          className={cn(
            "relative size-8 rounded-lg",
            activeNav === "settings"
              ? "bg-brand/12 text-brand hover:bg-brand/15 hover:text-brand"
              : "text-foreground-muted hover:bg-surface-hover/70 hover:text-foreground",
          )}
        >
          <Settings size={15.5} strokeWidth={1.8} />
          {settingsAttention ? (
            <span
              aria-hidden="true"
              data-testid="precision-nav-settings-dot"
              className="pointer-events-none absolute right-1.5 top-1.5 size-1.5 rounded-full bg-brand"
            />
          ) : null}
        </IconButton>
      </div>
    </aside>
  );
}

export interface PrecisionFeishuStreamColumnProps {
  orgName?: string;
  orgLogo?: string | null;
  unifiedSpaces: readonly UnifiedSpace[];
  activeSpaceId: string;
  onSelectSpace?: (spaceId: string) => void;
  onCreateSpace?: (input: {
    name: string;
    color?: string;
  }) => Promise<SpaceInfo | void>;
  onOpenSpaceMembers?: (space: { id: string; name: string }) => void;
  allAgents: readonly PrecisionAgentMember[];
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
  onArchiveAgent?: (agent: PrecisionAgentMember) => Promise<void> | void;
  onSetAgentGroup?: (agentId: string, group: string | null) => Promise<void> | void;
  onRenameThread?: (record: LocalAgentTaskRecord, nextTitle: string) => void;
  onHandoffThread?: (record: LocalAgentTaskRecord) => void;
  onAdoptThread?: (record: LocalAgentTaskRecord) => void;
  onDeleteThread?: (record: LocalAgentTaskRecord) => void;
  onSelectBotGroup: (group: BotGroupSummary) => void;
  onHoverRow?: (row: ImInboxRow, buttons: number) => void;
  onHoverLeave?: () => void;
  onTriggerCommandPalette: () => void;
  onNewChat?: () => void;
  onNewTerminal?: () => void;
  onNewBotGroup: () => void;
  onNewAgent?: () => void;
  onNewTask?: () => void;
  isManageTeamOpen?: boolean;
  onOpenManageTeam?: () => void;
  /** Optional initial column tab (primarily for deterministic SSR tests). */
  defaultColumnTab?: "stream" | "team";
  /** Optional initial collapsed map for Team drawers (primarily for SSR tests). */
  defaultTeamCollapsedMap?: ImInboxCollapsedMap;
  footerNotice?: React.ReactNode;
  noDragRegionStyle?: React.CSSProperties;
}

const SPACE_COLOR_SWATCHES = [
  "#2563eb",
  "#059669",
  "#7c3aed",
  "#d97706",
  "#e11d48",
  "#0891b2",
] as const;

export interface PrecisionFeishuSpaceDropdownProps {
  orgName?: string | null;
  orgLogo?: string | null;
  unifiedSpaces: readonly UnifiedSpace[];
  activeSpaceId?: string | null;
  onSelectSpace?: (spaceId: string) => void;
  onCreateSpace?: (input: {
    name: string;
    color?: string;
  }) => Promise<{ id: string } | void> | void;
  onRequestCreateSpace?: () => void;
  onOpenSpaceMembers?: (space: { id: string; name: string }) => void;
  allAgents: readonly PrecisionAgentMember[];
}

export function PrecisionFeishuSpaceDropdown({
  orgName,
  orgLogo,
  unifiedSpaces,
  activeSpaceId,
  onSelectSpace,
  onCreateSpace,
  onRequestCreateSpace,
  onOpenSpaceMembers,
  allAgents,
}: PrecisionFeishuSpaceDropdownProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [spacePopoverOpen, setSpacePopoverOpen] = useState(false);
  const [newSpaceOpen, setNewSpaceOpen] = useState(false);
  const [newSpaceName, setNewSpaceName] = useState("");
  const [newSpaceColor, setNewSpaceColor] = useState<string>("#2563eb");
  const [creatingSpace, setCreatingSpace] = useState(false);
  const [newSpaceError, setNewSpaceError] = useState<string | null>(null);

  const activeSpace = useMemo(
    () => unifiedSpaces.find((sp) => sp.id === activeSpaceId) ?? null,
    [activeSpaceId, unifiedSpaces],
  );
  const isAllSpaces = !activeSpace || activeSpaceId === ORG_OVERVIEW_SCOPE_ID;

  const totalUnreadAllSpaces = useMemo(
    () =>
      allAgents.filter(
        (a) => a.unread || a.status === "waiting" || (a.waitingCount ?? 0) > 0,
      ).length,
    [allAgents],
  );

  const unreadCountForSpace = (sp: UnifiedSpace): number => {
    return allAgents.filter(
      (a) =>
        (a.unread || a.status === "waiting" || (a.waitingCount ?? 0) > 0) &&
        ((sp.localSpaceId && a.spaceId === sp.localSpaceId) ||
          (sp.cloudListId && a.spaceId === sp.cloudListId) ||
          a.spaceId === sp.id),
    ).length;
  };

  const showSpaceSwitcher = Boolean(
    onSelectSpace || unifiedSpaces.length > 0 || onCreateSpace,
  );
  if (!showSpaceSwitcher) return null;

  const allSpacesLabel =
    orgName?.trim() || (isZh ? "全部空间" : "All Spaces");

  const handleOpenCreateSpace = () => {
    setSpacePopoverOpen(false);
    if (onRequestCreateSpace) {
      onRequestCreateSpace();
      return;
    }
    setNewSpaceName("");
    setNewSpaceColor("#2563eb");
    setNewSpaceError(null);
    setNewSpaceOpen(true);
  };

  return (
    <>
      <Popover open={spacePopoverOpen} onOpenChange={setSpacePopoverOpen}>
        <PopoverTrigger
          render={
            <UnstyledAction
              data-testid="precision-org-space-trigger"
              aria-label={isZh ? "切换工作空间" : "Switch workspace"}
              title={isAllSpaces ? allSpacesLabel : activeSpace.name}
              className="inline-flex h-6 max-w-[144px] min-w-0 items-center gap-1 rounded-md border border-border-outline/80 bg-surface/80 px-1.5 text-[11.5px] font-medium text-foreground-secondary transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          }
        >
          {activeSpace ? (
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full"
              style={{
                backgroundColor: activeSpace.color || "#2563eb",
              }}
            />
          ) : null}
          <span className="truncate">
            {isAllSpaces
              ? isZh
                ? "全部空间"
                : "All Spaces"
              : activeSpace.name}
          </span>
          <ChevronDown size={11} strokeWidth={2} className="shrink-0 opacity-70" />
        </PopoverTrigger>
        <MenuPopoverPopup
          side="bottom"
          align="start"
          sideOffset={6}
          className="w-[236px]"
          data-testid="precision-org-space-popover"
        >
          <UnstyledAction
            onClick={() => {
              onSelectSpace?.(ORG_OVERVIEW_SCOPE_ID);
              setSpacePopoverOpen(false);
            }}
            data-testid="precision-org-overview-option"
            className={cn(
              "flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-[12.5px] transition-colors",
              isAllSpaces
                ? "bg-brand/10 font-semibold text-brand"
                : "text-foreground hover:bg-surface-hover",
            )}
          >
            <span className="flex min-w-0 items-center gap-2">
              <WorkspaceSquareLogo
                kind="org"
                name={allSpacesLabel}
                logo={orgLogo}
                size="xs"
              />
              <span className="truncate">
                {isZh ? "全部空间" : "All Spaces"}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              {totalUnreadAllSpaces > 0 ? (
                <span className="inline-flex h-[16px] min-w-[16px] items-center justify-center rounded-full bg-brand px-1 font-mono text-[9.5px] font-semibold leading-none text-white">
                  {totalUnreadAllSpaces > 99 ? "99+" : totalUnreadAllSpaces}
                </span>
              ) : null}
              {isAllSpaces ? <Check size={13} strokeWidth={2.2} /> : null}
            </span>
          </UnstyledAction>

          {unifiedSpaces.length > 0 ? (
            <>
              <Separator className="my-1" />
              <div className="px-2 py-1 text-[10.5px] font-medium text-foreground-muted">
                {isZh ? "空间" : "Spaces"}
              </div>
              {/* Eight rows fit; with more, half of the ninth shows that the list scrolls */}
              <div className="flex max-h-[254px] flex-col gap-0.5 overflow-y-auto">
                {unifiedSpaces.map((sp) => {
                  const selected = activeSpaceId === sp.id;
                  const unreadCount = unreadCountForSpace(sp);
                  return (
                    <div
                      key={sp.id}
                      className={cn(
                        "group/space flex w-full shrink-0 items-center rounded-lg transition-colors",
                        selected
                          ? "bg-brand/10 font-medium text-brand"
                          : "text-foreground hover:bg-surface-hover",
                      )}
                    >
                      <UnstyledAction
                        onClick={() => {
                          onSelectSpace?.(sp.id);
                          setSpacePopoverOpen(false);
                        }}
                        data-testid={`precision-space-option-${sp.id}`}
                        className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-[12.5px]"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <WorkspaceSquareLogo
                            kind="space"
                            name={sp.name}
                            logo={sp.logo}
                            color={sp.color}
                            size="xs"
                          />
                          <span className="truncate">{sp.name}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1">
                          {unreadCount > 0 ? (
                            <span className="inline-flex h-[16px] min-w-[16px] items-center justify-center rounded-full bg-brand px-1 font-mono text-[9.5px] font-semibold leading-none text-white">
                              {unreadCount > 99 ? "99+" : unreadCount}
                            </span>
                          ) : null}
                          {sp.role === "member" ? (
                            <Badge variant="brand" size="sm">
                              {isZh ? "受邀" : "Shared"}
                            </Badge>
                          ) : null}
                          {selected ? <Check size={13} strokeWidth={2.2} /> : null}
                        </span>
                      </UnstyledAction>
                      {onOpenSpaceMembers && sp.localSpaceId ? (
                        <IconButton
                          variant="ghost"
                          size="icon-xs"
                          data-testid={`precision-space-members-${sp.id}`}
                          aria-label={
                            isZh
                              ? `管理 ${sp.name} 成员`
                              : `Manage ${sp.name} members`
                          }
                          title={isZh ? "成员 / 邀请" : "Members & Invites"}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSpacePopoverOpen(false);
                            onOpenSpaceMembers({
                              id: sp.localSpaceId!,
                              name: sp.name,
                            });
                          }}
                          className="mr-0.5 size-6 shrink-0 text-foreground-muted opacity-70 hover:text-foreground group-hover/space:opacity-100"
                        >
                          <Users size={11.5} />
                        </IconButton>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </>
          ) : null}

          {onCreateSpace || onRequestCreateSpace ? (
            <>
              <Separator className="my-1" />
              <UnstyledAction
                onClick={handleOpenCreateSpace}
                data-testid="precision-switcher-new-space"
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-[12.5px] font-medium text-foreground-secondary transition-colors hover:bg-surface-hover hover:text-foreground"
              >
                <span className="flex size-5 shrink-0 items-center justify-center">
                  <Plus size={13} strokeWidth={2} />
                </span>
                <span>{isZh ? "新建空间" : "New Space"}</span>
              </UnstyledAction>
            </>
          ) : null}
        </MenuPopoverPopup>
      </Popover>

      {!onRequestCreateSpace && onCreateSpace ? (
        <Dialog
          open={newSpaceOpen}
          onOpenChange={(open) => {
            if (!open) setNewSpaceOpen(false);
          }}
          className="max-w-[400px]"
        >
          <form
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={async (e) => {
              e.preventDefault();
              const trimmed = newSpaceName.trim();
              if (!trimmed || creatingSpace) return;
              setCreatingSpace(true);
              setNewSpaceError(null);
              try {
                const created = await onCreateSpace({
                  name: trimmed,
                  color: newSpaceColor,
                });
                setNewSpaceOpen(false);
                if (created && created.id && onSelectSpace) {
                  onSelectSpace(created.id);
                }
              } catch (err) {
                setNewSpaceError(
                  err instanceof Error
                    ? err.message
                    : isZh
                      ? "创建空间失败"
                      : "Failed to create space",
                );
              } finally {
                setCreatingSpace(false);
              }
            }}
          >
            <DialogHeader>
              <DialogTitle>
                {isZh ? "新建空间（Space）" : "Create Space"}
              </DialogTitle>
            </DialogHeader>
            <DialogBody className="flex flex-col gap-3">
              <Input
                value={newSpaceName}
                onChange={(e) => setNewSpaceName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && isImeComposingEvent(e)) {
                    e.preventDefault();
                  }
                }}
                placeholder={
                  isZh ? "例如：Offdesk / 独立站增长" : "e.g. Offdesk / Growth"
                }
                autoFocus
                data-testid="precision-new-space-input"
              />
              <div className="flex items-center gap-2">
                {SPACE_COLOR_SWATCHES.map((color) => (
                  <UnstyledAction
                    key={color}
                    onClick={() => setNewSpaceColor(color)}
                    aria-label={color}
                    className={cn(
                      "flex size-6 items-center justify-center rounded-full border-2 transition-transform",
                      newSpaceColor === color
                        ? "scale-110 border-foreground"
                        : "border-transparent",
                    )}
                  >
                    <span
                      className="size-4 rounded-full"
                      style={{ backgroundColor: color }}
                    />
                  </UnstyledAction>
                ))}
              </div>
              {newSpaceError ? (
                <p className="text-xs text-danger">{newSpaceError}</p>
              ) : null}
            </DialogBody>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setNewSpaceOpen(false)}
                disabled={creatingSpace}
              >
                {isZh ? "取消" : "Cancel"}
              </Button>
              <Button
                type="submit"
                variant="default"
                size="sm"
                disabled={!newSpaceName.trim() || creatingSpace}
              >
                {creatingSpace
                  ? isZh
                    ? "创建中…"
                    : "Creating…"
                  : isZh
                    ? "创建"
                    : "Create"}
              </Button>
            </DialogFooter>
          </form>
        </Dialog>
      ) : null}
    </>
  );
}

/**
 * Column 2 (296px, full-height) of the Feishu desktop shell when viewing Messages:
 * compact 46px header (Messages + Space switcher + ⌘K + Create menu) directly above
 * full-height `PrecisionSidebarInbox`.
 */
export function PrecisionFeishuStreamColumn({
  orgName,
  orgLogo,
  unifiedSpaces,
  activeSpaceId,
  onSelectSpace,
  onCreateSpace,
  onOpenSpaceMembers,
  allAgents,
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
  onSetAgentGroup,
  onRenameThread,
  onHandoffThread,
  onAdoptThread,
  onDeleteThread,
  onSelectBotGroup,
  onHoverRow,
  onHoverLeave,
  onTriggerCommandPalette,
  onNewChat,
  onNewTerminal,
  onNewBotGroup,
  onNewAgent,
  onNewTask,
  isManageTeamOpen = false,
  onOpenManageTeam,
  defaultColumnTab = "stream",
  defaultTeamCollapsedMap,
  footerNotice,
  noDragRegionStyle,
}: PrecisionFeishuStreamColumnProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [columnTab, setColumnTab] = useState<"stream" | "team">(defaultColumnTab);
  const [teamCollapsedMap, setTeamCollapsedMap] = useState<ImInboxCollapsedMap>(
    () => defaultTeamCollapsedMap ?? loadImInboxCollapsedMap(),
  );
  const [createMenuOpen, setCreateMenuOpen] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || defaultTeamCollapsedMap !== undefined) {
      return;
    }
    const sync = (key?: string | null) => {
      if (!key || key === IM_INBOX_COLLAPSED_STORAGE_KEY) {
        setTeamCollapsedMap(loadImInboxCollapsedMap());
      }
    };
    const onStorage = (e: StorageEvent) => sync(e.key);
    const onCustomSync = (e: Event) => {
      const detail = (e as CustomEvent<{ key?: string }>).detail;
      sync(detail?.key);
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(IM_INBOX_FOLDERS_SYNC_EVENT, onCustomSync);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(IM_INBOX_FOLDERS_SYNC_EVENT, onCustomSync);
    };
  }, [defaultTeamCollapsedMap]);

  const handleToggleTeamGroup = useCallback((groupKey: string) => {
    const storageKey = `team:${groupKey}`;
    setTeamCollapsedMap((prev) => {
      const next = toggleImInboxCollapsed(prev, storageKey);
      saveImInboxCollapsedMap(next);
      return next;
    });
  }, []);
  const [newSpaceOpen, setNewSpaceOpen] = useState(false);
  const [newSpaceName, setNewSpaceName] = useState("");
  const [newSpaceColor, setNewSpaceColor] = useState<string>("#2563eb");
  const [creatingSpace, setCreatingSpace] = useState(false);
  const [newSpaceError, setNewSpaceError] = useState<string | null>(null);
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

  const openNewSpaceDialog = () => {
    setCreateMenuOpen(false);
    setNewSpaceName("");
    setNewSpaceColor("#2563eb");
    setNewSpaceError(null);
    setNewSpaceOpen(true);
  };

  return (
    <>
      <section
        className="box-border flex h-full w-[296px] shrink-0 flex-col overflow-hidden border-r border-border-outline/80 bg-sidebar/95"
        data-testid="precision-feishu-stream-column"
        aria-label={isZh ? "消息列表" : "Message stream"}
      >
        {/* Compact 46px Header */}
        <header
          className="flex h-[46px] shrink-0 items-center justify-between gap-1.5 border-b border-border-outline/80 px-3"
          style={noDragRegionStyle}
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <h2 className="shrink-0 text-[14px] font-semibold tracking-tight text-foreground">
              {isZh ? "消息" : "Messages"}
            </h2>

            <PrecisionFeishuSpaceDropdown
              orgName={orgName}
              orgLogo={orgLogo}
              unifiedSpaces={unifiedSpaces}
              activeSpaceId={activeSpaceId}
              onSelectSpace={onSelectSpace}
              onCreateSpace={onCreateSpace}
              onRequestCreateSpace={onCreateSpace ? openNewSpaceDialog : undefined}
              onOpenSpaceMembers={onOpenSpaceMembers}
              allAgents={allAgents}
            />
          </div>

          {/* Right: ⌘K Search + Create Menu */}
          <div className="flex shrink-0 items-center gap-0.5">
            <IconButton
              variant="ghost"
              size="icon-xs"
              onClick={onTriggerCommandPalette}
              aria-label={isZh ? "全局搜索 (⌘K)" : "Search (⌘K)"}
              title={isZh ? "全局搜索 (⌘K)" : "Search (⌘K)"}
              data-testid="precision-cmdk-trigger"
              className="size-7 rounded-lg text-foreground-muted hover:bg-surface-hover hover:text-foreground"
            >
              <Search size={14} strokeWidth={1.9} />
            </IconButton>

            <Menu open={createMenuOpen} onOpenChange={setCreateMenuOpen}>
              <MenuTrigger
                render={
                  <IconButton
                    variant="ghost"
                    size="icon-xs"
                    aria-label={isZh ? "新建" : "Create"}
                    title={isZh ? "新建" : "Create"}
                    data-testid="precision-feishu-create-trigger"
                    className="size-7 rounded-lg text-foreground-muted hover:bg-surface-hover hover:text-foreground"
                  />
                }
              >
                <Plus size={15} strokeWidth={2} />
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
                    <span>{isZh ? "新对话" : "New Chat"}</span>
                    <MenuShortcut>⌘N</MenuShortcut>
                  </MenuItem>
                ) : null}
                <MenuItem
                  data-testid="precision-feishu-create-group"
                  onClick={onNewBotGroup}
                >
                  <Users size={14} />
                  <span>{isZh ? "建群协同" : "New Bot Group"}</span>
                </MenuItem>
                {onNewAgent ? (
                  <MenuItem
                    data-testid="precision-feishu-create-agent"
                    onClick={onNewAgent}
                  >
                    <Sparkles size={14} />
                    <span>{isZh ? "新建智能体" : "New Agent"}</span>
                  </MenuItem>
                ) : null}
                {onCreateSpace ? (
                  <MenuItem
                    data-testid="precision-feishu-create-space"
                    onClick={openNewSpaceDialog}
                  >
                    <FolderPlus size={14} />
                    <span>{isZh ? "新建空间" : "New Space"}</span>
                  </MenuItem>
                ) : null}
                {onNewTerminal || onNewTask ? <MenuSeparator /> : null}
                {onNewTerminal ? (
                  <MenuItem
                    data-testid="precision-feishu-create-terminal"
                    onClick={onNewTerminal}
                  >
                    <SquareTerminal size={14} />
                    <span>{isZh ? "新建终端" : "New Terminal"}</span>
                  </MenuItem>
                ) : null}
                {onNewTask ? (
                  <MenuItem
                    data-testid="precision-feishu-create-task"
                    onClick={onNewTask}
                  >
                    <CheckSquare size={14} />
                    <span>{isZh ? "新建任务" : "New Task"}</span>
                    <MenuShortcut>⌘T</MenuShortcut>
                  </MenuItem>
                ) : null}
              </MenuPopup>
            </Menu>
          </div>
        </header>

        {/* Merged Stream / Team Switcher + Full-Height Content */}
        <div className="flex min-h-0 flex-1 flex-col px-2 pt-2 pb-1.5">
          <div
            className="mb-1.5 grid shrink-0 grid-cols-2 gap-0.5 rounded-lg border border-border-outline bg-background-secondary/70 p-0.5"
            role="tablist"
            aria-label={isZh ? "消息与团队视图" : "Messages and Team view"}
          >
            <UnstyledAction
              role="tab"
              aria-selected={columnTab === "stream"}
              data-testid="precision-feishu-tab-stream"
              onClick={() => setColumnTab("stream")}
              className={cn(
                "flex h-6 items-center justify-center rounded-md text-[11.5px] font-medium transition-colors",
                columnTab === "stream"
                  ? "bg-card text-foreground shadow-xs"
                  : "text-foreground-muted hover:text-foreground",
              )}
            >
              {isZh ? "动态流" : "Stream"}
            </UnstyledAction>
            <UnstyledAction
              role="tab"
              aria-selected={columnTab === "team"}
              data-testid="precision-feishu-tab-team"
              onClick={() => setColumnTab("team")}
              className={cn(
                "flex h-6 items-center justify-center gap-1 rounded-md text-[11.5px] font-medium transition-colors",
                columnTab === "team"
                  ? "bg-card text-foreground shadow-xs"
                  : "text-foreground-muted hover:text-foreground",
              )}
            >
              <span>{isZh ? "团队" : "Team"}</span>
              {scopedAgents.length > 0 ? (
                <span className="font-mono text-[10px] opacity-75">
                  {scopedAgents.length}
                </span>
              ) : null}
            </UnstyledAction>
          </div>

          {columnTab === "stream" ? (
            <PrecisionSidebarInbox
              threads={threads}
              agents={scopedAgents}
              botGroups={botGroups}
              unifiedSpaces={unifiedSpaces}
              activeSpaceId={activeSpaceId}
              pinnedThreadIds={pinnedThreadIds}
              onTogglePinThread={onTogglePinThread}
              threadLiveActivityById={threadLiveActivityById}
              activeThreadId={
                isManageTeamOpen || activeBotGroupId ? null : activeThreadId
              }
              activeBotGroupId={isManageTeamOpen ? null : activeBotGroupId}
              selectedAgentId={
                isManageTeamOpen || activeBotGroupId ? null : selectedAgentId
              }
              onSelectThread={onSelectThread}
              onSelectAgent={onSelectAgent}
              onSelectAgentThread={onSelectAgentThread}
              onSelectBotGroup={onSelectBotGroup}
              onStartAgentThread={onStartAgentThread}
              onOpenAgentProfile={onOpenAgentProfile}
              onArchiveAgent={onArchiveAgent}
              onRenameThread={onRenameThread}
              onHandoffThread={onHandoffThread}
              onAdoptThread={onAdoptThread}
              onDeleteThread={onDeleteThread}
              onHoverRow={onHoverRow}
              onHoverLeave={onHoverLeave}
            />
          ) : (
            <div
              className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pr-0.5"
              data-testid="precision-feishu-team-roster"
              role="list"
              aria-label={isZh ? "团队花名册" : "Team roster"}
            >
              {(() => {
                if (scopedAgents.length === 0) {
                  return (
                    <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-8 text-center">
                      <p className="text-xs text-foreground-muted">
                        {isZh ? "当前空间还没有智能体" : "No agents in this space"}
                      </p>
                      {onNewAgent ? (
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={onNewAgent}
                          className="gap-1"
                        >
                          <Sparkles size={12} />
                          <span>{isZh ? "新建智能体" : "New Agent"}</span>
                        </Button>
                      ) : null}
                    </div>
                  );
                }
                const grouped = new Map<string, PrecisionAgentMember[]>();
                for (const agent of scopedAgents) {
                  const key = agent.group?.trim() || "";
                  const list = grouped.get(key) ?? [];
                  list.push(agent);
                  grouped.set(key, list);
                }
                const activeSpace = unifiedSpaces.find(
                  (sp) =>
                    sp.id === activeSpaceId ||
                    sp.localSpaceId === activeSpaceId ||
                    sp.cloudListId === activeSpaceId,
                );
                const orderIndex = new Map<string, number>();
                (activeSpace?.botGroupOrder ?? []).forEach((name, idx) => {
                  const trimmed = name.trim();
                  if (trimmed && !orderIndex.has(trimmed)) {
                    orderIndex.set(trimmed, idx);
                  }
                });
                const groups = Array.from(grouped.entries()).sort(([a], [b]) => {
                  if (!a && b) return 1;
                  if (a && !b) return -1;
                  const idxA = orderIndex.get(a);
                  const idxB = orderIndex.get(b);
                  if (idxA !== undefined && idxB !== undefined) {
                    return idxA - idxB;
                  }
                  if (idxA !== undefined) return -1;
                  if (idxB !== undefined) return 1;
                  return a.localeCompare(b, "zh-CN");
                });
                return groups.map(([groupName, members], groupIdx) => {
                  const groupKey = groupName || "__ungrouped";
                  const collapsed = Boolean(
                    teamCollapsedMap[`team:${groupKey}`],
                  );
                  const metrics = summarizeTeamGroup(members, isZh);
                  const groupLabel =
                    groupName || (isZh ? "默认成员" : "Members");

                  return (
                    <div
                      key={groupKey}
                      data-testid={`precision-feishu-team-group-${groupKey}`}
                      data-collapsed={collapsed ? "true" : "false"}
                      className={cn(
                        "flex flex-col gap-0.5",
                        groupIdx > 0 &&
                          "border-t border-border-outline/50 pt-1",
                      )}
                    >
                      <UnstyledAction
                        data-testid={`precision-feishu-team-group-toggle-${groupKey}`}
                        aria-expanded={!collapsed}
                        onClick={() => handleToggleTeamGroup(groupKey)}
                        className="flex w-full items-center justify-between gap-1 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-surface-hover/70 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                      >
                        <span className="flex min-w-0 flex-1 items-center gap-1">
                          {collapsed ? (
                            <ChevronRight
                              size={12}
                              strokeWidth={2}
                              className="shrink-0 text-foreground-muted"
                              aria-hidden="true"
                            />
                          ) : (
                            <ChevronDown
                              size={12}
                              strokeWidth={2}
                              className="shrink-0 text-foreground-muted"
                              aria-hidden="true"
                            />
                          )}
                          <span className="min-w-0 truncate text-[11px] font-medium text-foreground-secondary">
                            {groupLabel}
                          </span>
                          <span
                            className="shrink-0 font-mono text-[10px] tabular-nums text-foreground-muted/85"
                            title={
                              isZh
                                ? `在线 ${metrics.onlineCount} / 共 ${metrics.totalCount}`
                                : `${metrics.onlineCount} online / ${metrics.totalCount} total`
                            }
                          >
                            {metrics.onlineCount}/{metrics.totalCount}
                          </span>
                        </span>

                        {collapsed ? (
                          <span className="flex shrink-0 items-center gap-1">
                            {metrics.urgentDueText &&
                            metrics.urgentDueSeverity ? (
                              <span
                                data-testid={`precision-feishu-team-group-due-${groupKey}`}
                                className={cn(
                                  "inline-flex h-[15px] max-w-[84px] shrink-0 items-center truncate rounded px-1 text-[9.5px] leading-none font-medium",
                                  getBotDuePillClassName(
                                    metrics.urgentDueSeverity,
                                  ),
                                )}
                              >
                                {metrics.urgentDueText}
                              </span>
                            ) : null}
                            {metrics.approvalCount > 0 ? (
                              <span
                                data-testid={`precision-feishu-team-group-approval-${groupKey}`}
                                className="inline-flex h-[15px] shrink-0 items-center rounded bg-amber-500/18 px-1 font-mono text-[9.5px] font-semibold leading-none text-amber-700 dark:text-amber-300"
                              >
                                {isZh
                                  ? `拍板 ${metrics.approvalCount}`
                                  : `!${metrics.approvalCount}`}
                              </span>
                            ) : null}
                            {metrics.unreadCount > 0 ? (
                              <span
                                data-testid={`precision-feishu-team-group-unread-${groupKey}`}
                                className="inline-flex h-[15px] min-w-[15px] shrink-0 items-center justify-center rounded-full bg-red-500 px-1 font-mono text-[9.5px] font-semibold leading-none text-white"
                              >
                                {metrics.unreadCount > 99
                                  ? "99+"
                                  : metrics.unreadCount}
                              </span>
                            ) : null}
                          </span>
                        ) : null}
                      </UnstyledAction>

                      {!collapsed
                        ? members.map((agent) => {
                            const isCurrent =
                              !isManageTeamOpen && selectedAgentId === agent.id;
                            const st = humanizeImStatus({
                              sleepState: agent.sleepState,
                              working: agent.status === "working",
                              needsApproval:
                                agent.status === "waiting" ||
                                (agent.waitingCount ?? 0) > 0,
                              isZh,
                            });
                            const due = agent.dueAt
                              ? formatBotDueCountdown(
                                  agent.dueAt,
                                  agent.dueLabel,
                                  isZh,
                                )
                              : null;
                            const dotTone =
                              st.tone === "approval"
                                ? "wa"
                                : st.tone === "working" || st.tone === "waking"
                                  ? "run"
                                  : st.tone === "error"
                                    ? "err"
                                    : st.tone === "sleep"
                                      ? "offline"
                                      : "ok";
                            return (
                              <div
                                key={agent.id}
                                role="listitem"
                                onContextMenu={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setTeamContextMenu({
                                    x: e.clientX,
                                    y: e.clientY,
                                    agent,
                                  });
                                }}
                                className={cn(
                                  "group/teamagent relative flex items-center rounded-lg border transition-colors",
                                  isCurrent
                                    ? "border-border bg-card text-foreground shadow-xs/5"
                                    : "border-transparent text-foreground-secondary hover:bg-accent hover:text-foreground",
                                )}
                              >
                                <UnstyledAction
                                  data-testid={`precision-feishu-team-agent-${agent.id}`}
                                  onClick={() => onSelectAgent(agent)}
                                  className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left"
                                >
                                  <span className="relative inline-flex size-7 shrink-0">
                                    <span className="size-full overflow-hidden rounded-full">
                                      <AgentPortrait agent={agent} />
                                    </span>
                                    <StatusDot
                                      tone={dotTone}
                                      size="sm"
                                      className="absolute -right-0.5 -bottom-0.5 h-[8px] w-[8px] border-[1.5px] border-sidebar"
                                    />
                                  </span>
                                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                                    <span className="flex min-w-0 items-center gap-1">
                                      <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-foreground">
                                        {agent.name}
                                      </span>
                                      {due ? (
                                        <span
                                          className={cn(
                                            "shrink-0 rounded px-1 py-0.5 text-[9.5px] leading-none font-medium",
                                            getBotDuePillClassName(due.severity),
                                          )}
                                        >
                                          {due.pillText}
                                        </span>
                                      ) : null}
                                    </span>
                                    <span className="truncate text-[11px] text-foreground-muted">
                                      {agent.role?.trim() || st.label}
                                    </span>
                                  </span>
                                  {agent.unread ? (
                                    <span className="size-2 shrink-0 rounded-full bg-red-500 group-hover/teamagent:hidden" />
                                  ) : null}
                                </UnstyledAction>
                                <div className="mr-1 hidden shrink-0 items-center gap-0.5 group-hover/teamagent:inline-flex group-focus-within/teamagent:inline-flex">
                                  {onStartAgentThread ? (
                                    <IconButton
                                      variant="ghost"
                                      size="icon-xs"
                                      data-testid={`precision-feishu-team-new-chat-${agent.id}`}
                                      aria-label={
                                        isZh
                                          ? `给 ${agent.name} 新建会话`
                                          : `New chat with ${agent.name}`
                                      }
                                      title={
                                        isZh
                                          ? `给 ${agent.name} 新建会话`
                                          : `New chat with ${agent.name}`
                                      }
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onStartAgentThread(agent);
                                      }}
                                      className="size-6 rounded-md text-foreground-muted hover:bg-surface-hover hover:text-foreground"
                                    >
                                      <Plus size={13} strokeWidth={2} />
                                    </IconButton>
                                  ) : null}
                                  <IconButton
                                    variant="ghost"
                                    size="icon-xs"
                                    data-testid={`precision-feishu-team-more-${agent.id}`}
                                    aria-label={
                                      isZh
                                        ? `${agent.name} 更多操作`
                                        : `More actions for ${agent.name}`
                                    }
                                    title={
                                      isZh
                                        ? "更多操作（支持右键）"
                                        : "More actions (or right-click)"
                                    }
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      const rect =
                                        e.currentTarget.getBoundingClientRect();
                                      setTeamContextMenu({
                                        x: rect.right,
                                        y: rect.bottom + 4,
                                        agent,
                                      });
                                    }}
                                    className="size-6 rounded-md text-foreground-muted hover:bg-surface-hover hover:text-foreground"
                                  >
                                    <MoreHorizontal size={13} strokeWidth={2} />
                                  </IconButton>
                                </div>
                              </div>
                            );
                          })
                        : null}
                    </div>
                  );
                });
              })()}
            </div>
          )}

          {onOpenManageTeam ? (
            <div className="mt-1.5 shrink-0 border-t border-border-outline/70 pt-1.5">
              <UnstyledAction
                onClick={onOpenManageTeam}
                data-testid="precision-nav-bots"
                aria-current={isManageTeamOpen ? "page" : undefined}
                className={cn(
                  "flex h-7 w-full items-center justify-center gap-1.5 rounded-lg border px-2 text-[11.5px] font-medium transition-colors",
                  isManageTeamOpen
                    ? "border-brand/40 bg-brand/12 text-brand"
                    : "border-border-outline/80 bg-surface/70 text-foreground-secondary hover:bg-surface-hover hover:text-foreground",
                )}
              >
                <Settings2 size={13} strokeWidth={1.85} />
                <span>{isZh ? "管理智能体与看板" : "Manage Team & Ops"}</span>
              </UnstyledAction>
            </div>
          ) : null}

          {footerNotice ? (
            <div className="shrink-0 pt-1.5">{footerNotice}</div>
          ) : null}
        </div>
      </section>

      <Dialog
        open={newSpaceOpen}
        onOpenChange={(open) => {
          if (!open) setNewSpaceOpen(false);
        }}
        className="max-w-[400px]"
      >
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={async (e) => {
            e.preventDefault();
            const trimmed = newSpaceName.trim();
            if (!trimmed || !onCreateSpace || creatingSpace) return;
            setCreatingSpace(true);
            setNewSpaceError(null);
            try {
              const created = await onCreateSpace({
                name: trimmed,
                color: newSpaceColor,
              });
              setNewSpaceOpen(false);
              if (created && created.id && onSelectSpace) {
                onSelectSpace(created.id);
              }
            } catch (err) {
              setNewSpaceError(
                err instanceof Error
                  ? err.message
                  : isZh
                    ? "创建空间失败"
                    : "Failed to create space",
              );
            } finally {
              setCreatingSpace(false);
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {isZh ? "新建空间（Space）" : "Create Space"}
            </DialogTitle>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-3">
            <Input
              value={newSpaceName}
              onChange={(e) => setNewSpaceName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && isImeComposingEvent(e)) {
                  e.preventDefault();
                }
              }}
              placeholder={
                isZh ? "例如：Offdesk / 独立站增长" : "e.g. Offdesk / Growth"
              }
              autoFocus
              data-testid="precision-new-space-input"
            />
            <div className="flex items-center gap-2">
              {SPACE_COLOR_SWATCHES.map((color) => (
                <UnstyledAction
                  key={color}
                  onClick={() => setNewSpaceColor(color)}
                  aria-label={color}
                  className={cn(
                    "flex size-6 items-center justify-center rounded-full border-2 transition-transform",
                    newSpaceColor === color
                      ? "scale-110 border-foreground"
                      : "border-transparent",
                  )}
                >
                  <span
                    className="size-4 rounded-full"
                    style={{ backgroundColor: color }}
                  />
                </UnstyledAction>
              ))}
            </div>
            {newSpaceError ? (
              <p className="text-xs text-danger">{newSpaceError}</p>
            ) : null}
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setNewSpaceOpen(false)}
              disabled={creatingSpace}
            >
              {isZh ? "取消" : "Cancel"}
            </Button>
            <Button
              type="submit"
              variant="default"
              size="sm"
              disabled={!newSpaceName.trim() || creatingSpace}
            >
              {creatingSpace
                ? isZh
                  ? "创建中…"
                  : "Creating…"
                : isZh
                  ? "创建"
                  : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>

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
                <MessageSquarePlus strokeWidth={1.75} />
                <span>{isZh ? "新建会话" : "New chat"}</span>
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

      {/* Confirm Archive / Remove Agent Dialog */}
      <Dialog
        open={Boolean(archiveAgentTarget)}
        onOpenChange={(open) => {
          if (!open) setArchiveAgentTarget(null);
        }}
        className="max-w-[400px]"
        data-testid="precision-feishu-archive-agent-dialog"
      >
        <DialogHeader>
          <DialogTitle>{isZh ? "移除智能体" : "Remove Agent"}</DialogTitle>
          <DialogDescription>
            {isZh
              ? `确定要将智能体「${archiveAgentTarget?.name ?? ""}」从当前团队移除（归档）吗？`
              : `Remove (archive) agent "${archiveAgentTarget?.name ?? ""}" from your team?`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setArchiveAgentTarget(null)}
          >
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            autoFocus
            data-testid="precision-feishu-archive-agent-confirm"
            onClick={() => {
              if (!archiveAgentTarget) return;
              const target = archiveAgentTarget;
              setArchiveAgentTarget(null);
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
