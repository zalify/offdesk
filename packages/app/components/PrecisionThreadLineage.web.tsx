import React from "react";
import { ChevronDown, ChevronUp, GitBranch } from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { cn } from "@/lib/cn";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import {
  derivedThreadStatus,
  formatDerivedThreadStatus,
  formatSubtaskGroupTitle,
  formatThreadOriginKind,
  type DerivedThreadStatus,
  type SubtaskGroup,
  type ThreadOrigin,
} from "@/lib/threadForks";
import { Badge, NavRow } from "@/components/odk-ui";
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
