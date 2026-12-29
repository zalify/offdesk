import React, { useEffect, useMemo, useState } from "react";
import type { CloudTaskItem } from "@offdesk/shared";
import { useQuery } from "@tanstack/react-query";
import { isImeComposingEvent } from "@/lib/imeGuard";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Loader2,
  MessageSquare,
  RotateCcw,
  Send,
  X,
  ChevronRight,
} from "lucide-react";
import { chatTaskGroups, type NamedTask } from "@/lib/chatTaskMentions";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import {
  acceptWorkItem,
  commentWorkItem,
  getWorkItem,
  listWorkItems,
  rejectWorkItem,
  workItemRef,
  type WorkItem,
  type WorkItemDetail,
  type WorkItemStatus,
} from "@/lib/terminalBotsApi";
import {
  answerBotAsk,
  isBotAskAlreadyClosedError,
  skipBotAsk,
  type BotAskInfo,
} from "@/lib/botAsksApi";
import { odkQueryClient, odkQueryKeys, setSharedQueryData } from "@/lib/queryClient";
import { findLinkedCloudTask, findLinkedWorkItem, type WorkItemLink } from "@/lib/workItemLinks";
import { WorkItemActivityFeed } from "./WorkItemActivityFeed.web";
import {
  Badge,
  Button,
  Input,
  NavRow,
  StatusDot,
  type StatusDotTone,
} from "@/components/odk-ui";

export interface PrecisionWorkItemDetailProps {
  /** The task to open. */
  link?: WorkItemLink | null;
  /** Optional Agent/Bot id to scope the list view to the active Bot conversation. */
  botId?: string | null;
  /** Active conversation reference (e.g. `ODK-27`) so stage tasks stay scoped to this thread. */
  threadRef?: string | null;
  onSelectItem?: (link: WorkItemLink | null) => void;
  /** The task the conversation was started on: shown first. */
  conversationTask?: CloudTaskItem | null;
  /** Tasks on Offdesk Cloud. An item that is one of them opens on the task's own page. */
  cloudTasks?: readonly CloudTaskItem[];
  onOpenCloudTask?: (task: CloudTaskItem) => void;
  /** The tasks the conversation names (refs and ids, the latest first). */
  chatTaskKeys?: readonly string[];
  /** The agent's own chat: everything it has is listed. One it has for a task lists that apart. */
  ownChat?: boolean;
  /** Whose the other tasks are. */
  agentName?: string | null;
}

const CLOUD_STATUS: Record<string, { zh: string; en: string; dot: StatusDotTone }> = {
  "not-started": { zh: "未开始", en: "Not started", dot: "idle" },
  "in-progress": { zh: "进行中", en: "In progress", dot: "run" },
  "in-review": { zh: "待审核", en: "In review", dot: "wa" },
  done: { zh: "已完成", en: "Done", dot: "ok" },
  canceled: { zh: "已取消", en: "Canceled", dot: "idle" },
};

/** A group of tasks under the ones the chat is about, closed until asked for. */
function FoldedTasks({
  testId,
  label,
  count,
  children,
}: {
  testId: string;
  label: string;
  count: number;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  if (count === 0) return null;
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        data-testid={testId}
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
        className="mt-1.5 justify-start gap-1.5 px-1.5 text-foreground-muted"
      >
        <ChevronRight size={14} className={cn("transition-transform", open && "rotate-90")} />
        <span>{label}</span>
        <span className="tabular-nums">{count}</span>
      </Button>
      {open ? children : null}
    </>
  );
}

function getStatusMeta(
  status: WorkItemStatus,
  isZh: boolean,
): { label: string; dot: StatusDotTone } {
  switch (status) {
    case "working":
      return { label: isZh ? "进行中" : "In progress", dot: "run" };
    case "review":
      return { label: isZh ? "待审核" : "In review", dot: "wa" };
    case "needs_you":
      return { label: isZh ? "等你" : "Needs you", dot: "err" };
    case "waiting":
      return { label: isZh ? "等待中" : "Waiting", dot: "wa" };
    case "done":
      return { label: isZh ? "已完成" : "Done", dot: "ok" };
    case "canceled":
      return { label: isZh ? "已取消" : "Canceled", dot: "idle" };
    case "planned":
    default:
      return { label: isZh ? "未开始" : "Not started", dot: "idle" };
  }
}

