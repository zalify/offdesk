"use client";

import React, { useMemo, useState } from "react";
import {
  Inbox,
  Pin,
  PinOff,
  Search,
  Users,
  X,
} from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { formatThreadActivityAge } from "@/lib/precisionThreadGrouping";
import {
  buildImInboxRows,
  computeImInboxCounts,
  filterImInboxRows,
  type ImInboxFilter,
  type ImInboxRow,
  type ImInboxStatusTone,
} from "@/lib/imInboxModel";
import {
  IconButton,
  Input,
  StatusDot,
  UnstyledAction,
  type StatusDotTone,
} from "@/components/odk-ui";
import { AgentPortrait } from "./AgentPortrait.web";
import {
  ConversationAgentLogo,
  resolveConversationAgent,
} from "./PrecisionAgentIcon.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

export interface PrecisionSidebarInboxProps {
  threads: readonly LocalAgentTaskRecord[];
  agents: readonly PrecisionAgentMember[];
  botGroups?: readonly BotGroupSummary[];
  pinnedThreadIds: readonly string[];
  onTogglePinThread?: (threadId: string) => void;
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  activeThreadId?: string | null;
  activeBotGroupId?: string | null;
  selectedAgentId?: string | null;
  onSelectThread: (record: LocalAgentTaskRecord) => void;
  onSelectAgent: (agent: PrecisionAgentMember) => void;
  onSelectAgentThread?: (
    agent: PrecisionAgentMember,
    record: LocalAgentTaskRecord,
  ) => void;
  onSelectBotGroup?: (group: BotGroupSummary) => void;
  onHoverRow?: (row: ImInboxRow, buttons: number) => void;
  onHoverLeave?: () => void;
  /** Optional initial filter tab (primarily for deterministic SSR tests). */
  defaultFilter?: ImInboxFilter;
  /** Optional initial search query (primarily for deterministic SSR tests). */
  defaultQuery?: string;
  /** Optional reference clock for relative timestamps. */
  nowMs?: number;
}

function mapInboxStatusDotTone(tone: ImInboxStatusTone): StatusDotTone {
  switch (tone) {
    case "approval":
      return "wa";
    case "working":
    case "waking":
      return "run";
    case "idle":
      return "ok";
    case "error":
      return "err";
    case "sleep":
    default:
      return "offline";
  }
}

function resolveStatusPrefix(
  row: ImInboxRow,
  isZh: boolean,
): { text: string; className: string } | null {
  if (row.needsApproval || row.statusTone === "approval") {
    return {
      text: isZh ? "[等你拍板]" : "[Needs you]",
      className: "font-medium text-amber-600 dark:text-amber-400",
    };
  }
  if (row.statusTone === "working") {
    return {
      text: isZh ? "[思考中]" : "[Thinking]",
      className: "font-medium text-brand",
    };
  }
  if (row.statusTone === "waking") {
    return {
      text: isZh ? "[启动中]" : "[Starting]",
      className: "font-medium text-brand",
    };
  }
  if (row.statusTone === "error") {
    return {
      text: isZh ? "[需重试]" : "[Retry]",
      className: "font-medium text-rose-600 dark:text-rose-400",
    };
  }
  return null;
}

