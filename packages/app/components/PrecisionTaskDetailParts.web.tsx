import React from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Bell,
  BellOff,
  Calendar,
  Check,
  Copy,
  FolderInput,
  Globe,
  GlobeLock,
  Hash,
  Loader2,
  Maximize2,
  MessageSquare,
  Minimize2,
  MoreHorizontal,
  Paperclip,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import type { CloudTaskStatus } from "@offdesk/shared";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { useVisualViewport } from "@/lib/hooks";
import { isImeComposingEvent } from "@/lib/imeGuard";
import { nativePadsSafeArea, usePhoneKeyboardOpen } from "@/lib/usePhoneKeyboardOpen";
import {
  Badge,
  Button,
  type ButtonProps,
  ComposerDock,
  DateRangePicker,
  IconButton,
  Input,
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
  Popover,
  PopoverPopup,
  PopoverTrigger,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetPopup,
  UnstyledAction,
} from "@/components/odk-ui";
import { AgentPortrait } from "./AgentPortrait.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";
import type { InboxDensity } from "./PrecisionInboxParts.web";
import { TaskStatusIcon } from "./PrecisionTaskListParts.web";

/** One property of the task: it shows the value, and pressing it changes it. */
function TaskChip({ className, ...props }: ButtonProps) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className={cn("max-w-full min-w-0 shrink justify-start font-normal", className)}
      {...props}
    />
  );
}

export function TaskPortrait({
  agent,
  name,
  className,
}: {
  agent?: PrecisionAgentMember | null;
  name: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden bg-accent font-semibold text-muted-foreground",
        className,
      )}
    >
      {agent ? <AgentPortrait agent={agent} mood="static" /> : (name.trim()[0] ?? "?").toUpperCase()}
    </span>
  );
}

/** The bar over the task: approving it, its chat, the room it takes, and everything else in ⋯. */
export function TaskDetailHeader({
  taskRef,
  density,
  onBack,
  onApprove,
  onOpenChat,
  expanded,
  onToggleExpanded,
  menu,
}: {
  taskRef: string;
  density: InboxDensity;
  /** Where the task has the whole screen. */
  onBack?: () => void;
  /** While it waits for the user's review. */
  onApprove?: () => Promise<unknown>;
  onOpenChat?: () => void;
  expanded: boolean;
  /** Absent where there is room for the list and the task. */
  onToggleExpanded?: () => void;
  menu?: React.ReactNode;
}) {
  const { locale, t } = useI18n();
  const isZh = locale === "zh-CN";
  const touch = density === "touch";
  const [approving, setApproving] = React.useState(false);
  const iconSize = touch ? "icon-lg" : "icon-sm";
  const expandLabel = expanded
    ? isZh
      ? "显示任务列表"
      : "Show the task list"
    : isZh
      ? "展开任务"
      : "Expand task";
  return (
    <div
      data-tauri-drag-region
      className={cn(
        "box-border flex h-[52px] shrink-0 items-center gap-1 border-b border-border bg-surface",
        touch ? "px-2" : "px-3",
      )}
    >
      {onBack ? (
        <IconButton
          variant="ghost"
          size={iconSize}
          onClick={onBack}
          aria-label={isZh ? "返回任务列表" : "Back to tasks"}
        >
          <ArrowLeft size={20} strokeWidth={1.8} />
        </IconButton>
      ) : null}
      <span className="min-w-0 flex-1" data-tauri-drag-region />
      {onApprove ? (
        <Button
          type="button"
          variant="default"
          size="sm"
          className="mr-1"
          disabled={approving}
          data-testid="task-detail-approve"
          onClick={() => {
            setApproving(true);
            void onApprove().finally(() => setApproving(false));
          }}
        >
          {approving ? <Loader2 className="animate-spin" /> : <Check strokeWidth={2.2} />}
          <span>{isZh ? "通过" : "Approve"}</span>
        </Button>
      ) : null}
      {onOpenChat ? (
        <IconButton
          variant="ghost"
          size={iconSize}
          onClick={onOpenChat}
          data-testid={`chat-action-${taskRef}`}
          aria-label={t("tasks.openChat")}
          title={t("tasks.openChat")}
        >
          <MessageSquare size={touch ? 19 : 16} strokeWidth={1.8} />
        </IconButton>
      ) : null}
      {onToggleExpanded ? (
        <IconButton
          variant="ghost"
          size={iconSize}
          onClick={onToggleExpanded}
          data-testid="task-detail-expand"
          aria-label={expandLabel}
          title={expandLabel}
        >
          {expanded ? (
            <Minimize2 size={18} strokeWidth={1.8} />
          ) : (
            <Maximize2 size={18} strokeWidth={1.8} />
          )}
        </IconButton>
      ) : null}
      {menu ? (
        <Menu>
          <MenuTrigger
            render={
              <IconButton
                variant="ghost"
                size={iconSize}
                aria-label={isZh ? "更多操作" : "More actions"}
                title={isZh ? "更多操作" : "More actions"}
                data-testid="task-detail-more"
              />
            }
          >
            <MoreHorizontal size={touch ? 20 : 17} strokeWidth={1.8} />
          </MenuTrigger>
          <MenuPopup align="end" className="min-w-[200px]">
            {menu}
          </MenuPopup>
        </Menu>
      ) : null}
    </div>
  );
}

