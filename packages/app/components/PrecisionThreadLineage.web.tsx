import React, { useState } from "react";
import { ChevronDown, ChevronRight, ChevronUp, GitBranch } from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { cn } from "@/lib/cn";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import {
  derivedThreadStatus,
  formatDerivedThreadStatus,
  formatSubtaskGroupTitle,
  formatThreadOriginKind,
  type DerivedThreadNode,
  type DerivedThreadStatus,
  type SubtaskGroup,
  type ThreadOrigin,
} from "@/lib/threadForks";
import {
  Badge,
  Button,
  NavRow,
  Popover,
  PopoverPopup,
  PopoverTrigger,
  UnstyledAction,
} from "@/components/odk-ui";
import {
  ConversationAgentLogo,
  cleanConversationTitle,
  resolveConversationAgent,
} from "./PrecisionAgentIcon.web";
import { SidebarThreadMetaRow } from "./PrecisionThreadActivity.web";

/** A derived conversation's icon: the branch mark for side chats and subtasks, else its agent. */
export function ThreadOriginIcon({
  record,
  origin,
  size = 14,
}: {
  record: LocalAgentTaskRecord;
  origin: ThreadOrigin | null | undefined;
  size?: number;
}) {
  if (origin && origin.kind !== "switch") {
    return <GitBranch size={size} strokeWidth={1.8} className="shrink-0 text-foreground-muted" />;
  }
  return <ConversationAgentLogo agent={resolveConversationAgent(record)} size={size} />;
}

/** The small grey line above a derived conversation's title: `子任务 来自 <its parent>`. */
export function ThreadOriginLine({
  origin,
  parentTitle,
  isZh,
}: {
  origin: ThreadOrigin;
  parentTitle: string | null | undefined;
  isZh: boolean;
}) {
  return (
    <span
      data-testid="precision-thread-origin"
      data-origin-kind={origin.kind}
      className="flex min-w-0 items-center gap-1 text-[10.5px] leading-tight text-foreground-muted"
    >
      <span className="shrink-0 font-medium">{formatThreadOriginKind(origin.kind, isZh)}</span>
      {parentTitle ? (
        <span className="min-w-0 truncate">
          {isZh ? "来自 " : "from "}
          {parentTitle}
        </span>
      ) : null}
    </span>
  );
}

const STATUS_BADGE: Record<DerivedThreadStatus, "outline" | "warning" | "success"> = {
  running: "outline",
  "needs-you": "warning",
  done: "success",
};

export function DerivedStatusBadge({ status, isZh }: { status: DerivedThreadStatus; isZh: boolean }) {
  return (
    <Badge variant={STATUS_BADGE[status]} size="sm" className="shrink-0" data-status={status}>
      {formatDerivedThreadStatus(status, isZh)}
    </Badge>
  );
}

/**
 * Three or more subtasks another agent started under one conversation, as one row
 * (`4 个子任务 · 3 进行中`, then the latest one's activity). Opened, it lists them below.
 */
export function SubtaskGroupRows({
  group,
  origins,
  parentTitle,
  expanded,
  onToggle,
  activeThreadId,
  onSelectThread,
  onThreadContextMenu,
  liveActivityById,
  ageLabel,
  isZh,
  className,
}: {
  group: SubtaskGroup;
  origins: ReadonlyMap<string, ThreadOrigin>;
  parentTitle: string | null | undefined;
  expanded: boolean;
  onToggle: () => void;
  activeThreadId: string | null | undefined;
  onSelectThread: (record: LocalAgentTaskRecord) => void;
  onThreadContextMenu?: (record: LocalAgentTaskRecord, event: React.MouseEvent) => void;
  liveActivityById?: ReadonlyMap<string, ThreadLiveActivity> | null;
  ageLabel?: string | null;
  isZh: boolean;
  className?: string;
}) {
  const latestActivity = liveActivityById?.get(group.latest.id) ?? null;
  const latestTitle = cleanConversationTitle(group.latest.title);
  const origin = origins.get(group.latest.id);
  const Chevron = expanded ? ChevronUp : ChevronDown;
  return (
    <>
      <NavRow
        role="listitem"
        aria-expanded={expanded}
        data-testid={`precision-subtask-group-${group.parentId}`}
        onClick={onToggle}
        title={formatSubtaskGroupTitle(group, isZh)}
        className={cn("h-auto py-1.5 text-[13px]", className)}
        leading={<GitBranch size={14} strokeWidth={1.8} className="shrink-0 text-foreground-muted" />}
        trailing={
          ageLabel ? (
            <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-foreground-muted">
              {ageLabel}
            </span>
          ) : undefined
        }
      >
        <span className="flex min-w-0 flex-1 flex-col">
          {origin ? <ThreadOriginLine origin={origin} parentTitle={parentTitle} isZh={isZh} /> : null}
          <span className="flex min-w-0 items-center gap-1">
            <span className="min-w-0 truncate">{formatSubtaskGroupTitle(group, isZh)}</span>
            <Chevron size={12} strokeWidth={2} className="shrink-0 text-foreground-muted" />
          </span>
          {latestActivity ? (
            <SidebarThreadMetaRow
              ownerAgent={null}
              liveActivity={{ ...latestActivity, summary: `${latestTitle}：${latestActivity.summary}` }}
            />
          ) : (
            <span className="mt-0.5 truncate text-[11px] leading-tight text-foreground-muted">
              {latestTitle}
            </span>
          )}
        </span>
      </NavRow>
      {expanded ? (
        <div
          role="group"
          data-testid={`precision-subtask-group-items-${group.parentId}`}
          className="ml-6 flex w-[calc(100%-1.5rem)] shrink-0 flex-col gap-0.5"
        >
          {group.records.map((record) => {
            const active = record.id === activeThreadId;
            return (
              <NavRow
                key={record.id}
                density="compact"
                active={active}
                data-active={active ? "true" : "false"}
                data-testid={`precision-thread-${record.ref}`}
                onClick={() => onSelectThread(record)}
                onContextMenu={
                  onThreadContextMenu ? (e) => onThreadContextMenu(record, e) : undefined
                }
                title={cleanConversationTitle(record.title)}
                className="text-[12.5px]"
                trailing={
                  <DerivedStatusBadge
                    status={derivedThreadStatus(origins.get(record.id)?.link)}
                    isZh={isZh}
                  />
                }
              >
                <span className="min-w-0 flex-1 truncate">{cleanConversationTitle(record.title)}</span>
              </NavRow>
            );
          })}
        </div>
      ) : null}
    </>
  );
}

