import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cloudHostLabel } from "@/lib/cloudEndpoints";
import { useQuery } from "@tanstack/react-query";
import { isImeComposingEvent } from "@/lib/imeGuard";
import {
  MAX_COMMENT_FILES,
  selectTaskFiles,
  taskUploadErrorMessage,
} from "@/lib/taskAttachments";
import { cloudAttachmentBlobs } from "@/lib/attachmentBlobCache";
import {
  clearTaskAiError,
  clearTaskAiRewrite,
  isPlaceholderAiTitle,
  useEnrichingTaskMap,
  useTaskAiErrorMap,
  useTaskAiRewriteMap,
} from "@/lib/taskAiEnrich";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import { progressOfItem, type ProgressRow } from "@/lib/botTasks";
import {
  commentWorkItem,
  getWorkItem,
  rejectWorkItem,
  type WorkItemDetail,
} from "@/lib/terminalBotsApi";
import {
  AlertTriangle,
  Ban,
  ChevronRight,
  Cloud,
  FileAudio,
  FileText,
  Film,
  KeyRound,
  Laptop,
  Loader2,
  Plus,
  Paperclip,
  Pencil,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Wifi,
  X,
} from "lucide-react";
import {
  isOdkRef,
  type CloudTaskItem,
  type CloudTaskList,
  type CloudTaskStatus,
  type LocalAgentTaskRecord,
} from "@offdesk/shared";
import {
  addItemComment,
  deleteItemComment,
  listItemComments,
  type ItemCommentInfo,
  type TodoInfo,
} from "@/lib/api";
import type {
  CloudAttachmentItem,
  CloudBot,
  CloudFollowersResult,
  CloudWorkspaceState,
} from "@/lib/cloudClient";
import { MOCK_CLOUD_TASK_LISTS, MOCK_CLOUD_TASKS } from "@/lib/cloudMockData";
import { cn } from "@/lib/cn";
import { useOdkUiStore } from "@/lib/odkUiStore";
import { useI18n } from "@/lib/i18n";
import { taskRowMeta, waitsForMyReview, type TaskRowPerson } from "@/lib/taskRowMeta";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";
import {
  TaskListMenuItems,
  TaskStatusIcon,
  type TaskListChoice,
} from "./PrecisionTaskListParts.web";
import { AgentPortrait } from "./AgentPortrait.web";
import { CloudMarkdownWithCanvases } from "./CloudCanvasEmbed.web";
import {
  TaskCommentDock,
  TaskDatesProperty,
  TaskDetailHeader,
  TaskMoreMenuItems,
  TaskListProperty,
  TaskPersonProperty,
  TaskPortrait,
  TaskReviewAsk,
  TaskReviewSeat,
  TaskSection,
  TaskSharedChip,
  TaskStatusProperty,
  TaskTagsChip,
} from "./PrecisionTaskDetailParts.web";
import { TaskCommentComposer } from "./TaskCommentComposer.web";
import {
  PostedAttachmentList,
  useStagedTaskFiles,
} from "./TaskFileChips.web";
import {
  agentsToHandTo,
  mentionableMembers,
  waitingBotsNotice,
  withCloudBots,
} from "@/lib/commentMentions";
import { resolveAgentHandle } from "@/lib/composerAgentMention";
import type { AssignTaskToBotOptions } from "@/lib/taskHandoffPrompt";
import { describeBotError } from "@/lib/botErrors";
import { hubErrorMessage } from "@/lib/draftDatabases";
import { showNotice } from "@/lib/workspaceToast";
import {
  describeTaskStatusError,
  isTaskEnded,
  SETTABLE_TASK_STATUSES,
  TASK_STATUSES,
  taskStatusLabel,
  type TaskCancelScope,
} from "@/lib/taskStatus";
import { personalTaskListId, taskListId } from "@/lib/taskListId";
import { findPersonalTaskList } from "@/lib/personalTaskList";
import { TaskCancelMenuItems } from "./TaskCancelMenuItems.web";
import {
  classifyAttachmentKind,
  resolveAttachmentMime,
  TaskAttachmentPreviewDialog,
} from "./TaskAttachmentPreviewDialog.web";
import {
  Badge,
  Button,
  CardFrame,
  CardFrameFooter,
  CardFrameHeader,
  CardFrameTitle,
  CardPanel,
  FileInput,
  IconButton,
  Input,
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
  NoticeBanner,
  NoticeBannerAction,
  StatusDot,
  Textarea,
  UnstyledAction,
  DetailProperties,
  ListAvatar,
  ListBody,
  ListDetailPage,
  ListEmpty,
  ListHeader,
  ListHeaderAction,
  ListRow,
  ListRowMenu,
  ListSection,
  ListTitleMenu,
  useConfirmDelete,
} from "@/components/odk-ui";

// ── Pure Types & Filtering / Grouping Helpers (tested in CloudMultiListView.test.ts) ──

export type TaskListFilter = "ALL" | string;
export type TaskStatusTab = "all" | "mine" | "in-progress" | "in-review";
export type TaskGroupByMode = "due_date" | "status";
export type TaskDueDateBucket =
  | "overdue"
  | "today"
  | "tomorrow"
  | "this_week"
  | "upcoming"
  | "no_date"
  | "done"
  | "canceled";

export const ALL_DUE_DATE_BUCKETS: readonly TaskDueDateBucket[] = [
  "overdue",
  "today",
  "tomorrow",
  "this_week",
  "upcoming",
  "no_date",
  "done",
  "canceled",
];

function localDateStartMs(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function parseDueDateDayMs(raw?: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (dateOnly) {
    const y = Number(dateOnly[1]);
    const m = Number(dateOnly[2]) - 1;
    const day = Number(dateOnly[3]);
    return new Date(y, m, day).getTime();
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return localDateStartMs(parsed);
}

/**
 * Classify a task into Offdesk Cloud's default Due Date groups:
 * Overdue -> Today -> Tomorrow -> This Week -> Upcoming -> No Due Date -> Done -> Canceled.
 */
export function classifyTaskDueDateBucket(
  task: Pick<CloudTaskItem, "status" | "dueDate">,
  localDueDate?: string | null,
  now: Date = new Date(),
): TaskDueDateBucket {
  if (task.status === "done") return "done";
  if (task.status === "canceled") return "canceled";
  const dueMs = parseDueDateDayMs(localDueDate ?? task.dueDate);
  if (dueMs === null) return "no_date";
  const todayMs = localDateStartMs(now);
  const diffDays = Math.round((dueMs - todayMs) / 86_400_000);
  if (diffDays < 0) return "overdue";
  if (diffDays === 0) return "today";
  if (diffDays === 1) return "tomorrow";
  if (diffDays <= 7) return "this_week";
  return "upcoming";
}

function dueDateBucketLabel(bucket: TaskDueDateBucket, isZh: boolean): string {
  switch (bucket) {
    case "overdue":
      return isZh ? "已逾期" : "Overdue";
    case "today":
      return isZh ? "今天" : "Today";
    case "tomorrow":
      return isZh ? "明天" : "Tomorrow";
    case "this_week":
      return isZh ? "本周" : "This Week";
    case "upcoming":
      return isZh ? "后续" : "Upcoming";
    case "no_date":
      return isZh ? "无截止日期" : "No Due Date";
    case "done":
      return isZh ? "已完成" : "Done";
    case "canceled":
      return isZh ? "已取消" : "Canceled";
  }
}

export interface FilterCloudTasksOptions {
  /** The list to show, by id; the lists tell which one is the person's own. */
  listId?: TaskListFilter;
  lists?: readonly CloudTaskList[];
  statusTab?: TaskStatusTab;
  query?: string;
  /** Optional agent or assignee hint used when `statusTab === 'mine'`. */
  mineAgentNames?: readonly string[];
}

export interface GroupedTaskList {
  list: CloudTaskList;
  tasks: CloudTaskItem[];
}

/**
 * True when a task is only on this Hub, so it can still be moved to a Cloud list. Tasks from
 * Cloud say they aren't: the agents' own are `ODK-*` there too.
 */
export function isPromotableLocalTask(task: CloudTaskItem): boolean {
  return task.isLocalOnly ?? isOdkRef(task.ref);
}

/**
 * Determine whether a task belongs in the `Mine` status tab.
 * Includes local-only `ODK-*` tasks and active tasks assigned to a matching agent (or any active agent when no filter list is given).
 */
export function isMineTask(
  task: CloudTaskItem,
  mineAgentNames?: readonly string[],
): boolean {
  if (isTaskEnded(task.status)) return false;
  if (isPromotableLocalTask(task)) return true;
  if (!task.agentName) return false;
  if (!mineAgentNames || mineAgentNames.length === 0) return true;
  const normalized = task.agentName.toLowerCase();
  return mineAgentNames.some((name) => name.toLowerCase() === normalized);
}

/** Merge live local `ODK-*` records from `localTaskRefStore` with Cloud tasks, deduplicating by ref or promoted cloudRef. */
export function mergeLocalTasksWithCloudTasks(
  localRecords: readonly LocalAgentTaskRecord[],
  cloudTasks: readonly CloudTaskItem[],
): CloudTaskItem[] {
  const existingRefs = new Set<string>(cloudTasks.map((t) => t.ref));
  const merged: CloudTaskItem[] = [];

  for (const record of localRecords) {
    const effectiveRef = record.cloudBinding?.cloudRef ?? record.ref;
    if (existingRefs.has(effectiveRef) || existingRefs.has(record.ref)) {
      continue;
    }
    existingRefs.add(effectiveRef);
    merged.push({
      id: record.cloudBinding?.taskId ?? record.id,
      ref: effectiveRef,
      listKey: record.cloudBinding?.listKey ?? "ODK",
      title: record.title,
      status: record.status,
      agentName: record.agentKind,
      machineName: record.machineId,
      isLocalOnly: !record.cloudBinding,
    });
  }

  return [...merged, ...cloudTasks];
}

/** Filter tasks by selected list (its id, or `ALL`), status tab, and free-text query. */
export function filterCloudTasks(
  tasks: readonly CloudTaskItem[],
  options: FilterCloudTasksOptions = {},
): CloudTaskItem[] {
  const { listId = "ALL", lists = [], statusTab = "all", query = "", mineAgentNames } = options;
  const normalizedQuery = query.trim().toLowerCase();
  const personalListId = personalTaskListId(lists);

  return tasks.filter((task) => {
    if (listId !== "ALL" && taskListId(task, personalListId) !== listId) {
      return false;
    }

    if (statusTab === "in-progress" && task.status !== "in-progress") {
      return false;
    }
    if (statusTab === "in-review" && task.status !== "in-review") {
      return false;
    }
    if (statusTab === "mine" && !isMineTask(task, mineAgentNames)) {
      return false;
    }

    if (normalizedQuery) {
      const haystack = [
        task.ref,
        task.title,
        task.listKey,
        task.agentName ?? "",
        task.machineName ?? "",
        task.prLabel ?? "",
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(normalizedQuery)) {
        return false;
      }
    }

    return true;
  });
}

/** Group tasks into ordered list sections following `lists` order (omitting empty groups unless `includeEmpty` is set). */
export function groupTasksByList(
  tasks: readonly CloudTaskItem[],
  lists: readonly CloudTaskList[],
  includeEmpty = false,
): GroupedTaskList[] {
  const personalListId = personalTaskListId(lists);
  const buckets = new Map<string, CloudTaskItem[]>();
  for (const task of tasks) {
    const listId = taskListId(task, personalListId);
    const arr = buckets.get(listId);
    if (arr) {
      arr.push(task);
    } else {
      buckets.set(listId, [task]);
    }
  }

  const groups: GroupedTaskList[] = [];
  const seenIds = new Set<string>();

  for (const list of lists) {
    seenIds.add(list.id);
    const items = buckets.get(list.id) ?? [];
    if (includeEmpty || items.length > 0) {
      groups.push({ list, tasks: items });
    }
  }

  for (const [id, items] of buckets.entries()) {
    if (seenIds.has(id)) continue;
    const key = items[0].listKey;
    groups.push({
      list: {
        id,
        orgSlug: "cloud",
        key,
        name: key,
        kind: id === personalListId ? "personal" : "team",
        openCount: items.filter((t) => !isTaskEnded(t.status)).length,
      },
      tasks: items,
    });
  }

  return groups;
}

/** Compute task counts per list id plus `ALL` (open or all tasks based on `openOnly`). */
export function countTasksByList(
  tasks: readonly CloudTaskItem[],
  lists: readonly CloudTaskList[],
  openOnly = false,
): Record<string, number> {
  const counts: Record<string, number> = { ALL: 0 };
  const personalListId = personalTaskListId(lists);
  for (const list of lists) {
    counts[list.id] = 0;
  }

  for (const task of tasks) {
    if (openOnly && isTaskEnded(task.status)) continue;
    counts.ALL += 1;
    const listId = taskListId(task, personalListId);
    counts[listId] = (counts[listId] ?? 0) + 1;
  }

  return counts;
}

/** Compute counts for each status tab (`all`, `mine`, `in-progress`, `in-review`). */
export function countTasksByStatusTab(
  tasks: readonly CloudTaskItem[],
  mineAgentNames?: readonly string[],
): Record<TaskStatusTab, number> {
  return {
    all: tasks.length,
    mine: tasks.filter((t) => isMineTask(t, mineAgentNames)).length,
    "in-progress": tasks.filter((t) => t.status === "in-progress").length,
    "in-review": tasks.filter((t) => t.status === "in-review").length,
  };
}

export interface FormattedDueDate {
  label: string;
  tone: "overdue" | "today" | "soon" | "default";
}

const EN_SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/**
 * Format an ISO or YYYY-MM-DD due date string into a clean, human-readable label
 * (e.g. `今天` / `昨天` / `12月11日` / `Dec 11`, never raw `2026-12-11T00:00:00.000Z`).
 */
function formatCommentTime(
  raw: string | number | null | undefined,
  isZh: boolean,
): string | null {
  if (raw == null || raw === "") return null;
  let ts: number;
  if (typeof raw === "number") {
    ts = raw > 0 && raw < 10_000_000_000 ? raw * 1000 : raw;
  } else {
    ts = Date.parse(raw);
  }
  if (!Number.isFinite(ts) || ts <= 0) return null;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return isZh ? "刚刚" : "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return isZh ? `${diffMin}分钟前` : `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return isZh ? `${diffHr}小时前` : `${diffHr}h ago`;
  const d = new Date(ts);
  const now = new Date();
  if (d.getFullYear() === now.getFullYear()) {
    return isZh
      ? `${d.getMonth() + 1}月${d.getDate()}日`
      : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  }
  return isZh
    ? `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`
    : d.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      });
}

