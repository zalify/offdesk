import React, { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Pencil, Trash2, Users, WifiOff } from "lucide-react";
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
  Input,
  NoticeBanner,
  SegmentedControl,
  SegmentedControlItem,
  Sheet,
  SheetPopup,
  UnstyledAction,
} from "@/components/odk-ui";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { isImeComposingEvent } from "@/lib/imeGuard";
import type { ImInboxSection } from "@/lib/imInboxFolders";
import { formatInboxTime, type ImInboxRow } from "@/lib/imInboxModel";
import type { ImInboxFoldersApi } from "@/lib/useImInboxFolders";
import { useLongPress } from "@/lib/useLongPress";
import { AgentPortrait } from "./AgentPortrait.web";
import { ConversationAgentLogo, resolveConversationAgent } from "./PrecisionAgentIcon.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

/** `touch`: phone and foldable. `dense`: the desktop column. */
export type InboxDensity = "touch" | "dense";

/** The red number: unread messages, or how many conversations have some. */
export function InboxCountBadge({
  count,
  className,
  ...props
}: { count: number } & React.HTMLAttributes<HTMLSpanElement>) {
  if (count <= 0) return null;
  return (
    <span
      className={cn(
        "inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-danger px-1 text-[11px] font-semibold leading-none tabular-nums text-white",
        className,
      )}
      {...props}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

/** A rounded-square portrait; a blue ring around it while the agent works. */
export function InboxAvatar({
  density,
  working,
  children,
  muted = false,
}: {
  density: InboxDensity;
  working?: boolean;
  /** Grey background, for icons in place of a portrait. */
  muted?: boolean;
  children: React.ReactNode;
}) {
  return (
    <span
      data-working={working ? "" : undefined}
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden",
        density === "touch" ? "size-11 rounded-xl" : "size-9 rounded-[10px]",
        muted && "bg-muted text-muted-foreground",
        working && "outline-2 outline-offset-2 outline-info/70",
      )}
    >
      {children}
    </span>
  );
}

function InboxRowAvatar({ row, density }: { row: ImInboxRow; density: InboxDensity }) {
  const working = row.statusTone === "working" || row.statusTone === "waking";
  if (row.kind === "group") {
    return (
      <InboxAvatar density={density} muted>
        <Users size={density === "touch" ? 19 : 16} strokeWidth={1.8} />
      </InboxAvatar>
    );
  }
  if (row.agent) {
    return (
      <InboxAvatar density={density} working={working}>
        <AgentPortrait
          agent={row.agent}
          mood={row.needsApproval ? "approval" : working ? "thinking" : "idle"}
        />
      </InboxAvatar>
    );
  }
  return (
    <InboxAvatar density={density} working={working} muted>
      <ConversationAgentLogo
        agent={resolveConversationAgent({
          agentKind: row.thread?.agentKind,
          title: row.thread?.title,
        })}
        size={density === "touch" ? 20 : 17}
      />
    </InboxAvatar>
  );
}

