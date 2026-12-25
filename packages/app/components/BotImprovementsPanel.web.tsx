"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Flag,
  History,
  Link2,
  Loader2,
  RefreshCw,
  Repeat,
  X,
} from "lucide-react";
import {
  dismissBotImprovement,
  EMPTY_BOT_IMPROVEMENT_COUNTS,
  formatImprovementAreaLabel,
  formatImprovementStatusLabel,
  getBotImprovement,
  listBotImprovements,
  resolveBotImprovement,
  type BotImprovementCounts,
  type BotImprovementEventRow,
  type BotImprovementRow,
  type BotImprovementsListResponse,
} from "@/lib/botImprovementsApi";
import { cn } from "@/lib/cn";
import {
  odkQueryClient,
  odkQueryKeys,
  setSharedQueryData,
} from "@/lib/queryClient";
import { showNotice } from "@/lib/workspaceToast";
import {
  Badge,
  Button,
  Input,
  NoticeBanner,
  SearchInput,
} from "@/components/odk-ui";

export type BotImprovementFilterStatus = "open" | "linked" | "resolved" | "all";

export interface BotImprovementsSnapshot {
  improvements: BotImprovementRow[];
  counts: BotImprovementCounts;
  /** False when connected to an older Hub that returns 404 for improvement routes. */
  supported: boolean;
}

export const EMPTY_BOT_IMPROVEMENTS_SNAPSHOT: BotImprovementsSnapshot = {
  improvements: [],
  counts: EMPTY_BOT_IMPROVEMENT_COUNTS,
  supported: true,
};

function isHttpStatus(err: unknown, status: number): boolean {
  if (!err || typeof err !== "object") return false;
  return (err as { status?: unknown }).status === status;
}

export async function fetchBotImprovementsSnapshot(
  opts: {
    spaceId?: string | null;
    botId?: string | null;
    status: BotImprovementFilterStatus;
  },
  signal?: AbortSignal,
): Promise<BotImprovementsSnapshot> {
  try {
    const res = await listBotImprovements(
      {
        status: opts.status,
        space_id: opts.spaceId ?? undefined,
        bot_id: opts.botId ?? undefined,
        limit: 100,
      },
      signal,
    );
    return {
      improvements: res.improvements,
      counts: res.counts,
      supported: true,
    };
  } catch (err) {
    if (isHttpStatus(err, 404)) {
      return {
        improvements: [],
        counts: EMPTY_BOT_IMPROVEMENT_COUNTS,
        supported: false,
      };
    }
    throw err;
  }
}

export function formatImprovementRelativeTime(
  epochMs: number | null | undefined,
  isZh: boolean,
  nowMs = Date.now(),
): string {
  if (!epochMs || !Number.isFinite(epochMs) || epochMs <= 0) return "";
  const normalizedMs = epochMs < 1_000_000_000_000 ? epochMs * 1000 : epochMs;
  const diffMs = Math.max(0, nowMs - normalizedMs);
  if (diffMs < 60_000) return isZh ? "刚刚" : "Just now";
  if (diffMs < 3_600_000) {
    const mins = Math.floor(diffMs / 60_000);
    return isZh ? `${mins} 分钟前` : `${mins}m ago`;
  }
  if (diffMs < 86_400_000) {
    const hrs = Math.floor(diffMs / 3_600_000);
    return isZh ? `${hrs} 小时前` : `${hrs}h ago`;
  }
  if (diffMs < 7 * 86_400_000) {
    const days = Math.floor(diffMs / 86_400_000);
    return isZh ? `${days} 天前` : `${days}d ago`;
  }
  const d = new Date(normalizedMs);
  const m = d.getMonth() + 1;
  const day = d.getDate();
  return isZh ? `${m}月${day}日` : `${m}/${day}`;
}

export function formatImprovementEventSource(
  source: string,
  isZh: boolean,
): string {
  switch ((source ?? "").trim().toLowerCase()) {
    case "user":
      return isZh ? "用户标记" : "User";
    case "bot":
      return isZh ? "Bot 自省" : "Bot";
    case "hub_reject":
      return isZh ? "任务打回" : "Rejected";
    case "hub_delivery_fail":
      return isZh ? "投递失败" : "Delivery failed";
    case "hub_routine_fail":
      return isZh ? "定时失败" : "Routine failed";
    default:
      return source || "Hub";
  }
}