/**
 * Normalize a task date string (YYYY-MM-DD or full ISO-8601 timestamp from Cloud,
 * e.g. "2026-11-10T00:00:00.000Z") into the strict "YYYY-MM-DD" value required by
 * HTML date inputs.
 */
export function toDateInputValue(
  raw?: string | null,
  dueHasTime?: boolean,
): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  if (dueHasTime && trimmed.includes("T")) {
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      const y = parsed.getFullYear();
      const m = String(parsed.getMonth() + 1).padStart(2, "0");
      const d = String(parsed.getDate()).padStart(2, "0");
      return `${y}-${m}-${d}`;
    }
  }
  const isoDayMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoDayMatch) return isoDayMatch[1];
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return "";
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, "0");
  const d = String(parsed.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

const RECURRENCE_PRESET_VALUES = new Set([
  "none",
  "FREQ=DAILY",
  "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
  "FREQ=WEEKLY",
  "FREQ=MONTHLY",
  "FREQ=YEARLY",
]);

/** What the repeat menu offers: the presets, and the rule it has when that is none of them. */
function recurrenceSelectItems(raw: string, isZh: boolean): Record<string, string> {
  const value = normalizeRecurrenceSelectValue(raw);
  return {
    none: isZh ? "不重复" : "Does not repeat",
    "FREQ=DAILY": isZh ? "每天" : "Daily",
    "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR": isZh ? "每个工作日" : "Weekdays",
    "FREQ=WEEKLY": isZh ? "每周" : "Weekly",
    "FREQ=MONTHLY": isZh ? "每月" : "Monthly",
    "FREQ=YEARLY": isZh ? "每年" : "Yearly",
    ...(RECURRENCE_PRESET_VALUES.has(value) ? {} : { [value]: formatRecurrenceLabel(raw, isZh) }),
  };
}

const WEEKDAY_LABELS_ZH: Record<string, string> = {
  SU: "周日",
  MO: "周一",
  TU: "周二",
  WE: "周三",
  TH: "周四",
  FR: "周五",
  SA: "周六",
};
const WEEKDAY_LABELS_EN: Record<string, string> = {
  SU: "Sun",
  MO: "Mon",
  TU: "Tue",
  WE: "Wed",
  TH: "Thu",
  FR: "Fri",
  SA: "Sat",
};

function parseSimpleRrule(raw?: string | null): {
  freq: string;
  interval: number;
  byDay: string[];
  byMonth: number | null;
  byMonthDay: number | null;
} | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^RRULE:/i, "").toUpperCase();
  if (!cleaned) return null;
  let freq = "";
  let interval = 1;
  let byDay: string[] = [];
  let byMonth: number | null = null;
  let byMonthDay: number | null = null;
  for (const part of cleaned.split(";").filter(Boolean)) {
    const [k, v = ""] = part.split("=");
    if (k === "FREQ") freq = v;
    else if (k === "INTERVAL") {
      const n = Number(v);
      if (Number.isInteger(n) && n >= 1) interval = n;
    } else if (k === "BYDAY") {
      byDay = v
        .split(",")
        .map((d) => d.trim())
        .filter(Boolean);
    } else if (k === "BYMONTH") {
      const n = Number(v);
      if (Number.isInteger(n) && n >= 1 && n <= 12) byMonth = n;
    } else if (k === "BYMONTHDAY") {
      const n = Number(v);
      if (Number.isInteger(n) && n >= 1 && n <= 31) byMonthDay = n;
    }
  }
  if (!freq) return null;
  return { freq, interval, byDay, byMonth, byMonthDay };
}

/**
 * Map a stored RRULE (including Cloud's anchorRule-expanded rules such as
 * "FREQ=WEEKLY;BYDAY=TU" or "FREQ=MONTHLY;BYMONTHDAY=10") to the matching
 * Select value, or preserve the exact custom RRULE when it's not a simple preset.
 */
export function normalizeRecurrenceSelectValue(raw?: string | null): string {
  if (!raw || !raw.trim()) return "none";
  const cleaned = raw.trim().replace(/^RRULE:/i, "").toUpperCase();
  if (RECURRENCE_PRESET_VALUES.has(cleaned)) return cleaned;
  const parsed = parseSimpleRrule(cleaned);
  if (!parsed) return cleaned;
  const { freq, interval, byDay } = parsed;
  if (interval === 1) {
    if (freq === "DAILY") return "FREQ=DAILY";
    if (freq === "WEEKLY") {
      const sorted = [...byDay].sort().join(",");
      if (sorted === "FR,MO,TH,TU,WE") {
        return "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR";
      }
      if (byDay.length <= 1) return "FREQ=WEEKLY";
    }
    if (freq === "MONTHLY") return "FREQ=MONTHLY";
    if (freq === "YEARLY") return "FREQ=YEARLY";
  }
  return cleaned;
}

/**
 * Human-readable label for a task recurrence RRULE (including Cloud-anchored rules
 * and custom intervals like "FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=1").
 */
export function formatRecurrenceLabel(
  raw: string | null | undefined,
  isZh: boolean,
): string {
  if (!raw || !raw.trim() || raw === "none") {
    return isZh ? "不重复" : "Does not repeat";
  }
  const parsed = parseSimpleRrule(raw);
  if (!parsed) return raw;
  const { freq, interval, byDay, byMonth, byMonthDay } = parsed;
  const dayNames = byDay.map((d) =>
    isZh ? (WEEKDAY_LABELS_ZH[d] ?? d) : (WEEKDAY_LABELS_EN[d] ?? d),
  );
  if (freq === "DAILY") {
    if (interval === 1) return isZh ? "每天" : "Daily";
    return isZh ? `每 ${interval} 天` : `Every ${interval} days`;
  }
  if (freq === "WEEKLY") {
    const sorted = [...byDay].sort().join(",");
    if (interval === 1 && sorted === "FR,MO,TH,TU,WE") {
      return isZh ? "每个工作日" : "Weekdays";
    }
    const base =
      interval === 1
        ? isZh
          ? "每周"
          : "Weekly"
        : isZh
          ? `每 ${interval} 周`
          : `Every ${interval} weeks`;
    return dayNames.length > 0
      ? isZh
        ? `${base} (${dayNames.join("、")})`
        : `${base} (${dayNames.join(", ")})`
      : base;
  }
  if (freq === "MONTHLY") {
    const base =
      interval === 1
        ? isZh
          ? "每月"
          : "Monthly"
        : isZh
          ? `每 ${interval} 个月`
          : `Every ${interval} months`;
    return byMonthDay
      ? isZh
        ? `${base} (${byMonthDay}日)`
        : `${base} (day ${byMonthDay})`
      : base;
  }
  if (freq === "YEARLY") {
    const base =
      interval === 1
        ? isZh
          ? "每年"
          : "Yearly"
        : isZh
          ? `每 ${interval} 年`
          : `Every ${interval} years`;
    if (byMonth && byMonthDay) {
      return isZh
        ? `${base} (${byMonth}月${byMonthDay}日)`
        : `${base} (${byMonth}/${byMonthDay})`;
    }
    return base;
  }
  return raw;
}

export function formatTaskDueDateLabel(
  raw: string | null | undefined,
  opts: {
    isZh: boolean;
    dueHasTime?: boolean;
    isDone?: boolean;
    /** Say a day within the next week by its name: 周一. */
    weekday?: boolean;
    now?: Date;
  },
): FormattedDueDate | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const now = opts.now ?? new Date();
  const todayMs = localDateStartMs(now);

  let y: number;
  let m: number;
  let d: number;
  let timeSuffix = "";

  const isoPrefix = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(
    trimmed,
  );
  if (isoPrefix) {
    y = Number(isoPrefix[1]);
    m = Number(isoPrefix[2]) - 1;
    d = Number(isoPrefix[3]);
    const hh = isoPrefix[4];
    const mm = isoPrefix[5];
    if (opts.dueHasTime && hh && mm && !(hh === "00" && mm === "00")) {
      timeSuffix = ` ${hh}:${mm}`;
    }
  } else {
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      return { label: trimmed, tone: "default" };
    }
    y = parsed.getFullYear();
    m = parsed.getMonth();
    d = parsed.getDate();
    if (
      opts.dueHasTime &&
      (parsed.getHours() !== 0 || parsed.getMinutes() !== 0)
    ) {
      timeSuffix = ` ${String(parsed.getHours()).padStart(2, "0")}:${String(
        parsed.getMinutes(),
      ).padStart(2, "0")}`;
    }
  }

  const targetMs = new Date(y, m, d).getTime();
  const diffDays = Math.round((targetMs - todayMs) / 86_400_000);
  const tone: FormattedDueDate["tone"] = opts.isDone
    ? "default"
    : diffDays < 0
      ? "overdue"
      : diffDays === 0
        ? "today"
        : diffDays <= 2
          ? "soon"
          : "default";

  let baseLabel: string;
  if (diffDays === 0) {
    baseLabel = opts.isZh ? "今天" : "Today";
  } else if (diffDays === 1) {
    baseLabel = opts.isZh ? "明天" : "Tomorrow";
  } else if (diffDays === -1) {
    baseLabel = opts.isZh ? "昨天" : "Yesterday";
  } else if (opts.weekday && diffDays > 1 && diffDays < 7) {
    baseLabel = new Date(y, m, d).toLocaleDateString(opts.isZh ? "zh-CN" : "en-US", {
      weekday: "short",
    });
  } else if (y === now.getFullYear()) {
    baseLabel = opts.isZh
      ? `${m + 1}月${d}日`
      : `${EN_SHORT_MONTHS[m]} ${d}`;
  } else {
    baseLabel = opts.isZh
      ? `${y}/${m + 1}/${d}`
      : `${EN_SHORT_MONTHS[m]} ${d}, ${y}`;
  }

  return { label: `${baseLabel}${timeSuffix}`, tone };
}

/** Parse a typed task title, extracting inline `#tags` (e.g. "fix login #auth #urgent"). */
export function parseQuickAddInput(raw: string): { title: string; tags: string[] } {
  const tags: string[] = [];
  const cleaned = raw
    .replace(/(?:^|\s)#([^\s#]+)/g, (_m, tag: string) => {
      const normalized = tag.trim();
      if (normalized && !tags.includes(normalized)) tags.push(normalized);
      return " ";
    })
    .replace(/\s+/g, " ")
    .trim();
  return { title: cleaned || raw.trim(), tags };
}

// ── D5: CloudMultiListView ────────────────────────────────────────────

export interface CloudMultiListViewProps {
  lists?: CloudTaskList[];
  tasks?: CloudTaskItem[];
  /** Optional local `ODK-*` records to merge alongside Cloud tasks. */
  localRecords?: readonly LocalAgentTaskRecord[];
  /** Optional raw Hub personal todos (enables local CRUD + notes editing). */
  hubTodos?: readonly TodoInfo[];
  /** Optional local Bots list so tasks can be dispatched to a Bot in one tap. */
  agents?: readonly PrecisionAgentMember[];
  /** Optional initially selected list, by id, or `ALL`. */
  initialListId?: TaskListFilter;
  /** Controlled selected list id (when task lists live in the outer left sidebar). */
  selectedListId?: TaskListFilter;
  /** Callback when switching to another list. */
  onSelectListId?: (id: TaskListFilter) => void;
  /** The page was opened from 项目: the way back there, in the list's header. */
  onBack?: () => void;
  /** Optional initial status tab. */
  initialStatusTab?: TaskStatusTab;
  /** Optional search query controlled from parent. */
  searchQuery?: string;
  onNewTask?: () => void;
  /** Optional externally requested task ID to focus in the detail pane/sheet. */
  focusedTaskId?: string | null;
  focusedTaskSeq?: number;
  /** The conversation that task was opened from. */
  focusedTaskFromThreadId?: string | null;
  /** Retry or trigger local PM AI enrichment on an existing task. */
  onRetryTaskAiEnrich?: (task: CloudTaskItem) => Promise<void> | void;
  /** Called when the user updates a local Hub or Cloud task. */
  onUpdateLocalTask?: (
    taskId: string,
    patch: {
      title?: string;
      notes?: string;
      status?: CloudTaskStatus;
      /** With `canceled` on a repeating Cloud task: only this one, or all of them. */
      cancelScope?: TaskCancelScope;
      startDate?: string | null;
      dueDate?: string | null;
      recurrence?: string | null;
      assigneeId?: string | null;
      moveTo?: string | null;
      tags?: string[];
    },
  ) => Promise<void> | void;
  /** Optional local Hub conversations (used ONLY to show linked conversations on tasks, never injected as fake tasks). */
  conversationThreads?: readonly LocalAgentTaskRecord[];
  /** Open a specific conversation thread by id from a task's linked-conversations list. */
  onOpenConversationThread?: (threadId: string) => void;
  /** Optional live Offdesk Cloud workspace for Cloud task comments & sync. */
  cloudWorkspace?: CloudWorkspaceState;
  /** Called when the user deletes a local Hub personal task. */
  onDeleteLocalTask?: (taskId: string) => Promise<void> | void;
  /** Dispatch a task to a specific Bot; resolves to the new thread's id. */
  onAssignTaskToBot?: (
    task: CloudTaskItem,
    agent: PrecisionAgentMember,
    options?: AssignTaskToBotOptions,
  ) => Promise<string | void> | string | void;
  /** Called when the user promotes a local `ODK-*` task to a Cloud team list. */
  onMoveToCloud?: (task: CloudTaskItem, targetListId: string) => void;
  /** Called when the user clicks `Open Chat` or `Start Chat` on a task row. */
  onOpenChat?: (task: CloudTaskItem) => void;
  /** Called when the user selects a task row to inspect its stage. */
  onSelectTask?: (task: CloudTaskItem) => void;
  className?: string;
}

/** A task comment as shown: a local one (Hub) or a Cloud one, which can carry attachments. */
type TaskCommentRow = ProgressRow & { attachments?: CloudAttachmentItem[] };