/**
 * The strip under an open derived conversation's header: `⑂ 子任务 · 来自 <parent> ›`,
 * which opens the parent; plain text when the parent is gone.
 */
export function ThreadOriginBar({
  origin,
  parent,
  parentTitle,
  isZh,
  onOpenParent,
}: {
  origin: ThreadOrigin;
  parent: LocalAgentTaskRecord | null;
  parentTitle: string | null;
  isZh: boolean;
  onOpenParent: (record: LocalAgentTaskRecord) => void;
}) {
  const content = (
    <>
      <GitBranch size={12} strokeWidth={1.8} className="shrink-0" />
      <span className="shrink-0 font-medium">{formatThreadOriginKind(origin.kind, isZh)}</span>
      {parentTitle ? (
        <>
          <span aria-hidden="true" className="shrink-0 opacity-60">
            ·
          </span>
          <span className="shrink-0">{isZh ? "来自" : "from"}</span>
          <span className={cn("min-w-0 truncate", parent && "text-foreground-secondary")}>
            {parentTitle}
          </span>
        </>
      ) : null}
      {parent ? <ChevronRight size={12} strokeWidth={2} className="shrink-0" /> : null}
    </>
  );
  return (
    <div
      data-testid="precision-thread-origin-bar"
      className="flex h-8 shrink-0 items-center gap-2 border-b border-border-outline px-3 text-[12px] text-foreground-muted"
    >
      {parent ? (
        <UnstyledAction
          data-testid="precision-thread-origin-open-parent"
          onClick={() => onOpenParent(parent)}
          title={isZh ? "回到上级对话" : "Open the conversation it came from"}
          className="flex min-w-0 items-center gap-1.5 rounded-md px-1 py-0.5 text-left hover:bg-accent hover:text-foreground"
        >
          {content}
        </UnstyledAction>
      ) : (
        <span className="flex min-w-0 items-center gap-1.5 px-1">{content}</span>
      )}
    </div>
  );
}

/**
 * Everything that came from a conversation (done ones included) with where each stands,
 * their own side chats indented under them. Opened from `trigger`.
 */