export function filterImprovementsClientSide(
  rows: readonly BotImprovementRow[],
  query: string,
): BotImprovementRow[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return [...rows];
  const terms = trimmed.split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [...rows];
  return rows.filter((row) => {
    const haystack = [
      row.ref_code,
      row.area,
      formatImprovementAreaLabel(row.area, true),
      formatImprovementAreaLabel(row.area, false),
      row.key_label ?? "",
      row.observation,
      row.linked_work_item_ref ?? "",
      row.resolution_note ?? "",
    ]
      .join("\n")
      .toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

export function totalImprovementCount(counts: BotImprovementCounts): number {
  return (
    counts.open +
    counts.linked +
    counts.verifying +
    counts.resolved +
    counts.dismissed
  );
}

export interface BotImprovementsPanelProps {
  spaceId?: string | null;
  botId?: string | null;
  isZh?: boolean;
  initialStatus?: BotImprovementFilterStatus;
  initialData?: BotImprovementsListResponse | null;
  onFlashNotice?: (msg: string) => void;
  className?: string;
}

export function BotImprovementsPanel({
  spaceId = null,
  botId = null,
  isZh = true,
  initialStatus = "open",
  initialData = null,
  onFlashNotice,
  className,
}: BotImprovementsPanelProps): React.ReactElement {
  const [statusFilter, setStatusFilter] =
    useState<BotImprovementFilterStatus>(initialStatus);
  const [searchQuery, setSearchQuery] = useState("");
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});
  const [inlineAction, setInlineAction] = useState<{
    id: string;
    mode: "resolve" | "dismiss";
    draft: string;
  } | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [eventsById, setEventsById] = useState<
    Record<string, BotImprovementEventRow[]>
  >({});
  const [loadingEventsIds, setLoadingEventsIds] = useState<
    Record<string, boolean>
  >({});

  const queryKey = odkQueryKeys.botImprovements(
    spaceId ?? null,
    botId ?? null,
    statusFilter,
  );

  const initialSnapshot: BotImprovementsSnapshot | undefined = initialData
    ? {
        improvements: initialData.improvements,
        counts: initialData.counts,
        supported: true,
      }
    : undefined;

  const query = useQuery<BotImprovementsSnapshot>(
    {
      queryKey,
      staleTime: 15_000,
      initialData: statusFilter === initialStatus ? initialSnapshot : undefined,
      queryFn: ({ signal }) =>
        fetchBotImprovementsSnapshot(
          {
            spaceId: spaceId ?? null,
            botId: botId ?? null,
            status: statusFilter,
          },
          signal,
        ),
    },
    odkQueryClient,
  );

  useEffect(() => {
    setInlineAction(null);
    setExpandedIds({});
    setEventsById({});
    setLoadingEventsIds({});
  }, [spaceId, botId]);

  const notify = useCallback(
    (msg: string) => {
      if (onFlashNotice) {
        onFlashNotice(msg);
      } else {
        showNotice(msg);
      }
    },
    [onFlashNotice],
  );

  const loading = query.isPending && !query.data;
  const supported = query.data?.supported ?? true;
  const rows =
    query.data?.improvements ?? EMPTY_BOT_IMPROVEMENTS_SNAPSHOT.improvements;
  const counts = query.data?.counts ?? EMPTY_BOT_IMPROVEMENTS_SNAPSHOT.counts;

  const displayedRows = useMemo(
    () => filterImprovementsClientSide(rows, searchQuery),
    [rows, searchQuery],
  );

  const applyRowMutationLocally = useCallback(
    (updated: BotImprovementRow) => {
      setSharedQueryData<BotImprovementsSnapshot>(
        queryKey,
        (prev) => {
          const prevRow = prev.improvements.find((r) => r.id === updated.id);
          const nextCounts = { ...prev.counts };
          if (prevRow && prevRow.status !== updated.status) {
            nextCounts[prevRow.status] = Math.max(
              0,
              nextCounts[prevRow.status] - 1,
            );
            nextCounts[updated.status] = nextCounts[updated.status] + 1;
          }
          const matchesFilter =
            statusFilter === "all" || updated.status === statusFilter;
          const nextImprovements = matchesFilter
            ? prev.improvements.map((r) => (r.id === updated.id ? updated : r))
            : prev.improvements.filter((r) => r.id !== updated.id);
          return {
            ...prev,
            improvements: nextImprovements,
            counts: nextCounts,
          };
        },
        EMPTY_BOT_IMPROVEMENTS_SNAPSHOT,
      );
      void odkQueryClient.invalidateQueries({
        queryKey: ["odk", "hub", "bot-improvements"],
      });
    },
    [queryKey, statusFilter],
  );

  const handleConfirmInlineAction = useCallback(
    async (row: BotImprovementRow) => {
      if (!inlineAction || inlineAction.id !== row.id || busyIds[row.id]) return;
      const { mode, draft } = inlineAction;
      setBusyIds((prev) => ({ ...prev, [row.id]: true }));
      try {
        const updated =
          mode === "resolve"
            ? await resolveBotImprovement(row.id, draft.trim() || undefined)
            : await dismissBotImprovement(row.id, draft.trim() || undefined);
        applyRowMutationLocally(updated);
        setInlineAction(null);
        if (expandedIds[row.id]) {
          try {
            const detail = await getBotImprovement(row.id);
            setEventsById((prev) => ({ ...prev, [row.id]: detail.events }));
          } catch {
            // ignore background refresh errors
          }
        }
        notify(
          mode === "resolve"
            ? isZh
              ? `已标记解决 ${row.ref_code}`
              : `Resolved ${row.ref_code}`
            : isZh
              ? `已忽略 ${row.ref_code}`
              : `Dismissed ${row.ref_code}`,
        );
      } catch {
        notify(
          mode === "resolve"
            ? isZh
              ? "标记已解决失败，请重试"
              : "Failed to resolve improvement"
            : isZh
              ? "忽略失败，请重试"
              : "Failed to dismiss improvement",
        );
      } finally {
        setBusyIds((prev) => ({ ...prev, [row.id]: false }));
      }
    },
    [
      applyRowMutationLocally,
      busyIds,
      expandedIds,
      inlineAction,
      isZh,
      notify,
    ],
  );

  const handleToggleEvents = useCallback(
    async (rowId: string) => {
      const nextOpen = !expandedIds[rowId];
      setExpandedIds((prev) => ({ ...prev, [rowId]: nextOpen }));
      if (!nextOpen || eventsById[rowId]) return;
      setLoadingEventsIds((prev) => ({ ...prev, [rowId]: true }));
      try {
        const detail = await getBotImprovement(rowId);
        setEventsById((prev) => ({ ...prev, [rowId]: detail.events }));
      } catch {
        setEventsById((prev) => ({ ...prev, [rowId]: [] }));
      } finally {
        setLoadingEventsIds((prev) => ({ ...prev, [rowId]: false }));
      }
    },
    [eventsById, expandedIds],
  );

  if (loading) {
    return (
      <div
        data-testid="bot-improvements-loading"
        className="flex items-center gap-2 px-1 py-4 text-[13px] text-foreground-muted"
      >
        <Loader2 size={14} className="animate-spin" />
        <span>
          {isZh ? "正在加载改进线索…" : "Loading bot improvements…"}
        </span>
      </div>
    );
  }

  if (!supported) {
    return (
      <NoticeBanner
        tone="neutral"
        icon={<Flag size={15} className="text-foreground-muted" />}
        title={
          isZh
            ? "当前 Hub 版本暂不支持改进线索库"
            : "Improvement registry requires a newer Hub"
        }
        description={
          isZh
            ? "升级 Hub 后即可查看和跟进 Bot 自省与用户标记的改进线索。"
            : "Upgrade your Hub to view and track bot self-reflection and user-flagged improvements."
        }
        data-testid="bot-improvements-unsupported-banner"
      />
    );
  }

  const allCount = totalImprovementCount(counts);

  return (
    <div
      data-testid="bot-improvements-panel"
      className={cn("flex flex-col gap-3", className)}
    >
      {/* Header + Filter pills */}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            className="flex flex-wrap items-center gap-1.5"
            data-testid="bot-improvements-status-filters"
          >
            {(
              [
                {
                  id: "open" as const,
                  label: isZh
                    ? `待处理 (${counts.open})`
                    : `Open (${counts.open})`,
                },
                {
                  id: "linked" as const,
                  label: isZh
                    ? `已关联 (${counts.linked})`
                    : `Linked (${counts.linked})`,
                },
                {
                  id: "resolved" as const,
                  label: isZh
                    ? `已解决 (${counts.resolved})`
                    : `Resolved (${counts.resolved})`,
                },
                {
                  id: "all" as const,
                  label: isZh ? `全部 (${allCount})` : `All (${allCount})`,
                },
              ] as const
            ).map((opt) => (
              <Button
                key={opt.id}
                variant={statusFilter === opt.id ? "default" : "outline"}
                size="xs"
                className="rounded-full"
                onClick={() => setStatusFilter(opt.id)}
                data-testid={`improvement-filter-${opt.id}`}
              >
                {opt.label}
              </Button>
            ))}
          </div>

          <Button
            variant="ghost"
            size="xs"
            onClick={() => void query.refetch()}
            data-testid="bot-improvements-refresh-btn"
            className="gap-1 text-foreground-muted"
          >
            <RefreshCw size={12} />
            <span>{isZh ? "刷新" : "Refresh"}</span>
          </Button>
        </div>

        <div className="flex items-center gap-1.5">
          <SearchInput
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              isZh
                ? "搜索改进线索（编号 / 分类 / 描述 / 关联任务）…"
                : "Search improvements (ref, area, observation, work item)…"
            }
            groupClassName="flex-1"
            data-testid="bot-improvements-search"
          />
          {searchQuery ? (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setSearchQuery("")}
              title={isZh ? "清空搜索" : "Clear search"}
            >
              <X size={12} />
            </Button>
          ) : null}
        </div>
      </div>

      {query.isError ? (
        <NoticeBanner
          tone="danger"
          icon={<AlertTriangle size={15} className="text-danger" />}
          title={
            isZh ? "加载改进线索失败" : "Failed to load bot improvements"
          }
          description={
            query.error instanceof Error
              ? query.error.message
              : isZh
                ? "请检查 Hub 连接后重试。"
                : "Check your Hub connection and try again."
          }
          data-testid="bot-improvements-error-banner"
        />
      ) : displayedRows.length === 0 ? (
        <div
          data-testid="bot-improvements-empty"
          className="rounded-xl border border-dashed border-border-outline bg-background/60 p-4 text-[12.5px] leading-relaxed text-foreground-muted"
        >
          {searchQuery.trim()
            ? isZh
              ? `没有找到与「${searchQuery.trim()}」匹配的改进线索。`
              : `No improvements matching "${searchQuery.trim()}".`
            : statusFilter === "open"
              ? isZh
                ? "当前没有待处理的改进线索。你可以在对话回复下点击「需要改进」随时登记。"
                : "No open improvements. Flag any assistant reply with “Needs improvement” to log one."
              : statusFilter === "linked"
                ? isZh
                  ? "暂无已关联任务的改进线索。"
                  : "No linked improvements yet."
                : statusFilter === "resolved"
                  ? isZh
                    ? "暂无已解决的改进线索。"
                    : "No resolved improvements yet."
                  : isZh
                    ? "暂无改进线索记录。"
                    : "No improvements recorded yet."}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {displayedRows.map((row) => {
            const busy = Boolean(busyIds[row.id]);
            const canAct =
              row.status === "open" ||
              row.status === "linked" ||
              row.status === "verifying";
            const activeInline =
              inlineAction?.id === row.id ? inlineAction : null;
            const eventsOpen = Boolean(expandedIds[row.id]);
            const eventsLoading = Boolean(loadingEventsIds[row.id]);
            const events = eventsById[row.id];

            return (
              <div
                key={row.id}
                data-testid={`improvement-card-${row.ref_code}`}
                className="flex flex-col gap-2 rounded-[10px] border border-border-outline bg-background px-3 py-2.5"
              >
                {/* Badges row */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge
                    variant="mono"
                    size="sm"
                    data-testid="improvement-ref-badge"
                  >
                    {row.ref_code}
                  </Badge>
                  <Badge
                    variant="brand"
                    size="sm"
                    data-testid="improvement-area-badge"
                  >
                    {formatImprovementAreaLabel(row.area, isZh)}
                  </Badge>
                  {row.severity === "urgent" ? (
                    <Badge
                      variant="danger"
                      size="sm"
                      data-testid="improvement-urgent-badge"
                    >
                      {isZh ? "紧急" : "Urgent"}
                    </Badge>
                  ) : null}
                  {statusFilter === "all" ||
                  row.status === "verifying" ||
                  row.status === "dismissed" ? (
                    <Badge variant="neutral" size="sm">
                      {formatImprovementStatusLabel(row.status, isZh)}
                    </Badge>
                  ) : null}
                  {row.linked_work_item_ref ? (
                    <Badge
                      variant="outline"
                      size="sm"
                      className="gap-1 font-mono"
                      data-testid={`improvement-linked-ref-${row.ref_code}`}
                    >
                      <Link2 size={10} />
                      {row.linked_work_item_ref}
                    </Badge>
                  ) : null}
                  {row.key_label ? (
                    <span className="truncate font-mono text-[11px] text-foreground-muted">
                      {row.key_label}
                    </span>
                  ) : null}
                </div>

                {/* Observation body */}
                <div className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-foreground">
                  {row.observation}
                </div>

                {/* Resolution / dismiss note */}
                {row.resolution_note?.trim() ? (
                  <div
                    data-testid={`improvement-resolution-note-${row.ref_code}`}
                    className="border-l-2 border-border-outline pl-2.5 text-[11.5px] leading-relaxed text-foreground-muted"
                  >
                    {row.status === "dismissed"
                      ? isZh
                        ? `忽略原因：${row.resolution_note}`
                        : `Dismiss reason: ${row.resolution_note}`
                      : isZh
                        ? `解决说明：${row.resolution_note}`
                        : `Resolution: ${row.resolution_note}`}
                  </div>
                ) : null}

                {/* Occurrence / bot / task counts + last seen */}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-foreground-muted">
                  <span
                    className="inline-flex items-center gap-1 font-mono tabular-nums"
                    data-testid={`improvement-occurrences-${row.ref_code}`}
                  >
                    <Repeat size={10} />
                    {isZh
                      ? `出现 ${row.occurrence_count} 次`
                      : `${row.occurrence_count}x`}
                  </span>
                  <span
                    className="inline-flex items-center gap-1 font-mono tabular-nums"
                    data-testid={`improvement-bots-count-${row.ref_code}`}
                  >
                    <Bot size={10} />
                    {isZh
                      ? `${row.distinct_bots_count} 个 Bot`
                      : `${row.distinct_bots_count} bot${row.distinct_bots_count === 1 ? "" : "s"}`}
                  </span>
                  <span
                    className="inline-flex items-center gap-1 font-mono tabular-nums"
                    data-testid={`improvement-tasks-count-${row.ref_code}`}
                  >
                    <ClipboardList size={10} />
                    {isZh
                      ? `${row.distinct_tasks_count} 个任务`
                      : `${row.distinct_tasks_count} task${row.distinct_tasks_count === 1 ? "" : "s"}`}
                  </span>
                  {row.last_seen_at ? (
                    <span className="tabular-nums">
                      {formatImprovementRelativeTime(row.last_seen_at, isZh)}
                    </span>
                  ) : null}
                </div>

                {/* Action bar */}
                <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-border-outline/60 pt-2">
                  <div className="flex flex-wrap items-center gap-1">
                    {canAct ? (
                      <>
                        <Button
                          variant={
                            activeInline?.mode === "resolve"
                              ? "outline"
                              : "ghost"
                          }
                          size="xs"
                          disabled={busy}
                          onClick={() =>
                            setInlineAction((prev) =>
                              prev?.id === row.id && prev.mode === "resolve"
                                ? null
                                : { id: row.id, mode: "resolve", draft: "" },
                            )
                          }
                          data-testid={`improvement-resolve-btn-${row.ref_code}`}
                          className="h-6 gap-1 px-2 text-[11.5px]"
                        >
                          <CheckCircle2 size={11} />
                          <span>{isZh ? "标记已解决" : "Resolve"}</span>
                        </Button>
                        <Button
                          variant={
                            activeInline?.mode === "dismiss"
                              ? "outline"
                              : "ghost"
                          }
                          size="xs"
                          disabled={busy}
                          onClick={() =>
                            setInlineAction((prev) =>
                              prev?.id === row.id && prev.mode === "dismiss"
                                ? null
                                : { id: row.id, mode: "dismiss", draft: "" },
                            )
                          }
                          data-testid={`improvement-dismiss-btn-${row.ref_code}`}
                          className="h-6 gap-1 px-2 text-[11.5px] text-foreground-muted"
                        >
                          <X size={11} />
                          <span>{isZh ? "忽略" : "Dismiss"}</span>
                        </Button>
                      </>
                    ) : null}
                  </div>

                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => void handleToggleEvents(row.id)}
                    data-testid={`improvement-events-toggle-${row.ref_code}`}
                    className="h-6 gap-1 px-1.5 text-[11px] text-foreground-muted"
                  >
                    {eventsOpen ? (
                      <ChevronDown size={11} />
                    ) : (
                      <ChevronRight size={11} />
                    )}
                    <History size={11} />
                    <span>{isZh ? "最近记录" : "Events"}</span>
                  </Button>
                </div>

                {/* Inline resolve / dismiss confirmation bar */}
                {activeInline ? (
                  <div
                    data-testid={`improvement-inline-action-${row.ref_code}`}
                    className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border-outline bg-surface p-2"
                  >
                    <Input
                      size="sm"
                      value={activeInline.draft}
                      onChange={(e) =>
                        setInlineAction((prev) =>
                          prev ? { ...prev, draft: e.target.value } : prev,
                        )
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void handleConfirmInlineAction(row);
                        } else if (e.key === "Escape") {
                          setInlineAction(null);
                        }
                      }}
                      placeholder={
                        activeInline.mode === "resolve"
                          ? isZh
                            ? "可选：写一句解决说明…"
                            : "Optional: resolution note…"
                          : isZh
                            ? "可选：写一句忽略原因…"
                            : "Optional: reason for dismissing…"
                      }
                      className="min-w-[160px] flex-1"
                      data-testid={`improvement-inline-input-${row.ref_code}`}
                    />
                    <Button
                      variant={
                        activeInline.mode === "dismiss"
                          ? "destructive-outline"
                          : "primary"
                      }
                      size="xs"
                      disabled={busy}
                      onClick={() => void handleConfirmInlineAction(row)}
                      data-testid={`improvement-inline-confirm-${row.ref_code}`}
                    >
                      {activeInline.mode === "resolve"
                        ? isZh
                          ? "确认解决"
                          : "Confirm resolve"
                        : isZh
                          ? "确认忽略"
                          : "Confirm dismiss"}
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => setInlineAction(null)}
                    >
                      {isZh ? "取消" : "Cancel"}
                    </Button>
                  </div>
                ) : null}

                {/* Expandable recent events timeline */}
                {eventsOpen ? (
                  <div
                    data-testid={`improvement-events-panel-${row.ref_code}`}
                    className="flex flex-col gap-1.5 border-t border-border-outline/60 pt-2"
                  >
                    {eventsLoading ? (
                      <div className="flex items-center gap-1.5 text-[11.5px] text-foreground-muted">
                        <Loader2 size={11} className="animate-spin" />
                        <span>
                          {isZh ? "加载记录…" : "Loading recent events…"}
                        </span>
                      </div>
                    ) : !events || events.length === 0 ? (
                      <div className="text-[11.5px] text-foreground-muted">
                        {isZh ? "暂无详细记录" : "No events yet"}
                      </div>
                    ) : (
                      events.map((ev) => (
                        <div
                          key={ev.id}
                          className="flex items-start justify-between gap-2 text-[11.5px] leading-snug"
                        >
                          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                            <Badge variant="neutral" size="sm">
                              {formatImprovementEventSource(ev.source, isZh)}
                            </Badge>
                            {ev.bot_handle ? (
                              <span className="font-mono text-[11px] text-foreground-secondary">
                                @{ev.bot_handle}
                              </span>
                            ) : null}
                            {ev.work_item_ref ? (
                              <Badge variant="mono" size="sm">
                                {ev.work_item_ref}
                              </Badge>
                            ) : null}
                            {ev.evidence_ref ? (
                              <span className="font-mono text-[10.5px] text-foreground-muted">
                                {ev.evidence_ref}
                              </span>
                            ) : null}
                            {ev.note?.trim() ? (
                              <span className="text-foreground-secondary">
                                {ev.note}
                              </span>
                            ) : null}
                          </div>
                          <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-foreground-muted">
                            {formatImprovementRelativeTime(ev.created_at, isZh)}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default BotImprovementsPanel;
