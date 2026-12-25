import React, { useMemo, useState } from "react";
import {
  CheckCircle2,
  MessageSquare,
  Pin,
  PinOff,
  Search,
  Users,
  X,
} from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import {
  buildImInboxRows,
  computeImInboxCounts,
  filterImInboxRows,
  type ImInboxFilter,
  type ImInboxRow,
  type ImInboxStatusTone,
} from "@/lib/imInboxModel";
import { formatThreadActivityAge } from "@/lib/precisionThreadGrouping";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import {
  ActionChip,
  Button,
  IconButton,
  Input,
  UnstyledAction,
} from "@/components/odk-ui";
import { AgentPortrait } from "./AgentPortrait.web";
import {
  ConversationAgentLogo,
  resolveConversationAgent,
} from "./PrecisionAgentIcon.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

export interface PrecisionMobileInboxProps {
  threads: readonly LocalAgentTaskRecord[];
  agents: readonly PrecisionAgentMember[];
  botGroups?: readonly BotGroupSummary[];
  pinnedThreadIds: readonly string[];
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  activeThreadId?: string | null;
  activeBotGroupId?: string | null;
  /** Optional space ID scope (omit or null for org overview / all spaces). */
  spaceId?: string | null;
  onSelectThread?: (record: LocalAgentTaskRecord) => void;
  onSelectAgent?: (agent: PrecisionAgentMember) => void;
  onSelectBotGroup?: (group: BotGroupSummary) => void;
  onTogglePinThread?: (threadId: string) => void;
  /** Initial active filter (useful for deep links & tests). */
  initialFilter?: ImInboxFilter;
  /** Initial search query (useful for deep links & tests). */
  initialQuery?: string;
  /** Compact density for Foldable left split pane. */
  compact?: boolean;
  /** Optional timestamp reference for deterministic relative-time rendering. */
  nowMs?: number;
  className?: string;
}

function statusDotClass(tone: ImInboxStatusTone): string {
  switch (tone) {
    case "approval":
      return "bg-amber-500";
    case "working":
    case "waking":
      return "bg-brand animate-pulse";
    case "idle":
      return "bg-emerald-500";
    case "error":
      return "bg-danger";
    case "sleep":
    default:
      return "bg-foreground-muted/50";
  }
}

function statusPrefixForRow(
  row: ImInboxRow,
  isZh: boolean,
): { text: string; className: string } | null {
  if (row.needsApproval || row.statusTone === "approval") {
    return {
      text: isZh ? "[等你拍板]" : "[Needs you]",
      className: "text-amber-600 dark:text-amber-400",
    };
  }
  if (row.statusTone === "working") {
    return {
      text: isZh ? "[思考中]" : "[Thinking]",
      className: "text-brand",
    };
  }
  if (row.statusTone === "waking") {
    return {
      text: isZh ? "[启动中]" : "[Starting]",
      className: "text-brand",
    };
  }
  if (row.statusTone === "error") {
    return {
      text: isZh ? "[需重试]" : "[Retry]",
      className: "text-danger",
    };
  }
  return null;
}

function dueBadgeClass(tone: "overdue" | "soon" | "normal"): string {
  switch (tone) {
    case "overdue":
      return "border-danger/30 bg-danger/10 text-danger";
    case "soon":
      return "border-amber-500/30 bg-amber-500/12 text-amber-700 dark:text-amber-300";
    case "normal":
    default:
      return "border-border-outline bg-background-secondary text-foreground-muted";
  }
}

