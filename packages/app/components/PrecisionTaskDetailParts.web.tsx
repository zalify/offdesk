import React from "react";
import {
  ArrowLeft,
  Bell,
  BellOff,
  Copy,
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
  X,
} from "lucide-react";
import type { CloudTaskStatus } from "@offdesk/shared";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { isImeComposingEvent } from "@/lib/imeGuard";
import { nativePadsSafeArea, usePhoneKeyboardOpen } from "@/lib/usePhoneKeyboardOpen";
import {
  Badge,
  Button,
  type ButtonProps,
  ComposerAsk,
  ComposerDock,
  ComposerSeat,
  DetailBar,
  DetailBarAction,
  DetailBarMenu,
  DetailProperty,
  DetailTitle,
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
  MenuTrigger,
  NoticeBannerAction,
  Popover,
  PopoverPopup,
  PopoverTrigger,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  UnstyledAction,
} from "@/components/odk-ui";
import { AgentFigure } from "./AgentFigure.web";
import { AgentPortrait, type AgentPortraitAgent } from "./AgentPortrait.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";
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

/** The bar over the task: its number, its chat, and everything else in ⋯. */
export function TaskDetailHeader({
  taskRef,
  onOpenChat,
  menu,
}: {
  taskRef: string;
  onOpenChat?: () => void;
  menu?: React.ReactNode;
}) {
  const { t } = useI18n();
  return (
    <DetailBar
      actions={
        onOpenChat ? (
          <DetailBarAction
            label={t("tasks.openChat")}
            data-testid={`chat-action-${taskRef}`}
            onClick={onOpenChat}
          >
            <MessageSquare />
          </DetailBarAction>
        ) : null
      }
      menu={menu ? <DetailBarMenu testId="task-detail-more">{menu}</DetailBarMenu> : undefined}
    >
      <DetailTitle testId="task-detail-ref" value={taskRef} />
    </DetailBar>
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
  cancelItems,
  onDelete,
}: {
  isZh: boolean;
  onAttach?: () => void;
  follow?: { following: boolean; names: string[]; busy: boolean; onToggle: () => void };
  share?: { shared: boolean; busy: boolean; onShare: () => void };
  cancelItems?: React.ReactNode;
  onDelete?: () => void;
}) {
  const hasOwn = Boolean(onAttach || follow || (share && !share.shared));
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

export function TaskStatusProperty({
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
  const name = useI18n().locale === "zh-CN" ? "状态" : "Status";
  if (!children) {
    return (
      <DetailProperty label={name} disabled>
        {content}
      </DetailProperty>
    );
  }
  return (
    <Menu>
      <MenuTrigger render={<DetailProperty label={name} data-testid="task-detail-status-menu" />}>
        {content}
      </MenuTrigger>
      <MenuPopup align="start" className="min-w-[180px]">
        {children}
      </MenuPopup>
    </Menu>
  );
}

export function TaskDatesProperty({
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
          <DetailProperty
            label={end || !start ? (isZh ? "截止" : "Due") : isZh ? "日期" : "Dates"}
            disabled={disabled}
            data-testid="task-detail-dates-chip"
          />
        }
      >
        <span
          className={cn(
            "truncate tabular-nums",
            overdue && "text-danger",
            !label && "font-normal text-muted-foreground",
          )}
        >
          {label ?? (isZh ? "没定" : "Not set")}
        </span>
        {repeatLabel ? (
          <span className="truncate font-normal text-muted-foreground">· {repeatLabel}</span>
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
export function TaskPersonProperty({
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
  const label = isZh ? "交给" : "With";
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
      ) : null}
      <span
        title={names.join(" · ") || undefined}
        className={cn("truncate", names.length === 0 && "font-normal text-muted-foreground")}
      >
        {names.length > 0 ? names.join(" · ") : isZh ? "未指派" : "Unassigned"}
      </span>
    </>
  );
  if (!canAssign && !canHand) {
    return (
      <DetailProperty label={label} disabled>
        {content}
      </DetailProperty>
    );
  }
  return (
    <Menu>
      <MenuTrigger
        render={
          <DetailProperty
            label={label}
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

/** The list it is in; pressing it moves the task to another, or to Cloud. */
export function TaskListProperty({
  name,
  move,
  moveToCloud,
  isZh,
}: {
  name: string;
  /** The lists it can be in, and the one it is in. */
  move?: { value: string; targets: TaskMoveTarget[]; onMove: (value: string) => void };
  /** For a task only on this computer. */
  moveToCloud?: { testId: string; targets: TaskMoveTarget[]; onMove: (value: string) => void };
  isZh: boolean;
}) {
  const label = isZh ? "列表" : "List";
  const content = (
    <span title={name} className="truncate">
      {name}
    </span>
  );
  if (!move && !moveToCloud) {
    return (
      <DetailProperty label={label} disabled>
        {content}
      </DetailProperty>
    );
  }
  return (
    <Menu>
      <MenuTrigger
        render={
          <DetailProperty
            label={label}
            data-testid={move ? "task-detail-move-list" : moveToCloud?.testId}
          />
        }
      >
        {content}
      </MenuTrigger>
      <MenuPopup align="start" className="min-w-[180px]">
        {move ? (
          <MenuGroup>
            <MenuGroupLabel>{isZh ? "移到列表" : "Move to list"}</MenuGroupLabel>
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
          </MenuGroup>
        ) : (
          <MenuGroup>
            <MenuGroupLabel>{isZh ? "转到云端列表" : "Move to a Cloud list"}</MenuGroupLabel>
            {moveToCloud?.targets.map((target) => (
              <MenuItem key={target.value} onClick={() => moveToCloud.onMove(target.value)}>
                {target.label}
              </MenuItem>
            ))}
          </MenuGroup>
        )}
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

/** Who did the task, in the comment box while it waits for the person's review. */
export function TaskReviewSeat({ agent }: { agent: AgentPortraitAgent }) {
  const isZh = useI18n().locale === "zh-CN";
  return (
    <ComposerSeat
      testId="task-review-seat"
      figure={<AgentFigure agent={agent} pose="done" className="rounded-t-[10px] rounded-b-none" />}
    >
      <span className="min-w-0 truncate font-semibold text-foreground">
        {isZh ? "做完了，看看行不行" : "Done. Does it look right?"}
      </span>
    </ComposerSeat>
  );
}

/** First in the comment box while the task waits for the person's review. */
export function TaskReviewAsk({
  title,
  approveKey,
  onApprove,
  onSendBack,
}: {
  /** Without a `TaskReviewSeat`, what it is about. */
  title?: string;
  /** Where the press is recorded: the same as on the task's card in the list. */
  approveKey: string;
  onApprove: () => unknown;
  /** 还要改: what has to change is written in the box. */
  onSendBack: () => void;
}) {
  const isZh = useI18n().locale === "zh-CN";
  return (
    <ComposerAsk
      testId="task-review"
      title={title}
      footer={
        <>
          <NoticeBannerAction
            actionKey={approveKey}
            onAction={onApprove}
            // It can be taken back, and then given again
            disableWhenDone={false}
            variant="primary"
            size="sm"
            data-testid="task-detail-approve"
          >
            {isZh ? "通过" : "Approve"}
          </NoticeBannerAction>
          <Button variant="outline" size="sm" data-testid="task-detail-send-back" onClick={onSendBack}>
            {isZh ? "还要改" : "Needs changes"}
          </Button>
        </>
      }
    />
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