export function CloudMultiListView({
  lists = MOCK_CLOUD_TASK_LISTS,
  tasks = MOCK_CLOUD_TASKS,
  localRecords,
  hubTodos,
  agents,
  initialListId = "ALL",
  selectedListId: controlledListId,
  onSelectListId,
  onBack,
  searchQuery,
  onNewTask,
  focusedTaskId,
  focusedTaskSeq,
  focusedTaskFromThreadId,
  onRetryTaskAiEnrich,
  onUpdateLocalTask,
  conversationThreads,
  onOpenConversationThread,
  cloudWorkspace,
  onDeleteLocalTask,
  onAssignTaskToBot,
  onMoveToCloud,
  onOpenChat,
  onSelectTask,
  className,
}: CloudMultiListViewProps) {
  const { locale, t } = useI18n();
  const isZh = locale === "zh-CN";

  const [internalListId, setInternalListId] = useState<TaskListFilter>(initialListId);
  const selectedListId: TaskListFilter = controlledListId ?? internalListId;
  const setSelectedListId = (next: TaskListFilter) => {
    setInternalListId(next);
    onSelectListId?.(next);
  };
  const [localQuery, setLocalQuery] = useState("");
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [cameFrom, setCameFrom] = useState<{ taskId: string; threadId: string } | null>(null);
  // The task has the list's room too (a foldable)
  const [groupBy, setGroupBy] = useState<TaskGroupByMode>("due_date");
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({
    done: true,
    canceled: true,
  });
  const toggleGroupCollapsed = React.useCallback((groupKey: string) => {
    setCollapsedGroups((prev) => ({
      ...prev,
      [groupKey]: !prev[groupKey],
    }));
  }, []);
  const enrichingTaskMap = useEnrichingTaskMap();
  const aiRewriteMap = useTaskAiRewriteMap();
  const aiErrorMap = useTaskAiErrorMap();
  const [editTitle, setEditTitle] = useState("");
  const [editingTitle, setEditingTitle] = useState(false);
  const [editNotes, setEditNotes] = useState("");
  const [editStartDate, setEditStartDate] = useState("");
  const [editDueDate, setEditDueDate] = useState("");
  const [editRecurrence, setEditRecurrence] = useState<string>("");
  const [editTags, setEditTags] = useState<string[]>([]);
  const [taskComments, setTaskComments] = useState<TaskCommentRow[]>([]);
  // Images, videos and files going out with the comment being written (Cloud tasks)
  const commentFiles = useStagedTaskFiles(MAX_COMMENT_FILES, isZh);
  const clearCommentFiles = commentFiles.clear;
  // What is being written, by task: it never goes along to another one
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const commentDraft = (selectedTaskId && commentDrafts[selectedTaskId]) || "";
  const setCommentDraft = (taskId: string, next: string) =>
    setCommentDrafts((prev) => ({ ...prev, [taskId]: next }));
  const [commentBusy, setCommentBusy] = useState(false);
  // A Bot @-mentioned in a comment that couldn't be handed the task
  const [commentMentionError, setCommentMentionError] = useState<string | null>(null);
  const [commentMentionNotice, setCommentMentionNotice] = useState<string | null>(null);
  // The person's Bots on any computer, which Cloud can hand a task to
  const [cloudBots, setCloudBots] = useState<CloudBot[]>([]);
  // The Bot a task is being handed to: one at a time, so a second tap can't start it twice
  const [assigning, setAssigning] = useState<{ taskId: string; agentId: string } | null>(null);
  const assigningRef = useRef(false);
  // Handed over here, by task id; for a Cloud task its linked chats say it too
  const [assignedAgentIds, setAssignedAgentIds] = useState<Record<string, string>>({});
  const [taskAttachments, setTaskAttachments] = useState<CloudAttachmentItem[]>([]);
  const [attachmentBlobUrls, setAttachmentBlobUrls] = useState<
    Record<string, string>
  >({});
  const [previewAttachmentIndex, setPreviewAttachmentIndex] = useState<
    number | null
  >(null);
  // A comment's attachments when one of them is open; null: the task's own
  const [previewCommentAttachments, setPreviewCommentAttachments] = useState<
    CloudAttachmentItem[] | null
  >(null);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  // A file that was too large or failed to upload onto the task
  const [attachmentProblem, setAttachmentProblem] = useState<string | null>(null);
  const attachmentInputRef = useRef<HTMLInputElement | null>(null);
  const cloudWorkspaceRef = useRef(cloudWorkspace);
  cloudWorkspaceRef.current = cloudWorkspace;
  const [taskFollowers, setTaskFollowers] =
    useState<CloudFollowersResult | null>(null);
  const [togglingFollow, setTogglingFollow] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [descMode, setDescMode] = useState<"preview" | "edit">("preview");
  const [savingEdit, setSavingEdit] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const effectiveQuery = searchQuery ?? localQuery;

  const personalList = useMemo(() => findPersonalTaskList(lists), [lists]);
  const personalListId = personalTaskListId(lists);
  const isCloudPersonal = Boolean(
    personalList && personalList.id !== "local-odk",
  );

  useEffect(() => {
    if (!focusedTaskId || !focusedTaskSeq) return;
    setSelectedTaskId(focusedTaskId);
    setCameFrom(
      focusedTaskFromThreadId
        ? { taskId: focusedTaskId, threadId: focusedTaskFromThreadId }
        : null,
    );
  }, [focusedTaskId, focusedTaskSeq]);

  const activeCloudListObj = useMemo(
    () => lists.find((l) => l.id === selectedListId) ?? null,
    [lists, selectedListId],
  );

  // Fetches the list being shown (at most once a minute per list), rather than all of them.
  // What it answers lands in `tasks`, which is what's shown.
  const seededTasksForActiveList = useMemo(() => {
    const matched = tasks.filter((t) => taskListId(t, personalListId) === selectedListId);
    return matched.length > 0 ? matched : undefined;
  }, [personalListId, selectedListId, tasks]);

  const perListTasksQuery = useQuery<CloudTaskItem[], Error>(
    {
      queryKey: odkQueryKeys.cloudListTasks(
        cloudWorkspace?.baseUrl ?? "",
        selectedListId,
      ),
      queryFn: () => cloudWorkspace!.fetchTasksForList(selectedListId),
      enabled: Boolean(
        cloudWorkspace &&
          cloudWorkspace.status === "connected" &&
          typeof cloudWorkspace.fetchTasksForList === "function" &&
          activeCloudListObj &&
          selectedListId !== "ALL" &&
          activeCloudListObj.id !== "local-odk",
      ),
      staleTime: 60_000,
      gcTime: 30 * 60_000,
      retry: 1,
      retryDelay: 1000,
      refetchOnWindowFocus: true,
      initialData: seededTasksForActiveList,
      initialDataUpdatedAt: seededTasksForActiveList
        ? (cloudWorkspace?.lastSyncedAt ?? undefined)
        : undefined,
    },
    odkQueryClient,
  );

  // Not the query's own copy: that one goes by ref (the personal list has ODK-* tasks too)
  // and lacks this Hub's to-dos, so the personal count changed with the list picked.
  const allTasks = useMemo(
    () => (localRecords ? mergeLocalTasksWithCloudTasks(localRecords, tasks) : tasks),
    [localRecords, tasks],
  );

  const listCounts = useMemo(
    () => countTasksByList(allTasks, lists, false),
    [allTasks, lists],
  );

  const visibleTasks = useMemo(
    () =>
      filterCloudTasks(allTasks, {
        listId: selectedListId,
        lists,
        statusTab: "all",
        query: effectiveQuery,
      }),
    [allTasks, lists, selectedListId, effectiveQuery],
  );

  const selectedTask = useMemo(
    () =>
      selectedTaskId
        ? (visibleTasks.find((item) => item.id === selectedTaskId) ??
          allTasks.find((item) => item.id === selectedTaskId) ??
          null)
        : null,
    [allTasks, selectedTaskId, visibleTasks],
  );

  // Switching to another list closes a task that isn't in it
  useEffect(() => {
    if (selectedListId === "ALL" || !selectedTask) return;
    if (taskListId(selectedTask, personalListId) !== selectedListId) setSelectedTaskId(null);
  }, [selectedListId]);

  const cloudTeamLists = useMemo(
    () => lists.filter((list) => list.kind === "team"),
    [lists],
  );

  const hubTodoById = useMemo(() => {
    const map = new Map<string, TodoInfo>();
    for (const todo of hubTodos ?? []) {
      map.set(todo.id, todo);
      if (todo.source_terminal_id && !map.has(todo.source_terminal_id)) {
        map.set(todo.source_terminal_id, todo);
      }
    }
    return map;
  }, [hubTodos]);

  const selectedHubTodo = selectedTask
    ? (hubTodoById.get(selectedTask.id) ?? null)
    : null;

  useEffect(() => {
    if (!selectedTask) {
      setEditTitle("");
      setEditNotes("");
      setEditStartDate("");
      setEditDueDate("");
      setEditRecurrence("");
      setEditTags([]);
      setTaskComments([]);
      return;
    }
    const nextNotes = selectedHubTodo?.notes ?? selectedTask.description ?? "";
    setEditTitle(selectedHubTodo?.title ?? selectedTask.title);
    setEditNotes(nextNotes);
    setEditStartDate(
      toDateInputValue(
        selectedHubTodo?.start_date ?? selectedTask.startDate ?? null,
        false,
      ),
    );
    setEditDueDate(
      toDateInputValue(
        selectedHubTodo?.due_date ?? selectedTask.dueDate ?? null,
        selectedTask.dueHasTime,
      ),
    );
    setEditRecurrence(selectedHubTodo?.recurrence ?? selectedTask.recurrence ?? "");
    setEditTags(selectedHubTodo?.tags ?? selectedTask.tags ?? []);
    setDescMode("preview");
  }, [
    selectedTask?.id,
    selectedTask?.title,
    selectedTask?.description,
    selectedTask?.startDate,
    selectedTask?.dueDate,
    selectedTask?.dueHasTime,
    selectedTask?.recurrence,
    selectedHubTodo?.id,
    selectedHubTodo?.title,
    selectedHubTodo?.recurrence,
    selectedHubTodo?.notes,
    selectedHubTodo?.start_date,
    selectedHubTodo?.due_date,
  ]);

  const selectedTaskKey = selectedTask?.id ?? null;
  const cloudBaseUrl = cloudWorkspace?.baseUrl ?? "";
  // One that only a Bot has keeps everything in its log
  const onlyOnBot = Boolean(selectedTask?.itemId) && selectedTask?.itemId === selectedTask?.id;
  // A Bot's log on the Hub is part of the task's progress
  const selectedItemId = selectedTask?.itemId ?? null;
  const botLogQuery = useQuery<WorkItemDetail, Error>(
    {
      queryKey: odkQueryKeys.hubWorkItem(selectedItemId ?? ""),
      queryFn: ({ signal }) => getWorkItem(selectedItemId ?? "", signal),
      enabled: Boolean(selectedItemId),
      refetchInterval: 15_000,
      retry: false,
    },
    odkQueryClient,
  );
  const botLog = selectedItemId ? (botLogQuery.data ?? null) : null;
  const shownComments = useMemo<TaskCommentRow[]>(() => {
    if (!botLog) return taskComments;
    const at = (row: TaskCommentRow) =>
      row.created_at < 10_000_000_000 ? row.created_at * 1000 : row.created_at;
    return [...taskComments, ...progressOfItem(botLog.events, isZh)].sort((a, b) => at(a) - at(b));
  }, [botLog, isZh, taskComments]);

  const isSelectedTaskCloud = Boolean(
    selectedTask &&
      !selectedHubTodo &&
      !isPromotableLocalTask(selectedTask) &&
      cloudWorkspace?.status === "connected",
  );

  // Who a comment on the selected task can @: its Cloud team's members (a personal or
  // local task has no one) and, through onAssignTaskToBot, the local Bots (OFF-198)
  const selectedTeamId = isSelectedTaskCloud ? (selectedTask?.teamId ?? null) : null;
  const selectedTeamMembers = selectedTeamId
    ? cloudWorkspace?.membersByTeamId?.[selectedTeamId]
    : undefined;
  const meUserId = cloudWorkspace?.me?.id ?? null;
  const commentMembers = useMemo(
    () => mentionableMembers(selectedTeamMembers ?? [], meUserId),
    [selectedTeamMembers, meUserId],
  );
  const commentMentionHandles = useMemo(() => {
    const handles = new Set<string>(
      mentionableMembers(selectedTeamMembers ?? []).map((m) => m.handle),
    );
    for (const agent of agents ?? []) handles.add(resolveAgentHandle(agent));
    for (const bot of cloudBots) handles.add(bot.handle);
    // Cloud's own agents, as its web showed them
    for (const name of ["claude", "codex", "antigravity"]) handles.add(name);
    return handles;
  }, [selectedTeamMembers, agents, cloudBots]);

  // Reset transient per-task UI state only when switching to a different task
  useEffect(() => {
    setCommentMentionError(null);
    setCommentMentionNotice(null);
    setEditingTitle(false);
    setPreviewAttachmentIndex(null);
    setPreviewCommentAttachments(null);
    setAttachmentProblem(null);
    clearCommentFiles();
  }, [selectedTaskKey, clearCommentFiles]);

  // Hydrate task comments (Cloud API when connected & cloud task; local Hub SQLite otherwise)
  useEffect(() => {
    if (!selectedTaskKey || onlyOnBot) {
      setTaskComments([]);
      return;
    }
    let cancelled = false;
    const cw = cloudWorkspaceRef.current;
    if (isSelectedTaskCloud && cw) {
      void cw.listMyBots?.().then((bots) => {
        if (!cancelled) setCloudBots(bots);
      }, () => {});
      void cw
        .listComments(selectedTaskKey)
        .then((rows) => {
          if (cancelled) return;
          setTaskComments(
            rows.map((r) => ({
              id: r.id,
              target_kind: "todo",
              target_id: selectedTaskKey,
              body: r.body,
              author_name: r.authorName,
              via: r.via,
              created_at: r.createdAt,
              attachments: r.attachments,
            })),
          );
        })
        .catch(() => {});
    } else {
      void listItemComments("todo", selectedTaskKey)
        .then((rows) => {
          if (!cancelled) setTaskComments(rows);
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [selectedTaskKey, isSelectedTaskCloud, onlyOnBot, cloudBaseUrl]);

  // Hydrate Cloud task attachments & followers (keyed by task ID + connection, never on every poll)
  useEffect(() => {
    if (!selectedTaskKey || !isSelectedTaskCloud) {
      setTaskAttachments([]);
      setTaskFollowers(null);
      return;
    }
    const cw = cloudWorkspaceRef.current;
    if (!cw) {
      setTaskAttachments([]);
      setTaskFollowers(null);
      return;
    }
    let cancelled = false;
    void cw
      .listAttachments(selectedTaskKey)
      .then(async (items) => {
        if (cancelled) return;
        setTaskAttachments(items);
        const imageItems = items.filter(
          (a) => classifyAttachmentKind(a) === "image",
        );
        // Seed any already-cached thumbnails immediately to avoid flicker
        const seeded: Record<string, string> = {};
        const missing: CloudAttachmentItem[] = [];
        for (const att of imageItems) {
          const cached = cloudAttachmentBlobs.peek(cloudBaseUrl, att.id, "thumb");
          if (cached) {
            seeded[att.id] = cached;
          } else {
            missing.push(att);
          }
        }
        if (Object.keys(seeded).length > 0) {
          setAttachmentBlobUrls((prev) => ({ ...prev, ...seeded }));
        }
        if (missing.length === 0) return;
        const pairs = await Promise.all(
          missing.map(async (att) => {
            try {
              const url = await cloudAttachmentBlobs.loadThumb(
                cloudBaseUrl,
                att,
                cw.fetchAttachmentBlobUrl,
              );
              return [att.id, url] as const;
            } catch {
              return null;
            }
          }),
        );
        if (cancelled) return;
        const fetched: Record<string, string> = {};
        for (const pair of pairs) {
          if (pair) fetched[pair[0]] = pair[1];
        }
        if (Object.keys(fetched).length > 0) {
          setAttachmentBlobUrls((prev) => ({ ...prev, ...fetched }));
        }
      })
      .catch(() => {
        if (!cancelled) setTaskAttachments([]);
      });
    void cw
      .listFollowers(selectedTaskKey)
      .then((res) => {
        if (!cancelled) setTaskFollowers(res);
      })
      .catch(() => {
        if (!cancelled) setTaskFollowers(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedTaskKey, isSelectedTaskCloud, cloudBaseUrl]);

  const handleUploadTaskAttachments = async (
    task: CloudTaskItem,
    files: FileList | null,
  ) => {
    if (!files || files.length === 0 || !cloudWorkspace) return;
    const picked = selectTaskFiles(0, Array.from(files), 50, isZh);
    const problems = picked.problem ? [picked.problem] : [];
    setAttachmentProblem(picked.problem);
    setUploadingAttachment(true);
    try {
      for (const file of picked.accepted) {
        let created: CloudAttachmentItem;
        try {
          created = await cloudWorkspace.uploadAttachment(task.id, file);
        } catch (err) {
          problems.push(taskUploadErrorMessage(file.name, err, isZh));
          setAttachmentProblem(problems.join(isZh ? "；" : "; "));
          continue;
        }
        setTaskAttachments((prev) => [...prev, created]);
        if (classifyAttachmentKind(created) === "image") {
          const blobUrl = URL.createObjectURL(file);
          cloudAttachmentBlobs.putOriginal(cloudBaseUrl, created.id, blobUrl);
          setAttachmentBlobUrls((prev) => ({ ...prev, [created.id]: blobUrl }));
        }
      }
    } finally {
      setUploadingAttachment(false);
      if (attachmentInputRef.current) {
        attachmentInputRef.current.value = "";
      }
    }
  };

  const { confirmDelete, confirmDeleteDialog } = useConfirmDelete();

  const handleDeleteTaskAttachment = async (
    task: CloudTaskItem,
    attachmentId: string,
  ) => {
    if (!cloudWorkspace) return;
    setTaskAttachments((prev) => prev.filter((a) => a.id !== attachmentId));
    setPreviewAttachmentIndex(null);
    setPreviewCommentAttachments(null);
    cloudAttachmentBlobs.evict(cloudBaseUrl, attachmentId);
    await cloudWorkspace.deleteAttachment(task.id, attachmentId).catch(() => {});
  };

  const resolveTaskAttachmentFullBlobUrl = useCallback(
    async (att: CloudAttachmentItem): Promise<string> => {
      const cw = cloudWorkspaceRef.current;
      if (!cw) {
        throw new Error("Cloud workspace unavailable");
      }
      return cloudAttachmentBlobs.loadFull(cloudBaseUrl, att, async (path) => {
        const url = await cw.fetchAttachmentBlobUrl(path);
        // Cloud serves a video or a recording uploaded as a file as a plain download; give
        // the copy its real type (from its name) so the player accepts it
        const kind = classifyAttachmentKind(att);
        if (kind !== "video" && kind !== "audio") return url;
        try {
          const blob = await (await fetch(url)).blob();
          const mime = resolveAttachmentMime(att);
          if (blob.type === mime) return url;
          const typed = URL.createObjectURL(new Blob([blob], { type: mime }));
          URL.revokeObjectURL(url);
          return typed;
        } catch {
          // Keep the copy as served
          return url;
        }
      });
    },
    [cloudBaseUrl],
  );

  const resolveTaskAttachmentThumbBlobUrl = useCallback(
    async (att: CloudAttachmentItem): Promise<string> => {
      const cw = cloudWorkspaceRef.current;
      if (!cw) {
        throw new Error("Cloud workspace unavailable");
      }
      return cloudAttachmentBlobs.loadThumb(cloudBaseUrl, att, cw.fetchAttachmentBlobUrl);
    },
    [cloudBaseUrl],
  );

  /** Open an image shown in the task's text in the attachment preview. */
  const openTaskTextImage = (attachmentId: string) => {
    const index = taskAttachments.findIndex((a) => a.id === attachmentId);
    if (index < 0) return;
    setPreviewCommentAttachments(null);
    setPreviewAttachmentIndex(index);
  };

  const handleToggleFollowTask = async (task: CloudTaskItem) => {
    if (!cloudWorkspace || togglingFollow) return;
    const nextFollowing = !(taskFollowers?.following ?? false);
    setTogglingFollow(true);
    try {
      const updated = await cloudWorkspace.setFollowing(task.id, nextFollowing);
      setTaskFollowers(updated);
    } finally {
      setTogglingFollow(false);
    }
  };

  const showShareCopied = () =>
    showNotice(
      isZh ? "已复制公开链接，有链接的人都能看" : "Public link copied. Anyone with it can view.",
      { id: "task-share-copied" },
    );

  const handleToggleTaskPublicShare = async (task: CloudTaskItem) => {
    if (!cloudWorkspace || shareBusy) return;
    setShareBusy(true);
    try {
      const nextPublic = !task.publicToken;
      const res = await cloudWorkspace.setTaskPublic(task.id, nextPublic);
      if (res.shareUrl && typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(res.shareUrl).catch(() => {});
        showShareCopied();
      }
    } finally {
      setShareBusy(false);
    }
  };

  const handleCopyTaskShareUrl = async (task: CloudTaskItem) => {
    if (!cloudWorkspace || !task.publicToken) return;
    const url = `${cloudWorkspace.baseUrl}/s/${encodeURIComponent(task.publicToken)}`;
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(url).catch(() => {});
      showShareCopied();
    }
  };

  /** A comment on a Bot's task reaches it; one to it on work in review sends that back. */
  const tellBotOnTask = async (task: CloudTaskItem, itemId: string, text: string) => {
    const bot = (agents ?? []).find((a) => a.id === task.agentId);
    const mention = bot ? `@${resolveAgentHandle(bot)}` : null;
    const toBot = Boolean(mention) && (text === mention || text.startsWith(`${mention} `));
    if (toBot && task.status === "in-review") {
      const note = text.slice(mention?.length ?? 0).trim();
      await rejectWorkItem(itemId, note || (isZh ? "请再改一改" : "Please revise"));
    } else {
      await commentWorkItem(itemId, text);
    }
    await Promise.all([
      odkQueryClient.invalidateQueries({ queryKey: odkQueryKeys.hubWorkItem(itemId) }),
      odkQueryClient.invalidateQueries({ queryKey: odkQueryKeys.hubWorkItems() }),
    ]);
  };

  const handleSubmitTaskComment = async (task: CloudTaskItem) => {
    const trimmed = commentDraft.trim();
    const localTodo = hubTodoById.get(task.id) ?? null;
    const isCloudTask =
      !localTodo &&
      !isPromotableLocalTask(task) &&
      cloudWorkspace?.status === "connected";
    const staged = isCloudTask ? commentFiles.items : [];
    if ((!trimmed && staged.length === 0) || commentBusy) return;
    setCommentBusy(true);
    commentFiles.setProblem(null);
    if (task.itemId) {
      try {
        await tellBotOnTask(task, task.itemId, trimmed);
        setCommentDraft(task.id, "");
        setCommentMentionError(null);
      } catch (err) {
        setCommentMentionError(
          isZh ? `没能发出评论：${hubErrorMessage(err)}` : `Couldn't post the comment: ${hubErrorMessage(err)}`,
        );
      } finally {
        setCommentBusy(false);
      }
      return;
    }
    let handedTo: CloudBot[] = [];
    try {
      if (isCloudTask && cloudWorkspace) {
        // The files upload as the comment's drafts, then the comment posts with them
        const uploaded: CloudAttachmentItem[] = [];
        for (const item of staged) {
          try {
            uploaded.push(
              await cloudWorkspace.uploadAttachment(task.id, item.file, {
                draft: true,
              }),
            );
          } catch (err) {
            // Nothing was posted: take back what did upload, keep the comment to retry
            for (const done of uploaded) {
              void cloudWorkspace.deleteAttachment(task.id, done.id).catch(() => {});
            }
            commentFiles.setProblem(
              taskUploadErrorMessage(item.file.name, err, isZh),
            );
            return;
          }
        }
        let created;
        try {
          created = await cloudWorkspace.addComment(
            task.id,
            trimmed,
            uploaded.map((a) => a.id),
          );
        } catch (err) {
          for (const done of uploaded) {
            void cloudWorkspace.deleteAttachment(task.id, done.id).catch(() => {});
          }
          commentFiles.setProblem(
            isZh
              ? `评论没有发出：${err instanceof Error ? err.message : String(err)}`
              : `The comment wasn't posted: ${err instanceof Error ? err.message : String(err)}`,
          );
          return;
        }
        // Pictures just sent show at once, from the copies on this device
        staged.forEach((item, i) => {
          const sent = uploaded[i];
          if (!sent || !item.previewUrl) return;
          if (!cloudAttachmentBlobs.peek(cloudBaseUrl, sent.id, "thumb")) {
            cloudAttachmentBlobs.putOriginal(
              cloudBaseUrl,
              sent.id,
              URL.createObjectURL(item.file),
            );
          }
        });
        commentFiles.clear();
        handedTo = created.handedTo ?? [];
        setTaskComments((prev) => [
          ...prev,
          {
            id: created.id,
            target_kind: "todo",
            target_id: task.id,
            body: created.body,
            author_name: created.authorName,
            via: created.via,
            created_at: created.createdAt,
            attachments:
              created.attachments.length > 0 ? created.attachments : uploaded,
          },
        ]);
      } else {
        const created = await addItemComment("todo", task.id, { body: trimmed });
        setTaskComments((prev) => [...prev, created]);
      }
      setCommentDraft(task.id, "");
      setCommentMentionError(null);
      setCommentMentionNotice(waitingBotsNotice(handedTo, isZh));
      // Each @-mentioned Bot is handed the task with this comment; it works on in the
      // background while the task stays open (teammates are notified by Cloud itself).
      // Cloud has done it for those it answered with: doing it here too would start two
      const bots = onAssignTaskToBot ? agentsToHandTo(trimmed, agents ?? [], handedTo) : [];
      const failed: string[] = [];
      for (const bot of bots) {
        try {
          await onAssignTaskToBot!(task, bot, { comment: trimmed, stay: true });
        } catch {
          failed.push(bot.name);
        }
      }
      if (failed.length > 0) {
        setCommentMentionError(
          isZh
            ? `评论已发出，但没能交给 ${failed.join("、")}，请检查它所在的电脑是否在线`
            : `Comment posted, but ${failed.join(", ")} couldn't be handed the task. Check that its computer is online.`,
        );
      }
    } finally {
      setCommentBusy(false);
    }
  };

  const handleDeleteTaskComment = async (
    task: CloudTaskItem,
    commentId: string,
  ) => {
    const localTodo = hubTodoById.get(task.id) ?? null;
    const isCloudTask =
      !localTodo &&
      !isPromotableLocalTask(task) &&
      cloudWorkspace?.status === "connected";
    setTaskComments((prev) => prev.filter((c) => c.id !== commentId));
    if (isCloudTask && cloudWorkspace) {
      await cloudWorkspace.deleteComment(task.id, commentId).catch(() => {});
    } else {
      await deleteItemComment("todo", task.id, commentId).catch(() => {});
    }
  };

  const threadById = useMemo(() => {
    const map = new Map<string, LocalAgentTaskRecord>();
    for (const rec of conversationThreads ?? []) {
      map.set(rec.id, rec);
    }
    return map;
  }, [conversationThreads]);

  const linkedConversationsByTaskRef = useMemo(() => {
    const map = new Map<
      string,
      Array<{ thread: LocalAgentTaskRecord; agent: PrecisionAgentMember | null }>
    >();
    const seenByRef = new Map<string, Set<string>>();
    const pushLink = (
      ref: string,
      thread: LocalAgentTaskRecord,
      agent: PrecisionAgentMember | null,
    ) => {
      let seen = seenByRef.get(ref);
      if (!seen) {
        seen = new Set();
        seenByRef.set(ref, seen);
      }
      if (seen.has(thread.id)) return;
      seen.add(thread.id);
      const list = map.get(ref) ?? [];
      list.push({ thread, agent });
      map.set(ref, list);
    };
    for (const agent of agents ?? []) {
      const refs = agent.sessionTaskRefs ?? {};
      for (const [tid, ref] of Object.entries(refs)) {
        const rec = threadById.get(tid);
        if (rec && ref) {
          pushLink(ref, rec, agent);
        }
      }
    }
    return map;
  }, [agents, threadById]);

  /** Hand the task to a Bot and stay on the task (OFF-224); a toast says how it went. */
  const handleAssignToAgent = async (
    task: CloudTaskItem,
    agent: PrecisionAgentMember,
  ) => {
    if (!onAssignTaskToBot || assigningRef.current) return;
    assigningRef.current = true;
    setAssigning({ taskId: task.id, agentId: agent.id });
    const noticeId = `task-assign-${task.id}`;
    try {
      const threadId = await onAssignTaskToBot(task, agent, { stay: true });
      setAssignedAgentIds((prev) => ({ ...prev, [task.id]: agent.id }));
      showNotice(
        isZh
          ? `已将 ${task.ref} 指派给 ${agent.name}`
          : `${task.ref} assigned to ${agent.name}`,
        {
          id: noticeId,
          timeoutMs: 7000,
          action:
            threadId && onOpenConversationThread
              ? {
                  label: isZh ? "查看对话" : "Open chat",
                  run: () => onOpenConversationThread(threadId),
                }
              : undefined,
        },
      );
    } catch (err) {
      const reason = isZh
        ? describeBotError(err, "启动失败").message
        : hubErrorMessage(err);
      showNotice(
        isZh
          ? `没能将 ${task.ref} 指派给 ${agent.name}：${reason}`
          : `Couldn't assign ${task.ref} to ${agent.name}: ${reason}`,
        { id: noticeId, tone: "error", timeoutMs: 8000 },
      );
    } finally {
      assigningRef.current = false;
      setAssigning(null);
    }
  };

  /** Saves a status and says so when it couldn't be, e.g. a Hub too old to cancel. */
  const saveTaskStatus = async (
    task: CloudTaskItem,
    status: CloudTaskStatus,
    cancelScope?: TaskCancelScope,
  ): Promise<boolean> => {
    if (!onUpdateLocalTask) return false;
    const onHub = hubTodoById.has(task.id) || isPromotableLocalTask(task);
    try {
      await onUpdateLocalTask(task.id, {
        status,
        ...(cancelScope ? { cancelScope } : {}),
      });
      return true;
    } catch (err) {
      showNotice(
        `${task.ref}: ${describeTaskStatusError(err, isZh, onHub ? "hub" : "cloud")}`,
        { id: `task-status-${task.id}`, tone: "error", timeoutMs: 8000 },
      );
      return false;
    }
  };

  // Done again after more work, it is another press
  const approveKeyOf = (task: CloudTaskItem) => `task-approve:${task.id}:${task.updatedAt ?? ""}`;

  /** 通过: done at once; the notice offers the way back. */
  const approveTask = async (task: CloudTaskItem) => {
    if (!(await saveTaskStatus(task, "done"))) throw new Error("not saved");
    // 还要改, then 通过 after all: who it would have gone to is no comment
    if (/^@\S+\s*$/.test(commentDrafts[task.id] ?? "")) setCommentDraft(task.id, "");
    showNotice(isZh ? `已通过「${task.title}」` : `Approved “${task.title}”`, {
      id: `task-status-${task.id}`,
      timeoutMs: 7000,
      action: {
        label: isZh ? "撤销" : "Undo",
        run: () => void saveTaskStatus(task, "in-review"),
      },
    });
  };

  /** Cancels at once; the notice offers the way back, since the row folds away. */
  const cancelTask = async (task: CloudTaskItem, scope?: TaskCancelScope) => {
    const before = task.status;
    if (!(await saveTaskStatus(task, "canceled", scope))) return;
    showNotice(isZh ? `已取消 ${task.ref}` : `${task.ref} canceled`, {
      id: `task-status-${task.id}`,
      timeoutMs: 7000,
      action: {
        label: isZh ? "撤销" : "Undo",
        run: () => void saveTaskStatus(task, before),
      },
    });
  };

  // A Hub doesn't create the next one of a repeating local task, so there's no choice there
  const cancelCanSkipOne = (task: CloudTaskItem) =>
    Boolean(task.recurrence) && !hubTodoById.has(task.id) && !isPromotableLocalTask(task);

  const renderTaskCancelItems = (task: CloudTaskItem) => (
    <TaskCancelMenuItems
      canceled={task.status === "canceled"}
      repeats={cancelCanSkipOne(task)}
      isZh={isZh}
      onCancel={(scope) => void cancelTask(task, scope)}
      onReopen={() => void saveTaskStatus(task, "not-started")}
    />
  );

  /** Every status that can be set directly, then canceling (or reopening) apart. */
  const renderTaskStatusItems = (task: CloudTaskItem) => (
    <>
      {SETTABLE_TASK_STATUSES.filter(
        // "Reopen" below is this one
        (st) => !(task.status === "canceled" && st === "not-started"),
      ).map((st) => (
        <MenuItem key={st} onClick={() => void saveTaskStatus(task, st)}>
          <TaskStatusIcon status={st} size={14} />
          <span>{taskStatusLabel(st, isZh)}</span>
        </MenuItem>
      ))}
      <MenuSeparator />
      {renderTaskCancelItems(task)}
    </>
  );

  /** Who a row names: the agent on it first, then the person it is assigned to. */
  const personOnTask = (task: CloudTaskItem): TaskRowPerson | null => {
    const localTodo = hubTodoById.get(task.id) ?? null;
    const linkedAgent = (linkedConversationsByTaskRef.get(task.ref) ?? []).find(
      (link) => link.agent,
    )?.agent;
    const names = [task.agentName, task.workedOnBy, task.assigneeName]
      .map((name) => name?.trim().toLowerCase())
      .filter(Boolean);
    const agent =
      (task.agentId && (agents ?? []).find((a) => a.id === task.agentId)) ||
      linkedAgent ||
      (agents ?? []).find(
        (a) =>
          names.includes(a.name.trim().toLowerCase()) ||
          (localTodo?.source_terminal_id && a.terminalId === localTodo.source_terminal_id),
      );
    if (agent) return { name: agent.name, isAgent: true };
    if (task.agentName) return { name: task.agentName, isAgent: true };
    if (!task.assigneeName) return null;
    return {
      name: task.assigneeName,
      isMe: Boolean(meUserId && task.assigneeId === meUserId),
    };
  };

  const listChoices: TaskListChoice[] = [
    { key: "ALL", name: isZh ? "全部任务" : "All tasks", count: listCounts.ALL ?? 0 },
    {
      key: personalListId,
      code: personalList?.key ?? "ODK",
      name: isCloudPersonal ? (isZh ? "个人" : "Personal") : t("tasks.personalLocal"),
      count: listCounts[personalListId] ?? 0,
    },
    ...cloudTeamLists.map((list) => ({
      key: list.id,
      code: list.key,
      name: list.name,
      count: listCounts[list.id] ?? 0,
    })),
  ];

  const refreshTasks = () => {
    if (selectedListId === "ALL") void cloudWorkspace?.refresh({ silent: true });
    else void perListTasksQuery.refetch();
  };

  const renderTaskDetail = (task: CloudTaskItem) => {
    const promotable = isPromotableLocalTask(task);
    const localTodo = hubTodoById.get(task.id) ?? null;
    const canEdit = Boolean(onUpdateLocalTask);
    const titleTone =
      task.status === "canceled" ? "text-foreground-muted line-through" : "text-foreground";
    const baselineTitle = localTodo?.title ?? task.title;
    const baselineNotes = localTodo?.notes ?? task.description ?? "";
    const isEditDirty =
      canEdit &&
      (editTitle.trim() !== baselineTitle || editNotes !== baselineNotes);
    const botOnly = Boolean(task.itemId) && !localTodo;
    const matchedAgent =
      (agents ?? []).find((a) => a.id === task.agentId) ??
      (agents ?? []).find(
        (a) =>
          (task.agentName &&
            a.name.toLowerCase() === task.agentName.toLowerCase()) ||
          (localTodo?.source_terminal_id &&
            a.terminalId === localTodo.source_terminal_id),
      ) ?? null;
    // Who it was last handed to. An older Hub's to-do has no number of its own, only its place
    // in the list: chats linked by that could be about another one.
    const numbered = !promotable || Boolean(localTodo?.ref) || botOnly;
    const lastLinked = !numbered
      ? null
      : (linkedConversationsByTaskRef.get(task.ref) ?? [])
          .filter((link) => link.agent)
          .reduce<{ thread: LocalAgentTaskRecord; agent: PrecisionAgentMember | null } | null>(
            (last, link) =>
              !last || link.thread.createdAt > last.thread.createdAt ? link : last,
            null,
          );
    const assignedAgent =
      (task.agentId ? matchedAgent : null) ??
      (agents ?? []).find((a) => a.id === assignedAgentIds[task.id]) ??
      matchedAgent ??
      lastLinked?.agent ??
      null;

    const onCloud = !localTodo && !promotable && cloudWorkspace?.status === "connected";
    const rawTeamMembers = task.teamId
      ? (cloudWorkspace?.membersByTeamId?.[task.teamId] ?? []).map(
          (m) => ({
            userId: m.userId || m.id,
            name: m.name,
            email: m.email,
            image: m.image,
          }),
        )
      : cloudWorkspace?.me
        ? [
            {
              userId: cloudWorkspace.me.id,
              name: cloudWorkspace.me.name,
              email: cloudWorkspace.me.email,
              image: cloudWorkspace.me.image,
            },
          ]
        : [];
    const memberList = [...rawTeamMembers];
    if (
      task.assigneeId &&
      !memberList.some((m) => m.userId === task.assigneeId)
    ) {
      memberList.unshift({
        userId: task.assigneeId,
        name: task.assigneeName || task.assigneeId,
        email: null,
        image: null,
      });
    }
    const person = personOnTask(task);
    const linkedChats = numbered ? (linkedConversationsByTaskRef.get(task.ref) ?? []) : [];
    const due = formatTaskDueDateLabel(editDueDate || null, { isZh, isDone: isTaskEnded(task.status) });
    const startLabel = formatTaskDueDateLabel(editStartDate || null, { isZh, isDone: true })?.label;
    const repeatValue = normalizeRecurrenceSelectValue(editRecurrence);
    const moveTargets = (cloudWorkspace?.lists ?? []).map((list) => ({
      value: list.kind === "personal" ? "__personal__" : list.id,
      label: list.kind === "personal" ? (isZh ? "个人" : "Personal") : list.name,
    }));
    const deleteTask = async () => {
      const targetId = localTodo?.id ?? task.id;
      setDeletingId(targetId);
      try {
        await onDeleteLocalTask?.(targetId);
        setSelectedTaskId(null);
      } finally {
        setDeletingId(null);
      }
    };
    const commentAgents = withCloudBots(
      task.itemId
        ? (agents ?? []).filter((a) => a.id === task.agentId)
        : onAssignTaskToBot
          ? (agents ?? [])
          : [],
      !localTodo && !promotable ? cloudBots : [],
    );
    const reviewing = canEdit && waitsForMyReview(task.status, person);
    const doneBy = person?.isAgent
      ? ((agents ?? []).find((a) => a.name === person.name) ?? { name: person.name })
      : null;
    /** 还要改: what has to change is said in a comment, to whoever did it. */
    const sendBack = () => {
      const to = commentAgents.find((a) => a.name === doneBy?.name);
      if (to) {
        const mention = `@${resolveAgentHandle(to)}`;
        if (!commentDraft.includes(mention)) setCommentDraft(task.id, `${mention} ${commentDraft}`);
      } else {
        void saveTaskStatus(task, "in-progress");
      }
      document
        .querySelector<HTMLTextAreaElement>("[data-task-detail] [data-task-comment-box] textarea")
        ?.focus();
    };
    const setTags = (next: string[]) => {
      setEditTags(next);
      void onUpdateLocalTask?.(task.id, { tags: next });
    };

    return (
      <div
        data-task-detail
        className="flex h-full min-h-0 flex-col bg-surface text-foreground"
      >
        {confirmDeleteDialog}
        <TaskDetailHeader
          taskRef={task.ref}
          onOpenChat={onOpenChat ? () => onOpenChat(task) : undefined}
          menu={
            canEdit || onDeleteLocalTask || onCloud ? (
              <TaskMoreMenuItems
                isZh={isZh}
                onAttach={
                  onCloud && !uploadingAttachment
                    ? () => attachmentInputRef.current?.click()
                    : undefined
                }
                follow={
                  onCloud
                    ? {
                        following: taskFollowers?.following ?? false,
                        names: (taskFollowers?.followers ?? []).map((f) => f.name),
                        busy: togglingFollow,
                        onToggle: () => void handleToggleFollowTask(task),
                      }
                    : undefined
                }
                share={
                  onCloud
                    ? {
                        shared: Boolean(task.publicToken),
                        busy: shareBusy,
                        onShare: () => void handleToggleTaskPublicShare(task),
                      }
                    : undefined
                }
                cancelItems={canEdit ? renderTaskCancelItems(task) : undefined}
                onDelete={
                  onDeleteLocalTask &&
                  (localTodo || onCloud) &&
                  deletingId !== (localTodo?.id ?? task.id)
                    ? () =>
                        confirmDelete({
                          title: isZh ? `删除任务「${task.title}」？` : `Delete “${task.title}”?`,
                          description: isZh
                            ? "任务会连同评论和附件一起删除，无法恢复。"
                            : "Its comments and attachments are deleted with it. This can't be undone.",
                          onDelete: deleteTask,
                        })
                    : undefined
                }
              />
            ) : undefined
          }
        />
        <FileInput
          inputRef={attachmentInputRef}
          multiple
          className="hidden"
          onChange={(e) => void handleUploadTaskAttachments(task, e.target.files)}
        />

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="mx-auto flex w-full max-w-[720px] flex-col gap-6 px-5 pt-5 pb-8">
            <div className="flex min-w-0 flex-col gap-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                {canEdit && editingTitle ? (
                  <Input
                    size="lg"
                    autoFocus
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    onBlur={() => {
                      const trimmed = editTitle.trim();
                      if (trimmed && trimmed !== baselineTitle && onUpdateLocalTask) {
                        void onUpdateLocalTask(task.id, { title: trimmed });
                      }
                      setEditingTitle(false);
                    }}
                    onKeyDown={(e) => {
                      if (isImeComposingEvent(e)) return;
                      if (e.key === "Enter") {
                        e.preventDefault();
                        (e.currentTarget as HTMLInputElement).blur();
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        setEditTitle(baselineTitle);
                        setEditingTitle(false);
                      }
                    }}
                    placeholder={isZh ? "任务标题" : "Task title"}
                  />
                ) : canEdit ? (
                  <UnstyledAction
                    onClick={() => setEditingTitle(true)}
                    className="group -mx-1.5 flex w-full items-start gap-1.5 rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-surface-hover/50"
                    title={isZh ? "点击编辑标题" : "Click to edit title"}
                  >
                    <h3
                      className={cn(
                        "m-0 min-w-0 flex-1 break-words font-sans text-xl font-semibold leading-snug",
                        titleTone,
                      )}
                    >
                      {editTitle || task.title}
                    </h3>
                    <Pencil
                      size={13}
                      className="mt-1.5 shrink-0 text-foreground-muted opacity-0 transition-opacity group-hover:opacity-70 pointer-coarse:hidden"
                    />
                  </UnstyledAction>
                ) : (
                  <h3
                    className={cn(
                      "m-0 break-words font-sans text-xl font-semibold leading-snug",
                      titleTone,
                    )}
                  >
                    {task.title}
                  </h3>
                )}
              </div>
              <DetailProperties testId="task-detail-properties">
                <TaskStatusProperty
                  status={task.status}
                  label={
                    // As its row in the list says it
                    task.status === "in-review" && (!person || person.isMe || person.isAgent)
                      ? taskRowMeta(task.status, person, isZh)
                      : taskStatusLabel(task.status, isZh)
                  }
                >
                  {canEdit ? renderTaskStatusItems(task) : undefined}
                </TaskStatusProperty>
                <TaskPersonProperty
                  isZh={isZh}
                  members={promotable ? [] : memberList}
                  assigneeId={task.assigneeId ?? null}
                  assigneeName={
                    task.assigneeId
                      ? (memberList.find((m) => m.userId === task.assigneeId)?.name ??
                        task.assigneeName ??
                        null)
                      : null
                  }
                  onAssign={
                    onUpdateLocalTask && !botOnly
                      ? (assigneeId) => void onUpdateLocalTask(task.id, { assigneeId })
                      : undefined
                  }
                  agents={agents ?? []}
                  agent={
                    assignedAgent ??
                    (agents ?? []).find((a) => person?.isAgent && a.name === person.name) ??
                    null
                  }
                  agentName={task.agentName ?? (person?.isAgent ? person.name : null)}
                  assigningAgentId={assigning?.taskId === task.id ? assigning.agentId : null}
                  onHandToAgent={
                    onAssignTaskToBot && !botOnly
                      ? (agent) => void handleAssignToAgent(task, agent)
                      : undefined
                  }
                />
                {botOnly ? null : (
                  <TaskDatesProperty
                    isZh={isZh}
                    disabled={!canEdit}
                    start={editStartDate || null}
                    end={editDueDate || null}
                    label={
                      due?.label ??
                      (startLabel ? (isZh ? `${startLabel}开始` : `Starts ${startLabel}`) : null)
                    }
                    overdue={due?.tone === "overdue"}
                    repeatLabel={
                      repeatValue === "none" ? null : formatRecurrenceLabel(editRecurrence, isZh)
                    }
                    repeatValue={repeatValue}
                    repeatItems={recurrenceSelectItems(editRecurrence, isZh)}
                    onRepeatChange={(value) => {
                      const next = value === "none" ? "" : value;
                      setEditRecurrence(next);
                      void onUpdateLocalTask?.(task.id, { recurrence: next || null });
                    }}
                    onChange={({ start, end }) => {
                      setEditStartDate(start ?? "");
                      setEditDueDate(end ?? "");
                      // Picking one end can move the other; write only what changed
                      void onUpdateLocalTask?.(task.id, {
                        ...(start !== (editStartDate || null) ? { startDate: start } : {}),
                        ...(end !== (editDueDate || null) ? { dueDate: end } : {}),
                      });
                    }}
                  />
                )}
                <TaskListProperty
                  isZh={isZh}
                  name={
                    cloudTeamLists.find((list) => list.id === taskListId(task, personalListId))
                      ?.name ??
                    (promotable || localTodo || !isCloudPersonal
                      ? t("tasks.personalLocal")
                      : isZh
                        ? "个人"
                        : "Personal")
                  }
                  move={
                    onCloud && onUpdateLocalTask && moveTargets.length > 1
                      ? {
                          value: task.teamId || "__personal__",
                          targets: moveTargets,
                          onMove: (value) =>
                            void onUpdateLocalTask(task.id, {
                              moveTo: value === "__personal__" ? null : value,
                            }),
                        }
                      : undefined
                  }
                  moveToCloud={
                    promotable && !botOnly && cloudTeamLists.length > 0
                      ? {
                          testId: `move-to-cloud-${task.ref}`,
                          targets: cloudTeamLists.map((list) => ({ value: list.id, label: list.name })),
                          onMove: (id) => onMoveToCloud?.(task, id),
                        }
                      : undefined
                  }
                />
              </DetailProperties>
              <div className="flex flex-wrap items-center gap-2 empty:hidden">
                {(canEdit && !botOnly) || editTags.length > 0 ? (
                  <TaskTagsChip
                    key={task.id}
                    isZh={isZh}
                    tags={editTags}
                    onAdd={(tag) => {
                      if (!editTags.includes(tag)) setTags([...editTags, tag]);
                    }}
                    onRemove={(tag) => setTags(editTags.filter((item) => item !== tag))}
                  />
                ) : null}
                {onCloud && task.publicToken ? (
                  <TaskSharedChip
                    isZh={isZh}
                    busy={shareBusy}
                    onCopy={() => void handleCopyTaskShareUrl(task)}
                    onStop={() => void handleToggleTaskPublicShare(task)}
                  />
                ) : null}
              </div>
              {task.status === "canceled" ? (
                <NoticeBanner
                  data-testid="task-canceled-banner"
                  tone="neutral"
                  icon={<Ban size={13} className="text-foreground-muted" />}
                  title={isZh ? "任务已取消" : "This task is canceled"}
                  description={
                    isZh
                      ? "想说明原因的话，可以写一条评论。"
                      : "You can say why in a comment."
                  }
                  actions={
                    <>
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={(e) =>
                          e.currentTarget
                            .closest("[data-task-detail]")
                            ?.querySelector<HTMLTextAreaElement>("[data-task-comment-box] textarea")
                            ?.focus()
                        }
                      >
                        {isZh ? "写原因" : "Say why"}
                      </Button>
                      {canEdit ? (
                        <NoticeBannerAction
                          actionKey={`task-reopen:${task.id}`}
                          icon={<RotateCcw size={11} />}
                          runningLabel={isZh ? "打开中…" : "Reopening…"}
                          // The same task can be canceled and reopened again
                          disableWhenDone={false}
                          data-testid="task-canceled-reopen"
                          onAction={() => saveTaskStatus(task, "not-started")}
                        >
                          {isZh ? "重新打开" : "Reopen"}
                        </NoticeBannerAction>
                      ) : null}
                    </>
                  }
                />
              ) : null}

              {enrichingTaskMap[task.id] ? (
                <NoticeBanner
                  data-testid="task-ai-progress-banner"
                  tone="brand"
                  icon={<Loader2 size={13} className="animate-spin text-brand" />}
                  title={
                    enrichingTaskMap[task.id].phase === "uploading"
                      ? isZh
                        ? "正在上传截图到本机…"
                        : "Uploading screenshots to the machine…"
                      : enrichingTaskMap[task.id].phase === "saving"
                        ? isZh
                          ? "本机 AI 已写好，正在保存到任务…"
                          : "Saving the AI draft to the task…"
                        : enrichingTaskMap[task.id].hasImages
                          ? isZh
                            ? "本机 PM AI 正在分析截图，完成后自动写回标题与描述…"
                            : "Local PM AI is analyzing the screenshots…"
                          : isZh
                            ? "本机 PM AI 正在整理需求，完成后自动写回标题与描述…"
                            : "Local PM AI is drafting the title and description…"
                  }
                />
              ) : aiRewriteMap[task.id] ? (
                <NoticeBanner
                  data-testid="task-ai-rewrite-banner"
                  tone="brand"
                  icon={<Sparkles size={13} className="text-brand" />}
                  title={
                    isZh
                      ? `已由本机 AI${aiRewriteMap[task.id].engine ? ` (${aiRewriteMap[task.id].engine})` : ""} 完善标题与描述`
                      : `Enriched by local AI${aiRewriteMap[task.id].engine ? ` (${aiRewriteMap[task.id].engine})` : ""}`
                  }
                  actions={
                    <>
                      {canEdit && onUpdateLocalTask ? (
                        <NoticeBannerAction
                          actionKey={`task-ai:undo:${task.id}:${aiRewriteMap[task.id].at}`}
                          icon={<RotateCcw size={11} />}
                          runningLabel={isZh ? "撤回中…" : "Undoing…"}
                          onAction={async () => {
                            const rec = aiRewriteMap[task.id];
                            if (!rec) return;
                            setEditTitle(rec.originalTitle);
                            setEditNotes(rec.originalNotes);
                            await onUpdateLocalTask(task.id, {
                              title: rec.originalTitle,
                              notes: rec.originalNotes,
                            });
                            clearTaskAiRewrite(task.id);
                          }}
                        >
                          {isZh ? "撤回改写" : "Undo"}
                        </NoticeBannerAction>
                      ) : null}
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => clearTaskAiRewrite(task.id)}
                      >
                        {isZh ? "知道了" : "Dismiss"}
                      </Button>
                    </>
                  }
                />
              ) : aiErrorMap[task.id] ? (
                <NoticeBanner
                  data-testid="task-ai-error-banner"
                  tone="danger"
                  icon={<AlertTriangle size={13} className="text-danger" />}
                  title={
                    aiErrorMap[task.id].kind === "save"
                      ? isZh
                        ? `本机 PM AI 已写好「${aiErrorMap[task.id].draftTitle ?? ""}」，但没能保存到任务`
                        : `Local PM AI wrote “${aiErrorMap[task.id].draftTitle ?? ""}” but couldn't save it`
                      : isZh
                        ? "本机 PM AI 分析失败"
                        : "Local PM AI failed"
                  }
                  description={aiErrorMap[task.id].message}
                  actions={
                    <>
                      {aiErrorMap[task.id].retrySave ? (
                        <NoticeBannerAction
                          actionKey={`task-ai:retry-save:${task.id}:${aiErrorMap[task.id].at}`}
                          icon={<RotateCcw size={11} />}
                          runningLabel={isZh ? "保存中…" : "Saving…"}
                          onAction={() => aiErrorMap[task.id].retrySave?.()}
                        >
                          {isZh ? "重试保存" : "Retry save"}
                        </NoticeBannerAction>
                      ) : onRetryTaskAiEnrich ? (
                        <NoticeBannerAction
                          actionKey={`task-ai:retry:${task.id}:${aiErrorMap[task.id].at}`}
                          icon={<RotateCcw size={11} />}
                          runningLabel={isZh ? "重试中…" : "Retrying…"}
                          onAction={() => onRetryTaskAiEnrich(task)}
                        >
                          {isZh ? "重试 AI 分析" : "Retry AI"}
                        </NoticeBannerAction>
                      ) : null}
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => clearTaskAiError(task.id)}
                      >
                        {isZh ? "忽略" : "Dismiss"}
                      </Button>
                    </>
                  }
                />
              ) : isPlaceholderAiTitle(task.title) && onRetryTaskAiEnrich ? (
                <NoticeBanner
                  data-testid="task-ai-unfinished-banner"
                  tone="neutral"
                  icon={<Sparkles size={13} className="text-foreground-muted" />}
                  title={
                    isZh
                      ? "上次本机 AI 分析没有完成"
                      : "The last local AI analysis didn't finish"
                  }
                  description={
                    isZh ? "可能是切到后台或网络中断了。" : "The app may have gone to the background or lost its connection."
                  }
                  actions={
                    <NoticeBannerAction
                      actionKey={`task-ai:analyze:${task.id}`}
                      disableWhenDone={false}
                      icon={<Sparkles size={11} />}
                      runningLabel={isZh ? "分析中…" : "Analyzing…"}
                      onAction={() => onRetryTaskAiEnrich(task)}
                    >
                      {isZh ? "重新 AI 分析" : "Analyze now"}
                    </NoticeBannerAction>
                  }
                />
              ) : null}
            </div>

            {descMode === "edit" && canEdit ? (
              <div className="flex flex-col gap-2">
                <Textarea
                  autoFocus
                  rows={10}
                  value={editNotes}
                  data-testid="task-detail-description-input"
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder={
                    isZh
                      ? "背景、要求或验收标准，支持 Markdown"
                      : "Context, requirements or acceptance criteria. Markdown works."
                  }
                  className="text-sm leading-relaxed"
                />
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={savingEdit}
                    onClick={() => {
                      setEditNotes(baselineNotes);
                      setDescMode("preview");
                    }}
                  >
                    {isZh ? "取消" : "Cancel"}
                  </Button>
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    disabled={savingEdit || !isEditDirty || !editTitle.trim()}
                    onClick={async () => {
                      if (!editTitle.trim() || !onUpdateLocalTask) return;
                      setSavingEdit(true);
                      try {
                        await onUpdateLocalTask(task.id, {
                          title: editTitle.trim(),
                          notes: editNotes,
                        });
                        setDescMode("preview");
                      } finally {
                        setSavingEdit(false);
                      }
                    }}
                  >
                    {savingEdit ? <Loader2 className="animate-spin" /> : null}
                    <span>{isZh ? "保存" : "Save"}</span>
                  </Button>
                </div>
              </div>
            ) : editNotes.trim() ? (
              <div data-testid="task-detail-description" className="group/desc relative min-w-0">
                {canEdit ? (
                    <IconButton
                      variant="ghost"
                      size="icon-sm"
                      className="absolute -top-1 -right-1.5 text-muted-foreground transition-opacity focus-visible:opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover/desc:opacity-100"
                      onClick={() => setDescMode("edit")}
                      aria-label={isZh ? "编辑描述" : "Edit description"}
                      title={isZh ? "编辑描述" : "Edit description"}
                      data-testid="task-detail-description-edit"
                    >
                      <Pencil className="size-4" strokeWidth={1.8} />
                    </IconButton>
                ) : null}
                <CloudMarkdownWithCanvases
                  markdown={editNotes}
                  cloudWorkspace={cloudWorkspace}
                  isZh={isZh}
                  className="coss-task-prose pr-7"
                  onOpenImage={openTaskTextImage}
                />
              </div>
            ) : canEdit ? (
              <UnstyledAction
                onClick={() => setDescMode("edit")}
                data-testid="task-detail-description-edit"
                className="-mx-1.5 rounded-lg px-1.5 py-1 text-left text-sm text-muted-foreground transition-colors hover:bg-surface-hover/50 hover:text-foreground"
              >
                {isZh ? "添加描述…" : "Add a description…"}
              </UnstyledAction>
            ) : null}

            {botLog?.done_means ? (
              <TaskSection title={isZh ? "验收标准" : "Done means"}>
                <CloudMarkdownWithCanvases
                  markdown={botLog.done_means}
                  cloudWorkspace={cloudWorkspace}
                  isZh={isZh}
                  className="coss-task-prose"
                />
              </TaskSection>
            ) : null}

            {taskAttachments.length > 0 || uploadingAttachment || attachmentProblem ? (
              <TaskSection
                title={isZh ? "附件" : "Attachments"}
                action={
                  uploadingAttachment ? (
                    <Loader2
                      size={14}
                      aria-label={isZh ? "正在上传" : "Uploading"}
                      className="animate-spin text-muted-foreground"
                    />
                  ) : null
                }
              >
                {attachmentProblem ? (
                  <NoticeBanner
                    tone="danger"
                    title={attachmentProblem}
                    data-testid="task-attachment-problem-banner"
                  />
                ) : null}
                {taskAttachments.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {taskAttachments.map((att, attIdx) => {
                      const kind = classifyAttachmentKind(att);
                      const isImg = kind === "image";
                      const thumb = attachmentBlobUrls[att.id];
                      const sizeKb = Math.max(1, Math.round(att.size / 1024));
                      return (
                        <div
                          key={att.id}
                          className="group relative flex items-center gap-2 rounded-lg border border-border-outline bg-surface px-2 py-1.5 text-xs transition-colors hover:border-border-strong hover:bg-surface-hover"
                        >
                          <UnstyledAction
                            onClick={() => {
                              setPreviewCommentAttachments(null);
                              setPreviewAttachmentIndex(attIdx);
                            }}
                            className="flex min-w-0 cursor-pointer items-center gap-2 text-left"
                            aria-label={
                              isZh
                                ? `预览附件 ${att.name || ""}`
                                : `Preview attachment ${att.name || ""}`
                            }
                          >
                            {isImg && thumb ? (
                              <img
                                src={thumb}
                                alt={att.name || "attachment"}
                                className="h-9 w-9 shrink-0 rounded object-cover"
                              />
                            ) : kind === "video" ? (
                              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded bg-surface-muted text-foreground-muted">
                                <Film size={15} />
                              </span>
                            ) : kind === "audio" ? (
                              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded bg-surface-muted text-foreground-muted">
                                <FileAudio size={15} />
                              </span>
                            ) : kind === "pdf" || kind === "text" ? (
                              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded bg-surface-muted text-foreground-muted">
                                <FileText size={15} />
                              </span>
                            ) : (
                              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded bg-surface-muted text-foreground-muted">
                                <Paperclip size={14} />
                              </span>
                            )}
                            <span className="flex min-w-0 flex-col">
                              <span className="max-w-[160px] truncate font-medium text-foreground">
                                {att.name ||
                                  (isImg
                                    ? isZh
                                      ? "图片附件"
                                      : "Image"
                                    : kind === "video"
                                      ? isZh
                                        ? "视频附件"
                                        : "Video"
                                      : kind === "pdf"
                                        ? "PDF"
                                        : isZh
                                          ? "文件附件"
                                          : "File")}
                              </span>
                              <span className="font-mono text-[10px] text-foreground-muted">
                                {sizeKb >= 1024
                                  ? `${(sizeKb / 1024).toFixed(1)} MB`
                                  : `${sizeKb} KB`}
                              </span>
                            </span>
                          </UnstyledAction>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            onClick={() =>
                              confirmDelete({
                                title: att.name
                                  ? isZh
                                    ? `删除附件「${att.name}」？`
                                    : `Delete “${att.name}”?`
                                  : isZh
                                    ? "删除这个附件？"
                                    : "Delete this attachment?",
                                onDelete: () => void handleDeleteTaskAttachment(task, att.id),
                              })
                            }
                            aria-label={isZh ? "删除附件" : "Delete attachment"}
                            className="h-5 w-5 shrink-0 text-foreground-muted hover:text-danger"
                          >
                            <X size={11} />
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </TaskSection>
            ) : null}

            {linkedChats.length > 0 ? (
              <TaskSection title={isZh ? "对话" : "Chats"}>
                <div className="-mx-2 flex flex-col">
                  {linkedChats.map(({ thread, agent: linkAgent }) => (
                    <UnstyledAction
                      key={thread.id}
                      data-testid={`task-detail-chat-${thread.id}`}
                      onClick={() =>
                        onOpenConversationThread
                          ? onOpenConversationThread(thread.id)
                          : onOpenChat?.(task)
                      }
                      className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-surface-hover/60"
                    >
                      <TaskPortrait
                        agent={linkAgent}
                        name={linkAgent?.name ?? thread.title}
                        className="size-7 rounded-lg text-xs"
                      />
                      <span className="min-w-0 flex-1 truncate text-sm text-foreground">
                        {thread.title}
                      </span>
                      <StatusDot
                        tone={
                          thread.status === "in-progress"
                            ? "run"
                            : thread.status === "in-review"
                              ? "wa"
                              : "ok"
                        }
                        size="sm"
                      />
                      <ChevronRight size={15} className="shrink-0 text-muted-foreground" />
                    </UnstyledAction>
                  ))}
                </div>
              </TaskSection>
            ) : null}

            {shownComments.length > 0 || commentMentionError || commentMentionNotice ? (
              <TaskSection title={isZh ? "进展" : "Progress"} data-task-comments>
                {shownComments.length > 0 ? (
                  <div className="flex flex-col gap-2.5">
                    {shownComments.map((c) => {
                      const author = c.author_name || (isZh ? "我" : "Me");
                      const timeLabel = formatCommentTime(c.created_at, isZh);
                      const isBotAuthor = c.via === "bot" || c.via === "agent";
                      const botAuthor = isBotAuthor
                        ? (agents ?? []).find(
                            (a) => a.name.trim().toLowerCase() === author.trim().toLowerCase(),
                          )
                        : undefined;
                      return (
                        <div
                          key={c.id}
                          className="group flex items-start gap-2.5 rounded-[14px] border border-border px-3 py-2.5"
                        >
                          <TaskPortrait
                            agent={botAuthor}
                            name={author}
                            className={cn(
                              "mt-0.5 size-7 text-xs",
                              isBotAuthor ? "rounded-lg" : "rounded-full",
                            )}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <span className="truncate text-sm font-medium text-foreground">
                                  {author}
                                </span>
                                {timeLabel ? (
                                  <span className="shrink-0 text-xs tabular-nums text-foreground-muted">
                                    {timeLabel}
                                  </span>
                                ) : null}
                              </div>
                              {c.logged ? null : (
                                <UnstyledAction
                                  onClick={() =>
                                    confirmDelete({
                                      title: isZh ? "删除这条评论？" : "Delete this comment?",
                                      onDelete: () => void handleDeleteTaskComment(task, c.id),
                                    })
                                  }
                                  aria-label={isZh ? "删除评论" : "Delete comment"}
                                  title={isZh ? "删除评论" : "Delete comment"}
                                  className="shrink-0 rounded p-1 text-foreground-muted transition-opacity hover:bg-danger/10 hover:text-danger focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-60 pointer-fine:opacity-0"
                                >
                                  <Trash2 size={12} />
                                </UnstyledAction>
                              )}
                            </div>
                            <div className="mt-0.5">
                              {c.body ? (
                                <CloudMarkdownWithCanvases
                                  markdown={c.body}
                                  cloudWorkspace={cloudWorkspace}
                                  isZh={isZh}
                                  className="coss-comment-prose"
                                  mentionHandles={commentMentionHandles}
                                  onOpenImage={openTaskTextImage}
                                />
                              ) : null}
                              {c.attachments && c.attachments.length > 0 ? (
                                <PostedAttachmentList
                                  attachments={c.attachments}
                                  loadThumb={resolveTaskAttachmentThumbBlobUrl}
                                  isZh={isZh}
                                  className={c.body ? "mt-2" : undefined}
                                  onOpen={(index) => {
                                    setPreviewCommentAttachments(c.attachments ?? null);
                                    setPreviewAttachmentIndex(index);
                                  }}
                                />
                              ) : null}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
                {commentMentionError ? (
                  <NoticeBanner
                    tone="danger"
                    title={commentMentionError}
                    data-testid="task-comment-mention-error"
                  />
                ) : null}
                {commentMentionNotice ? (
                  <NoticeBanner
                    tone="neutral"
                    title={commentMentionNotice}
                    data-testid="task-comment-mention-notice"
                  />
                ) : null}
              </TaskSection>
            ) : null}
          </div>
        </div>

        <TaskCommentDock>
          <TaskCommentComposer
            seat={reviewing && doneBy ? <TaskReviewSeat agent={doneBy} /> : undefined}
            ask={
              reviewing ? (
                <TaskReviewAsk
                  title={doneBy ? undefined : isZh ? "做完了，看看行不行" : "Done. Does it look right?"}
                  approveKey={approveKeyOf(task)}
                  onApprove={() => approveTask(task)}
                  onSendBack={() => sendBack()}
                />
              ) : undefined
            }
            value={commentDraft}
            onChange={(next) => setCommentDraft(task.id, next)}
            onSubmit={() => void handleSubmitTaskComment(task)}
            busy={commentBusy}
            agents={commentAgents}
            members={commentMembers}
            isZh={isZh}
            files={
              !localTodo &&
              !promotable &&
              cloudWorkspace?.status === "connected"
                ? commentFiles
                : undefined
            }
          />
        </TaskCommentDock>
      </div>
    );
  };

  const searching = Boolean(effectiveQuery.trim());
  const groups = (
    groupBy === "due_date"
              ? ALL_DUE_DATE_BUCKETS.map((bucket) => ({
                  key: bucket,
                  label: dueDateBucketLabel(bucket, isZh),
                  items: visibleTasks.filter(
                    (item) =>
                      classifyTaskDueDateBucket(
                        item,
                        hubTodoById.get(item.id)?.due_date,
                      ) === bucket,
                  ),
                }))
              : TASK_STATUSES.map((statusKey) => ({
                  key: statusKey,
                  label: taskStatusLabel(statusKey, isZh),
                  items: visibleTasks.filter((item) => item.status === statusKey),
                }))
  ).filter((group) => group.items.length > 0);

  const emptyList = perListTasksQuery.isLoading || perListTasksQuery.isFetching ? (
    <ListEmpty loading />
  ) : perListTasksQuery.isError ? (
    <ListEmpty
      tone="danger"
      action={
        <Button type="button" variant="outline" size="sm" onClick={refreshTasks}>
          <RefreshCw />
          <span>{isZh ? "重试" : "Retry"}</span>
        </Button>
      }
    >
      {isZh
        ? `任务没有加载出来：${perListTasksQuery.error?.message || "网络没有响应"}`
        : `The tasks did not load: ${perListTasksQuery.error?.message || "no answer from the network"}`}
    </ListEmpty>
  ) : searching ? (
    <ListEmpty testId="tasks-no-match">{isZh ? "没有找到任务" : "No tasks found"}</ListEmpty>
  ) : (
    <ListEmpty testId="tasks-empty">{isZh ? "这里还没有任务" : "No tasks here yet"}</ListEmpty>
  );

  /** Who has it. An Agent types while a chat on this task is at work. */
  const personPicture = (task: CloudTaskItem, person: TaskRowPerson) => {
    if (!person.isAgent) {
      return (
        <ListAvatar size="line">
          <TaskPortrait name={person.name} className="size-full rounded-full text-tiny" />
        </ListAvatar>
      );
    }
    const agent = (agents ?? []).find((a) => a.name === person.name) ?? { name: person.name };
    const working =
      task.status === "in-progress" &&
      (linkedConversationsByTaskRef.get(task.ref) ?? []).some(
        (link) => link.thread.status === "in-progress",
      );
    return (
      <ListAvatar size="line">
        <AgentPortrait agent={agent} mood={working ? "thinking" : "static"} />
      </ListAvatar>
    );
  };

  // Opened from a conversation, a task's way back leads there, until another one is picked
  const fromThreadId =
    selectedTask && cameFrom?.taskId === selectedTask.id && onOpenConversationThread
      ? cameFrom.threadId
      : null;
  const closeTask = () => {
    setSelectedTaskId(null);
    if (!fromThreadId) return;
    setCameFrom(null);
    useOdkUiStore.getState().clearFocusedTask();
    onOpenConversationThread?.(fromThreadId);
  };

  const openTask = (task: CloudTaskItem) => {
    setCameFrom(null);
    setSelectedTaskId(task.id);
    onSelectTask?.(task);
  };

  const renderRow = (task: CloudTaskItem, groupLabel: string) => {
    const localTodo = hubTodoById.get(task.id) ?? null;
    const rowDue = localTodo?.due_date ?? task.dueDate ?? null;
    const ended = isTaskEnded(task.status);
    const due = formatTaskDueDateLabel(rowDue, {
      isZh,
      dueHasTime: localTodo?.due_has_time ?? task.dueHasTime,
      isDone: ended,
      weekday: groupBy === "due_date" && groupLabel === dueDateBucketLabel("this_week", isZh),
    });
    const person = personOnTask(task);
    const other = person && !person.isMe ? person : null;
    const statusLabel = taskStatusLabel(task.status, isZh);
    return (
      <ListRow
        key={task.id}
        testId={`task-row-${task.ref}`}
        control={
          <ListRowMenu
            label={isZh ? `状态：${statusLabel}` : `Status: ${statusLabel}`}
            icon={<TaskStatusIcon status={task.status} />}
          >
            {onUpdateLocalTask ? renderTaskStatusItems(task) : null}
          </ListRowMenu>
        }
        title={task.title}
        badge={
          enrichingTaskMap[task.id] ? (
            <Badge variant="brand" size="sm" className="shrink-0 gap-1">
              <Sparkles size={10} className="animate-pulse" />
              <span>{isZh ? "AI 完善中" : "AI drafting"}</span>
            </Badge>
          ) : null
        }
        // Someone else's, or an Agent's: their picture and name start the second line
        who={other ? personPicture(task, other) : undefined}
        meta={
          <>
            {other ? `${other.name} · ` : null}
            {task.ref}
            {/* Not what the group over it says */}
            {due && due.label !== groupLabel ? (
              <span
                title={rowDue ?? undefined}
                className={due.tone === "overdue" ? "text-danger" : undefined}
              >
                {" · "}
                {due.label}
              </span>
            ) : null}
            {waitsForMyReview(task.status, person) && statusLabel !== groupLabel
              ? ` · ${taskRowMeta(task.status, person, isZh)}`
              : null}
          </>
        }
        hint={other ? taskRowMeta(task.status, other, isZh) : undefined}
        ended={ended}
        active={selectedTask?.id === task.id}
        onOpen={() => openTask(task)}
      />
    );
  };

  const selectedList = listChoices.find((list) => list.key === selectedListId);
  const searchLabel = isZh ? "搜索任务" : "Search tasks";
  return (
    <>
      <ListDetailPage
        label={t("nav.tasks")}
        testId="cloud-multi-list-view"
        placeholder={isZh ? "选一个任务，在这里看详情" : "Pick a task to see it here"}
        onCloseDetail={closeTask}
        alwaysBack={Boolean(fromThreadId)}
        backLabel={fromThreadId ? (isZh ? "返回对话" : "Back to the chat") : undefined}
        detail={selectedTask ? renderTaskDetail(selectedTask) : null}
        list={
          <>
            <ListHeader
              testId="tasks"
              onBack={onBack}
              backLabel={isZh ? "返回项目" : "Back to projects"}
              title={
                <ListTitleMenu
                  testId="tasks-list-menu"
                  label={isZh ? "切换列表和分组" : "Switch list and grouping"}
                  title={
                    selectedListId === "ALL" || !selectedList ? t("nav.tasks") : selectedList.name
                  }
                >
                  <TaskListMenuItems
                    lists={listChoices}
                    selectedKey={selectedListId}
                    onSelectList={setSelectedListId}
                    groupBy={groupBy}
                    onGroupBy={setGroupBy}
                    onRefresh={cloudWorkspace?.status === "connected" ? refreshTasks : undefined}
                    refreshing={perListTasksQuery.isFetching}
                  />
                </ListTitleMenu>
              }
              busy={perListTasksQuery.isFetching}
              search={
                searchQuery === undefined
                  ? { label: searchLabel, query: localQuery, onQueryChange: setLocalQuery }
                  : undefined
              }
            >
              {onNewTask ? (
                <ListHeaderAction
                  label={isZh ? "新建任务" : "New task"}
                  shortcut="⌘T"
                  data-testid="tasks-new"
                  onClick={onNewTask}
                >
                  <Plus />
                </ListHeaderAction>
              ) : null}
            </ListHeader>
            <ListBody testId="tasks-list">
              {groups.length === 0 ? emptyList : null}
              {groups.map((group) => {
                // Only the ended ones fold: there is nothing left to do in them
                const foldable = group.key === "done" || group.key === "canceled";
                const collapsed = foldable && Boolean(collapsedGroups[group.key]) && !searching;
                return (
                  <ListSection
                    key={`${groupBy}:${group.key}`}
                    testId={`task-group-${foldable ? "toggle-" : ""}${group.key}`}
                    label={group.label}
                    count={group.items.length}
                    tone={group.key === "overdue" ? "danger" : "default"}
                    collapsed={collapsed}
                    onToggle={foldable ? () => toggleGroupCollapsed(group.key) : undefined}
                  >
                    {group.items.map((task) => renderRow(task, group.label))}
                  </ListSection>
                );
              })}
            </ListBody>
          </>
        }
      />

      {/* In-app Task Attachment Preview Dialog (images, videos, PDFs, audio, text & download) */}
      <TaskAttachmentPreviewDialog
        open={previewAttachmentIndex !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setPreviewAttachmentIndex(null);
            setPreviewCommentAttachments(null);
          }
        }}
        attachments={previewCommentAttachments ?? taskAttachments}
        activeIndex={previewAttachmentIndex ?? -1}
        onSelectIndex={(idx) => setPreviewAttachmentIndex(idx)}
        resolveBlobUrl={resolveTaskAttachmentFullBlobUrl}
        resolveThumbUrl={resolveTaskAttachmentThumbBlobUrl}
        isZh={isZh}
      />
    </>
  );
}

// ── D6: NoHubDegradedView ─────────────────────────────────────────────

export interface ReachableMachineItem {
  id: string;
  name: string;
  online: boolean;
  relayMode?: "direct" | "encrypted";
  lastSeen?: string;
}

export interface NoHubDegradedViewProps {
  /** Reachable machines associated with the user's account. */
  machines?: ReachableMachineItem[];
  /** Current 6-digit LAN pairing code (displayed or prefilled). */
  pairCode?: string;
  /** Connect to an existing reachable machine. */
  onConnectMachine?: (machineId: string) => void;
  /** Enable the local Hub/Node on this device. */
  onEnableLocalNode?: () => void;
  /** Submit a 6-digit LAN pair code. */
  onPairWithCode?: (code: string) => void;
  className?: string;
}

const DEFAULT_REACHABLE_MACHINES: ReachableMachineItem[] = [
  {
    id: "mac-studio-m3",
    name: "mac-studio-m3",
    online: true,
    relayMode: "direct",
    lastSeen: "now",
  },
  {
    id: "linux-dev-01",
    name: "linux-dev-01",
    online: true,
    relayMode: "encrypted",
    lastSeen: "2m ago",
  },
];

function formatSixDigitCode(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 6);
  if (digits.length <= 3) return digits;
  return `${digits.slice(0, 3)} ${digits.slice(3)}`;
}

export function NoHubDegradedView({
  machines = DEFAULT_REACHABLE_MACHINES,
  pairCode = "482917",
  onConnectMachine,
  onEnableLocalNode,
  onPairWithCode,
  className,
}: NoHubDegradedViewProps) {
  const { locale, t } = useI18n();
  const isZh = locale === "zh-CN";

  const [inputCode, setInputCode] = useState("");
  const normalizedDigits = inputCode.replace(/\D/g, "").slice(0, 6);

  const handlePairSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (normalizedDigits.length !== 6) return;
    onPairWithCode?.(normalizedDigits);
  };

  return (
    <CardFrame
      role="region"
      data-testid="no-hub-degraded-view"
      aria-label={isZh ? "未检测到本地 Hub" : "No local Hub connected"}
      className={cn("mx-auto w-full max-w-[580px] text-foreground", className)}
    >
      <CardFrameHeader className="flex-row items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning"
            aria-hidden="true"
          />
          <CardFrameTitle>
            {isZh ? "尚未连接到计算节点（No-Hub 模式）" : "No compute node connected"}
          </CardFrameTitle>
        </div>
        <Badge variant="outline">{t("relay.notConnected")}</Badge>
      </CardFrameHeader>

      <CardPanel className="flex flex-col gap-3.5">
        <p className="m-0 font-sans text-[12.5px] leading-relaxed text-foreground-secondary">
          {isZh
            ? "选择账号下可达机器、开启本机节点，或输入 6 位局域网配对码立即接入。"
            : "Connect to a reachable machine on your account, enable this device as a local node, or enter a 6-digit LAN pair code."}
        </p>

        {/* Account reachable machines (flat muted group, zero nested bordered cards) */}
        <div className="flex flex-col overflow-hidden rounded-lg bg-background">
          <div className="flex items-center justify-between border-b border-border-outline px-3 py-2 font-sans text-[11px] font-medium text-foreground-muted">
            <span>{isZh ? "账号下可达机器" : "Reachable account machines"}</span>
            <span className="font-mono">{machines.length}</span>
          </div>

          {machines.map((machine, idx) => (
            <div
              key={machine.id}
              data-testid={`reachable-machine-${machine.id}`}
              className={cn(
                "flex items-center justify-between gap-2.5 px-3 py-2",
                idx > 0 && "border-t border-border-outline",
              )}
            >
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className={cn(
                    "h-1.5 w-1.5 shrink-0 rounded-full",
                    machine.online ? "bg-success" : "bg-foreground-muted",
                  )}
                  aria-hidden="true"
                />
                <Laptop
                  size={13}
                  strokeWidth={1.75}
                  className="shrink-0 text-foreground-secondary"
                />
                <span className="truncate font-mono text-xs font-medium text-foreground">
                  {machine.name}
                </span>
                {machine.relayMode ? (
                  <Badge variant="outline">
                    {machine.relayMode === "direct"
                      ? t("relay.direct")
                      : t("relay.encrypted")}
                  </Badge>
                ) : null}
              </div>

              <Button
                type="button"
                variant="secondary"
                size="xs"
                disabled={!machine.online}
                onClick={() => onConnectMachine?.(machine.id)}
              >
                {isZh ? "连接" : "Connect"}
              </Button>
            </div>
          ))}
        </div>

        {/* Enable local node + 6-digit LAN pair code */}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-2.5">
          <div className="flex flex-col justify-between gap-2.5 rounded-lg bg-background p-3">
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-1.5 font-sans text-xs font-semibold text-foreground">
                <Server size={13} strokeWidth={1.75} />
                <span>{isZh ? "启用本机节点" : "Enable local node"}</span>
              </div>
              <p className="m-0 font-sans text-[11.5px] leading-relaxed text-foreground-muted">
                {isZh
                  ? "在本机直接启动 OffDesk 节点，立即可用本地 Agent、文件与终端。"
                  : "Start the local OffDesk daemon on this machine for instant local Agents, Files, and Terminal."}
              </p>
            </div>
            <Button
              type="button"
              variant="default"
              size="sm"
              data-testid="enable-local-node-btn"
              onClick={onEnableLocalNode}
              className="w-full"
            >
              {isZh ? "启动本机节点" : "Enable local node"}
            </Button>
          </div>

          <form
            onSubmit={handlePairSubmit}
            className="flex flex-col justify-between gap-2.5 rounded-lg bg-background p-3"
          >
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-1.5">
                <span className="inline-flex items-center gap-1.5 font-sans text-xs font-semibold text-foreground">
                  <Wifi size={13} strokeWidth={1.75} />
                  <span>{isZh ? "6 位局域网配对码" : "6-digit LAN pair code"}</span>
                </span>
                <Badge
                  variant="mono"
                  data-testid="lan-pair-code-display"
                  className="font-semibold text-foreground"
                >
                  {formatSixDigitCode(pairCode)}
                </Badge>
              </div>
              <Input
                type="text"
                inputMode="numeric"
                maxLength={7}
                size="sm"
                value={formatSixDigitCode(inputCode)}
                onChange={(e) =>
                  setInputCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                }
                placeholder={
                  isZh ? "输入 6 位配对码（如 482 917）" : "Enter 6-digit code (e.g. 482 917)"
                }
                aria-label={isZh ? "6 位局域网配对码" : "6-digit LAN pair code"}
                className="font-mono tracking-widest"
              />
            </div>

            <Button
              type="submit"
              variant="outline"
              size="sm"
              data-testid="lan-pair-submit-btn"
              disabled={normalizedDigits.length !== 6}
              className="w-full"
            >
              <KeyRound size={12} strokeWidth={1.75} />
              <span>{isZh ? "使用配对码连接" : "Pair over LAN"}</span>
            </Button>
          </form>
        </div>
      </CardPanel>
    </CardFrame>
  );
}

// ── D7: LoggedOutCloudCard ────────────────────────────────────────────

export interface LoggedOutCloudCardProps {
  /** Called when the user clicks "Sign in to Offdesk Cloud". */
  onSignInCloud?: () => void;
  /** Called when the user connects to a self-hosted server URL. */
  onConnectSelfHosted?: (serverUrl: string) => void;
  className?: string;
}

export function LoggedOutCloudCard({
  onSignInCloud,
  onConnectSelfHosted,
  className,
}: LoggedOutCloudCardProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const [showSelfHostedForm, setShowSelfHostedForm] = useState(false);
  const [serverUrl, setServerUrl] = useState("");

  const handleSelfHostedSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = serverUrl.trim();
    if (!trimmed) return;
    onConnectSelfHosted?.(trimmed);
  };

  return (
    <CardFrame
      role="region"
      data-testid="logged-out-cloud-card"
      aria-label={isZh ? "未登录云端" : "Cloud signed out"}
      className={cn("mx-auto w-full max-w-[520px] text-foreground", className)}
    >
      <CardFrameHeader className="flex-row items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Cloud
            size={14}
            strokeWidth={1.75}
            className="shrink-0 text-foreground-secondary"
          />
          <CardFrameTitle>
            {isZh ? "连接 OffDesk 云端以同步团队清单" : "Connect OffDesk Cloud for team lists"}
          </CardFrameTitle>
        </div>
        <Badge variant="mono">{cloudHostLabel()}</Badge>
      </CardFrameHeader>

      <CardPanel className="flex flex-col gap-3">
        <p className="m-0 font-sans text-[12.5px] leading-relaxed text-foreground-secondary">
          {isZh
            ? "登录后可跨设备访问云端多清单（OFF、ZAL、MKT）、文档与实时画布，并将本地 ODK-* 任务一键移至云端。"
            : "Sign in to sync multi-team Cloud task lists (OFF, ZAL, MKT), Docs, and Live Canvases across devices, and promote local ODK-* tasks."}
        </p>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="default"
            size="sm"
            data-testid="sign-in-offdesk-btn"
            onClick={onSignInCloud}
          >
            {isZh ? "登录 Offdesk Cloud" : "Sign in to Offdesk Cloud"}
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="connect-self-hosted-btn"
            onClick={() => {
              if (!showSelfHostedForm && !onConnectSelfHosted) {
                setShowSelfHostedForm(true);
              } else {
                setShowSelfHostedForm((prev) => !prev);
              }
            }}
          >
            <Server size={12} strokeWidth={1.75} />
            <span>{isZh ? "连接自托管服务器" : "Connect self-hosted server"}</span>
          </Button>
        </div>

        {showSelfHostedForm ? (
          <form
            onSubmit={handleSelfHostedSubmit}
            className="flex items-center gap-1.5 pt-0.5"
          >
            <Input
              type="url"
              size="sm"
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
              placeholder="https://offdesk.internal.company"
              aria-label={isZh ? "自托管服务器地址" : "Self-hosted server URL"}
              className="text-xs"
            />
            <Button
              type="submit"
              variant="secondary"
              size="sm"
              disabled={!serverUrl.trim()}
            >
              {isZh ? "连接" : "Connect"}
            </Button>
          </form>
        ) : null}
      </CardPanel>

      {/* Reassurance strip: Local Agents, Files, and Terminal keep working */}
      <CardFrameFooter
        data-testid="local-capabilities-note"
        className="text-xs text-foreground-secondary"
      >
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-success"
          aria-hidden="true"
        />
        <Terminal
          size={13}
          strokeWidth={1.75}
          className="shrink-0 text-foreground-secondary"
        />
        <span>
          {isZh
            ? "未登录云端不影响本地工作：本地 Agents、文件浏览与终端均持续离线可用。"
            : "Local Agents, Files, and Terminal continue working normally without signing in."}
        </span>
        <ShieldCheck
          size={13}
          strokeWidth={1.75}
          className="ml-auto shrink-0 text-foreground-muted"
        />
      </CardFrameFooter>
    </CardFrame>
  );
}

export default CloudMultiListView;
