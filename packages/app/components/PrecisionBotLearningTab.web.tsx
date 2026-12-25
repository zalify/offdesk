import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Flag,
  GraduationCap,
  History,
  Loader2,
  RotateCcw,
  ThumbsDown,
  ThumbsUp,
  X,
} from "lucide-react";
import {
  dismissBotLesson,
  EMPTY_LESSON_COUNTS,
  filterLessonsClientSide,
  formatLessonSourceHost,
  getBotLessonDetail,
  isSafeHttpUrl,
  listBotLessons,
  recordLessonFeedback,
  restoreBotLesson,
  type LessonCounts,
  type LessonEventRow,
  type LessonRow,
  type LessonStatus,
} from "@/lib/botLearningApi";
import { useI18n } from "@/lib/i18n";
import {
  odkQueryClient,
  odkQueryKeys,
  setSharedQueryData,
} from "@/lib/queryClient";
import {
  Badge,
  Button,
  Input,
  NoticeBanner,
  SearchInput,
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/odk-ui";
import { BotImprovementsPanel } from "./BotImprovementsPanel.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

export interface BotLearningCache {
  lessons: LessonRow[];
  counts: LessonCounts;
  /** False when connected to an older Hub that returns 404 for learning routes. */
  supported: boolean;
}

export const EMPTY_BOT_LEARNING_CACHE: BotLearningCache = {
  lessons: [],
  counts: EMPTY_LESSON_COUNTS,
  supported: true,
};

function isHttpStatus(err: unknown, status: number): boolean {
  if (!err || typeof err !== "object") return false;
  return (err as { status?: unknown }).status === status;
}

/**
 * Shared fetcher for `odkQueryKeys.botLearning(botId)`.
 * Gracefully degrades to an empty `supported: false` snapshot on older Hubs (404).
 */
export async function fetchBotLearningSnapshot(
  botId: string,
  signal?: AbortSignal,
): Promise<BotLearningCache> {
  try {
    const lessonsData = await listBotLessons(
      botId,
      { status: "all", limit: 100 },
      signal,
    );
    return {
      lessons: lessonsData.lessons,
      counts: lessonsData.counts,
      supported: true,
    };
  } catch (err) {
    if (isHttpStatus(err, 404)) {
      return {
        lessons: [],
        counts: EMPTY_LESSON_COUNTS,
        supported: false,
      };
    }
    return {
      lessons: [],
      counts: EMPTY_LESSON_COUNTS,
      supported: true,
    };
  }
}

function formatShortDate(epochMs: number | null | undefined, isZh: boolean): string {
  if (!epochMs || !Number.isFinite(epochMs)) return "";
  const diffMs = Date.now() - epochMs;
  if (diffMs >= 0 && diffMs < 60_000) {
    return isZh ? "刚刚" : "Just now";
  }
  if (diffMs >= 60_000 && diffMs < 3_600_000) {
    const mins = Math.floor(diffMs / 60_000);
    return isZh ? `${mins} 分钟前` : `${mins}m ago`;
  }
  if (diffMs >= 3_600_000 && diffMs < 86_400_000) {
    const hrs = Math.floor(diffMs / 3_600_000);
    return isZh ? `${hrs} 小时前` : `${hrs}h ago`;
  }
  if (diffMs >= 86_400_000 && diffMs < 7 * 86_400_000) {
    const days = Math.floor(diffMs / 86_400_000);
    return isZh ? `${days} 天前` : `${days}d ago`;
  }
  const d = new Date(epochMs);
  const m = d.getMonth() + 1;
  const day = d.getDate();
  return isZh ? `${m}月${day}日` : `${m}/${day}`;
}

function formatEventKind(kind: string, isZh: boolean): string {
  switch (kind) {
    case "created":
      return isZh ? "沉淀经验" : "Created";
    case "updated":
      return isZh ? "更新内容" : "Updated";
    case "helpful":
    case "feedback_helpful":
    case "feedback_positive":
      return isZh ? "标记有用" : "Marked helpful";
    case "unhelpful":
    case "feedback_unhelpful":
    case "feedback_negative":
      return isZh ? "标记没用" : "Marked unhelpful";
    case "dismissed":
      return isZh ? "已撤回" : "Dismissed";
    case "restored":
      return isZh ? "恢复生效" : "Restored";
    case "superseded":
      return isZh ? "被新经验替代" : "Superseded";
    case "work_item_accepted":
      return isZh ? "任务通过（+反馈）" : "Work item accepted";
    case "work_item_rejected":
      return isZh ? "任务打回（-反馈）" : "Work item rejected";
    default:
      return kind;
  }
}

function formatEventActor(actor: string, isZh: boolean): string {
  switch (actor.trim().toLowerCase()) {
    case "owner":
      return isZh ? "你" : "Owner";
    case "bot":
      return "Bot";
    case "system":
      return isZh ? "系统" : "System";
    default:
      return actor || "Bot";
  }
}

function recomputeCountsFromLessons(
  lessons: readonly LessonRow[],
  fallback: LessonCounts,
): LessonCounts {
  if (lessons.length === 0) return fallback;
  let active = 0;
  let dismissed = 0;
  let superseded = 0;
  for (const item of lessons) {
    if (item.status === "active") active += 1;
    else if (item.status === "dismissed") dismissed += 1;
    else if (item.status === "superseded") superseded += 1;
  }
  return { active, dismissed, superseded };
}

export interface PrecisionBotLearningTabProps {
  agent: PrecisionAgentMember;
  /** Flashes a short status notice in the parent Dossier header. */
  onFlashNotice?: (msg: string) => void;
  /** Notifies the parent Dossier tab bar when the active lesson count updates. */
  onCountChange?: (activeCount: number) => void;
}

export function PrecisionBotLearningTab({
  agent,
  onFlashNotice,
  onCountChange,
}: PrecisionBotLearningTabProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  // Sub-section switcher: Learned Lessons vs. Improvement Clues
  const [section, setSection] = useState<"lessons" | "improvements">("lessons");

  // Lessons filter & search state
  const [statusFilter, setStatusFilter] = useState<LessonStatus>("active");
  const [searchQuery, setSearchQuery] = useState("");
  const [serverSearchResults, setServerSearchResults] = useState<LessonRow[] | null>(
    null,
  );
  const [searching, setSearching] = useState(false);

  // Per-lesson interactive state
  const [busyLessonIds, setBusyLessonIds] = useState<Record<string, boolean>>({});
  const [dismissingLessonId, setDismissingLessonId] = useState<string | null>(null);
  const [dismissReasonDraft, setDismissReasonDraft] = useState("");
  const [expandedHistoryIds, setExpandedHistoryIds] = useState<
    Record<string, boolean>
  >({});
  const [eventsByLessonId, setEventsByLessonId] = useState<
    Record<string, LessonEventRow[]>
  >({});
  const [loadingHistoryIds, setLoadingHistoryIds] = useState<
    Record<string, boolean>
  >({});

  const learningQuery = useQuery<BotLearningCache>(
    {
      queryKey: odkQueryKeys.botLearning(agent.id),
      staleTime: 20_000,
      queryFn: ({ signal }) => fetchBotLearningSnapshot(agent.id, signal),
    },
    odkQueryClient,
  );

  const loading = learningQuery.isPending && !learningQuery.data;
  const supported = learningQuery.data?.supported ?? true;
  const lessons = learningQuery.data?.lessons ?? EMPTY_BOT_LEARNING_CACHE.lessons;
  const counts = learningQuery.data?.counts ?? EMPTY_BOT_LEARNING_CACHE.counts;

  useEffect(() => {
    if (learningQuery.data) {
      onCountChange?.(learningQuery.data.counts.active);
    }
  }, [learningQuery.data, onCountChange]);

  // Reset per-Bot UI state when switching to another Bot.
  useEffect(() => {
    setSection("lessons");
    setStatusFilter("active");
    setSearchQuery("");
    setServerSearchResults(null);
    setDismissingLessonId(null);
    setDismissReasonDraft("");
    setExpandedHistoryIds({});
    setEventsByLessonId({});
    setLoadingHistoryIds({});
  }, [agent.id]);

  const updateLearningCache = useCallback(
    (updater: (prev: BotLearningCache) => BotLearningCache) => {
      setSharedQueryData<BotLearningCache>(
        odkQueryKeys.botLearning(agent.id),
        updater,
        EMPTY_BOT_LEARNING_CACHE,
      );
    },
    [agent.id],
  );

  // Debounced server-side search with instant client-side fallback.
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed || !supported) {
      setServerSearchResults(null);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    setSearching(true);
    const timer = window.setTimeout(() => {
      void listBotLessons(
        agent.id,
        { status: statusFilter, q: trimmed, limit: 50 },
        controller.signal,
      )
        .then((res) => {
          if (controller.signal.aborted) return;
          setServerSearchResults(res.lessons);
          setSearching(false);
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          const scoped = lessons.filter((l) => l.status === statusFilter);
          setServerSearchResults(filterLessonsClientSide(scoped, trimmed));
          setSearching(false);
        });
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [agent.id, lessons, searchQuery, statusFilter, supported]);

  const statusScopedLessons = useMemo(
    () => lessons.filter((l) => l.status === statusFilter),
    [lessons, statusFilter],
  );

  const displayedLessons = useMemo(() => {
    const trimmed = searchQuery.trim();
    if (trimmed) {
      return (
        serverSearchResults ??
        filterLessonsClientSide(statusScopedLessons, trimmed)
      );
    }
    return statusScopedLessons;
  }, [searchQuery, serverSearchResults, statusScopedLessons]);

  const refreshLessonEventsIfOpen = useCallback(
    async (lessonId: string) => {
      if (!expandedHistoryIds[lessonId]) return;
      try {
        const detail = await getBotLessonDetail(agent.id, lessonId);
        setEventsByLessonId((prev) => ({ ...prev, [lessonId]: detail.events }));
      } catch {
        // ignore background refresh errors
      }
    },
    [agent.id, expandedHistoryIds],
  );

  const replaceLessonInState = useCallback(
    (updated: LessonRow) => {
      updateLearningCache((prev) => {
        const exists = prev.lessons.some((l) => l.id === updated.id);
        const nextLessons = exists
          ? prev.lessons.map((l) => (l.id === updated.id ? updated : l))
          : [updated, ...prev.lessons];
        const nextCounts = recomputeCountsFromLessons(nextLessons, prev.counts);
        return {
          ...prev,
          lessons: nextLessons,
          counts: nextCounts,
        };
      });
      setServerSearchResults((prev) => {
        if (!prev) return prev;
        if (updated.status !== statusFilter) {
          return prev.filter((l) => l.id !== updated.id);
        }
        return prev.map((l) => (l.id === updated.id ? updated : l));
      });
    },
    [statusFilter, updateLearningCache],
  );

  const handleLessonFeedback = useCallback(
    async (lesson: LessonRow, helpful: boolean) => {
      if (busyLessonIds[lesson.id]) return;
      setBusyLessonIds((prev) => ({ ...prev, [lesson.id]: true }));
      try {
        const updated = await recordLessonFeedback(agent.id, lesson.id, {
          helpful,
        });
        replaceLessonInState(updated);
        void refreshLessonEventsIfOpen(lesson.id);
        onFlashNotice?.(
          helpful
            ? isZh
              ? "已记为有用"
              : "Marked helpful"
            : isZh
              ? "已记为没用"
              : "Marked unhelpful",
        );
      } catch {
        onFlashNotice?.(isZh ? "反馈失败，请重试" : "Failed to record feedback");
      } finally {
        setBusyLessonIds((prev) => ({ ...prev, [lesson.id]: false }));
      }
    },
    [
      agent.id,
      busyLessonIds,
      isZh,
      onFlashNotice,
      refreshLessonEventsIfOpen,
      replaceLessonInState,
    ],
  );

  const handleConfirmDismiss = useCallback(
    async (lesson: LessonRow) => {
      if (busyLessonIds[lesson.id]) return;
      setBusyLessonIds((prev) => ({ ...prev, [lesson.id]: true }));
      try {
        const updated = await dismissBotLesson(
          agent.id,
          lesson.id,
          dismissReasonDraft.trim() || undefined,
        );
        replaceLessonInState(updated);
        setDismissingLessonId(null);
        setDismissReasonDraft("");
        void refreshLessonEventsIfOpen(lesson.id);
        void odkQueryClient.invalidateQueries({
          queryKey: odkQueryKeys.botLearning(agent.id),
        });
        onFlashNotice?.(isZh ? "已撤回此经验" : "Lesson dismissed");
      } catch {
        onFlashNotice?.(isZh ? "撤回失败，请重试" : "Failed to dismiss lesson");
      } finally {
        setBusyLessonIds((prev) => ({ ...prev, [lesson.id]: false }));
      }
    },
    [
      agent.id,
      busyLessonIds,
      dismissReasonDraft,
      isZh,
      onFlashNotice,
      refreshLessonEventsIfOpen,
      replaceLessonInState,
    ],
  );

  const handleRestoreLesson = useCallback(
    async (lesson: LessonRow) => {
      if (busyLessonIds[lesson.id]) return;
      setBusyLessonIds((prev) => ({ ...prev, [lesson.id]: true }));
      try {
        const updated = await restoreBotLesson(agent.id, lesson.id);
        replaceLessonInState(updated);
        void refreshLessonEventsIfOpen(lesson.id);
        void odkQueryClient.invalidateQueries({
          queryKey: odkQueryKeys.botLearning(agent.id),
        });
        onFlashNotice?.(isZh ? "已恢复生效" : "Lesson restored");
      } catch {
        onFlashNotice?.(isZh ? "恢复失败，请重试" : "Failed to restore lesson");
      } finally {
        setBusyLessonIds((prev) => ({ ...prev, [lesson.id]: false }));
      }
    },
    [
      agent.id,
      busyLessonIds,
      isZh,
      onFlashNotice,
      refreshLessonEventsIfOpen,
      replaceLessonInState,
    ],
  );

  const handleToggleHistory = useCallback(
    async (lessonId: string) => {
      const nextOpen = !expandedHistoryIds[lessonId];
      setExpandedHistoryIds((prev) => ({ ...prev, [lessonId]: nextOpen }));
      if (!nextOpen || eventsByLessonId[lessonId]) return;
      setLoadingHistoryIds((prev) => ({ ...prev, [lessonId]: true }));
      try {
        const detail = await getBotLessonDetail(agent.id, lessonId);
        setEventsByLessonId((prev) => ({ ...prev, [lessonId]: detail.events }));
      } catch {
        setEventsByLessonId((prev) => ({ ...prev, [lessonId]: [] }));
      } finally {
        setLoadingHistoryIds((prev) => ({ ...prev, [lessonId]: false }));
      }
    },
    [agent.id, eventsByLessonId, expandedHistoryIds],
  );

  if (loading) {
    return (
      <div
        data-testid="bot-learning-loading"
        className="flex items-center gap-2 px-1 py-4 text-[13px] text-foreground-muted"
      >
        <Loader2 size={14} className="animate-spin" />
        <span>
          {isZh ? "正在加载自主学习与经验…" : "Loading self-learning & lessons…"}
        </span>
      </div>
    );
  }

  if (!supported) {
    return (
      <NoticeBanner
        tone="neutral"
        icon={<GraduationCap size={15} className="text-foreground-muted" />}
        title={
          isZh
            ? "当前 Hub 版本暂不支持自主学习知识库"
            : "Self-learning knowledge base requires a newer Hub"
        }
        description={
          isZh
            ? "升级 Hub 后即可查看和管理智能体的自主沉淀经验。"
            : "Upgrade your Hub to inspect and manage autonomous lessons."
        }
        data-testid="bot-learning-unsupported-banner"
      />
    );
  }

  const totalLessons = counts.active + counts.dismissed + counts.superseded;

  return (
    <div
      data-testid="precision-bot-learning-tab"
      className="flex flex-col gap-3"
    >
      {/* Section switcher: Learned Lessons / Improvement Clues */}
      <SegmentedControl size="sm" className="self-start">
        <SegmentedControlItem
          aria-pressed={section === "lessons"}
          data-checked={section === "lessons" ? "" : undefined}
          onClick={() => setSection("lessons")}
          data-testid="bot-learning-section-lessons"
          className="text-xs"
        >
          <GraduationCap size={12} />
          <span>{isZh ? "自主沉淀经验" : "Learned Lessons"}</span>
        </SegmentedControlItem>
        <SegmentedControlItem
          aria-pressed={section === "improvements"}
          data-checked={section === "improvements" ? "" : undefined}
          onClick={() => setSection("improvements")}
          data-testid="bot-learning-section-improvements"
          className="text-xs"
        >
          <Flag size={12} />
          <span>{isZh ? "改进线索" : "Improvements"}</span>
        </SegmentedControlItem>
      </SegmentedControl>

      {section === "improvements" ? (
        <BotImprovementsPanel
          botId={agent.id}
          isZh={isZh}
          onFlashNotice={onFlashNotice}
        />
      ) : (
      /* Learned Lessons (自主沉淀经验) */
      <section className="flex flex-col gap-2.5">
        <div className="flex items-center gap-1.5">
          <GraduationCap size={14} className="text-foreground-muted" />
          <h4 className="text-[12.5px] font-semibold text-foreground">
            {isZh ? "自主沉淀经验" : "Learned Lessons"}
          </h4>
        </div>

        {/* Status filter pills + Search */}
        <div className="flex flex-col gap-2">
          <div
            className="flex flex-wrap items-center gap-1.5"
            data-testid="bot-learning-status-filters"
          >
            {(
              [
                {
                  id: "active" as const,
                  label: isZh
                    ? `生效中 (${counts.active})`
                    : `Active (${counts.active})`,
                },
                {
                  id: "dismissed" as const,
                  label: isZh
                    ? `已撤回 (${counts.dismissed})`
                    : `Dismissed (${counts.dismissed})`,
                },
                {
                  id: "superseded" as const,
                  label: isZh
                    ? `已更新 (${counts.superseded})`
                    : `Superseded (${counts.superseded})`,
                },
              ] as const
            ).map((opt) => (
              <Button
                key={opt.id}
                variant={statusFilter === opt.id ? "default" : "outline"}
                size="xs"
                className="rounded-full"
                onClick={() => setStatusFilter(opt.id)}
                data-testid={`lesson-status-filter-${opt.id}`}
              >
                {opt.label}
              </Button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <SearchInput
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                isZh
                  ? "搜索经验（主题 / 标题 / 来源）…"
                  : "Search lessons (topic, title, source)…"
              }
              groupClassName="flex-1"
              data-testid="bot-learning-search"
            />
            {searching ? (
              <Loader2
                size={14}
                className="shrink-0 animate-spin text-foreground-muted"
              />
            ) : searchQuery ? (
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

        {/* Empty states */}
        {totalLessons === 0 && !searchQuery.trim() ? (
          <NoticeBanner
            tone="brand"
            icon={<GraduationCap size={15} className="text-brand" />}
            title={
              isZh
                ? "智能体会自主学习并直接应用经验"
                : "Autonomous-first self-learning"
            }
            description={
              isZh
                ? "直接在对话里告诉它要研究什么，它学完会自动把经验沉淀到这里并默认生效（绝不覆盖你的规矩）；学歪了随时可以点踩、撤回或纠正。"
                : "Just tell this Agent what to study in chat. Learned lessons land here automatically as working reference (never overwriting Owner rules), and you can rate or dismiss any item anytime."
            }
            data-testid="bot-learning-empty-banner"
          />
        ) : displayedLessons.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border-outline bg-background/60 p-4 text-[12.5px] leading-relaxed text-foreground-muted">
            {searchQuery.trim()
              ? isZh
                ? `没有找到与「${searchQuery.trim()}」匹配的经验。`
                : `No lessons matching "${searchQuery.trim()}".`
              : statusFilter === "dismissed"
                ? isZh
                  ? "暂无已撤回的经验。"
                  : "No dismissed lessons."
                : statusFilter === "superseded"
                  ? isZh
                    ? "暂无已被新结论替代的旧经验。"
                    : "No superseded lessons."
                  : isZh
                    ? "当前没有生效中的经验。"
                    : "No active lessons right now."}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {displayedLessons.map((lesson) => {
              const busy = Boolean(busyLessonIds[lesson.id]);
              const hasLink = isSafeHttpUrl(lesson.source_url);
              const sourceLabel = formatLessonSourceHost(
                lesson.source_url,
                lesson.source_title,
                lesson.source_kind,
                isZh,
              );
              const isDismissing = dismissingLessonId === lesson.id;
              const historyOpen = Boolean(expandedHistoryIds[lesson.id]);
              const historyLoading = Boolean(loadingHistoryIds[lesson.id]);
              const events = eventsByLessonId[lesson.id];

              return (
                <div
                  key={lesson.id}
                  data-testid={`lesson-card-${lesson.id}`}
                  className="flex flex-col gap-2 rounded-[10px] border border-border-outline bg-background px-3 py-2.5"
                >
                  {/* Topic & status badges */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="brand" size="sm" data-testid="lesson-topic-badge">
                      {lesson.topic}
                    </Badge>
                    {lesson.status === "dismissed" ? (
                      <Badge variant="neutral" size="sm">
                        {isZh ? "已撤回" : "Dismissed"}
                      </Badge>
                    ) : null}
                    {lesson.status === "superseded" ? (
                      <Badge variant="outline" size="sm">
                        {isZh ? "已更新" : "Superseded"}
                      </Badge>
                    ) : null}
                  </div>

                  {/* Title & summary */}
                  <div className="flex flex-col gap-1">
                    <div className="text-[13px] font-semibold leading-snug text-foreground">
                      {lesson.title}
                    </div>
                    <div className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-foreground-secondary">
                      {lesson.summary}
                    </div>
                  </div>

                  {/* Dismiss reason callout for dismissed items */}
                  {lesson.status === "dismissed" && lesson.dismiss_reason?.trim() ? (
                    <div
                      data-testid={`lesson-dismiss-reason-${lesson.id}`}
                      className="border-l-2 border-border-outline pl-2.5 text-[11.5px] leading-relaxed text-foreground-muted"
                    >
                      {isZh
                        ? `撤回说明：${lesson.dismiss_reason}`
                        : `Dismiss note: ${lesson.dismiss_reason}`}
                    </div>
                  ) : null}

                  {/* Provenance + date + score/feedback row */}
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-foreground-muted">
                    {hasLink ? (
                      <a
                        href={lesson.source_url ?? undefined}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={lesson.source_title || lesson.source_url || undefined}
                        className="inline-flex max-w-[200px] items-center gap-1 truncate text-brand hover:underline"
                        data-testid={`lesson-source-link-${lesson.id}`}
                      >
                        <span className="truncate">{sourceLabel}</span>
                        <ExternalLink size={10} className="shrink-0" />
                      </a>
                    ) : (
                      <Badge variant="neutral" size="sm">
                        {sourceLabel}
                      </Badge>
                    )}

                    <span className="tabular-nums">
                      {formatShortDate(lesson.updated_at || lesson.created_at, isZh)}
                    </span>

                    <span className="inline-flex items-center gap-2 font-mono tabular-nums">
                      <span className="inline-flex items-center gap-0.5">
                        <ThumbsUp size={10} />
                        {lesson.helpful_count}
                      </span>
                      <span className="inline-flex items-center gap-0.5">
                        <ThumbsDown size={10} />
                        {lesson.unhelpful_count}
                      </span>
                    </span>
                  </div>

                  {/* Action bar */}
                  <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-border-outline/60 pt-2">
                    <div className="flex flex-wrap items-center gap-1">
                      {lesson.status === "active" ? (
                        <>
                          <Button
                            variant="ghost"
                            size="xs"
                            disabled={busy}
                            onClick={() => void handleLessonFeedback(lesson, true)}
                            data-testid={`lesson-helpful-${lesson.id}`}
                            className="h-6 gap-1 px-2 text-[11.5px]"
                          >
                            <ThumbsUp size={11} />
                            <span>{isZh ? "有用" : "Helpful"}</span>
                          </Button>
                          <Button
                            variant="ghost"
                            size="xs"
                            disabled={busy}
                            onClick={() => void handleLessonFeedback(lesson, false)}
                            data-testid={`lesson-unhelpful-${lesson.id}`}
                            className="h-6 gap-1 px-2 text-[11.5px]"
                          >
                            <ThumbsDown size={11} />
                            <span>{isZh ? "没用" : "Unhelpful"}</span>
                          </Button>
                          <Button
                            variant={isDismissing ? "outline" : "ghost"}
                            size="xs"
                            disabled={busy}
                            onClick={() => {
                              if (isDismissing) {
                                setDismissingLessonId(null);
                                setDismissReasonDraft("");
                              } else {
                                setDismissingLessonId(lesson.id);
                                setDismissReasonDraft("");
                              }
                            }}
                            data-testid={`lesson-dismiss-open-${lesson.id}`}
                            className="h-6 gap-1 px-2 text-[11.5px] text-foreground-muted"
                          >
                            <X size={11} />
                            <span>{isZh ? "撤回" : "Dismiss"}</span>
                          </Button>
                        </>
                      ) : lesson.status === "dismissed" ? (
                        <Button
                          variant="outline"
                          size="xs"
                          disabled={busy}
                          onClick={() => void handleRestoreLesson(lesson)}
                          data-testid={`lesson-restore-${lesson.id}`}
                          className="h-6 gap-1 px-2 text-[11.5px]"
                        >
                          <RotateCcw size={11} />
                          <span>{isZh ? "恢复生效" : "Restore"}</span>
                        </Button>
                      ) : null}
                    </div>

                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => void handleToggleHistory(lesson.id)}
                      data-testid={`lesson-history-toggle-${lesson.id}`}
                      className="h-6 gap-1 px-1.5 text-[11px] text-foreground-muted"
                    >
                      {historyOpen ? (
                        <ChevronDown size={11} />
                      ) : (
                        <ChevronRight size={11} />
                      )}
                      <History size={11} />
                      <span>{isZh ? "查看记录" : "History"}</span>
                    </Button>
                  </div>

                  {/* Inline dismiss-with-reason bar */}
                  {isDismissing ? (
                    <div
                      data-testid={`lesson-dismiss-bar-${lesson.id}`}
                      className="flex items-center gap-1.5 rounded-lg border border-border-outline bg-surface p-2"
                    >
                      <Input
                        size="sm"
                        value={dismissReasonDraft}
                        onChange={(e) => setDismissReasonDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void handleConfirmDismiss(lesson);
                          } else if (e.key === "Escape") {
                            setDismissingLessonId(null);
                            setDismissReasonDraft("");
                          }
                        }}
                        placeholder={
                          isZh
                            ? "可选：写一句纠正说明，帮智能体避坑…"
                            : "Optional: 1-line correction note…"
                        }
                        className="min-w-0 flex-1"
                        data-testid={`lesson-dismiss-reason-input-${lesson.id}`}
                      />
                      <Button
                        variant="destructive-outline"
                        size="xs"
                        disabled={busy}
                        onClick={() => void handleConfirmDismiss(lesson)}
                        data-testid={`lesson-dismiss-confirm-${lesson.id}`}
                      >
                        {isZh ? "确认撤回" : "Dismiss"}
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => {
                          setDismissingLessonId(null);
                          setDismissReasonDraft("");
                        }}
                      >
                        {isZh ? "取消" : "Cancel"}
                      </Button>
                    </div>
                  ) : null}

                  {/* Expandable events timeline */}
                  {historyOpen ? (
                    <div
                      data-testid={`lesson-history-panel-${lesson.id}`}
                      className="flex flex-col gap-1.5 border-t border-border-outline/60 pt-2"
                    >
                      {historyLoading ? (
                        <div className="flex items-center gap-1.5 text-[11.5px] text-foreground-muted">
                          <Loader2 size={11} className="animate-spin" />
                          <span>{isZh ? "加载记录…" : "Loading history…"}</span>
                        </div>
                      ) : !events || events.length === 0 ? (
                        <div className="text-[11.5px] text-foreground-muted">
                          {isZh ? "暂无变更记录" : "No history events yet"}
                        </div>
                      ) : (
                        events.map((ev) => (
                          <div
                            key={ev.id}
                            className="flex items-start justify-between gap-2 text-[11.5px] leading-snug"
                          >
                            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                              <Badge variant="neutral" size="sm">
                                {formatEventActor(ev.actor, isZh)}
                              </Badge>
                              <span className="font-medium text-foreground-secondary">
                                {formatEventKind(ev.kind, isZh)}
                              </span>
                              {ev.note?.trim() ? (
                                <span className="text-foreground-muted">
                                  · {ev.note}
                                </span>
                              ) : null}
                            </div>
                            <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-foreground-muted">
                              {formatShortDate(ev.created_at, isZh)}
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
      </section>
      )}
    </div>
  );
}

export default PrecisionBotLearningTab;