export function PrecisionMobileInbox({
  threads,
  agents,
  botGroups = [],
  pinnedThreadIds,
  threadLiveActivityById,
  activeThreadId,
  activeBotGroupId,
  spaceId = null,
  onSelectThread,
  onSelectAgent,
  onSelectBotGroup,
  onTogglePinThread,
  initialFilter = "all",
  initialQuery = "",
  compact = false,
  nowMs,
  className,
}: PrecisionMobileInboxProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [filter, setFilter] = useState<ImInboxFilter>(initialFilter);
  const [query, setQuery] = useState(initialQuery);
  const resolvedNowMs = nowMs ?? Date.now();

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

  const spaceScopedRows = useMemo(
    () =>
      filterImInboxRows({
        rows: allRows,
        filter: "all",
        spaceId,
      }),
    [allRows, spaceId],
  );

  const counts = useMemo(
    () => computeImInboxCounts(spaceScopedRows),
    [spaceScopedRows],
  );

  const filteredRows = useMemo(
    () =>
      filterImInboxRows({
        rows: spaceScopedRows,
        filter,
        query,
      }),
    [spaceScopedRows, filter, query],
  );

  const pinnedRows = useMemo(
    () => filteredRows.filter((r) => r.pinned),
    [filteredRows],
  );
  const recentRows = useMemo(
    () => filteredRows.filter((r) => !r.pinned),
    [filteredRows],
  );

  const filterPills: {
    id: ImInboxFilter;
    label: string;
    count?: number;
  }[] = [
    { id: "all", label: isZh ? "全部" : "All" },
    {
      id: "unread",
      label: isZh ? "未读" : "Unread",
      count: counts.unread,
    },
    {
      id: "approval",
      label: isZh ? "等你拍板" : "Needs you",
      count: counts.approval,
    },
    {
      id: "pinned",
      label: isZh ? "置顶" : "Pinned",
      count: counts.pinned,
    },
  ];

  const handleSelectRow = (row: ImInboxRow) => {
    if (row.kind === "group" && row.group) {
      onSelectBotGroup?.(row.group);
      return;
    }
    if (row.thread) {
      onSelectThread?.(row.thread);
      return;
    }
    if (row.agent) {
      onSelectAgent?.(row.agent);
    }
  };

  const renderRow = (row: ImInboxRow) => {
    const isActive =
      row.kind === "group"
        ? Boolean(activeBotGroupId && row.group?.id === activeBotGroupId)
        : Boolean(
            activeThreadId &&
              (row.thread?.id === activeThreadId || row.id === activeThreadId),
          );
    const prefix = statusPrefixForRow(row, isZh);
    const ageLabel =
      row.lastActivityMs > 0
        ? formatThreadActivityAge(row.lastActivityMs, resolvedNowMs, isZh)
        : "";
    const showUnreadPill = row.unread || row.unreadCount > 0;
    const unreadDisplay =
      row.unreadCount > 99
        ? "99+"
        : String(Math.max(1, row.unreadCount));
    const pinTargetId = row.thread?.id ?? row.agent?.terminalId ?? null;
    const canPin =
      row.kind === "thread" && Boolean(onTogglePinThread && pinTargetId);
    const agentBrand = row.agent
      ? resolveConversationAgent({
          agentKind: row.agent.engine ?? row.thread?.agentKind,
          title: row.thread?.title,
        })
      : null;

    return (
      <div
        key={row.id}
        role="listitem"
        data-testid={`mobile-im-row-${row.id}`}
        data-active={isActive ? "" : undefined}
        data-pinned={row.pinned ? "" : undefined}
        className={cn(
          "group flex items-center gap-1.5 border-b border-border-outline/50 transition-colors",
          compact ? "px-2 py-2" : "px-3 py-2.5",
          isActive
            ? "bg-brand/10"
            : "bg-surface hover:bg-surface-hover active:bg-surface-hover",
        )}
      >
        <UnstyledAction
          onClick={() => handleSelectRow(row)}
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
        >
          {/* Avatar + Live Status Dot */}
          <span
            className={cn(
              "relative inline-flex shrink-0 items-center justify-center",
              compact ? "size-9" : "size-10",
            )}
          >
            {row.kind === "group" ? (
              <span className="flex size-full items-center justify-center rounded-xl border border-brand/25 bg-brand/10 text-brand">
                <Users size={compact ? 17 : 18} strokeWidth={1.9} />
              </span>
            ) : row.agent ? (
              <>
                <span className="size-full overflow-hidden rounded-xl border border-border-outline/70 bg-background-secondary">
                  <AgentPortrait agent={row.agent} />
                </span>
                {agentBrand && agentBrand !== "terminal" ? (
                  <span
                    aria-hidden="true"
                    className="absolute -bottom-0.5 -left-0.5 flex size-4 items-center justify-center rounded-full border border-border-outline/80 bg-surface shadow-2xs"
                  >
                    <ConversationAgentLogo agent={agentBrand} size={10} />
                  </span>
                ) : null}
              </>
            ) : (
              <span className="flex size-full items-center justify-center rounded-xl border border-border-outline/70 bg-background-secondary text-foreground-muted">
                <MessageSquare size={compact ? 16 : 17} strokeWidth={1.85} />
              </span>
            )}
            <span
              aria-hidden="true"
              className={cn(
                "absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-surface",
                statusDotClass(row.statusTone),
              )}
            />
          </span>

          {/* Two-line IM Content */}
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            {/* Top line: Pin + Title + Group/Due badge + Relative timestamp */}
            <span className="flex min-w-0 items-center justify-between gap-1.5">
              <span className="flex min-w-0 flex-1 items-center gap-1">
                {row.pinned ? (
                  <Pin
                    size={11}
                    strokeWidth={2.2}
                    aria-hidden="true"
                    className="shrink-0 text-brand"
                  />
                ) : null}
                <span
                  className={cn(
                    "min-w-0 truncate leading-snug",
                    compact ? "text-[13px]" : "text-[14px]",
                    showUnreadPill || row.needsApproval
                      ? "font-semibold text-foreground"
                      : "font-medium text-foreground",
                  )}
                >
                  {row.title}
                </span>
                {row.kind === "group" ? (
                  <span
                    data-testid={`mobile-im-group-badge-${row.id}`}
                    className="inline-flex h-4 shrink-0 items-center rounded bg-brand/12 px-1 text-[10px] font-semibold leading-none text-brand"
                  >
                    {isZh ? "群" : "Group"}
                  </span>
                ) : null}
                {row.dueBadge ? (
                  <span
                    data-testid={`mobile-im-due-badge-${row.id}`}
                    className={cn(
                      "inline-flex h-4 shrink-0 items-center rounded-full border px-1.5 text-[10px] font-medium leading-none",
                      dueBadgeClass(row.dueBadge.tone),
                    )}
                  >
                    {row.dueBadge.text}
                  </span>
                ) : null}
              </span>
              {ageLabel ? (
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-foreground-muted">
                  {ageLabel}
                </span>
              ) : null}
            </span>

            {/* Bottom line: Status prefix + 1-line truncated preview + red unread pill */}
            <span className="flex min-w-0 items-center justify-between gap-2">
              <span className="flex min-w-0 flex-1 items-center gap-1 text-[12px] leading-snug text-foreground-muted">
                {prefix ? (
                  <span className={cn("shrink-0 font-medium", prefix.className)}>
                    {prefix.text}
                  </span>
                ) : null}
                <span className="min-w-0 flex-1 truncate">
                  {row.preview || row.statusLabel}
                </span>
              </span>
              {showUnreadPill ? (
                <span
                  data-testid={`mobile-im-unread-${row.id}`}
                  className="inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-danger px-1.5 font-mono text-[10.5px] font-semibold leading-none text-white"
                >
                  {unreadDisplay}
                </span>
              ) : null}
            </span>
          </span>
        </UnstyledAction>

        {/* Quick Pin / Unpin action */}
        {canPin && pinTargetId ? (
          <IconButton
            variant="ghost"
            size="icon-xs"
            data-testid={`mobile-im-pin-btn-${row.id}`}
            aria-label={
              row.pinned
                ? isZh
                  ? `取消置顶 ${row.title}`
                  : `Unpin ${row.title}`
                : isZh
                  ? `置顶 ${row.title}`
                  : `Pin ${row.title}`
            }
            title={
              row.pinned
                ? isZh
                  ? "取消置顶"
                  : "Unpin"
                : isZh
                  ? "置顶主线"
                  : "Pin"
            }
            onClick={(e) => {
              e.stopPropagation();
              onTogglePinThread?.(pinTargetId);
            }}
            className={cn(
              "size-7 shrink-0 rounded-lg",
              row.pinned
                ? "text-brand hover:bg-brand/10"
                : "text-foreground-muted/70 hover:text-foreground",
            )}
          >
            {row.pinned ? (
              <PinOff size={13} strokeWidth={1.9} />
            ) : (
              <Pin size={13} strokeWidth={1.9} />
            )}
          </IconButton>
        ) : null}
      </div>
    );
  };

  return (
    <div
      data-testid="precision-mobile-inbox"
      className={cn(
        "flex min-h-0 flex-1 flex-col overflow-hidden bg-background text-foreground",
        className,
      )}
    >
      {/* Compact Search + Filter Pills */}
      <div
        className={cn(
          "flex shrink-0 flex-col gap-2 border-b border-border-outline bg-background",
          compact ? "px-2.5 pt-2 pb-2" : "px-3 pt-2.5 pb-2",
        )}
      >
        <div className="relative">
          <Search
            size={13}
            strokeWidth={1.9}
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-foreground-muted"
          />
          <Input
            size="sm"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              isZh ? "搜索对话、智能体或群聊…" : "Search chats, agents, groups…"
            }
            aria-label={isZh ? "搜索消息" : "Search messages"}
            data-testid="mobile-im-inbox-search"
            className="bg-surface pl-7 pr-7 text-xs"
          />
          {query ? (
            <IconButton
              variant="ghost"
              size="icon-xs"
              onClick={() => setQuery("")}
              aria-label={isZh ? "清空搜索" : "Clear search"}
              className="absolute top-1/2 right-1.5 size-5 -translate-y-1/2 text-foreground-muted hover:text-foreground"
            >
              <X size={11} />
            </IconButton>
          ) : null}
        </div>

        <div
          role="tablist"
          aria-label={isZh ? "消息筛选" : "Message filters"}
          className={cn(
            "flex items-center overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
            compact ? "gap-1" : "gap-1.5",
          )}
        >
          {filterPills.map((pill) => {
            const active = filter === pill.id;
            const compactLabel =
              compact && pill.id === "approval" && isZh ? "拍板" : pill.label;
            const labelText =
              pill.count !== undefined && pill.count > 0
                ? compact
                  ? `${compactLabel} ${pill.count}`
                  : `${compactLabel} (${pill.count})`
                : compactLabel;
            return (
              <ActionChip
                key={pill.id}
                role="tab"
                active={active}
                aria-selected={active}
                data-testid={`mobile-im-filter-${pill.id}`}
                onClick={() => setFilter(pill.id)}
                className={cn(
                  "shrink-0 rounded-full font-medium",
                  compact
                    ? "h-6 px-2 text-[11px]"
                    : "h-7 px-2.5 text-[11.5px]",
                  active
                    ? "border-brand/40 bg-brand/12 text-brand"
                    : "border-border-outline bg-surface text-foreground-secondary hover:bg-surface-hover hover:text-foreground",
                )}
              >
                {labelText}
              </ActionChip>
            );
          })}
        </div>
      </div>

      {/* Grouped Message Stream */}
      <div
        role="list"
        aria-label={isZh ? "消息列表" : "Messages"}
        className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto bg-surface"
      >
        {filteredRows.length === 0 ? (
          <div
            data-testid="mobile-im-inbox-empty"
            className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center"
          >
            <span className="flex size-10 items-center justify-center rounded-full bg-background-secondary text-foreground-muted">
              <CheckCircle2 size={20} strokeWidth={1.7} />
            </span>
            <p className="text-sm font-semibold text-foreground">
              {isZh ? "全部清空" : "All caught up"}
            </p>
            <p className="max-w-[240px] text-xs leading-relaxed text-foreground-muted">
              {query.trim()
                ? isZh
                  ? "没有匹配当前关键词的对话。"
                  : "No conversations match your search."
                : filter === "approval"
                  ? isZh
                    ? "目前没有等你拍板的事项。"
                    : "Nothing waiting for your approval."
                  : filter === "unread"
                    ? isZh
                      ? "所有消息都已处理完毕。"
                      : "All messages have been read."
                    : filter === "pinned"
                      ? isZh
                        ? "还没有置顶主线，点击消息右侧图钉即可置顶。"
                        : "No pinned threads yet."
                      : isZh
                        ? "暂无对话，点击右上角 + 发起新消息。"
                        : "No conversations yet."}
            </p>
            {filter !== "all" || query.trim() ? (
              <Button
                variant="outline"
                size="xs"
                onClick={() => {
                  setFilter("all");
                  setQuery("");
                }}
                className="mt-1"
              >
                {isZh ? "查看全部" : "Show all"}
              </Button>
            ) : null}
          </div>
        ) : (
          <>
            {pinnedRows.length > 0 ? (
              <section
                aria-label={isZh ? "置顶主线" : "Pinned"}
                data-testid="mobile-im-section-pinned"
                className="flex flex-col"
              >
                <div
                  className={cn(
                    "flex items-center gap-1.5 border-b border-border-outline/60 bg-background-secondary/60 text-[11px] font-medium text-foreground-muted",
                    compact ? "px-2.5 py-1" : "px-3 py-1.5",
                  )}
                >
                  <Pin size={10.5} strokeWidth={2.2} className="text-brand" />
                  <span>{isZh ? "置顶主线" : "Pinned"}</span>
                  <span className="font-mono text-[10px] opacity-80">
                    {pinnedRows.length}
                  </span>
                </div>
                {pinnedRows.map(renderRow)}
              </section>
            ) : null}

            {recentRows.length > 0 ? (
              <section
                aria-label={isZh ? "最近对话" : "Recent"}
                data-testid="mobile-im-section-recent"
                className="flex flex-col"
              >
                <div
                  className={cn(
                    "flex items-center gap-1.5 border-b border-border-outline/60 bg-background-secondary/60 text-[11px] font-medium text-foreground-muted",
                    compact ? "px-2.5 py-1" : "px-3 py-1.5",
                  )}
                >
                  <span>{isZh ? "最近对话" : "Recent"}</span>
                  <span className="font-mono text-[10px] opacity-80">
                    {recentRows.length}
                  </span>
                </div>
                {recentRows.map(renderRow)}
              </section>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

export default PrecisionMobileInbox;
