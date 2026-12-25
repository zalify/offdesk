import React, { useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  MessageSquareWarning,
  Pencil,
  Plus,
  RefreshCw,
  Settings,
  Users,
} from "lucide-react";
import {
  Badge,
  IconButton,
  MenuPopoverPopup,
  Popover,
  PopoverTrigger,
  Separator,
  Sheet,
  SheetPopup,
  StatusDot,
  UnstyledAction,
} from "@/components/odk-ui";
import { cn } from "@/lib/cn";
import { useCloudInvitations } from "@/lib/cloudInvitations";
import { openFeedback } from "@/lib/feedbackOpen";
import { useI18n } from "@/lib/i18n";
import { ORG_OVERVIEW_SCOPE_ID, type UnifiedSpace } from "@/lib/unifiedSpaces";
import { useUiUpdateAction } from "@/lib/useUiUpdateAction";
import { InboxCountBadge } from "./PrecisionInboxParts.web";
import { PrecisionCreateSpaceDialog } from "./PrecisionCreateSpaceDialog.web";
import { WorkspaceSquareLogo } from "./PrecisionWorkspaceLogo.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

export interface PrecisionAccountMenuProps {
  /**
   * `sheet` slides up from the bottom (phone), `popover` opens beside the tile (foldable),
   * `rail` is the same for the desktop rail, and `named` shows the space's name in place
   * of the tile, for a column that isn't the message list.
   */
  variant: "sheet" | "popover" | "rail" | "named";
  orgName?: string | null;
  orgLogo?: string | null;
  unifiedSpaces: readonly UnifiedSpace[];
  activeSpaceId?: string | null;
  onSelectSpace?: (spaceId: string) => void;
  onCreateSpace?: (input: {
    name: string;
    color?: string;
  }) => Promise<{ id: string } | void> | void;
  onOpenSpaceMembers?: (space: { id: string; name: string }) => void;
  /** Rename / logo of the org, offered on 全部空间 while it is the one shown. */
  onEditOrg?: () => void;
  /** Logo of a space, offered on the space while it is the one shown. */
  onEditSpace?: (space: UnifiedSpace) => void;
  /** Every agent, to say which other spaces have something new. */
  allAgents: readonly PrecisionAgentMember[];
  /** The computer these conversations run on; missing while there is none. */
  connection?: { machineName: string; online: boolean } | null;
  onOpenConnection?: () => void;
  /** Missing: spaces only, no 设置 and 问题反馈. */
  onOpenSettings?: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Keeps the sheet clear of the home indicator (Android pads natively). */
  safeArea?: boolean;
}

function needsAttention(agent: PrecisionAgentMember): boolean {
  return agent.unread || agent.status === "waiting" || (agent.waitingCount ?? 0) > 0;
}

/**
 * The avatar at the top left: which space is shown, the connected computer, settings and
 * feedback. Everything that isn't daily work lives behind it.
 */