function DerivedThreadsPopover({
  nodes,
  isZh,
  onOpenThread,
  align,
  trigger,
  children,
}: {
  nodes: readonly DerivedThreadNode[];
  isZh: boolean;
  onOpenThread: (record: LocalAgentTaskRecord) => void;
  align: "start" | "end";
  trigger: React.ReactElement;
  /** What the trigger shows. */
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={trigger}>{children}</PopoverTrigger>
      <PopoverPopup
        side="bottom"
        align={align}
        sideOffset={6}
        className="w-[320px] max-w-[calc(100vw-1.5rem)] p-0 [&_[data-slot=popover-viewport]]:p-1.5 [&_[data-slot=popover-viewport]]:[--viewport-inline-padding:0.375rem]"
      >
        <div data-testid="precision-derived-threads-list" className="flex max-h-[60vh] flex-col gap-0.5 overflow-y-auto">
          <span className="px-2 pt-1 pb-1.5 text-[11px] font-medium text-foreground-muted">
            {isZh ? "从这个对话派生的" : "Started from this conversation"}
          </span>
          {nodes.map(({ record, origin, depth }) => (
            <NavRow
              key={record.id}
              density="compact"
              data-testid={`precision-derived-thread-${record.ref}`}
              data-depth={depth}
              onClick={() => {
                setOpen(false);
                onOpenThread(record);
              }}
              title={cleanConversationTitle(record.title)}
              className={cn(
                "text-[12.5px]",
                depth === 2 && "ml-4 w-[calc(100%-1rem)]",
                depth >= 3 && "ml-8 w-[calc(100%-2rem)]",
              )}
              leading={<ThreadOriginIcon record={record} origin={origin} size={13} />}
              trailing={<DerivedStatusBadge status={derivedThreadStatus(origin.link)} isZh={isZh} />}
            >
              <span className="min-w-0 flex-1 truncate">{cleanConversationTitle(record.title)}</span>
              <span className="shrink-0 text-[11px] text-foreground-muted">
                {formatThreadOriginKind(origin.kind, isZh)}
              </span>
            </NavRow>
          ))}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

function derivedThreadsLabels(count: number, isZh: boolean) {
  return {
    title: isZh ? `从这个对话派生的对话（${count}）` : `Conversations started from this one (${count})`,
    label: isZh ? `派生 ${count}` : `${count} derived`,
  };
}

/** `⑂ N` in the desktop and foldable chat header, which is icon-only: the count, not the word. */
export function DerivedThreadsChip({
  count,
  nodes,
  isZh,
  onOpenThread,
}: {
  count: number;
  nodes: readonly DerivedThreadNode[];
  isZh: boolean;
  onOpenThread: (record: LocalAgentTaskRecord) => void;
}) {
  if (count === 0) return null;
  const { title, label } = derivedThreadsLabels(count, isZh);
  return (
    <DerivedThreadsPopover
      nodes={nodes}
      isZh={isZh}
      onOpenThread={onOpenThread}
      align="end"
      trigger={
        <Button
          variant="outline"
          size="sm"
          data-testid="precision-derived-threads-chip"
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
          title={title}
          aria-label={label}
        />
      }
    >
      <GitBranch size={13} strokeWidth={1.8} />
      <span className="tabular-nums">{count}</span>
    </DerivedThreadsPopover>
  );
}

/**
 * The phone header's title. The small line under it names the Agent and, when conversations
 * came from this one, `⑂ 派生 N`; the whole title then opens their list, so it's easy to tap
 * and the chat keeps the row a separate chip would take.
 */
export function PhoneChatTitle({
  title,
  agentName,
  derivedCount,
  derivedNodes,
  isZh,
  onOpenThread,
}: {
  title: string;
  /** Left out when the title already is the Agent's name. */
  agentName: string | null;
  derivedCount: number;
  derivedNodes: readonly DerivedThreadNode[];
  isZh: boolean;
  onOpenThread: (record: LocalAgentTaskRecord) => void;
}) {
  const hasDerived = derivedCount > 0;
  const content = (
    <>
      <span
        data-testid="precision-mobile-header-thread-title"
        className={cn(
          "max-w-full truncate font-semibold text-foreground",
          agentName || hasDerived ? "text-[13.5px] leading-tight" : "text-sm",
        )}
      >
        {title}
      </span>
      {agentName || hasDerived ? (
        <span className="flex max-w-full min-w-0 items-center gap-1 text-[11px] leading-tight text-foreground-muted">
          {agentName ? (
            <span data-testid="precision-mobile-header-agent-name" className="min-w-0 truncate">
              {agentName}
            </span>
          ) : null}
          {agentName && hasDerived ? (
            <span aria-hidden="true" className="shrink-0 opacity-60">
              ·
            </span>
          ) : null}
          {hasDerived ? (
            <span className="flex shrink-0 items-center gap-1 text-foreground-secondary">
              <GitBranch size={11} strokeWidth={1.8} />
              <span className="tabular-nums">{isZh ? `派生 ${derivedCount}` : `${derivedCount} derived`}</span>
              <ChevronDown size={11} strokeWidth={2} />
            </span>
          ) : null}
        </span>
      ) : null}
    </>
  );
  if (!hasDerived) {
    return <div className="flex min-w-0 flex-col justify-center">{content}</div>;
  }
  const labels = derivedThreadsLabels(derivedCount, isZh);
  return (
    <DerivedThreadsPopover
      nodes={derivedNodes}
      isZh={isZh}
      onOpenThread={onOpenThread}
      align="start"
      trigger={
        <UnstyledAction
          data-testid="precision-derived-threads-chip"
          title={labels.title}
          aria-label={[title, agentName, labels.label].filter(Boolean).join(isZh ? "，" : ", ")}
          className="flex min-h-9 min-w-0 flex-col items-start justify-center rounded-md text-left active:opacity-70"
        />
      }
    >
      {content}
    </DerivedThreadsPopover>
  );
}