function formatEventTime(ms: number): string {
  if (!ms) return "";
  return new Date(ms).toLocaleString([], {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** How often an open item's activity refreshes (the Hub pushes no work-item events). */
const DETAIL_REFRESH_MS = 15_000;
const EMPTY_ITEMS: WorkItem[] = [];

export function PrecisionWorkItemDetail({
  link = null,
  botId,
  threadRef,
  onSelectItem,
  conversationTask,
  cloudTasks,
  onOpenCloudTask,
  chatTaskKeys,
  ownChat = true,
  agentName,
}: PrecisionWorkItemDetailProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const [actionError, setActionError] = useState<string | null>(null);
  const [answeringAskId, setAnsweringAskId] = useState<string | null>(null);
  const [askError, setAskError] = useState<string | null>(null);

  const [reviewNote, setReviewNote] = useState("");
  const [commentDraft, setCommentDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const listQuery = useQuery<WorkItem[], Error>(
    {
      queryKey: odkQueryKeys.hubWorkItems(),
      queryFn: ({ signal }) => listWorkItems({ includeClosed: true }, signal),
    },
    odkQueryClient,
  );
  const items = Array.isArray(listQuery.data) ? listQuery.data : EMPTY_ITEMS;
  const listLoading = listQuery.isPending;

  const linked = useMemo(() => (link ? findLinkedWorkItem(link, items) : null), [link, items]);
  const matchedItem = linked?.item ?? null;
  // An agent links a task it just made: the list here may be from before that
  const unsure = Boolean(link) && !linked?.sure;
  useEffect(() => {
    if (unsure) void odkQueryClient.invalidateQueries({ queryKey: odkQueryKeys.hubWorkItems() });
  }, [link, unsure]);
  const linkedCloudTask = useMemo(
    () => (link && !matchedItem ? findLinkedCloudTask(link, cloudTasks ?? []) : null),
    [cloudTasks, link, matchedItem],
  );

  // The Hub finds one by its id, its ref or its number, also when the list doesn't have it
  const detailTargetId = matchedItem?.id ?? link?.key ?? "";

  const detailQuery = useQuery<WorkItemDetail, Error>(
    {
      queryKey: odkQueryKeys.hubWorkItem(detailTargetId),
      queryFn: ({ signal }) => getWorkItem(detailTargetId, signal),
      enabled: Boolean(detailTargetId),
      refetchInterval: DETAIL_REFRESH_MS,
      retry: false,
    },
    odkQueryClient,
  );
  const detail = detailTargetId ? (detailQuery.data ?? null) : null;
  const detailLoading = detailQuery.isPending || detailQuery.isFetching;
  const queryError = listQuery.error ?? detailQuery.error ?? null;
  const isNotFoundError =
    detailQuery.error != null &&
    /\b404\b|not found/i.test(detailQuery.error.message || "");
  const error =
    actionError ??
    (queryError && !isNotFoundError
      ? queryError.message ||
        (isZh ? "无法加载 Hub 任务" : "Failed to load Hub work items")
      : null);

  const loadList = () =>
    odkQueryClient.invalidateQueries({ queryKey: odkQueryKeys.hubWorkItems() });
  const loadDetail = (id: string) =>
    odkQueryClient.invalidateQueries({ queryKey: odkQueryKeys.hubWorkItem(id) });

  /** An ask answered or skipped here leaves the chat's open cards too. */
  const dropOpenAsk = (askId: string) =>
    setSharedQueryData<BotAskInfo[]>(
      odkQueryKeys.hubBotAsks(),
      (prev) => prev.filter((a) => a.id !== askId),
      [],
    );

  const handleAsk = async (
    ask: BotAskInfo,
    action: "answer" | "skip",
    payload?: { option_id?: string; text?: string },
  ) => {
    if (answeringAskId) return;
    setAnsweringAskId(ask.id);
    setAskError(null);
    try {
      if (action === "answer") await answerBotAsk(ask.id, payload ?? {});
      else await skipBotAsk(ask.id);
      dropOpenAsk(ask.id);
    } catch (err) {
      if (isBotAskAlreadyClosedError(err)) {
        dropOpenAsk(ask.id);
      } else {
        setAskError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setAnsweringAskId(null);
      await Promise.all([
        loadList(),
        loadDetail(ask.item_id ?? detail?.id ?? detailTargetId),
        ...(detailTargetId && ask.item_id && ask.item_id !== detailTargetId
          ? [loadDetail(detailTargetId)]
          : []),
      ]);
    }
  };

  const handleReviewAction = async (action: "accept" | "reject") => {
    if (!detail || submitting) return;
    const note =
      reviewNote.trim() ||
      (action === "accept"
        ? isZh
          ? "通过"
          : "Approved"
        : isZh
          ? "请按意见修改"
          : "Please revise");
    setSubmitting(true);
    try {
      if (action === "accept") {
        await acceptWorkItem(detail.id, note);
      } else {
        await rejectWorkItem(detail.id, note);
      }
      setReviewNote("");
      setActionError(null);
      await Promise.all([
        loadList(),
        loadDetail(detail.id),
        ...(detailTargetId && detailTargetId !== detail.id ? [loadDetail(detailTargetId)] : []),
      ]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleComment = async () => {
    if (!detail || !commentDraft.trim() || submitting) return;
    setSubmitting(true);
    try {
      await commentWorkItem(detail.id, commentDraft.trim());
      setCommentDraft("");
      setActionError(null);
      await Promise.all([
        loadDetail(detail.id),
        ...(detailTargetId && detailTargetId !== detail.id ? [loadDetail(detailTargetId)] : []),
      ]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  // Scoped list for overview when no task is open:
  // never dump unrelated global Hub tasks inside a conversation stage.
  const isThreadScoped = Boolean(botId || threadRef);
  const groups = useMemo(
    () =>
      chatTaskGroups({
        items,
        cloudTasks: cloudTasks ?? [],
        keys: chatTaskKeys ?? [],
        botId,
        ownChat,
        threadRef,
        currentRef: conversationTask?.ref,
      }),
    [botId, chatTaskKeys, cloudTasks, conversationTask?.ref, items, ownChat, threadRef],
  );
  // Outside a conversation: every task, as before
  const everyItem = useMemo(
    () => [...items].sort((x, y) => y.updated_at - x.updated_at),
    [items],
  );
  const cloudTaskByRef = useMemo(
    () => new Map((cloudTasks ?? []).map((task) => [task.ref, task])),
    [cloudTasks],
  );
  // The same number as on the tab: what is still open
  const listCount = isThreadScoped
    ? groups.open.length + (conversationTask ? 1 : 0)
    : everyItem.length;
  const taskRow = (row: {
    key: string;
    ref: string;
    title: string;
    dot: StatusDotTone;
    label: string;
    onOpen: () => void;
  }) => (
    <NavRow
      key={row.key}
      density="comfortable"
      data-testid={`work-item-row-${row.ref}`}
      onClick={row.onOpen}
      trailing={
        <Badge variant="outline">
          <StatusDot tone={row.dot} size="xs" />
          {row.label}
        </Badge>
      }
      className={cn(
        "rounded-xl border-transparent bg-background px-3 py-2.5",
        "hover:border-border-outline hover:bg-surface-hover/50",
      )}
    >
      <span className="shrink-0 font-mono text-xs font-semibold text-brand">{row.ref}</span>
      <span className="truncate text-[13px] font-medium text-foreground">{row.title}</span>
    </NavRow>
  );
  const itemRow = (item: WorkItem) => {
    const meta = getStatusMeta(item.status, isZh);
    return taskRow({
      key: item.id,
      ref: workItemRef(item),
      title: item.title,
      dot: meta.dot,
      label: meta.label,
      onOpen: () => {
        const task = cloudTaskByRef.get(workItemRef(item));
        if (task && onOpenCloudTask) onOpenCloudTask(task);
        else onSelectItem?.({ key: item.id });
      },
    });
  };
  const namedRow = (named: NamedTask) => {
    if (named.kind === "item") return itemRow(named.item);
    const { task } = named;
    const meta = CLOUD_STATUS[task.status] ?? CLOUD_STATUS["not-started"];
    return taskRow({
      key: task.id,
      ref: task.ref,
      title: task.title,
      dot: meta.dot,
      label: isZh ? meta.zh : meta.en,
      onOpen: () => onOpenCloudTask?.(task),
    });
  };
  const nothing =
    !conversationTask &&
    (isThreadScoped
      ? groups.open.length + groups.closed.length + groups.others.length === 0
      : everyItem.length === 0);

  // ── One task ──────────────────────────────────────────────────────────────
  if (link) {
    const active = detail ?? matchedItem;
    const statusMeta = active ? getStatusMeta(active.status, isZh) : null;

    return (
      <div
        data-testid="precision-work-item-detail"
        className="flex h-full min-h-0 flex-col bg-surface font-sans text-foreground"
      >
        {/* 40px flush sub-header */}
        <div className="box-border flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-surface px-3">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => onSelectItem?.(null)}
              title={isZh ? "返回任务列表" : "Back to work items"}
            >
              <ArrowLeft size={14} strokeWidth={1.8} />
            </Button>
            <span className="font-mono text-xs font-semibold text-foreground">
              {active ? workItemRef(active) : null}
            </span>
            {statusMeta ? (
              <Badge variant="outline">
                <StatusDot tone={statusMeta.dot} size="xs" />
                {statusMeta.label}
              </Badge>
            ) : null}
          </div>
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={() => {
              void loadList();
              if (detailTargetId) void loadDetail(detailTargetId);
            }}
            title={isZh ? "刷新" : "Refresh"}
          >
            <RotateCcw size={13} strokeWidth={1.8} />
          </Button>
        </div>

        {/* Scrollable detail body */}
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-6 pt-4">
          {listLoading || ((detailLoading || listQuery.isFetching) && !active) ? (
            <div className="flex items-center gap-2 py-4 text-[13px] text-foreground-muted">
              <Loader2 size={14} className="animate-spin" />
              <span>{isZh ? "正在加载任务…" : "Loading the task…"}</span>
            </div>
          ) : !active && linkedCloudTask ? (
            <NavRow
              density="comfortable"
              onClick={() => onOpenCloudTask?.(linkedCloudTask)}
              className="rounded-xl border-transparent bg-background px-3 py-2.5"
            >
              <span className="shrink-0 font-mono text-xs font-semibold text-brand">
                {linkedCloudTask.ref}
              </span>
              <span className="truncate text-[13px] font-medium text-foreground">
                {linkedCloudTask.title}
              </span>
            </NavRow>
          ) : !active ? (
            <div className="flex flex-col gap-2 rounded-xl bg-background p-4 text-[13px] text-foreground-secondary">
              <div className="font-medium text-foreground">
                {isZh ? "没找到这个任务" : "Task not found"}
              </div>
              <div className="text-foreground-muted">
                {error ??
                  (isZh
                    ? "它可能在另一台电脑上，或者已经删除。"
                    : "It may be on another computer, or deleted.")}
              </div>
            </div>
          ) : (
            <>
              {/* Title & metadata */}
              <div className="flex flex-col gap-1.5">
                <h2 className="m-0 text-base font-semibold leading-snug text-foreground">
                  {active.title}
                </h2>
                <div className="flex flex-wrap items-center gap-2 text-xs text-foreground-muted">
                  {active.requested_by_name ? (
                    <span>
                      {isZh ? "发起：" : "Requested by "}
                      <strong className="font-medium text-foreground-secondary">
                        {active.requested_by_name}
                      </strong>
                    </span>
                  ) : null}
                  {active.kind ? (
                    <Badge variant="mono">{active.kind}</Badge>
                  ) : null}
                  <span>{formatEventTime(active.updated_at)}</span>
                </div>
              </div>

              {error ? (
                <div className="rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">
                  {error}
                </div>
              ) : null}

              {/* Acceptance criteria (done_means) */}
              {active.done_means ? (
                <div className="flex flex-col gap-1.5 rounded-xl bg-background p-3.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground-secondary">
                    <CheckCircle2 size={13} strokeWidth={1.8} />
                    <span>{isZh ? "验收标准" : "Definition of done"}</span>
                  </div>
                  <div className="whitespace-pre-wrap text-[13px] leading-relaxed text-foreground">
                    {active.done_means}
                  </div>
                </div>
              ) : null}

              {/* Description body */}
              {active.body ? (
                <div className="flex flex-col gap-1.5">
                  <div className="text-xs font-semibold text-foreground-secondary">
                    {isZh ? "任务详情" : "Description"}
                  </div>
                  <div className="whitespace-pre-wrap rounded-xl bg-background p-3.5 text-[13px] leading-relaxed text-foreground">
                    {active.body}
                  </div>
                </div>
              ) : null}

              {/* Review actions when in review */}
              {active.status === "review" ? (
                <div className="flex flex-col gap-2.5 rounded-xl border border-border-outline bg-background p-3.5">
                  <div className="text-xs font-semibold text-foreground">
                    {isZh ? "审核" : "Review"}
                  </div>
                  <Input
                    size="sm"
                    value={reviewNote}
                    onChange={(e) => setReviewNote(e.target.value)}
                    placeholder={
                      isZh
                        ? "审核备注或修改意见（可选）…"
                        : "Note or what to change (optional)…"
                    }
                  />
                  <div className="flex items-center gap-2">
                    <Button
                      variant="default"
                      size="sm"
                      disabled={submitting}
                      onClick={() => void handleReviewAction("accept")}
                    >
                      <Check size={13} strokeWidth={2} />
                      <span>{isZh ? "通过" : "Approve"}</span>
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={submitting}
                      onClick={() => void handleReviewAction("reject")}
                    >
                      <X size={13} strokeWidth={2} />
                      <span>{isZh ? "退回修改" : "Request changes"}</span>
                    </Button>
                  </div>
                </div>
              ) : null}

              {/* Close note if closed */}
              {active.close_note ? (
                <div className="rounded-xl bg-background px-3.5 py-2.5 text-[13px] text-foreground-secondary">
                  <span className="mr-1.5 font-semibold text-foreground">
                    {isZh ? "结单备注：" : "Close note: "}
                  </span>
                  {active.close_note}
                </div>
              ) : null}

              {/* Event timeline */}
              {detail?.events && detail.events.length > 0 ? (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground-secondary">
                    <MessageSquare size={13} strokeWidth={1.8} />
                    <span>
                      {isZh
                        ? `动态与评论 (${detail.events.length})`
                        : `Activity (${detail.events.length})`}
                    </span>
                  </div>
                  <WorkItemActivityFeed
                    events={detail.events}
                    isZh={isZh}
                    answeringAskId={answeringAskId}
                    askError={askError}
                    onAnswerAsk={(ask, payload) => void handleAsk(ask, "answer", payload)}
                    onSkipAsk={(ask) => void handleAsk(ask, "skip")}
                  />
                </div>
              ) : null}
            </>
          )}
        </div>

        {/* Bottom comment bar */}
        {detail ? (
          <div className="flex shrink-0 items-center gap-2 border-t border-border-outline bg-surface px-3.5 py-2.5">
            <Input
              size="sm"
              value={commentDraft}
              onChange={(e) => setCommentDraft(e.target.value)}
              onKeyDown={(e) => {
                if (isImeComposingEvent(e)) return;
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void handleComment();
                }
              }}
              placeholder={isZh ? "添加任务评论或补充说明…" : "Add a comment…"}
              className="flex-1"
            />
            <Button
              variant="outline"
              size="sm"
              disabled={submitting || !commentDraft.trim()}
              onClick={() => void handleComment()}
            >
              <Send size={13} strokeWidth={1.8} />
              <span>{isZh ? "发送" : "Send"}</span>
            </Button>
          </div>
        ) : null}
      </div>
    );
  }

  // ── List overview when Task tab opened directly without a specific task ────
  return (
    <div
      data-testid="precision-work-items-list"
      className="flex h-full min-h-0 flex-col bg-surface font-sans text-foreground"
    >
      <div className="box-border flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-surface px-3.5">
        <span className="text-[13px] font-semibold text-foreground">
          {isThreadScoped
            ? isZh
              ? `关联任务 (${listCount})`
              : `Linked Tasks (${listCount})`
            : isZh
              ? `任务 (${listCount})`
              : `Tasks (${listCount})`}
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          onClick={() => void loadList()}
          title={isZh ? "刷新任务" : "Refresh"}
        >
          <RotateCcw size={13} strokeWidth={1.8} />
        </Button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto p-3">
        {conversationTask ? (
          <NavRow
            density="comfortable"
            data-testid="conversation-task"
            onClick={() => onOpenCloudTask?.(conversationTask)}
            trailing={
              <Badge variant="outline">
                {isZh ? "当前任务" : "This conversation"}
              </Badge>
            }
            className="rounded-xl border-border-outline bg-background px-3 py-2.5 hover:bg-surface-hover/50"
          >
            <span className="shrink-0 font-mono text-xs font-semibold text-brand">
              {conversationTask.ref}
            </span>
            <span className="truncate text-[13px] font-medium text-foreground">
              {conversationTask.title}
            </span>
          </NavRow>
        ) : null}
        {listLoading ? (
          <div className="flex items-center gap-2 px-1 py-4 text-[13px] text-foreground-muted">
            <Loader2 size={14} className="animate-spin" />
            <span>{isZh ? "正在加载任务…" : "Loading tasks…"}</span>
          </div>
        ) : nothing ? (
          <div className="rounded-xl bg-background p-4 text-[13px] text-foreground-muted">
            {isThreadScoped
              ? isZh
                ? `当前对话${threadRef ? `（${threadRef}）` : ""}暂无关联任务。对话里提到或新建的任务会出现在这里。`
                : `No tasks linked to this conversation${threadRef ? ` (${threadRef})` : ""} yet. Tasks named or made in the chat show up here.`
              : isZh
                ? "还没有任务。智能体接下的事会出现在这里。"
                : "No tasks yet. What your agents take on shows up here."}
          </div>
        ) : isThreadScoped ? (
          <>
            {groups.open.map(namedRow)}
            <FoldedTasks
              testId="chat-tasks-closed"
              label={isZh ? "已完成" : "Done"}
              count={groups.closed.length}
            >
              {groups.closed.map(namedRow)}
            </FoldedTasks>
            <FoldedTasks
              testId="chat-tasks-others"
              label={
                isZh
                  ? `${agentName?.trim() || "这位 AI 员工"}的其他任务`
                  : `${agentName?.trim() || "This agent"}'s other tasks`
              }
              count={groups.others.length}
            >
              {groups.others.map(itemRow)}
            </FoldedTasks>
          </>
        ) : (
          everyItem.map(itemRow)
        )}
      </div>
    </div>
  );
}

export default PrecisionWorkItemDetail;