/** Two lines beside the portrait: title and time, then what was said or is being done. */
export function InboxRowContent({
  row,
  density,
  nowMs,
  testIdPrefix,
  timeClassName,
}: {
  row: ImInboxRow;
  density: InboxDensity;
  nowMs: number;
  testIdPrefix: "mobile-im" | "desktop-im";
  /** Desktop hides the time under the row's hover buttons. */
  timeClassName?: string;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const touch = density === "touch";
  const time = formatInboxTime(row.lastActivityMs, nowMs, isZh);
  const unread = row.unread || row.unreadCount > 0 ? Math.max(1, row.unreadCount) : 0;
  return (
    <>
      <InboxRowAvatar row={row} density={density} />
      <span className={cn("flex min-w-0 flex-1 flex-col", touch ? "gap-1" : "gap-[3px]")}>
        <span className="flex min-w-0 items-center gap-2">
          <span
            className={cn(
              "min-w-0 flex-1 truncate font-medium leading-tight text-foreground",
              touch ? "text-[15px]" : "text-[13.5px]",
            )}
          >
            {row.title}
          </span>
          {time ? (
            <span
              className={cn(
                "shrink-0 leading-tight tabular-nums text-muted-foreground",
                touch ? "text-xs" : "text-[11.5px]",
                timeClassName,
              )}
            >
              {time}
            </span>
          ) : null}
        </span>
        <span className="flex min-h-[18px] min-w-0 items-center gap-2">
          <span
            data-testid={`${testIdPrefix}-preview-${row.id}`}
            className={cn(
              "min-w-0 flex-1 truncate leading-tight",
              touch ? "text-[13px]" : "text-xs",
              row.needsApproval
                ? "text-amber-700 dark:text-amber-400"
                : row.statusTone === "error"
                  ? "text-danger"
                  : row.previewIsLive
                    ? "text-info-foreground"
                    : "text-muted-foreground",
            )}
          >
            {row.preview || row.statusLabel}
          </span>
          <InboxCountBadge
            count={unread}
            data-testid={`${testIdPrefix}-unread-${row.id}`}
            aria-label={isZh ? `${unread} 条未读` : `${unread} unread`}
          />
        </span>
      </span>
    </>
  );
}

export function inboxRowClassName(density: InboxDensity, active: boolean): string {
  return cn(
    "group/imrow relative flex shrink-0 items-center rounded-xl transition-colors",
    density === "touch" ? "mx-2" : "mx-1.5 rounded-[10px]",
    active ? "bg-brand/10" : "hover:bg-accent active:bg-accent",
  );
}

/** The tappable part of a row: portrait and two lines, at the same height on every row. */
export function inboxRowActionClassName(density: InboxDensity): string {
  return cn(
    "flex min-w-0 flex-1 items-center rounded-[inherit] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
    density === "touch" ? "gap-3 px-2.5 py-[9px]" : "gap-2.5 px-2 py-2",
  );
}

/**
 * The line above a section. 等你拍板 / 置顶 / 最近 are plain labels; the user's own groups
 * have a name that folds them, and a long press (right click) on it renames or deletes.
 */
export function InboxSectionHeading({
  section,
  density,
  collapsed,
  onToggle,
  onOpenActions,
  testIdPrefix,
}: {
  section: Pick<ImInboxSection, "id" | "title" | "kind" | "folderId" | "unreadCount"> & {
    rows: readonly unknown[];
  };
  density: InboxDensity;
  collapsed: boolean;
  onToggle: (sectionId: string) => void;
  onOpenActions?: (at: { x: number; y: number }) => void;
  testIdPrefix: "mobile-im" | "desktop-im";
}) {
  const touch = density === "touch";
  const pressedAt = React.useRef({ x: 0, y: 0 });
  const bindPress = useLongPress<string>(() => onOpenActions?.(pressedAt.current));
  if (section.kind !== "custom") {
    return (
      <h3
        className={cn(
          "shrink-0 font-normal text-muted-foreground",
          touch ? "px-[18px] pt-3 pb-1 text-xs" : "px-3.5 pt-2.5 pb-1 text-[11.5px]",
        )}
      >
        {section.title}
      </h3>
    );
  }
  const Chevron = collapsed ? ChevronRight : ChevronDown;
  const press = bindPress(section.id, () => onToggle(section.id));
  return (
    <UnstyledAction
      data-testid={`${testIdPrefix}-section-toggle-${section.id}`}
      aria-expanded={!collapsed}
      {...press}
      onPointerDown={(e) => {
        pressedAt.current = { x: e.clientX, y: e.clientY };
        press.onPointerDown(e);
      }}
      onContextMenu={(e) => {
        pressedAt.current = { x: e.clientX, y: e.clientY };
        press.onContextMenu(e);
      }}
      className={cn(
        "flex shrink-0 select-none items-center text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        touch
          ? "mx-2 mt-1.5 min-h-11 gap-2 rounded-xl px-2.5 [-webkit-touch-callout:none]"
          : "mx-1.5 mt-1.5 min-h-8 gap-1.5 rounded-[10px] px-2",
      )}
    >
      <Chevron
        size={touch ? 15 : 13}
        strokeWidth={2}
        className="shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
      <span
        className={cn(
          "min-w-0 truncate font-semibold text-foreground",
          touch ? "text-sm" : "text-[12.5px]",
        )}
      >
        {section.title}
      </span>
      <span
        className={cn(
          "min-w-0 flex-1 tabular-nums text-muted-foreground",
          touch ? "text-xs" : "text-[11.5px]",
        )}
      >
        {section.rows.length}
      </span>
      {collapsed ? (
        <InboxCountBadge
          count={section.unreadCount}
          data-testid={`${testIdPrefix}-section-unread-${section.id}`}
        />
      ) : null}
    </UnstyledAction>
  );
}

/** 消息 | 智能体, the same on every device. */
export function InboxSegments({
  value,
  onChange,
}: {
  value: "chat" | "bots";
  onChange: (next: "chat" | "bots") => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  return (
    <SegmentedControl aria-label={isZh ? "消息和智能体" : "Messages and agents"}>
      <SegmentedControlItem
        aria-pressed={value === "chat"}
        data-testid="precision-seg-chat"
        onClick={() => onChange("chat")}
      >
        {isZh ? "消息" : "Messages"}
      </SegmentedControlItem>
      <SegmentedControlItem
        aria-pressed={value === "bots"}
        data-testid="precision-seg-bots"
        onClick={() => onChange("bots")}
      >
        {isZh ? "智能体" : "Agents"}
      </SegmentedControlItem>
    </SegmentedControl>
  );
}

const OFFLINE_NOTICE_DELAY_MS = 4000;

/** At the top of the list while the computer is away; not for the moment it takes to connect. */
export function InboxOfflineNotice({
  connection,
  onOpenConnection,
  className,
}: {
  connection?: { machineName: string; online: boolean } | null;
  onOpenConnection?: () => void;
  className?: string;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const offline = connection ? !connection.online : false;
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!offline) {
      setShown(false);
      return;
    }
    const timer = window.setTimeout(() => setShown(true), OFFLINE_NOTICE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [offline]);
  if (!shown || !connection) return null;
  return (
    <NoticeBanner
      className={cn("shrink-0", className)}
      tone="danger"
      data-testid="precision-inbox-offline-banner"
      icon={<WifiOff size={15} strokeWidth={1.8} />}
      title={isZh ? `${connection.machineName} 未连接` : `${connection.machineName} not connected`}
      description={
        isZh ? "下面是断开前的内容，连上后会继续更新" : "This is from before it disconnected"
      }
      actions={
        onOpenConnection ? (
          <Button variant="outline" size="xs" onClick={onOpenConnection}>
            {isZh ? "查看连接" : "Connection"}
          </Button>
        ) : null
      }
    />
  );
}

type FolderDialog =
  | { type: "create"; rowId: string | null }
  | { type: "rename"; folderId: string }
  | { type: "delete"; folderId: string; name: string }
  | null;

type FolderMenu = { folderId: string; name: string; x: number; y: number } | null;

/**
 * Making, renaming and deleting the user's groups: the menu on a group's name and the
 * dialogs behind it. `ui` goes next to the list.
 */
export function useInboxFolderUi(folders: ImInboxFoldersApi, density: InboxDensity) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [dialog, setDialog] = useState<FolderDialog>(null);
  const [name, setName] = useState("");
  const [menu, setMenu] = useState<FolderMenu>(null);
  // The sheet and the dialogs keep their text while they slide away
  const [lastMenuName, setLastMenuName] = useState("");
  const prefix = density === "touch" ? "mobile-im" : "desktop-im";

  useEffect(() => {
    if (!menu || density === "touch") return;
    const close = () => setMenu(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [density, menu]);

  const openCreate = (rowId: string | null) => {
    setName("");
    setDialog({ type: "create", rowId });
  };
  const openMenu = (folderId: string, folderName: string, at: { x: number; y: number }) => {
    setLastMenuName(folderName);
    setMenu({ folderId, name: folderName, ...at });
  };
  const rename = () => {
    if (!menu) return;
    setName(menu.name);
    setDialog({ type: "rename", folderId: menu.folderId });
    setMenu(null);
  };
  const askDelete = () => {
    if (!menu) return;
    setDialog({ type: "delete", folderId: menu.folderId, name: menu.name });
    setMenu(null);
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!dialog || dialog.type === "delete" || !trimmed) return;
    if (dialog.type === "create") folders.createFolder(trimmed, dialog.rowId);
    else folders.renameFolder(dialog.folderId, trimmed);
    setDialog(null);
  };

  const renameLabel = isZh ? "重命名分组" : "Rename group";
  const deleteLabel = isZh ? "删除分组" : "Delete group";
  const naming = dialog !== null && dialog.type !== "delete";

  const ui = (
    <>
      {density === "touch" ? (
        <Sheet open={menu !== null} onOpenChange={(open) => !open && setMenu(null)}>
          <SheetPopup
            side="bottom"
            showCloseButton={false}
            data-testid={`${prefix}-folder-actions`}
            aria-label={lastMenuName}
            className="flex w-full flex-col items-stretch rounded-t-3xl bg-background px-3 pt-2 pb-[max(16px,env(safe-area-inset-bottom))]"
          >
            <span aria-hidden="true" className="mx-auto mb-2 h-1 w-9 shrink-0 rounded-full bg-border" />
            <p className="truncate px-2.5 pt-1 pb-2 text-base font-semibold text-foreground">
              {lastMenuName}
            </p>
            <UnstyledAction
              data-testid={`${prefix}-folder-rename`}
              onClick={rename}
              className="flex min-h-[46px] items-center gap-3.5 rounded-xl px-2.5 text-left text-[15px] text-foreground active:bg-accent"
            >
              <Pencil size={18} strokeWidth={1.8} />
              {renameLabel}
            </UnstyledAction>
            <UnstyledAction
              data-testid={`${prefix}-folder-delete`}
              onClick={askDelete}
              className="flex min-h-[46px] items-center gap-3.5 rounded-xl px-2.5 text-left text-[15px] text-danger active:bg-danger/8"
            >
              <Trash2 size={18} strokeWidth={1.8} />
              {deleteLabel}
            </UnstyledAction>
          </SheetPopup>
        </Sheet>
      ) : menu ? (
        <FloatingMenuSurface
          data-testid={`${prefix}-folder-actions`}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          className="fixed z-[1000] min-w-[160px]"
          style={{ left: menu.x, top: Math.min(menu.y, window.innerHeight - 90) }}
        >
          <FloatingMenuItem data-testid={`${prefix}-folder-rename`} onClick={rename}>
            <Pencil strokeWidth={1.75} />
            <span>{renameLabel}</span>
          </FloatingMenuItem>
          <FloatingMenuItem
            variant="destructive"
            data-testid={`${prefix}-folder-delete`}
            onClick={askDelete}
          >
            <Trash2 strokeWidth={1.75} />
            <span>{deleteLabel}</span>
          </FloatingMenuItem>
        </FloatingMenuSurface>
      ) : null}

      <Dialog
        open={naming}
        onOpenChange={(open) => !open && setDialog(null)}
        maxWidth="sm"
        data-testid={`${prefix}-folder-dialog`}
      >
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>
              {dialog?.type === "rename" ? renameLabel : isZh ? "新建分组" : "New group"}
            </DialogTitle>
          </DialogHeader>
          <DialogBody>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && isImeComposingEvent(e)) e.preventDefault();
              }}
              placeholder={isZh ? "例如：本周发版" : "e.g. This week"}
              aria-label={isZh ? "分组名称" : "Group name"}
              autoFocus
              data-testid={`${prefix}-folder-name-input`}
            />
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setDialog(null)}>
              {isZh ? "取消" : "Cancel"}
            </Button>
            <Button
              type="submit"
              variant="default"
              size="sm"
              disabled={!name.trim()}
              data-testid={`${prefix}-folder-dialog-submit`}
            >
              {dialog?.type === "rename" ? (isZh ? "保存" : "Save") : isZh ? "创建" : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>

      <Dialog
        open={dialog?.type === "delete"}
        onOpenChange={(open) => !open && setDialog(null)}
        maxWidth="sm"
        data-testid={`${prefix}-folder-delete-dialog`}
      >
        <DialogHeader>
          <DialogTitle>{deleteLabel}</DialogTitle>
          <DialogDescription>
            {isZh
              ? `删除「${lastMenuName}」？里面的对话会回到「最近」，不会被删除。`
              : `Delete "${lastMenuName}"? Its chats go back to Recent and are not deleted.`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" size="sm" onClick={() => setDialog(null)}>
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            data-testid={`${prefix}-folder-delete-confirm`}
            onClick={() => {
              if (dialog?.type === "delete") folders.deleteFolder(dialog.folderId);
              setDialog(null);
            }}
          >
            {isZh ? "删除" : "Delete"}
          </Button>
        </DialogFooter>
      </Dialog>
    </>
  );

  return { openCreate, openMenu, ui };
}

/** How many of an agent's conversations are being worked on right now. */
export function AgentWorkLabel({
  agent,
  workingCount,
  density,
}: {
  agent: PrecisionAgentMember;
  workingCount: number;
  density: InboxDensity;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const waiting = agent.status === "waiting" || (agent.waitingCount ?? 0) > 0;
  return (
    <span
      className={cn(
        "shrink-0",
        density === "touch" ? "text-[13.5px]" : "text-xs",
        waiting
          ? "text-amber-700 dark:text-amber-400"
          : workingCount > 0
            ? "text-info-foreground"
            : "text-muted-foreground",
      )}
    >
      {waiting
        ? isZh
          ? "等你拍板"
          : "Needs you"
        : workingCount > 0
          ? isZh
            ? `${workingCount} 件在做`
            : `${workingCount} in progress`
          : isZh
            ? "空闲"
            : "Idle"}
    </span>
  );
}