export interface TaskMoveTarget {
  value: string;
  label: string;
}

/** What is in ⋯: seldom needed, and never the only place a state is shown. */
export function TaskMoreMenuItems({
  isZh,
  onAttach,
  follow,
  share,
  move,
  moveToCloud,
  cancelItems,
  onDelete,
}: {
  isZh: boolean;
  onAttach?: () => void;
  follow?: { following: boolean; names: string[]; busy: boolean; onToggle: () => void };
  share?: { shared: boolean; busy: boolean; onShare: () => void };
  /** The lists it can be in, and the one it is in. */
  move?: { value: string; targets: TaskMoveTarget[]; onMove: (value: string) => void };
  /** For a task only on this computer. */
  moveToCloud?: { testId: string; targets: TaskMoveTarget[]; onMove: (value: string) => void };
  cancelItems?: React.ReactNode;
  onDelete?: () => void;
}) {
  const hasOwn = Boolean(onAttach || follow || (share && !share.shared) || move || moveToCloud);
  return (
    <>
      {onAttach ? (
        <MenuItem onClick={onAttach} data-testid="task-detail-upload-attachment">
          <Paperclip />
          <span>{isZh ? "添加附件" : "Add attachment"}</span>
        </MenuItem>
      ) : null}
      {follow ? (
        <MenuItem
          onClick={follow.onToggle}
          disabled={follow.busy}
          data-testid="task-detail-follow-toggle"
          title={
            follow.names.length > 0
              ? `${isZh ? "关注人：" : "Followers: "}${follow.names.join(isZh ? "、" : ", ")}`
              : undefined
          }
        >
          {follow.following ? <BellOff /> : <Bell />}
          <span>
            {follow.following ? (isZh ? "取消关注" : "Unfollow") : isZh ? "关注" : "Follow"}
          </span>
          {follow.names.length > 0 ? (
            <span className="ml-auto max-w-[110px] truncate pl-3 text-xs text-muted-foreground">
              {follow.names.join(isZh ? "、" : ", ")}
            </span>
          ) : null}
        </MenuItem>
      ) : null}
      {share && !share.shared ? (
        <MenuItem
          onClick={share.onShare}
          disabled={share.busy}
          data-testid="task-detail-public-share-toggle"
        >
          <Globe />
          <span>{isZh ? "公开分享并复制链接" : "Share publicly and copy link"}</span>
        </MenuItem>
      ) : null}
      {move ? (
        <MenuSub>
          <MenuSubTrigger data-testid="task-detail-move-list">
            <FolderInput />
            <span>{isZh ? "移到其他列表" : "Move to list"}</span>
          </MenuSubTrigger>
          <MenuSubPopup>
            <MenuRadioGroup
              value={move.value}
              onValueChange={(value) => {
                if (value !== move.value) move.onMove(String(value));
              }}
            >
              {move.targets.map((target) => (
                <MenuRadioItem key={target.value} value={target.value} closeOnClick>
                  {target.label}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuSubPopup>
        </MenuSub>
      ) : null}
      {moveToCloud?.targets.length === 1 ? (
        <MenuItem
          data-testid={moveToCloud.testId}
          onClick={() => moveToCloud.onMove(moveToCloud.targets[0].value)}
        >
          <ArrowUpRight />
          <span>
            {isZh
              ? `转到云端 ${moveToCloud.targets[0].label}`
              : `Move to Cloud ${moveToCloud.targets[0].label}`}
          </span>
        </MenuItem>
      ) : moveToCloud ? (
        <MenuSub>
          <MenuSubTrigger data-testid={moveToCloud.testId}>
            <ArrowUpRight />
            <span>{isZh ? "转到云端列表" : "Move to a Cloud list"}</span>
          </MenuSubTrigger>
          <MenuSubPopup>
            {moveToCloud.targets.map((target) => (
              <MenuItem key={target.value} onClick={() => moveToCloud.onMove(target.value)}>
                {target.label}
              </MenuItem>
            ))}
          </MenuSubPopup>
        </MenuSub>
      ) : null}
      {cancelItems ? (
        <>
          {hasOwn ? <MenuSeparator /> : null}
          {cancelItems}
        </>
      ) : null}
      {onDelete ? (
        <MenuItem variant="destructive" onClick={onDelete} data-testid="task-detail-delete">
          <Trash2 />
          <span>{isZh ? "删除任务" : "Delete task"}</span>
        </MenuItem>
      ) : null}
    </>
  );
}

export function TaskStatusChip({
  status,
  label,
  children,
}: {
  status: CloudTaskStatus;
  label: string;
  /** The statuses to pick from; none when the task can't be changed. */
  children?: React.ReactNode;
}) {
  const content = (
    <>
      <TaskStatusIcon status={status} size={15} />
      <span className="truncate">{label}</span>
    </>
  );
  if (!children) return <TaskChip disabled>{content}</TaskChip>;
  return (
    <Menu>
      <MenuTrigger render={<TaskChip data-testid="task-detail-status-menu" />}>{content}</MenuTrigger>
      <MenuPopup align="start" className="min-w-[180px]">
        {children}
      </MenuPopup>
    </Menu>
  );
}

export function TaskDatesChip({
  start,
  end,
  label,
  overdue,
  repeatLabel,
  repeatValue,
  repeatItems,
  onChange,
  onRepeatChange,
  disabled,
  isZh,
}: {
  start: string | null;
  end: string | null;
  /** The due date in words; none when there is no date. */
  label: string | null;
  overdue: boolean;
  /** How it repeats, when it does. */
  repeatLabel: string | null;
  repeatValue: string;
  repeatItems: Record<string, string>;
  onChange: (range: { start: string | null; end: string | null }) => void;
  onRepeatChange: (value: string) => void;
  disabled: boolean;
  isZh: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const endRef = React.useRef<HTMLDivElement>(null);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <TaskChip
            disabled={disabled}
            data-testid="task-detail-dates-chip"
            aria-label={`${isZh ? "日期" : "Dates"}${label ? `: ${label}` : ""}`}
          />
        }
      >
        <Calendar className={cn(overdue && "text-danger")} />
        <span
          className={cn(
            "truncate tabular-nums",
            overdue && "text-danger",
            !label && "text-muted-foreground",
          )}
        >
          {label ?? (isZh ? "日期" : "Date")}
        </span>
        {repeatLabel ? (
          <span className="truncate text-muted-foreground">· {repeatLabel}</span>
        ) : null}
      </PopoverTrigger>
      <PopoverPopup
        align="start"
        aria-label={isZh ? "日期" : "Dates"}
        initialFocus={() =>
          endRef.current?.querySelector<HTMLElement>('[data-testid="task-detail-dates-end"]') ?? true
        }
      >
        <div ref={endRef} className="w-[280px] pointer-fine:w-[260px]">
          <DateRangePicker
            inline
            size="sm"
            data-testid="task-detail-dates"
            startLabel={isZh ? "开始" : "Start"}
            endLabel={isZh ? "截止" : "Due"}
            placeholder={isZh ? "未设置" : "Not set"}
            value={{ start, end }}
            onValueChange={onChange}
            onDone={() => setOpen(false)}
          />
          <div className="mt-3 flex items-center justify-between gap-3 border-t border-border pt-3">
            <span className="shrink-0 text-sm text-muted-foreground">{isZh ? "重复" : "Repeat"}</span>
            <Select
              items={repeatItems}
              value={repeatValue}
              onValueChange={(value) => onRepeatChange(value ?? "none")}
            >
              <SelectTrigger size="sm" className="w-[168px] min-w-0" data-testid="task-detail-repeat">
                <SelectValue>{repeatItems[repeatValue]}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {Object.entries(repeatItems).map(([value, text]) => (
                  <SelectItem key={value} value={value}>
                    {text}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/** Who does it: the person it is assigned to, and the agent it was handed to. */
export function TaskPersonChip({
  members,
  assigneeId,
  assigneeName,
  onAssign,
  agents,
  agent,
  agentName,
  assigningAgentId,
  onHandToAgent,
  isZh,
}: {
  members: readonly { userId: string; name: string }[];
  assigneeId: string | null;
  assigneeName: string | null;
  onAssign?: (userId: string | null) => void;
  agents: readonly PrecisionAgentMember[];
  agent: PrecisionAgentMember | null;
  /** The agent on it when it isn't one of `agents`, e.g. on another computer. */
  agentName: string | null;
  assigningAgentId: string | null;
  onHandToAgent?: (agent: PrecisionAgentMember) => void;
  isZh: boolean;
}) {
  const shownAgent = agent?.name ?? agentName;
  const canAssign = Boolean(onAssign) && members.length > 0;
  const canHand = Boolean(onHandToAgent) && agents.length > 0;
  if (!canAssign && !canHand && !shownAgent && !assigneeName) return null;
  const names = [shownAgent, assigneeName].filter(Boolean) as string[];
  const content = (
    <>
      {assigningAgentId ? (
        <Loader2 className="animate-spin" />
      ) : shownAgent || assigneeName ? (
        <TaskPortrait
          agent={shownAgent ? agent : null}
          name={shownAgent ?? assigneeName ?? ""}
          className={cn("size-[18px] text-[10px]", shownAgent ? "rounded-[5px]" : "rounded-full")}
        />
      ) : (
        <UserRound />
      )}
      <span className={cn("truncate", names.length === 0 && "text-muted-foreground")}>
        {names.length > 0 ? names.join(" · ") : isZh ? "未指派" : "Unassigned"}
      </span>
    </>
  );
  if (!canAssign && !canHand) return <TaskChip disabled>{content}</TaskChip>;
  return (
    <Menu>
      <MenuTrigger
        render={
          <TaskChip
            disabled={assigningAgentId !== null}
            aria-busy={assigningAgentId !== null}
            data-testid="task-detail-person"
          />
        }
      >
        {content}
      </MenuTrigger>
      <MenuPopup align="start" className="min-w-[200px]">
        {canHand ? (
          <MenuGroup>
            <MenuGroupLabel>{isZh ? "交给智能体" : "Hand to an agent"}</MenuGroupLabel>
            {agents.map((item) => (
              <MenuCheckboxItem
                key={item.id}
                checked={agent?.id === item.id}
                closeOnClick
                onClick={() => onHandToAgent?.(item)}
                data-testid={`task-assign-agent-${item.id}`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <TaskPortrait agent={item} name={item.name} className="size-5 rounded-md" />
                  <span className="min-w-0 truncate">{item.name}</span>
                  {item.status === "offline" ? (
                    <span className="ml-auto shrink-0 pl-2 text-xs text-muted-foreground">
                      {isZh ? "离线" : "Offline"}
                    </span>
                  ) : null}
                </span>
              </MenuCheckboxItem>
            ))}
          </MenuGroup>
        ) : null}
        {canAssign ? (
          <>
            {canHand ? <MenuSeparator /> : null}
            <MenuGroup>
              <MenuGroupLabel>{isZh ? "负责人" : "Assignee"}</MenuGroupLabel>
              {members.map((member) => (
                <MenuCheckboxItem
                  key={member.userId}
                  checked={assigneeId === member.userId}
                  closeOnClick
                  // Pressing the one it has takes it off
                  onClick={() => onAssign?.(assigneeId === member.userId ? null : member.userId)}
                  data-testid={`task-assign-member-${member.userId}`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <TaskPortrait name={member.name} className="size-5 rounded-full text-[10px]" />
                    <span className="min-w-0 truncate">{member.name}</span>
                  </span>
                </MenuCheckboxItem>
              ))}
            </MenuGroup>
          </>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}

export function TaskTagsChip({
  tags,
  onAdd,
  onRemove,
  isZh,
}: {
  tags: readonly string[];
  onAdd: (tag: string) => void;
  onRemove: (tag: string) => void;
  isZh: boolean;
}) {
  const [draft, setDraft] = React.useState("");
  const add = () => {
    const tag = draft.trim().replace(/^#+/, "");
    if (tag) onAdd(tag);
    setDraft("");
  };
  const label = isZh ? "标签" : "Tags";
  return (
    <Popover
      onOpenChange={(open) => {
        if (!open) add();
      }}
    >
      <PopoverTrigger
        render={
          <TaskChip
            aria-label={`${label}${tags.length > 0 ? `: ${tags.join(", ")}` : ""}`}
            title={label}
            data-testid="task-detail-tags"
          />
        }
      >
        <Hash className="text-muted-foreground" />
        <span className={cn("max-w-[200px] truncate", tags.length === 0 && "text-muted-foreground")}>
          {tags.length > 0 ? tags.join(isZh ? "、" : ", ") : label}
        </span>
      </PopoverTrigger>
      <PopoverPopup align="start" aria-label={label}>
        <div className="flex w-56 flex-col gap-2.5">
          {tags.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {tags.map((tag) => (
                <Badge key={tag} variant="secondary" className="gap-1">
                  <span>{tag}</span>
                  <UnstyledAction
                    onClick={() => onRemove(tag)}
                    aria-label={isZh ? `去掉标签 ${tag}` : `Remove ${tag}`}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <X size={12} />
                  </UnstyledAction>
                </Badge>
              ))}
            </div>
          ) : null}
          <Input
            size="sm"
            value={draft}
            data-testid="task-detail-tag-input"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (isImeComposingEvent(e) || e.key !== "Enter") return;
              e.preventDefault();
              add();
            }}
            placeholder={isZh ? "输入标签，回车添加" : "Type a tag, press Enter"}
          />
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/** Shown while anyone with the link can read the task. */
export function TaskSharedChip({
  busy,
  onCopy,
  onStop,
  isZh,
}: {
  busy: boolean;
  onCopy: () => void;
  onStop: () => void;
  isZh: boolean;
}) {
  return (
    <Menu>
      <MenuTrigger render={<TaskChip data-testid="task-detail-shared" />}>
        <Globe className="text-brand" />
        <span className="truncate">{isZh ? "已公开" : "Public"}</span>
      </MenuTrigger>
      <MenuPopup align="start">
        <MenuItem onClick={onCopy}>
          <Copy />
          <span>{isZh ? "复制公开链接" : "Copy public link"}</span>
        </MenuItem>
        <MenuItem onClick={onStop} disabled={busy} data-testid="task-detail-public-share-toggle">
          <GlobeLock />
          <span>{isZh ? "停止公开" : "Stop sharing"}</span>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

/**
 * The task over the whole phone screen, like a chat. It follows the visible part of the
 * screen, so the comment box sits right on the keyboard and the bar stays at the top.
 */
export function PhoneTaskPage({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}) {
  const viewport = useVisualViewport();
  const padded = nativePadsSafeArea();
  // What it showed stays while it slides away
  const shown = React.useRef(children);
  if (open) shown.current = children;
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <SheetPopup
        side="right"
        showCloseButton={false}
        initialFocus={false}
        aria-label={title}
        style={
          !padded && viewport && viewport.height > 0
            ? { top: viewport.offsetTop, height: viewport.height }
            : undefined
        }
        className={cn(
          "w-screen max-w-none border-0 bg-surface",
          !padded && "pt-[env(safe-area-inset-top)]",
        )}
      >
        {shown.current}
      </SheetPopup>
    </Sheet>
  );
}

/** The comment box under the task: at the edge of the screen, or right on the keyboard. */
export function TaskCommentDock({ children }: { children: React.ReactNode }) {
  const padded = nativePadsSafeArea();
  const keyboardOpen = usePhoneKeyboardOpen(!padded);
  return (
    <ComposerDock
      className={cn(
        "px-3 pb-2.5 sm:px-3",
        !padded && !keyboardOpen && "pb-[max(10px,env(safe-area-inset-bottom))] sm:pb-[max(14px,env(safe-area-inset-bottom))]",
      )}
    >
      <div className="mx-auto w-full max-w-[728px]">{children}</div>
    </ComposerDock>
  );
}

/** A heading inside the task, with what can be done to that part at the right end. */
export function TaskSection({
  title,
  action,
  children,
  ...props
}: { title?: string; action?: React.ReactNode } & React.ComponentProps<"section">) {
  return (
    <section className="flex min-w-0 flex-col gap-2.5" {...props}>
      {title || action ? (
        <div className="flex min-h-6 items-center justify-between gap-2">
          <h4 className="m-0 text-sm font-semibold text-muted-foreground">{title}</h4>
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}