export function PrecisionAccountMenu({
  variant,
  orgName,
  orgLogo,
  unifiedSpaces,
  activeSpaceId,
  onSelectSpace,
  onCreateSpace,
  onOpenSpaceMembers,
  onEditOrg,
  onEditSpace,
  allAgents,
  connection,
  onOpenConnection,
  onOpenSettings,
  open: controlledOpen,
  onOpenChange,
  safeArea = false,
}: PrecisionAccountMenuProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [innerOpen, setInnerOpen] = useState(false);
  const open = controlledOpen ?? innerOpen;
  const setOpen = (next: boolean) => {
    setInnerOpen(next);
    onOpenChange?.(next);
  };
  const [creatingSpace, setCreatingSpace] = useState(false);
  const uiUpdate = useUiUpdateAction(isZh);
  const invited = useCloudInvitations().length > 0 && Boolean(onOpenSettings);
  const touch = variant === "sheet";

  const activeSpace = useMemo(
    () =>
      activeSpaceId === ORG_OVERVIEW_SCOPE_ID
        ? null
        : (unifiedSpaces.find((sp) => sp.id === activeSpaceId) ?? null),
    [activeSpaceId, unifiedSpaces],
  );
  const allSpacesLabel = isZh ? "全部空间" : "All spaces";
  const orgLabel = orgName?.trim() || "Offdesk";
  const shownName = activeSpace?.name ?? allSpacesLabel;

  const unreadIn = (sp: UnifiedSpace): number =>
    allAgents.filter(
      (a) =>
        needsAttention(a) &&
        Boolean(a.spaceId) &&
        (a.spaceId === sp.id || a.spaceId === sp.localSpaceId || a.spaceId === sp.cloudListId),
    ).length;

  /** Close first, so a dialog this opens isn't under the menu. */
  const pick = (run: (() => void) | undefined) => () => {
    setOpen(false);
    run?.();
  };

  const tile = (
    <WorkspaceSquareLogo
      kind={activeSpace ? "space" : "org"}
      name={activeSpace?.name ?? orgLabel}
      logo={activeSpace ? activeSpace.logo : orgLogo}
      color={activeSpace?.color}
      size={variant === "named" ? "xs" : "md"}
      initial
      className={cn(
        variant === "rail" && "size-8 text-[13px]",
        (variant === "sheet" || variant === "popover") && "size-[30px] text-[13px]",
      )}
    />
  );

  const trigger =
    variant === "named" ? (
      <UnstyledAction
        data-testid="precision-org-space-trigger"
        aria-label={isZh ? `当前空间：${shownName}` : `Space: ${shownName}`}
        className="inline-flex h-7 min-w-0 max-w-[160px] items-center gap-1.5 rounded-md px-1.5 text-[13px] font-medium text-foreground-secondary transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {tile}
        <span className="truncate">{shownName}</span>
        <ChevronDown size={12} strokeWidth={2} className="shrink-0 opacity-70" />
      </UnstyledAction>
    ) : (
      <UnstyledAction
        data-testid="precision-org-space-trigger"
        data-space={shownName}
        aria-label={
          isZh ? `空间和设置，当前：${shownName}` : `Spaces and settings, showing ${shownName}`
        }
        title={shownName}
        onClick={touch ? () => setOpen(true) : undefined}
        className="relative flex size-10 shrink-0 items-center justify-center rounded-xl transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {tile}
        {connection && !connection.online ? (
          <span
            aria-hidden="true"
            data-testid="precision-menu-offline-dot"
            className="absolute right-0.5 bottom-0.5 size-2.5 rounded-full bg-danger ring-2 ring-background"
          />
        ) : invited || uiUpdate.readyToApply ? (
          <span
            aria-hidden="true"
            data-testid="precision-nav-settings-dot"
            className="absolute top-0.5 right-0.5 size-2 rounded-full bg-brand ring-2 ring-background"
          />
        ) : null}
      </UnstyledAction>
    );

  const rowClass = cn(
    "flex w-full min-w-0 items-center text-left text-foreground transition-colors hover:bg-accent active:bg-accent focus-visible:bg-accent focus-visible:outline-none",
    touch
      ? "min-h-[46px] gap-3.5 rounded-xl px-2.5 text-[15px]"
      : "min-h-[34px] gap-2.5 rounded-lg px-2 text-[13px]",
  );
  const logoClass = touch ? "size-[26px] text-[12px]" : "size-[22px] text-[11px]";
  const iconSlot = cn("flex shrink-0 items-center justify-center", touch ? "size-[26px]" : "size-[22px]");
  const iconSize = touch ? 18 : 15;
  const check = (
    <Check size={touch ? 17 : 14} strokeWidth={2} className="shrink-0 text-muted-foreground" />
  );
  const sideButton = cn("shrink-0 text-muted-foreground", touch && "mr-1");

  const body = (
    <>
      {connection ? (
        <UnstyledAction
          onClick={pick(onOpenConnection)}
          data-testid="precision-relay-pill"
          data-online={connection.online ? "true" : "false"}
          className={cn(rowClass, "text-muted-foreground")}
        >
          <span className={iconSlot}>
            <StatusDot tone={connection.online ? "ok" : "err"} size="sm" />
          </span>
          <span className={cn("min-w-0 flex-1 truncate", touch ? "text-[13px]" : "text-[12.5px]")}>
            {connection.online
              ? isZh
                ? `${connection.machineName} 已连接`
                : `${connection.machineName} connected`
              : isZh
                ? `${connection.machineName} 未连接`
                : `${connection.machineName} not connected`}
          </span>
        </UnstyledAction>
      ) : null}

      <div className="flex w-full min-w-0 items-center">
        <UnstyledAction
          onClick={pick(() => onSelectSpace?.(ORG_OVERVIEW_SCOPE_ID))}
          data-testid="precision-org-overview-option"
          aria-pressed={!activeSpace}
          className={rowClass}
        >
          <WorkspaceSquareLogo kind="org" name={orgLabel} logo={orgLogo} className={logoClass} />
          <span className="min-w-0 flex-1 truncate">{allSpacesLabel}</span>
          {!activeSpace ? check : null}
        </UnstyledAction>
        {!activeSpace && onEditOrg ? (
          <IconButton
            variant="ghost"
            size={touch ? "icon-lg" : "icon-xs"}
            aria-label={isZh ? "修改组织名称和 Logo" : "Edit organization"}
            data-testid="precision-menu-edit-org"
            onClick={pick(onEditOrg)}
            className={sideButton}
          >
            <Pencil size={iconSize - 3} strokeWidth={1.8} />
          </IconButton>
        ) : null}
      </div>
      <div
        className={cn(
          "flex w-full flex-col",
          // On the phone the whole sheet scrolls instead
          !touch && "max-h-[290px] overflow-y-auto overscroll-contain",
        )}
      >
        {unifiedSpaces.map((sp) => {
          const selected = activeSpace?.id === sp.id;
          return (
            <div key={sp.id} className="flex w-full min-w-0 shrink-0 items-center">
              <UnstyledAction
                onClick={pick(() => onSelectSpace?.(sp.id))}
                data-testid={`precision-space-option-${sp.id}`}
                aria-pressed={selected}
                className={rowClass}
              >
                <WorkspaceSquareLogo
                  kind="space"
                  name={sp.name}
                  logo={sp.logo}
                  color={sp.color}
                  initial
                  className={logoClass}
                />
                <span className="min-w-0 flex-1 truncate">{sp.name}</span>
                {sp.role === "member" ? (
                  <Badge variant="secondary" size="sm">
                    {isZh ? "受邀" : "Shared"}
                  </Badge>
                ) : null}
                {selected ? check : <InboxCountBadge count={unreadIn(sp)} />}
              </UnstyledAction>
              {selected && onOpenSpaceMembers && sp.localSpaceId ? (
                <IconButton
                  variant="ghost"
                  size={touch ? "icon-lg" : "icon-xs"}
                  data-testid={`precision-space-members-${sp.id}`}
                  aria-label={isZh ? `管理 ${sp.name} 成员` : `Manage ${sp.name} members`}
                  title={isZh ? "成员和邀请" : "Members and invites"}
                  onClick={pick(() => onOpenSpaceMembers({ id: sp.localSpaceId!, name: sp.name }))}
                  className={sideButton}
                >
                  <Users size={iconSize - 2} strokeWidth={1.8} />
                </IconButton>
              ) : null}
              {selected && onEditSpace ? (
                <IconButton
                  variant="ghost"
                  size={touch ? "icon-lg" : "icon-xs"}
                  data-testid={`precision-space-edit-${sp.id}`}
                  aria-label={isZh ? `修改 ${sp.name} 的 Logo` : `Edit ${sp.name} logo`}
                  onClick={pick(() => onEditSpace(sp))}
                  className={sideButton}
                >
                  <Pencil size={iconSize - 3} strokeWidth={1.8} />
                </IconButton>
              ) : null}
            </div>
          );
        })}
      </div>
      {onCreateSpace ? (
        <UnstyledAction
          onClick={pick(() => setCreatingSpace(true))}
          data-testid="precision-switcher-new-space"
          className={cn(rowClass, "text-foreground-secondary")}
        >
          <span className={iconSlot}>
            <Plus size={iconSize} strokeWidth={1.8} />
          </span>
          <span>{isZh ? "新建空间" : "New space"}</span>
        </UnstyledAction>
      ) : null}

      {onOpenSettings ? (
        <>
          <Separator className={touch ? "my-2" : "my-1.5"} />
          {uiUpdate.readyToApply || uiUpdate.inProgress || uiUpdate.hasError ? (
            <UnstyledAction
              onClick={uiUpdate.trigger}
              disabled={uiUpdate.inProgress}
              title={uiUpdate.title}
              data-testid="precision-menu-ota"
              className={cn(rowClass, uiUpdate.readyToApply && "font-medium text-brand")}
            >
              <span className={iconSlot}>
                <RefreshCw
                  size={iconSize}
                  strokeWidth={1.8}
                  className={uiUpdate.inProgress ? "animate-spin" : undefined}
                />
              </span>
              <span className="min-w-0 flex-1 truncate">
                {uiUpdate.inProgress
                  ? isZh
                    ? "正在更新…"
                    : "Updating…"
                  : uiUpdate.readyToApply
                    ? isZh
                      ? "更新到新版本"
                      : "Update to the new version"
                    : isZh
                      ? "更新失败，点击重试"
                      : "Update failed, tap to retry"}
              </span>
            </UnstyledAction>
          ) : null}
          <UnstyledAction
            onClick={pick(onOpenSettings)}
            data-testid="precision-nav-settings"
            className={rowClass}
          >
            <span className={iconSlot}>
              <Settings size={iconSize} strokeWidth={1.8} />
            </span>
            <span className="min-w-0 flex-1">{isZh ? "设置" : "Settings"}</span>
            {invited ? <span aria-hidden="true" className="size-2 rounded-full bg-brand" /> : null}
          </UnstyledAction>
          <UnstyledAction
            onClick={pick(() => openFeedback("sidebar"))}
            data-testid="precision-nav-feedback"
            className={rowClass}
          >
            <span className={iconSlot}>
              <MessageSquareWarning size={iconSize} strokeWidth={1.8} />
            </span>
            <span>{isZh ? "问题反馈" : "Report a problem"}</span>
          </UnstyledAction>
        </>
      ) : null}
    </>
  );

  return (
    <>
      {touch ? (
        <>
          {trigger}
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetPopup
              side="bottom"
              showCloseButton={false}
              data-testid="precision-org-space-popover"
              aria-label={isZh ? "空间和设置" : "Spaces and settings"}
              className={cn(
                "flex max-h-[85dvh] w-full flex-col items-stretch overflow-y-auto overscroll-contain rounded-t-3xl bg-background px-3 pt-2 pb-4",
                safeArea && "pb-[max(16px,env(safe-area-inset-bottom))]",
              )}
            >
              <span aria-hidden="true" className="mx-auto mb-2 h-1 w-9 shrink-0 rounded-full bg-border" />
              {body}
            </SheetPopup>
          </Sheet>
        </>
      ) : (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger render={trigger} />
          <MenuPopoverPopup
            side={variant === "rail" ? "right" : "bottom"}
            align="start"
            sideOffset={6}
            className="w-[256px]"
            data-testid="precision-org-space-popover"
          >
            {body}
          </MenuPopoverPopup>
        </Popover>
      )}
      {onCreateSpace ? (
        <PrecisionCreateSpaceDialog
          open={creatingSpace}
          onOpenChange={setCreatingSpace}
          onCreate={onCreateSpace}
          onCreated={onSelectSpace}
        />
      ) : null}
    </>
  );
}