export function PrecisionSidebarInbox({
  threads,
  agents,
  botGroups = [],
  pinnedThreadIds,
  onTogglePinThread,
  threadLiveActivityById,
  activeThreadId,
  activeBotGroupId,
  selectedAgentId,
  onSelectThread,
  onSelectAgent,
  onSelectAgentThread,
  onSelectBotGroup,
  onHoverRow,
  onHoverLeave,
  defaultFilter = "all",
  defaultQuery = "",
  nowMs,
}: PrecisionSidebarInboxProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [filter, setFilter] = useState<ImInboxFilter>(defaultFilter);
  const [query, setQuery] = useState(defaultQuery);
  const effectiveNowMs = nowMs ?? Date.now();

  const allRows = useMemo(
    () =>
      buildImInboxRows({
        threads,
        agents,
        botGroups,
        pinnedThreadIds,
        threadLiveActivityById,
        isZh,
      }),
    [threads, agents, botGroups, pinnedThreadIds, threadLiveActivityById, isZh],
  );

  const counts = useMemo(() => computeImInboxCounts(allRows), [allRows]);

  const visibleRows = useMemo(
    () =>
      filterImInboxRows({
        rows: allRows,
        filter,
        query,
      }),
    [allRows, filter, query],
  );

  const { pinnedRows, recentRows } = useMemo(() => {
    const pinned: ImInboxRow[] = [];
    const recent: ImInboxRow[] = [];
    for (const row of visibleRows) {
      if (row.pinned) {
        pinned.push(row);
      } else {
        recent.push(row);
      }
    }
    return { pinnedRows: pinned, recentRows: recent };
  }, [visibleRows]);

  const filterPills: readonly {
    id: ImInboxFilter;
    label: string;
    count: number;
    urgent?: boolean;
  }[] = [
    { id: "all", label: isZh ? "全部" : "All", count: counts.all },
    { id: "unread", label: isZh ? "未读" : "Unread", count: counts.unread },
    {
      id: "approval",
      label: isZh ? "等你拍板" : "Needs you",
      count: counts.approval,
      urgent: true,
    },
    { id: "pinned", label: isZh ? "置顶" : "Pinned", count: counts.pinned },
  ];

  const handleSelectRow = (row: ImInboxRow) => {
    if (row.kind === "group" && row.group) {
      onSelectBotGroup?.(row.group);
      return;
    }
    if (row.agent && row.thread) {
      if (onSelectAgentThread) {
        onSelectAgentThread(row.agent, row.thread);
      } else if (row.thread.id === row.agent.terminalId) {
        onSelectAgent(row.agent);
      } else {
        onSelectThread(row.thread);
      }
      return;
    }
    if (row.thread) {
      onSelectThread(row.thread);
      return;
    }
    if (row.agent) {
      onSelectAgent(row.agent);
    }
  };

  const isRowActive = (row: ImInboxRow): boolean => {
    if (row.kind === "group") {
      return Boolean(activeBotGroupId && row.group?.id === activeBotGroupId);
    }
    if (activeBotGroupId) return false;
    if (activeThreadId) {
      return row.thread?.id === activeThreadId || row.id === activeThreadId;
    }
    if (selectedAgentId && row.agent) {
      return row.agent.id === selectedAgentId;
    }
    return false;
  };

  const renderRow = (row: ImInboxRow) => {
    const active = isRowActive(row);
    const dotTone = mapInboxStatusDotTone(row.statusTone);
    const isPulse =
      row.statusTone === "working" || row.statusTone === "waking";
    const ageLabel =
      row.lastActivityMs > 0
        ? formatThreadActivityAge(row.lastActivityMs, effectiveNowMs, isZh)
        : null;
    const prefix = resolveStatusPrefix(row, isZh);
    const previewBody =
      prefix && row.preview.trim() === row.statusLabel.trim()
        ? (row.subtitle ?? "")
        : row.preview || row.statusLabel;
    const pinTargetId =
      row.kind === "thread" ? (row.thread?.id ?? row.id) : null;
    const canPin = Boolean(onTogglePinThread && pinTargetId);

    const avatarNode =
      row.kind === "group" ? (
        <span
          className={cn(
            "inline-flex size-7 shrink-0 items-center justify-center rounded-lg border",
            active
              ? "border-brand/35 bg-brand/12 text-brand"
              : "border-border-outline bg-surface text-foreground-muted",
          )}
        >
          <Users size={13.5} strokeWidth={1.9} />
        </span>
      ) : row.agent ? (
        <span className="relative inline-flex size-7 shrink-0">
          <span className="size-full overflow-hidden rounded-full">
            <AgentPortrait agent={row.agent} />
          </span>
          <StatusDot
            tone={dotTone}
            size="sm"
            className={cn(
              "absolute -right-0.5 -bottom-0.5 h-[8px] w-[8px] border-[1.5px] border-sidebar",
              isPulse && "animate-pulse",
            )}
          />
        </span>
      ) : (
        <span className="relative inline-flex size-7 shrink-0 items-center justify-center rounded-lg border border-border-outline bg-surface">
          <ConversationAgentLogo
            agent={resolveConversationAgent({
              agentKind: row.thread?.agentKind,
              title: row.thread?.title,
            })}
            size={14}
          />
          <StatusDot
            tone={dotTone}
            size="xs"
            className={cn(
              "absolute -right-0.5 -bottom-0.5 border border-sidebar",
              isPulse && "animate-pulse",
            )}
          />
        </span>
      );

    const tooltipParts = [row.title];
    if (row.subtitle && row.subtitle !== row.title) {
      tooltipParts.push(row.subtitle);
    }
    if (row.statusLabel) {
      tooltipParts.push(row.statusLabel);
    }

    return (
      <div
        key={row.id}
        role="listitem"
        data-testid={`desktop-im-row-${row.id}`}
        data-active={active ? "true" : "false"}
        data-pinned={row.pinned ? "true" : "false"}
        className={cn(
          "group/imrow relative flex items-center rounded-lg border transition-colors",
          active
            ? "border-border bg-card text-foreground shadow-xs/5"
            : row.needsApproval
              ? "border-amber-500/25 bg-amber-500/[0.05] text-foreground hover:bg-amber-500/[0.1]"
              : "border-transparent bg-transparent text-foreground-secondary hover:bg-accent hover:text-foreground",
        )}
        onMouseEnter={(e) => {
          if (!active && onHoverRow) {
            onHoverRow(row, e.buttons);
          }
        }}
        onMouseLeave={onHoverLeave}
      >
        <UnstyledAction
          data-testid={
            row.thread?.ref ? `precision-thread-${row.thread.ref}` : undefined
          }
          data-active={active ? "true" : "false"}
          onClick={() => handleSelectRow(row)}
          title={tooltipParts.join(" · ")}
          className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left"
        >
          {avatarNode}
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            {/* Top row: pin + title + mini group/due pill + relative time */}
            <span className="flex min-w-0 items-center gap-1">
              {row.pinned ? (
                <Pin
                  size={10}
                  strokeWidth={2.2}
                  className="shrink-0 text-brand/85"
                  aria-hidden="true"
                />
              ) : null}
              <span
                className={cn(
                  "min-w-0 flex-1 truncate text-[12.5px] leading-tight",
                  row.unread || row.needsApproval || active
                    ? "font-semibold text-foreground"
                    : "font-medium text-foreground/90",
                )}
              >
                {row.title}
              </span>
              {row.kind === "group" ? (
                <span
                  data-testid={`desktop-im-group-badge-${row.group?.id ?? row.id}`}
                  className="inline-flex h-[15px] shrink-0 items-center rounded bg-brand/12 px-1 font-sans text-[9.5px] font-semibold leading-none text-brand"
                >
                  {isZh ? "群" : "Grp"}
                </span>
              ) : null}
              {row.dueBadge ? (
                <span
                  className={cn(
                    "inline-flex h-[15px] shrink-0 items-center rounded px-1 font-sans text-[9.5px] font-medium leading-none",
                    row.dueBadge.tone === "overdue"
                      ? "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                      : row.dueBadge.tone === "soon"
                        ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                        : "bg-surface-hover text-foreground-muted",
                  )}
                >
                  {row.dueBadge.text}
                </span>
              ) : null}
              {ageLabel ? (
                <span
                  className={cn(
                    "shrink-0 font-mono text-[10px] tabular-nums text-foreground-muted",
                    canPin && "group-hover/imrow:hidden group-focus-within/imrow:hidden",
                  )}
                >
                  {ageLabel}
                </span>
              ) : null}
            </span>

            {/* Bottom row: status prefix + 1-line preview + unread badge */}
            <span className="flex min-w-0 items-center gap-1">
              <span className="min-w-0 flex-1 truncate text-[11px] leading-tight text-foreground-muted">
                {prefix ? (
                  <span className={cn("mr-1", prefix.className)}>
                    {prefix.text}
                  </span>
                ) : null}
                <span>{previewBody}</span>
              </span>
              {row.unread ? (
                <span
                  data-testid={`desktop-im-unread-${row.id}`}
                  className={cn(
                    "inline-flex shrink-0 items-center justify-center rounded-full font-mono text-[9.5px] font-semibold leading-none text-white",
                    row.needsApproval ? "bg-amber-500" : "bg-brand",
                    row.unreadCount > 1
                      ? "h-[16px] min-w-[16px] px-1"
                      : "size-2",
                  )}
                  aria-label={isZh ? "未读" : "Unread"}
                >
                  {row.unreadCount > 1
                    ? row.unreadCount > 99
                      ? "99+"
                      : row.unreadCount
                    : null}
                </span>
              ) : null}
            </span>
          </span>
        </UnstyledAction>

        {canPin && pinTargetId ? (
          <IconButton
            variant="ghost"
            size="icon-xs"
            data-testid={`desktop-im-pin-${row.id}`}
            aria-label={
              row.pinned
                ? isZh
                  ? "取消置顶"
                  : "Unpin"
                : isZh
                  ? "置顶主线"
                  : "Pin main line"
            }
            title={
              row.pinned
                ? isZh
                  ? "取消置顶"
                  : "Unpin"
                : isZh
                  ? "置顶主线"
                  : "Pin main line"
            }
            onClick={(e) => {
              e.stopPropagation();
              onTogglePinThread?.(pinTargetId);
            }}
            onMouseEnter={onHoverLeave}
            className="absolute top-1 right-1 hidden h-5 w-5 rounded-[5px] bg-card/90 text-foreground-muted shadow-xs hover:text-foreground group-hover/imrow:inline-flex group-focus-within/imrow:inline-flex"
          >
            {row.pinned ? (
              <PinOff size={11} strokeWidth={2} />
            ) : (
              <Pin size={11} strokeWidth={2} />
            )}
          </IconButton>
        ) : null}
      </div>
    );
  };

  const emptyMessage = (() => {
    if (query.trim()) {
      return isZh ? "没有匹配的对话" : "No matching chats";
    }
    if (filter === "approval") {
      return isZh ? "暂无待拍板事项" : "Nothing waiting for you";
    }
    if (filter === "unread") {
      return isZh ? "未读已全部清空" : "All caught up";
    }
    if (filter === "pinned") {
      return isZh ? "暂无置顶主线" : "No pinned chats yet";
    }
    return isZh ? "暂无对话消息" : "No conversations yet";
  })();

  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-1.5"
      data-testid="desktop-im-inbox"
    >
      {/* Compact Search Bar */}
      <div className="relative shrink-0 px-0.5">
        <Search
          size={12}
          className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-foreground-muted"
          aria-hidden="true"
        />
        <Input
          size="sm"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={isZh ? "搜索智能体、群聊或对话…" : "Search chats, bots, groups…"}
          aria-label={isZh ? "搜索消息流" : "Search inbox"}
          data-testid="desktop-im-inbox-search"
          className="h-7 pl-6 pr-6 text-xs"
        />
        {query ? (
          <IconButton
            variant="ghost"
            size="icon-xs"
            onClick={() => setQuery("")}
            aria-label={isZh ? "清空搜索" : "Clear search"}
            className="absolute top-1/2 right-1.5 h-5 w-5 -translate-y-1/2 text-foreground-muted hover:text-foreground"
          >
            <X size={11} />
          </IconButton>
        ) : null}
      </div>

      {/* Single-row Filter Pills */}
      <div
        className="flex shrink-0 items-center gap-1 overflow-x-auto pb-0.5"
        role="tablist"
        aria-label={isZh ? "消息筛选" : "Inbox filters"}
      >
        {filterPills.map((pill) => {
          const isActive = filter === pill.id;
          return (
            <UnstyledAction
              key={pill.id}
              role="tab"
              aria-selected={isActive}
              data-testid={`desktop-im-filter-${pill.id}`}
              data-active={isActive ? "true" : "false"}
              onClick={() => setFilter(pill.id)}
              className={cn(
                "inline-flex h-[22px] shrink-0 items-center gap-0.5 rounded-full border px-1.5 text-[10.5px] font-medium whitespace-nowrap transition-colors",
                isActive
                  ? pill.urgent
                    ? "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                    : "border-brand/40 bg-brand/15 text-brand"
                  : "border-border-outline bg-surface/60 text-foreground-muted hover:bg-surface-hover hover:text-foreground",
              )}
            >
              <span>{pill.label}</span>
              {pill.count > 0 ? (
                <span
                  data-testid={`desktop-im-filter-count-${pill.id}`}
                  className={cn(
                    "font-mono text-[10px] tabular-nums leading-none",
                    isActive
                      ? "opacity-95"
                      : pill.urgent
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-foreground-muted",
                  )}
                >
                  {pill.count > 99 ? "99+" : pill.count}
                </span>
              ) : null}
            </UnstyledAction>
          );
        })}
      </div>

      {/* Unified Message Rows */}
      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-x-hidden overflow-y-auto pr-0.5">
        {visibleRows.length === 0 ? (
          <div
            data-testid="desktop-im-inbox-empty"
            className="flex flex-1 flex-col items-center justify-center gap-1.5 px-3 py-8 text-center text-foreground-muted"
          >
            <Inbox size={18} strokeWidth={1.6} className="opacity-60" />
            <span className="text-xs font-medium">{emptyMessage}</span>
          </div>
        ) : (
          <>
            {pinnedRows.length > 0 ? (
              <div
                className="flex flex-col gap-0.5"
                data-testid="desktop-im-section-pinned"
              >
                <div className="flex items-center gap-1 px-1.5 pt-0.5 pb-0.5 text-[10.5px] font-medium text-foreground-muted">
                  <Pin size={10} strokeWidth={2} className="shrink-0 text-brand/80" />
                  <span>{isZh ? "置顶主线" : "Pinned"}</span>
                  <span className="font-mono text-[10px] opacity-80">
                    {pinnedRows.length}
                  </span>
                </div>
                {pinnedRows.map(renderRow)}
              </div>
            ) : null}

            {recentRows.length > 0 ? (
              <div
                className={cn(
                  "flex flex-col gap-0.5",
                  pinnedRows.length > 0 && "mt-1 border-t border-border-outline/60 pt-1.5",
                )}
                data-testid="desktop-im-section-recent"
              >
                <div className="flex items-center gap-1 px-1.5 pb-0.5 text-[10.5px] font-medium text-foreground-muted">
                  <span>{isZh ? "最近对话" : "Recent"}</span>
                  <span className="font-mono text-[10px] opacity-80">
                    {recentRows.length}
                  </span>
                </div>
                {recentRows.map(renderRow)}
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
