import { AgentPortrait } from "./AgentPortrait.web";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cloudHostLabel } from "@/lib/cloudEndpoints";
import { useQuery } from "@tanstack/react-query";
import { isImeComposingEvent } from "@/lib/imeGuard";
import {
  MAX_COMMENT_FILES,
  MAX_NEW_TASK_FILES,
  extractTransferFiles,
  isTaskImageFile,
  selectTaskFiles,
  taskUploadErrorMessage,
} from "@/lib/taskAttachments";
import { cloudAttachmentBlobs } from "@/lib/attachmentBlobCache";
import {
  clearTaskAiError,
  clearTaskAiRewrite,
  isPlaceholderAiTitle,
  resolveNewTaskDraftPlan,
  useEnrichingTaskMap,
  useTaskAiErrorMap,
  useTaskAiRewriteMap,
} from "@/lib/taskAiEnrich";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import {
  AlertTriangle,
  ArrowUpRight,
  Ban,
  Bell,
  BellOff,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  Copy,
  Eye,
  FileAudio,
  FileText,
  Film,
  FolderInput,
  Globe,
  KeyRound,
  Laptop,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  Repeat,
  RotateCcw,
  Save,
  Send,
  Server,
  ShieldCheck,
  Sparkles,
  Tag,
  Terminal,
  Trash2,
  User,
  Users,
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
import { useI18n } from "@/lib/i18n";
import { useDialogOpenInit } from "@/lib/useDialogOpenInit";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";
import { CloudMarkdownWithCanvases } from "./CloudCanvasEmbed.web";
import { TaskCommentComposer } from "./TaskCommentComposer.web";
import {
  PostedAttachmentList,
  StagedTaskFileList,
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
import { findPersonalTaskList } from "@/lib/personalTaskList";
import { TaskCancelMenuItems } from "./TaskCancelMenuItems.web";
import {
  classifyAttachmentKind,
  resolveAttachmentMime,
  TaskAttachmentPreviewDialog,
} from "./TaskAttachmentPreviewDialog.web";
import {
  ActionChip,
  Badge,
  Button,
  CardFrame,
  CardFrameFooter,
  CardFrameHeader,
  CardFrameTitle,
  CardPanel,
  DateRangePicker,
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
  SearchInput,
  SegmentedControl,
  SegmentedControlItem,
  Select,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectPopup,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetPopup,
  StatusDot,
  Textarea,
  UnstyledAction,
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
  listKey?: TaskListFilter;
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

/** Filter tasks by selected list (`ALL`, `ODK`, `OFF`, `ZAL`, `MKT`, ...), status tab, and free-text query. */
export function filterCloudTasks(
  tasks: readonly CloudTaskItem[],
  options: FilterCloudTasksOptions = {},
): CloudTaskItem[] {
  const { listKey = "ALL", statusTab = "all", query = "", mineAgentNames } = options;
  const normalizedQuery = query.trim().toLowerCase();

  return tasks.filter((task) => {
    if (listKey !== "ALL" && task.listKey !== listKey) {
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
  const buckets = new Map<string, CloudTaskItem[]>();
  for (const task of tasks) {
    const arr = buckets.get(task.listKey);
    if (arr) {
      arr.push(task);
    } else {
      buckets.set(task.listKey, [task]);
    }
  }

  const groups: GroupedTaskList[] = [];
  const seenKeys = new Set<string>();

  for (const list of lists) {
    seenKeys.add(list.key);
    const items = buckets.get(list.key) ?? [];
    if (includeEmpty || items.length > 0) {
      groups.push({ list, tasks: items });
    }
  }

  for (const [key, items] of buckets.entries()) {
    if (seenKeys.has(key)) continue;
    groups.push({
      list: {
        id: `list-${key.toLowerCase()}`,
        orgSlug: "cloud",
        key,
        name: key,
        kind: key === "ODK" ? "personal" : "team",
        openCount: items.filter((t) => !isTaskEnded(t.status)).length,
      },
      tasks: items,
    });
  }

  return groups;
}

/** Compute task counts per list key plus `ALL` (open or all tasks based on `openOnly`). */
export function countTasksByList(
  tasks: readonly CloudTaskItem[],
  lists: readonly CloudTaskList[],
  openOnly = false,
): Record<string, number> {
  const counts: Record<string, number> = { ALL: 0 };
  for (const list of lists) {
    counts[list.key] = 0;
  }

  for (const task of tasks) {
    if (openOnly && isTaskEnded(task.status)) continue;
    counts.ALL += 1;
    counts[task.listKey] = (counts[task.listKey] ?? 0) + 1;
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

function statusDotClass(status: CloudTaskStatus): string {
  switch (status) {
    case "in-progress":
      return "bg-brand";
    case "in-review":
      return "bg-warning";
    case "done":
      return "bg-success";
    case "not-started":
    default:
      return "bg-foreground-muted";
  }
}

function TaskStatusIcon({
  status,
  size = 15,
}: {
  status: CloudTaskStatus;
  size?: number;
}) {
  switch (status) {
    case "done":
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className="shrink-0 text-emerald-500"
        >
          <circle cx="8" cy="8" r="6.5" fill="currentColor" />
          <path
            d="M5.2 8.2L7.1 10.1L10.9 6.2"
            stroke="white"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "canceled":
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className="shrink-0 text-foreground-muted/70"
        >
          <circle cx="8" cy="8" r="6.5" fill="currentColor" />
          <path
            d="M5.8 5.8L10.2 10.2M10.2 5.8L5.8 10.2"
            stroke="white"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      );
    case "in-progress":
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className="shrink-0 text-brand"
        >
          <circle
            cx="8"
            cy="8"
            r="6.25"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <path
            d="M8 3.75A4.25 4.25 0 0 0 8 12.25Z"
            fill="currentColor"
          />
        </svg>
      );
    case "in-review":
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className="shrink-0 text-amber-500"
        >
          <circle
            cx="8"
            cy="8"
            r="6.25"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <circle cx="8" cy="8" r="2.75" fill="currentColor" />
        </svg>
      );
    case "not-started":
    default:
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className="shrink-0 text-foreground-muted/60"
        >
          <circle
            cx="8"
            cy="8"
            r="6.25"
            stroke="currentColor"
            strokeWidth="1.5"
          />
        </svg>
      );
  }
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

function commentAuthorInitial(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "?";
  return Array.from(trimmed)[0]?.toUpperCase() ?? "?";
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

const DETAIL_WIDTH_STORAGE_KEY = "offdesk:tasks:detail-width";
const DEFAULT_DETAIL_WIDTH = 400;
const MIN_DETAIL_WIDTH = 320;
const MAX_DETAIL_WIDTH = 680;

function readSavedDetailWidth(): number {
  if (typeof window === "undefined") return DEFAULT_DETAIL_WIDTH;
  try {
    const raw = window.localStorage.getItem(DETAIL_WIDTH_STORAGE_KEY);
    const parsed = raw ? Number.parseInt(raw, 10) : NaN;
    if (Number.isFinite(parsed)) {
      return Math.min(Math.max(parsed, MIN_DETAIL_WIDTH), MAX_DETAIL_WIDTH);
    }
  } catch {
    // Ignore storage failures
  }
  return DEFAULT_DETAIL_WIDTH;
}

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

function statusGlyph(status: CloudTaskStatus): string {
  switch (status) {
    case "in-progress":
      return "◐";
    case "in-review":
      return "◉";
    case "done":
      return "✓";
    case "canceled":
      return "✕";
    case "not-started":
    default:
      return "○";
  }
}

function statusBadgeToneClass(status: CloudTaskStatus): string {
  switch (status) {
    case "in-progress":
      return "border-brand/40 bg-brand/10 text-brand";
    case "in-review":
      return "border-warning/45 bg-warning/10 text-warning";
    case "done":
      return "border-success/40 bg-success/10 text-success";
    case "not-started":
    default:
      return "border-border bg-surface-muted/60 text-foreground-muted";
  }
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
  /** Optional initial selected list key (`ALL`, `ODK`, `OFF`, `ZAL`, `MKT`). */
  initialListKey?: TaskListFilter;
  /** Controlled selected list key (when task lists live in the outer left sidebar). */
  selectedListKey?: TaskListFilter;
  /** Callback when switching list key from mobile horizontal strip. */
  onSelectListKey?: (key: TaskListFilter) => void;
  /** Optional initial status tab. */
  initialStatusTab?: TaskStatusTab;
  /** Optional search query controlled from parent. */
  searchQuery?: string;
  /** Called when the user creates a new local Hub or Cloud task. */
  onCreateLocalTask?: (input: {
    title: string;
    notes?: string;
    projectGroup?: string;
    tags?: string[];
    startDate?: string | null;
    dueDate?: string | null;
    status?: CloudTaskStatus;
    attachments?: File[];
    aiEnrich?: boolean;
  }) => Promise<string | void> | string | void;
  /** Optional externally requested task ID to focus in the detail pane/sheet. */
  focusedTaskId?: string | null;
  focusedTaskSeq?: number;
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
  onMoveToCloud?: (task: CloudTaskItem, targetListKey: string) => void;
  /** Called when the user clicks `Open Chat` or `Start Chat` on a task row. */
  onOpenChat?: (task: CloudTaskItem) => void;
  /** Called when the user selects a task row to inspect its stage. */
  onSelectTask?: (task: CloudTaskItem) => void;
  className?: string;
}

/** A task comment as shown: a local one (Hub) or a Cloud one, which can carry attachments. */
type TaskCommentRow = ItemCommentInfo & { attachments?: CloudAttachmentItem[] };

export function CloudMultiListView({
  lists = MOCK_CLOUD_TASK_LISTS,
  tasks = MOCK_CLOUD_TASKS,
  localRecords,
  hubTodos,
  agents,
  initialListKey = "ALL",
  selectedListKey: controlledListKey,
  onSelectListKey,
  searchQuery,
  onCreateLocalTask,
  focusedTaskId,
  focusedTaskSeq,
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

  const [internalListKey, setInternalListKey] = useState<TaskListFilter>(initialListKey);
  const selectedListKey: TaskListFilter = controlledListKey ?? internalListKey;
  const setSelectedListKey = (next: TaskListFilter) => {
    setInternalListKey(next);
    onSelectListKey?.(next);
  };
  const [localQuery, setLocalQuery] = useState("");
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [promotingTaskId, setPromotingTaskId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [quickAddValue, setQuickAddValue] = useState("");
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
  const [newTitle, setNewTitle] = useState("");
  const [newNotes, setNewNotes] = useState("");
  const [newTargetListKey, setNewTargetListKey] = useState<string>("");
  // Screenshots, videos and files for the new task; the local PM AI reads screenshots only
  const newFiles = useStagedTaskFiles(MAX_NEW_TASK_FILES, isZh);
  const newImages = useMemo(
    () => newFiles.items.filter((item) => isTaskImageFile(item.file)),
    [newFiles.items],
  );
  const [newAiEnrich, setNewAiEnrich] = useState(false);
  const [newAiEnrichTouched, setNewAiEnrichTouched] = useState(false);
  const newImageInputRef = useRef<HTMLInputElement | null>(null);
  const [creating, setCreating] = useState(false);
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
  const [newTagInput, setNewTagInput] = useState("");
  const [taskComments, setTaskComments] = useState<TaskCommentRow[]>([]);
  // Images, videos and files going out with the comment being written (Cloud tasks)
  const commentFiles = useStagedTaskFiles(MAX_COMMENT_FILES, isZh);
  const clearCommentFiles = commentFiles.clear;
  const [commentDraft, setCommentDraft] = useState("");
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
  const [shareCopied, setShareCopied] = useState(false);
  const [descMode, setDescMode] = useState<"preview" | "edit">("preview");
  const [savingEdit, setSavingEdit] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [detailWidth, setDetailWidth] = useState<number>(readSavedDetailWidth);
  const [resizingDetail, setResizingDetail] = useState(false);
  const resizeOriginRef = useRef<{ startX: number; startWidth: number } | null>(
    null,
  );
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(max-width: 639px)").matches
      : false,
  );

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(max-width: 639px)");
    setIsMobileViewport(mq.matches);
    const onChange = (event: MediaQueryListEvent) => {
      setIsMobileViewport(event.matches);
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (!resizingDetail) return;
    const onPointerMove = (e: PointerEvent) => {
      const origin = resizeOriginRef.current;
      if (!origin) return;
      const delta = origin.startX - e.clientX;
      const next = Math.min(
        Math.max(Math.round(origin.startWidth + delta), MIN_DETAIL_WIDTH),
        MAX_DETAIL_WIDTH,
      );
      setDetailWidth(next);
    };
    const onPointerUp = () => {
      setResizingDetail(false);
      resizeOriginRef.current = null;
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, [resizingDetail]);

  useEffect(() => {
    if (resizingDetail || typeof window === "undefined") return;
    try {
      window.localStorage.setItem(DETAIL_WIDTH_STORAGE_KEY, String(detailWidth));
    } catch {
      // Best-effort persistence
    }
  }, [detailWidth, resizingDetail]);

  const effectiveQuery = searchQuery ?? localQuery;

  const personalList = useMemo(() => findPersonalTaskList(lists), [lists]);
  const personalListKey = personalList?.key ?? "ODK";
  const isCloudPersonal = Boolean(
    personalList && personalList.id !== "local-odk",
  );

  // Keep the inline create card's target list synced with the active view:
  // specific list -> that list; ALL view -> Personal list by default (user can switch in dropdown).
  useDialogOpenInit(createOpen, selectedListKey, () => {
    setNewTargetListKey(
      selectedListKey === "ALL" ? personalListKey : selectedListKey,
    );
  });

  useEffect(() => {
    if (!focusedTaskId || !focusedTaskSeq) return;
    setSelectedTaskId(focusedTaskId);
  }, [focusedTaskId, focusedTaskSeq]);

  const activeCloudListObj = useMemo(
    () => lists.find((l) => l.key === selectedListKey) ?? null,
    [lists, selectedListKey],
  );

  // Per-list TanStack React Query cache so switching tabs/pages and coming back
  // renders instantly from cache without clearing or re-fetching all lists.
  const seededTasksForActiveList = useMemo(() => {
    const matched = tasks.filter((t) => t.listKey === selectedListKey);
    return matched.length > 0 ? matched : undefined;
  }, [selectedListKey, tasks]);

  const perListTasksQuery = useQuery<CloudTaskItem[], Error>(
    {
      queryKey: odkQueryKeys.cloudListTasks(
        cloudWorkspace?.baseUrl ?? "",
        selectedListKey,
      ),
      queryFn: () => cloudWorkspace!.fetchTasksForList(selectedListKey),
      enabled: Boolean(
        cloudWorkspace &&
          cloudWorkspace.status === "connected" &&
          typeof cloudWorkspace.fetchTasksForList === "function" &&
          activeCloudListObj &&
          selectedListKey !== "ALL" &&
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

  const mergedSourceTasks = useMemo(() => {
    if (!perListTasksQuery.data || selectedListKey === "ALL") return tasks;
    const otherTasks = tasks.filter((t) => t.listKey !== selectedListKey);
    return [...otherTasks, ...perListTasksQuery.data];
  }, [perListTasksQuery.data, selectedListKey, tasks]);

  const allTasks = useMemo(
    () =>
      localRecords
        ? mergeLocalTasksWithCloudTasks(localRecords, mergedSourceTasks)
        : mergedSourceTasks,
    [localRecords, mergedSourceTasks],
  );

  const listCounts = useMemo(
    () => countTasksByList(allTasks, lists, false),
    [allTasks, lists],
  );

  const visibleTasks = useMemo(
    () =>
      filterCloudTasks(allTasks, {
        listKey: selectedListKey,
        statusTab: "all",
        query: effectiveQuery,
      }),
    [allTasks, selectedListKey, effectiveQuery],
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
    if (selectedListKey === "ALL" || !selectedTask) return;
    if (selectedTask.listKey !== selectedListKey) setSelectedTaskId(null);
  }, [selectedListKey]);

  const cloudTeamLists = useMemo(
    () => lists.filter((list) => list.kind === "team"),
    [lists],
  );

  const listMap = useMemo(() => {
    const map = new Map<string, CloudTaskList>();
    for (const list of lists) {
      map.set(list.key, list);
    }
    return map;
  }, [lists]);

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
      setNewTagInput("");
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
    setNewTagInput("");
    setDescMode(nextNotes.trim().length > 0 ? "preview" : "edit");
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

  const handleQuickAddSubmit = async () => {
    const parsed = parseQuickAddInput(quickAddValue);
    if (!parsed.title || !onCreateLocalTask) return;
    // Cleared at once, so the next task can be typed while this one is created (OFF-213)
    const typed = quickAddValue;
    setQuickAddValue("");
    try {
      const targetKey =
        selectedListKey === "ALL" ? personalListKey : selectedListKey;
      await onCreateLocalTask({
        title: parsed.title,
        tags: parsed.tags.length > 0 ? parsed.tags : undefined,
        projectGroup: targetKey,
      });
    } catch {
      // The toast has said why; give the text back unless something new is being typed
      setQuickAddValue((cur) => cur || typed);
    }
  };

  const addNewFiles = newFiles.add;
  const addNewCreateFiles = React.useCallback(
    async (rawFiles: File[]) => {
      const added = await addNewFiles(rawFiles);
      if (
        !newAiEnrichTouched &&
        added.some((item) => isTaskImageFile(item.file))
      ) {
        setNewAiEnrich(true);
      }
    },
    [addNewFiles, newAiEnrichTouched],
  );

  const createParsed = parseQuickAddInput(newTitle);
  const createDraftPlan = resolveNewTaskDraftPlan({
    parsedTitle: createParsed.title,
    rawNotes: newNotes,
    imageCount: newImages.length,
    firstFileName:
      newFiles.items.find((item) => !isTaskImageFile(item.file))?.file.name ?? null,
    aiEnrich: newAiEnrich,
    aiEnrichTouched: newAiEnrichTouched,
    isZh,
  });

  const handleCreateSubmit = async () => {
    if (!createDraftPlan.canSubmit || !onCreateLocalTask || creating) return;
    setCreating(true);
    try {
      const effectiveTargetKey =
        newTargetListKey ||
        (selectedListKey === "ALL" ? personalListKey : selectedListKey);
      await onCreateLocalTask({
        title: createDraftPlan.resolvedTitle,
        notes: newNotes.trim() || undefined,
        tags: createParsed.tags.length > 0 ? createParsed.tags : undefined,
        projectGroup: effectiveTargetKey,
        attachments:
          newFiles.items.length > 0
            ? newFiles.items.map((i) => i.file)
            : undefined,
        aiEnrich: createDraftPlan.effectiveAiEnrich,
      });
      setNewTitle("");
      setNewNotes("");
      newFiles.clear();
      setNewAiEnrich(false);
      setNewAiEnrichTouched(false);
      setCreateOpen(false);
    } catch {
      // The toast has said why; the form stays as it was filled in
    } finally {
      setCreating(false);
    }
  };

  const selectedTaskKey = selectedTask?.id ?? null;
  const cloudBaseUrl = cloudWorkspace?.baseUrl ?? "";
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
    setShareCopied(false);
    setEditingTitle(false);
    setPreviewAttachmentIndex(null);
    setPreviewCommentAttachments(null);
    setAttachmentProblem(null);
    clearCommentFiles();
  }, [selectedTaskKey, clearCommentFiles]);

  // Hydrate task comments (Cloud API when connected & cloud task; local Hub SQLite otherwise)
  useEffect(() => {
    if (!selectedTaskKey) {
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
  }, [selectedTaskKey, isSelectedTaskCloud, cloudBaseUrl]);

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

  const handleToggleTaskPublicShare = async (task: CloudTaskItem) => {
    if (!cloudWorkspace || shareBusy) return;
    setShareBusy(true);
    try {
      const nextPublic = !task.publicToken;
      const res = await cloudWorkspace.setTaskPublic(task.id, nextPublic);
      if (res.shareUrl && typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(res.shareUrl).catch(() => {});
        setShareCopied(true);
        window.setTimeout(() => setShareCopied(false), 2000);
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
      setShareCopied(true);
      window.setTimeout(() => setShareCopied(false), 2000);
    }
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
      setCommentDraft("");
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

  const handlePromoteSelect = (task: CloudTaskItem, targetListKey: string) => {
    setPromotingTaskId(null);
    onMoveToCloud?.(task, targetListKey);
  };

  const renderTaskDetail = (task: CloudTaskItem) => {
    const promotable = isPromotableLocalTask(task);
    const originList = listMap.get(task.listKey);
    const showPromotePicker = promotingTaskId === task.id;
    const localTodo = hubTodoById.get(task.id) ?? null;
    const canEdit = Boolean(onUpdateLocalTask);
    const titleTone =
      task.status === "canceled" ? "text-foreground-muted line-through" : "text-foreground";
    const baselineTitle = localTodo?.title ?? task.title;
    const baselineNotes = localTodo?.notes ?? task.description ?? "";
    const isEditDirty =
      canEdit &&
      (editTitle.trim() !== baselineTitle || editNotes !== baselineNotes);
    const matchedAgent =
      (agents ?? []).find(
        (a) =>
          (task.agentName &&
            a.name.toLowerCase() === task.agentName.toLowerCase()) ||
          (localTodo?.source_terminal_id &&
            a.terminalId === localTodo.source_terminal_id),
      ) ?? null;
    // Who it was last handed to. A local task's ODK-n is only its place in the list, so
    // chats linked by ref count for Cloud tasks alone.
    const lastLinked = promotable
      ? null
      : (linkedConversationsByTaskRef.get(task.ref) ?? [])
          .filter((link) => link.agent)
          .reduce<{ thread: LocalAgentTaskRecord; agent: PrecisionAgentMember | null } | null>(
            (last, link) =>
              !last || link.thread.createdAt > last.thread.createdAt ? link : last,
            null,
          );
    const assignedAgent =
      (agents ?? []).find((a) => a.id === assignedAgentIds[task.id]) ??
      matchedAgent ??
      lastLinked?.agent ??
      null;

    const handleAddTag = () => {
      const cleaned = newTagInput.trim().replace(/^#+/, "");
      if (!cleaned || !onUpdateLocalTask) return;
      if (editTags.includes(cleaned)) {
        setNewTagInput("");
        return;
      }
      const next = [...editTags, cleaned];
      setEditTags(next);
      setNewTagInput("");
      void onUpdateLocalTask(task.id, { tags: next });
    };

    const handleRemoveTag = (tagToRemove: string) => {
      if (!onUpdateLocalTask) return;
      const next = editTags.filter((t) => t !== tagToRemove);
      setEditTags(next);
      void onUpdateLocalTask(task.id, { tags: next });
    };

    return (
      <div
        data-task-detail
        className="@container flex h-full min-h-0 flex-col bg-background-secondary text-foreground"
      >
        {/* Section 1A: Detail Header with Actions */}
        <div className="flex h-12 shrink-0 items-center justify-between gap-2 px-3.5">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
            <span className="shrink-0 font-mono text-xs font-semibold leading-none text-foreground">
              {task.ref}
            </span>
            <span className="hidden shrink-0 leading-none text-foreground-muted/60 @[440px]:inline">
              ·
            </span>
            <Badge
              variant="secondary"
              size="sm"
              className="hidden min-w-0 max-w-[120px] truncate text-[11px] @[440px]:inline-flex"
            >
              {promotable
                ? isZh
                  ? "本地"
                  : "Local"
                : originList
                  ? originList.name
                  : task.listKey}
            </Badge>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              variant="outline"
              size="xs"
              data-testid={`chat-action-${task.ref}`}
              onClick={() => onOpenChat?.(task)}
              title={t("tasks.openChat")}
              className="gap-1 px-2"
            >
              <MessageSquare size={12} strokeWidth={1.8} />
              <span className="hidden leading-none @[330px]:inline">
                {t("tasks.openChat")}
              </span>
            </Button>

            {promotable && cloudTeamLists.length > 0 ? (
              <Button
                type="button"
                variant="outline"
                size="xs"
                data-testid={`move-to-cloud-${task.ref}`}
                onClick={() => {
                  if (cloudTeamLists.length === 1 && cloudTeamLists[0]) {
                    handlePromoteSelect(task, cloudTeamLists[0].key);
                  } else {
                    setPromotingTaskId((prev) =>
                      prev === task.id ? null : task.id,
                    );
                  }
                }}
                className="gap-1 px-2"
                title={t("tasks.moveToCloud")}
              >
                <ArrowUpRight size={12} strokeWidth={1.8} />
                <span className="hidden leading-none @[420px]:inline">
                  {isZh ? "转云端" : "Cloud"}
                </span>
              </Button>
            ) : null}

            {!localTodo &&
            !promotable &&
            cloudWorkspace?.status === "connected" ? (
              <div className="inline-flex items-center gap-0.5">
                <Button
                  type="button"
                  variant={task.publicToken ? "secondary" : "ghost"}
                  size="xs"
                  disabled={shareBusy}
                  onClick={() => void handleToggleTaskPublicShare(task)}
                  data-testid="task-detail-public-share-toggle"
                  aria-label={
                    task.publicToken
                      ? isZh
                        ? "关闭公开只读链接"
                        : "Stop public sharing"
                      : isZh
                        ? "开启公开只读链接并复制"
                        : "Share public read-only link"
                  }
                  title={
                    task.publicToken
                      ? isZh
                        ? "关闭公开只读链接"
                        : "Stop public sharing"
                      : isZh
                        ? "开启公开只读链接并复制"
                        : "Share public read-only link"
                  }
                  className={cn(
                    "size-7 gap-1 px-0 @[480px]:w-auto @[480px]:px-2",
                    task.publicToken
                      ? "text-brand"
                      : "text-foreground-muted hover:text-foreground",
                  )}
                >
                  <Globe size={13} strokeWidth={1.8} />
                  <span className="hidden leading-none @[480px]:inline">
                    {task.publicToken
                      ? isZh
                        ? "已公开"
                        : "Public"
                      : isZh
                        ? "分享"
                        : "Share"}
                  </span>
                </Button>
                {task.publicToken ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => void handleCopyTaskShareUrl(task)}
                    aria-label={isZh ? "复制公开链接" : "Copy public link"}
                    title={isZh ? "复制公开链接" : "Copy public link"}
                    className="text-foreground-muted hover:text-foreground"
                  >
                    {shareCopied ? (
                      <Check size={12} className="text-success" />
                    ) : (
                      <Copy size={12} />
                    )}
                  </Button>
                ) : null}
              </div>
            ) : null}

            {canEdit ? (
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={isZh ? "更多操作" : "More actions"}
                      title={isZh ? "更多操作" : "More actions"}
                      data-testid="task-detail-more"
                      className="text-foreground-muted hover:text-foreground"
                    />
                  }
                >
                  <MoreHorizontal size={15} strokeWidth={1.8} />
                </MenuTrigger>
                <MenuPopup align="end">{renderTaskCancelItems(task)}</MenuPopup>
              </Menu>
            ) : null}

            {onDeleteLocalTask &&
            (localTodo ||
              (!promotable && cloudWorkspace?.status === "connected")) ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                disabled={deletingId === (localTodo?.id ?? task.id)}
                aria-label={isZh ? "删除任务" : "Delete task"}
                title={isZh ? "删除任务" : "Delete task"}
                className="text-foreground-muted hover:bg-danger/10 hover:text-danger"
                onClick={async () => {
                  const targetId = localTodo?.id ?? task.id;
                  setDeletingId(targetId);
                  try {
                    await onDeleteLocalTask(targetId);
                    setSelectedTaskId(null);
                  } finally {
                    setDeletingId(null);
                  }
                }}
              >
                <Trash2 size={14} strokeWidth={1.8} />
              </Button>
            ) : null}

            <span className="mx-0.5 h-3.5 w-px bg-border-outline/80" />

            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => setSelectedTaskId(null)}
              aria-label={isZh ? "关闭详情" : "Close detail"}
            >
              <X size={15} strokeWidth={1.8} />
            </Button>
          </div>
        </div>

        {/* Inner White CardPanel — Wireframe 3-Section Inspector */}
        <div className="-mx-px -mb-px flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto rounded-t-xl border-t border-border-outline bg-surface p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {promotable && showPromotePicker && cloudTeamLists.length > 0 ? (
            <div
              data-testid={`promote-picker-${task.ref}`}
              className="flex flex-col gap-2 rounded-xl border border-brand/25 bg-brand/5 p-3"
            >
              <span className="font-sans text-xs font-medium text-foreground-secondary">
                {isZh ? "选择目标云端清单：" : "Select destination Cloud list:"}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {cloudTeamLists.map((dest) => (
                  <Button
                    key={dest.id}
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => handlePromoteSelect(task, dest.key)}
                  >
                    <Plus size={11} strokeWidth={1.75} />
                    <span>
                      {dest.key} · {dest.name}
                    </span>
                  </Button>
                ))}
              </div>
            </div>
          ) : null}
          {/* Section 1B: Click-to-Edit Wrapping Page Title + Flat Lark/Cloud Property Rows */}
          <div className="flex flex-col gap-3">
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
                    "m-0 min-w-0 flex-1 break-words font-sans text-[18px] font-semibold leading-snug",
                    titleTone,
                  )}
                >
                  {editTitle || task.title}
                </h3>
                <Pencil
                  size={13}
                  className="mt-1 shrink-0 text-foreground-muted opacity-0 transition-opacity group-hover:opacity-70"
                />
              </UnstyledAction>
            ) : (
              <h3
                className={cn(
                  "m-0 break-words font-sans text-[18px] font-semibold leading-snug",
                  titleTone,
                )}
              >
                {task.title}
              </h3>
            )}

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
                        // Phones render this detail twice (hidden panel, sheet): stay in this one
                        e.currentTarget
                          .closest("[data-task-detail]")
                          ?.querySelector<HTMLInputElement>(
                            "[data-task-comments] input:not([type=file])",
                          )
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

            {/* Flat 2-column Property Rows (Offdesk Cloud / Lark style) */}
            <div className="grid grid-cols-[76px_minmax(0,1fr)] items-center gap-x-3 gap-y-2.5 border-y border-border-outline/60 py-3.5 text-xs">
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-foreground-muted">
                <span>{isZh ? "状态" : "Status"}</span>
              </span>
              <div className="min-w-0">
                {canEdit && onUpdateLocalTask ? (
                  <Menu>
                    <MenuTrigger
                      render={
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="w-full max-w-[220px] justify-between font-normal"
                          data-testid="task-detail-status-menu"
                        />
                      }
                    >
                      <span className="inline-flex min-w-0 items-center gap-2">
                        <TaskStatusIcon status={task.status} size={14} />
                        <span className="truncate">{taskStatusLabel(task.status, isZh)}</span>
                      </span>
                      <ChevronDown size={14} className="opacity-60" />
                    </MenuTrigger>
                    <MenuPopup align="start" className="min-w-[200px]">
                      {renderTaskStatusItems(task)}
                    </MenuPopup>
                  </Menu>
                ) : (
                  <Badge
                    variant="secondary"
                    className={cn("gap-1.5", statusBadgeToneClass(task.status))}
                  >
                    <span>{statusGlyph(task.status)}</span>
                    <span>{taskStatusLabel(task.status, isZh)}</span>
                  </Badge>
                )}
              </div>

              {(() => {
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
                const hasAssignableAgents =
                  Boolean(onAssignTaskToBot) && (agents?.length ?? 0) > 0;
                const showAssigneeRow =
                  !isPromotableLocalTask(task) &&
                  (memberList.length > 0 ||
                    hasAssignableAgents ||
                    Boolean(task.assigneeName));
                if (!showAssigneeRow) return null;

                const currentValue = task.assigneeId
                  ? `member:${task.assigneeId}`
                  : matchedAgent
                    ? `agent:${matchedAgent.id}`
                    : "__unassigned__";
                const currentLabel = task.assigneeId
                  ? (memberList.find((m) => m.userId === task.assigneeId)
                      ?.name ??
                    task.assigneeName ??
                    task.assigneeId)
                  : matchedAgent
                    ? matchedAgent.name
                    : task.agentName || (isZh ? "未指派" : "Unassigned");

                const itemsMap: Record<string, string> = {
                  __unassigned__: isZh ? "未指派" : "Unassigned",
                };
                for (const m of memberList) {
                  itemsMap[`member:${m.userId}`] = m.name;
                }
                for (const a of agents ?? []) {
                  itemsMap[`agent:${a.id}`] = a.name;
                }

                return (
                  <>
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-foreground-muted">
                      <User size={12} />
                      <span>{isZh ? "负责人" : "Assignee"}</span>
                    </span>
                    <div className="min-w-0">
                      {canEdit && (onUpdateLocalTask || hasAssignableAgents) ? (
                        <Select
                          items={itemsMap}
                          value={currentValue}
                          disabled={assigning !== null}
                          onValueChange={(value) => {
                            if (typeof value !== "string") return;
                            if (value === "__unassigned__") {
                              void onUpdateLocalTask?.(task.id, {
                                assigneeId: null,
                              });
                              return;
                            }
                            if (value.startsWith("member:")) {
                              const userId = value.slice("member:".length);
                              void onUpdateLocalTask?.(task.id, {
                                assigneeId: userId,
                              });
                              return;
                            }
                            if (value.startsWith("agent:")) {
                              const agentId = value.slice("agent:".length);
                              const targetAgent = (agents ?? []).find(
                                (a) => a.id === agentId,
                              );
                              if (targetAgent && onAssignTaskToBot) {
                                void handleAssignToAgent(task, targetAgent);
                              }
                            }
                          }}
                        >
                          <SelectTrigger
                            size="sm"
                            className="w-full max-w-[220px]"
                            data-testid="task-detail-assignee-select"
                          >
                            <SelectValue>{currentLabel}</SelectValue>
                          </SelectTrigger>
                          <SelectPopup>
                            <SelectItem value="__unassigned__">
                              {isZh ? "未指派" : "Unassigned"}
                            </SelectItem>
                            {memberList.length > 0 ? (
                              <>
                                <SelectSeparator />
                                <SelectGroup>
                                  <SelectGroupLabel>
                                    {isZh ? "团队成员" : "Members"}
                                  </SelectGroupLabel>
                                  {memberList.map((m) => (
                                    <SelectItem
                                      key={m.userId}
                                      value={`member:${m.userId}`}
                                    >
                                      {m.name}
                                    </SelectItem>
                                  ))}
                                </SelectGroup>
                              </>
                            ) : null}
                            {hasAssignableAgents ? (
                              <>
                                <SelectSeparator />
                                <SelectGroup>
                                  <SelectGroupLabel>
                                    {isZh ? "智能体" : "Agents"}
                                  </SelectGroupLabel>
                                  {(agents ?? []).map((a) => (
                                    <SelectItem
                                      key={a.id}
                                      value={`agent:${a.id}`}
                                    >
                                      {a.name}
                                    </SelectItem>
                                  ))}
                                </SelectGroup>
                              </>
                            ) : null}
                          </SelectPopup>
                        </Select>
                      ) : (
                        <Badge variant="secondary">{currentLabel}</Badge>
                      )}
                    </div>
                  </>
                );
              })()}

              <span className="inline-flex items-center gap-1.5 self-start pt-1.5 whitespace-nowrap text-foreground-muted @[460px]:self-center @[460px]:pt-0">
                <Calendar size={12} />
                <span>{isZh ? "排期" : "Dates"}</span>
              </span>
              <DateRangePicker
                size="sm"
                data-testid="task-detail-dates"
                startLabel={isZh ? "开始" : "Start"}
                endLabel={isZh ? "截止" : "Due"}
                placeholder={isZh ? "未设置" : "Not set"}
                value={{ start: editStartDate || null, end: editDueDate || null }}
                disabled={!canEdit}
                onValueChange={({ start, end }) => {
                  setEditStartDate(start ?? "");
                  setEditDueDate(end ?? "");
                  // Picking one end can move the other; write only what changed
                  void onUpdateLocalTask?.(task.id, {
                    ...(start !== (editStartDate || null) ? { startDate: start } : {}),
                    ...(end !== (editDueDate || null) ? { dueDate: end } : {}),
                  });
                }}
              />

              <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-foreground-muted">
                <Repeat size={12} />
                <span>{isZh ? "重复" : "Repeat"}</span>
              </span>
              <div className="min-w-0">
                {(() => {
                  const selectValue = normalizeRecurrenceSelectValue(editRecurrence);
                  const isCustomRule = !RECURRENCE_PRESET_VALUES.has(selectValue);
                  const selectItems: Record<string, string> = {
                    none: isZh ? "不重复" : "Does not repeat",
                    "FREQ=DAILY": isZh ? "每天" : "Daily",
                    "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR": isZh
                      ? "每个工作日"
                      : "Weekdays",
                    "FREQ=WEEKLY": isZh ? "每周" : "Weekly",
                    "FREQ=MONTHLY": isZh ? "每月" : "Monthly",
                    "FREQ=YEARLY": isZh ? "每年" : "Yearly",
                    ...(isCustomRule
                      ? {
                          [selectValue]: formatRecurrenceLabel(
                            editRecurrence,
                            isZh,
                          ),
                        }
                      : {}),
                  };
                  return (
                    <Select
                      items={selectItems}
                      value={selectValue}
                      disabled={!canEdit}
                      onValueChange={(val) => {
                        const next = val === "none" ? "" : (val ?? "");
                        setEditRecurrence(next);
                        void onUpdateLocalTask?.(task.id, {
                          recurrence: next || null,
                        });
                      }}
                    >
                      <SelectTrigger size="sm" className="w-full max-w-[220px]">
                        <SelectValue>
                          {formatRecurrenceLabel(editRecurrence, isZh)}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectPopup>
                        <SelectItem value="none">
                          {isZh ? "不重复" : "Does not repeat"}
                        </SelectItem>
                        <SelectItem value="FREQ=DAILY">
                          {isZh ? "每天" : "Daily"}
                        </SelectItem>
                        <SelectItem value="FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR">
                          {isZh ? "每个工作日" : "Weekdays"}
                        </SelectItem>
                        <SelectItem value="FREQ=WEEKLY">
                          {isZh ? "每周" : "Weekly"}
                        </SelectItem>
                        <SelectItem value="FREQ=MONTHLY">
                          {isZh ? "每月" : "Monthly"}
                        </SelectItem>
                        <SelectItem value="FREQ=YEARLY">
                          {isZh ? "每年" : "Yearly"}
                        </SelectItem>
                        {isCustomRule ? (
                          <SelectItem value={selectValue}>
                            {formatRecurrenceLabel(editRecurrence, isZh)}
                          </SelectItem>
                        ) : null}
                      </SelectPopup>
                    </Select>
                  );
                })()}
              </div>

              <span className="inline-flex items-center gap-1 text-foreground-muted">
                <Tag size={11} />
                <span>{isZh ? "标签" : "Tags"}</span>
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {editTags.map((tag) => (
                  <Badge
                    key={tag}
                    variant="secondary"
                    className="gap-1 py-0.5 text-[11px]"
                  >
                    <span>#{tag}</span>
                    {canEdit ? (
                      <UnstyledAction
                        onClick={() => handleRemoveTag(tag)}
                        aria-label={`Remove ${tag}`}
                        className="text-foreground-muted hover:text-foreground"
                      >
                        <X size={10} />
                      </UnstyledAction>
                    ) : null}
                  </Badge>
                ))}
                {canEdit ? (
                  <Input
                    size="sm"
                    value={newTagInput}
                    onChange={(e) => setNewTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (isImeComposingEvent(e)) return;
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAddTag();
                      }
                    }}
                    placeholder={isZh ? "+ 标签" : "+ tag"}
                    className="w-24"
                  />
                ) : null}
              </div>

              {!localTodo &&
              !promotable &&
              cloudWorkspace?.status === "connected" &&
              (cloudWorkspace.lists?.length ?? 0) > 1 &&
              onUpdateLocalTask ? (
                <>
                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-foreground-muted">
                    <FolderInput size={12} />
                    <span>{isZh ? "列表" : "List"}</span>
                  </span>
                  <div className="min-w-0">
                    {(() => {
                      const moveItems: Record<string, string> = {};
                      for (const l of cloudWorkspace.lists) {
                        const key = l.kind === "personal" ? "__personal__" : l.id;
                        moveItems[key] =
                          l.kind === "personal"
                            ? `${l.key} · ${isZh ? "个人" : "Personal"}`
                            : `${l.key} · ${l.name}`;
                      }
                      const currentMoveValue = task.teamId || "__personal__";
                      const currentMoveLabel =
                        moveItems[currentMoveValue] ??
                        (task.teamId
                          ? task.listKey
                          : isZh
                            ? "个人"
                            : "Personal");
                      return (
                        <Select
                          items={moveItems}
                          value={currentMoveValue}
                          onValueChange={(value) => {
                            if (
                              typeof value !== "string" ||
                              value === currentMoveValue
                            ) {
                              return;
                            }
                            void onUpdateLocalTask(task.id, {
                              moveTo: value === "__personal__" ? null : value,
                            });
                          }}
                        >
                          <SelectTrigger
                            size="sm"
                            className="w-full max-w-[220px]"
                            data-testid="task-detail-move-list-select"
                          >
                            <SelectValue>{currentMoveLabel}</SelectValue>
                          </SelectTrigger>
                          <SelectPopup>
                            {cloudWorkspace.lists.map((l) => {
                              const val =
                                l.kind === "personal" ? "__personal__" : l.id;
                              return (
                                <SelectItem key={val} value={val}>
                                  {moveItems[val]}
                                </SelectItem>
                              );
                            })}
                          </SelectPopup>
                        </Select>
                      );
                    })()}
                  </div>
                </>
              ) : null}

              {!localTodo &&
              !promotable &&
              cloudWorkspace?.status === "connected" ? (
                <>
                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-foreground-muted">
                    <Users size={12} />
                    <span>{isZh ? "关注人" : "Followers"}</span>
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(taskFollowers?.followers ?? []).map((f) => (
                      <Badge
                        key={f.id}
                        variant="secondary"
                        size="sm"
                        className="font-normal"
                      >
                        {f.name}
                      </Badge>
                    ))}
                    <Button
                      type="button"
                      variant={taskFollowers?.following ? "secondary" : "outline"}
                      size="xs"
                      disabled={togglingFollow}
                      onClick={() => void handleToggleFollowTask(task)}
                      data-testid="task-detail-follow-toggle"
                      className="gap-1"
                    >
                      {taskFollowers?.following ? (
                        <BellOff size={11} />
                      ) : (
                        <Bell size={11} />
                      )}
                      <span>
                        {taskFollowers?.following
                          ? isZh
                            ? "已关注"
                            : "Following"
                          : isZh
                            ? "关注"
                            : "Follow"}
                      </span>
                    </Button>
                  </div>
                </>
              ) : null}
            </div>
          </div>

          {!localTodo &&
          !promotable &&
          cloudWorkspace?.status === "connected" ? (
            <div className="flex flex-col gap-2.5 border-b border-border-outline/60 pb-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-sans text-xs font-semibold text-foreground">
                  <Paperclip size={12} className="text-foreground-muted" />
                  <span>{isZh ? "附件" : "Attachments"}</span>
                  {taskAttachments.length > 0 ? (
                    <span className="font-mono text-[11px] font-normal text-foreground-muted">
                      ({taskAttachments.length})
                    </span>
                  ) : null}
                </span>
                <FileInput
                  inputRef={attachmentInputRef}
                  multiple
                  className="hidden"
                  onChange={(e) =>
                    void handleUploadTaskAttachments(task, e.target.files)
                  }
                />
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={uploadingAttachment}
                  onClick={() => attachmentInputRef.current?.click()}
                  data-testid="task-detail-upload-attachment"
                  className="gap-1"
                >
                  {uploadingAttachment ? (
                    <Loader2 size={11} className="animate-spin" />
                  ) : (
                    <Plus size={11} />
                  )}
                  <span>{isZh ? "上传附件" : "Upload"}</span>
                </Button>
              </div>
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
                            void handleDeleteTaskAttachment(task, att.id)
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
              ) : (
                <span className="text-[11.5px] text-foreground-muted">
                  {isZh
                    ? "暂无附件，可上传图片、视频和文件（单个最大 25 MB）"
                    : "No attachments yet. Upload images, videos or files (up to 25 MB each)."}
                </span>
              )}
            </div>
          ) : null}

          {/* Section 2: Agent Assignment */}
          <div className="flex flex-col gap-2.5 border-b border-border-outline/60 pb-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <StatusDot
                  tone={
                    assignedAgent?.status === "working"
                      ? "run"
                      : assignedAgent?.status === "waiting"
                        ? "wa"
                        : assignedAgent?.status === "idle"
                          ? "ok"
                          : "offline"
                  }
                  size="sm"
                />
                <span className="truncate font-sans text-xs font-semibold text-foreground">
                  {isZh ? "指派智能体" : "Assign Agent"}
                </span>
              </div>
              {assignedAgent || task.agentName ? (
                <Badge
                  variant="secondary"
                  size="sm"
                  className="max-w-[160px] truncate border-brand/25 bg-brand/10 text-[11px] font-medium text-brand"
                >
                  {assignedAgent
                    ? `${assignedAgent.name}${task.machineName ? ` · ${task.machineName}` : ""}`
                    : `${task.agentName}${task.machineName ? ` · ${task.machineName}` : ""}`}
                </Badge>
              ) : (
                <span className="text-[11px] text-foreground-muted">
                  {isZh ? "未指派" : "Unassigned"}
                </span>
              )}
            </div>

            {agents && agents.length > 0 && onAssignTaskToBot ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {agents.map((agent) => {
                  const isAssigning =
                    assigning?.taskId === task.id && assigning.agentId === agent.id;
                  const isAssigned =
                    assignedAgent?.id === agent.id ||
                    (!assignedAgent &&
                      task.agentName?.toLowerCase() ===
                        agent.name.toLowerCase());
                  return (
                    <ActionChip
                      key={agent.id}
                      data-testid={`task-assign-agent-${agent.id}`}
                      aria-pressed={isAssigned}
                      aria-busy={isAssigning}
                      disabled={assigning !== null}
                      onClick={() => void handleAssignToAgent(task, agent)}
                      className={cn(
                        "rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                        isAssigned
                          ? "border-brand/40 bg-brand/10 text-brand"
                          : "border-border-outline/80 bg-surface text-foreground-secondary hover:border-border hover:bg-surface-hover hover:text-foreground",
                      )}
                    >
                      {isAssigning ? (
                        <Loader2 size={11} className="animate-spin" />
                      ) : (
                        <StatusDot
                          tone={
                            agent.status === "working"
                              ? "run"
                              : agent.status === "idle"
                                ? "ok"
                                : agent.status === "waiting"
                                  ? "wa"
                                  : "offline"
                          }
                          size="sm"
                        />
                      )}
                      <span>{agent.name}</span>
                    </ActionChip>
                  );
                })}
              </div>
            ) : null}
          </div>

          {/* Section 2.5: Linked Conversations (1:N task -> conversations) */}
          {(() => {
            const linked = linkedConversationsByTaskRef.get(task.ref) ?? [];
            if (linked.length === 0) return null;
            return (
              <div className="flex flex-col gap-2 rounded-xl border border-border-outline bg-surface p-3">
                <div className="flex items-center justify-between text-xs font-medium text-foreground-secondary">
                  <span className="inline-flex items-center gap-1.5">
                    <MessageSquare size={12} />
                    <span>
                      {isZh
                        ? `关联对话 (${linked.length})`
                        : `Linked chats (${linked.length})`}
                    </span>
                  </span>
                </div>
                <div className="flex flex-col gap-1">
                  {linked.map(({ thread, agent: linkAgent }) => (
                    <UnstyledAction
                      key={thread.id}
                      onClick={() =>
                        onOpenConversationThread
                          ? onOpenConversationThread(thread.id)
                          : onOpenChat?.(task)
                      }
                      className="flex w-full items-center justify-between gap-2 rounded-lg border border-border-outline/70 bg-background/60 px-2.5 py-2 text-left transition-colors hover:border-brand/40 hover:bg-surface-hover/50"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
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
                        <span className="truncate text-xs font-medium text-foreground">
                          {thread.title}
                        </span>
                        {linkAgent ? (
                          <Badge variant="info" size="sm" className="shrink-0">
                            {linkAgent.name}
                          </Badge>
                        ) : null}
                      </div>
                      <ArrowUpRight
                        size={13}
                        className="shrink-0 text-foreground-muted"
                      />
                    </UnstyledAction>
                  ))}
                </div>
              </div>
            );
          })()}

          {/* Section 3: Markdown Description (Preview | Edit) */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-sans text-xs font-semibold text-foreground-secondary">
                {isZh ? "描述" : "Description"}
              </span>
              {canEdit ? (
                <SegmentedControl size="sm">
                  <SegmentedControlItem
                    aria-pressed={descMode === "preview"}
                    onClick={() => setDescMode("preview")}
                    className="gap-1 px-2 text-[11px]"
                  >
                    <Eye size={11} />
                    <span>{isZh ? "预览" : "Preview"}</span>
                  </SegmentedControlItem>
                  <SegmentedControlItem
                    aria-pressed={descMode === "edit"}
                    onClick={() => setDescMode("edit")}
                    className="gap-1 px-2 text-[11px]"
                  >
                    <Pencil size={11} />
                    <span>{isZh ? "编辑" : "Edit"}</span>
                  </SegmentedControlItem>
                </SegmentedControl>
              ) : null}
            </div>

            {descMode === "edit" && canEdit ? (
              <div className="flex flex-col gap-2">
                <Textarea
                  rows={5}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder={
                    isZh
                      ? "补充描述、上下文或验收标准（支持 Markdown）..."
                      : "Add description, context, or acceptance criteria (Markdown)..."
                  }
                  className="text-xs leading-relaxed"
                />
                {isEditDirty ? (
                  <div className="flex justify-end">
                    <Button
                      type="button"
                      variant="default"
                      size="xs"
                      disabled={savingEdit || !editTitle.trim()}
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
                      {savingEdit ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <Save size={12} strokeWidth={1.8} />
                      )}
                      <span>{isZh ? "保存描述" : "Save"}</span>
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : editNotes.trim() ? (
              <div className="rounded-xl border border-border-outline bg-background/50 p-3">
                <CloudMarkdownWithCanvases
                  markdown={editNotes}
                  cloudWorkspace={cloudWorkspace}
                  isZh={isZh}
                  onOpenImage={openTaskTextImage}
                />
              </div>
            ) : (
              <UnstyledAction
                onClick={() => canEdit && setDescMode("edit")}
                className="rounded-xl border border-dashed border-border-outline px-3 py-4 text-left text-xs text-foreground-muted hover:border-border hover:text-foreground"
              >
                {isZh ? "点击添加描述或验收标准…" : "Click to add description…"}
              </UnstyledAction>
            )}
          </div>

          {/* Comments section (local Hub SQLite offline; Cloud API when connected) */}
          <div
            data-task-comments
            className="flex flex-col gap-3 border-t border-border-outline/80 pt-4"
          >
            <div className="flex items-center justify-between text-xs font-semibold text-foreground-secondary">
              <span className="inline-flex items-center gap-1.5">
                <MessageSquare size={12} />
                <span>
                  {isZh ? "评论" : "Comments"}
                </span>
                {taskComments.length > 0 ? (
                  <Badge variant="secondary" size="sm" className="px-1.5 text-[10.5px] tabular-nums">
                    {taskComments.length}
                  </Badge>
                ) : null}
              </span>
            </div>

            {taskComments.length > 0 ? (
              <div className="flex flex-col divide-y divide-border-outline/60">
                {taskComments.map((c) => {
                  const author = c.author_name || (isZh ? "我" : "Me");
                  const timeLabel = formatCommentTime(c.created_at, isZh);
                  const isBotAuthor = c.via === "bot" || c.via === "agent";
                  return (
                    <div
                      key={c.id}
                      className="group flex items-start gap-2.5 py-2.5 first:pt-0.5 last:pb-0.5"
                    >
                      <span
                        className={cn(
                          "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold",
                          isBotAuthor
                            ? "bg-brand/12 text-brand"
                            : "bg-surface-hover text-foreground-secondary",
                        )}
                        aria-hidden="true"
                      >
                        {commentAuthorInitial(author)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate text-[12.5px] font-medium text-foreground">
                              {author}
                            </span>
                            {timeLabel ? (
                              <span className="shrink-0 text-[11px] tabular-nums text-foreground-muted">
                                {timeLabel}
                              </span>
                            ) : null}
                          </div>
                          <UnstyledAction
                            onClick={() => void handleDeleteTaskComment(task, c.id)}
                            aria-label={isZh ? "删除评论" : "Delete comment"}
                            title={isZh ? "删除评论" : "Delete comment"}
                            className="shrink-0 rounded p-1 text-foreground-muted opacity-0 transition-opacity hover:bg-danger/10 hover:text-danger focus-visible:opacity-100 group-hover:opacity-100"
                          >
                            <Trash2 size={12} />
                          </UnstyledAction>
                        </div>
                        <div className="mt-1">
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
            ) : (
              <p className="text-xs text-foreground-muted">
                {isZh ? "暂无评论" : "No comments yet"}
              </p>
            )}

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
            <TaskCommentComposer
              value={commentDraft}
              onChange={setCommentDraft}
              onSubmit={() => void handleSubmitTaskComment(task)}
              busy={commentBusy}
              agents={withCloudBots(
                onAssignTaskToBot ? (agents ?? []) : [],
                !localTodo && !promotable ? cloudBots : [],
              )}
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
          </div>
        </div>
      </div>
    );
  };

  return (
    <section
      data-testid="cloud-multi-list-view"
      aria-label={t("nav.tasks")}
      className={cn(
        "relative flex h-full min-h-0 overflow-hidden bg-background-secondary text-foreground",
        className,
      )}
    >
      {/* Main full-width task list pane (no inner left sidebar, no status tabs) */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Mobile Row 1: Compact Coss frame header — scrollable list pills + Refresh + New */}
        <header
          data-testid="tasks-mobile-header"
          className="flex h-12 shrink-0 items-center gap-1.5 bg-background-secondary px-3 md:hidden"
        >
          {cloudTeamLists.length > 0 ? (
            <div
              aria-label={isZh ? "任务清单" : "Task lists"}
              className="scrollbar-hidden min-w-0 flex-1 overflow-x-auto [mask-image:linear-gradient(to_right,black_calc(100%-20px),transparent)]"
            >
              <div className="inline-flex items-center pr-4">
                <SegmentedControl size="sm" className="shrink-0">
                  <SegmentedControlItem
                    aria-pressed={selectedListKey === "ALL"}
                    onClick={() => setSelectedListKey("ALL")}
                    className="gap-1.5 whitespace-nowrap px-2.5 text-xs"
                  >
                    <span>{isZh ? "全部" : "All"}</span>
                    <span className="font-mono text-[10.5px] tabular-nums opacity-65">
                      {listCounts.ALL ?? 0}
                    </span>
                  </SegmentedControlItem>
                  <SegmentedControlItem
                    aria-pressed={selectedListKey === personalListKey}
                    onClick={() => setSelectedListKey(personalListKey)}
                    className="gap-1.5 whitespace-nowrap px-2.5 text-xs"
                  >
                    <span
                      className={cn(
                        "font-mono text-[10px]",
                        selectedListKey === personalListKey
                          ? "text-brand"
                          : "opacity-70",
                      )}
                    >
                      {personalListKey}
                    </span>
                    <span>
                      {isCloudPersonal
                        ? isZh
                          ? "个人"
                          : "Personal"
                        : t("tasks.personalLocal")}
                    </span>
                    <span className="font-mono text-[10.5px] tabular-nums opacity-65">
                      {listCounts[personalListKey] ?? 0}
                    </span>
                  </SegmentedControlItem>
                  {cloudTeamLists.map((list) => {
                    const active = selectedListKey === list.key;
                    return (
                      <SegmentedControlItem
                        key={`mobile-${list.id}`}
                        aria-pressed={active}
                        onClick={() => setSelectedListKey(list.key)}
                        className="gap-1.5 whitespace-nowrap px-2.5 text-xs"
                      >
                        <span
                          className={cn(
                            "font-mono text-[10px]",
                            active ? "text-brand" : "opacity-70",
                          )}
                        >
                          {list.key}
                        </span>
                        <span>{list.name}</span>
                        <span className="font-mono text-[10.5px] tabular-nums opacity-65">
                          {listCounts[list.key] ?? 0}
                        </span>
                      </SegmentedControlItem>
                    );
                  })}
                </SegmentedControl>
              </div>
            </div>
          ) : (
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <h2 className="m-0 truncate font-sans text-[15px] font-semibold text-foreground">
                {t("nav.tasks")}
              </h2>
              <Badge variant="mono" className="shrink-0">
                {visibleTasks.length}
              </Badge>
            </div>
          )}

          <div className="flex shrink-0 items-center gap-1 pl-0.5">
            {cloudWorkspace?.status === "connected" ? (
              <IconButton
                variant="ghost"
                size="icon-sm"
                disabled={perListTasksQuery.isFetching}
                aria-label={isZh ? "刷新任务列表" : "Refresh tasks"}
                title={isZh ? "刷新任务列表" : "Refresh tasks"}
                onClick={() => {
                  if (selectedListKey === "ALL") {
                    void cloudWorkspace.refresh({ silent: true });
                  } else {
                    void perListTasksQuery.refetch();
                  }
                }}
                className="text-foreground-muted hover:text-foreground"
              >
                <RefreshCw
                  size={14}
                  strokeWidth={1.8}
                  className={cn(perListTasksQuery.isFetching && "animate-spin")}
                />
              </IconButton>
            ) : null}
            {onCreateLocalTask ? (
              <Button
                type="button"
                variant={createOpen ? "outline" : "default"}
                size="xs"
                title={isZh ? "新建任务 (⌘T)" : "New Task (⌘T)"}
                onClick={() => setCreateOpen((prev) => !prev)}
                className="h-8 shrink-0 gap-1 rounded-lg px-2.5 text-xs font-medium"
              >
                <Plus size={13.5} strokeWidth={2.1} />
                <span>{isZh ? "新建" : "New"}</span>
              </Button>
            ) : null}
          </div>
        </header>

        {/* Desktop 48px Coss muted header (title + count + controls) */}
        <header
          data-tauri-drag-region
          className="hidden h-12 shrink-0 items-center justify-between gap-2 px-4 md:flex"
          style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
        >
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="m-0 truncate font-sans text-[15px] font-semibold text-foreground">
              {selectedListKey === "ALL"
                ? t("tasks.all")
                : selectedListKey === personalListKey
                  ? isCloudPersonal
                    ? isZh
                      ? "个人任务"
                      : "Personal"
                    : t("tasks.personalLocal")
                  : (listMap.get(selectedListKey)?.name ?? selectedListKey)}
            </h2>
            <Badge variant="mono" className="shrink-0">
              {t("tasks.count", { count: visibleTasks.length })}
            </Badge>
          </div>

          <div
            className="flex items-center gap-2"
            style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
          >
            <SegmentedControl
              size="sm"
              aria-label={isZh ? "分组方式" : "Group by"}
              className="shrink-0"
            >
              <SegmentedControlItem
                aria-pressed={groupBy === "due_date"}
                onClick={() => setGroupBy("due_date")}
                className="px-2.5 text-xs"
              >
                {isZh ? "排期" : "Due"}
              </SegmentedControlItem>
              <SegmentedControlItem
                aria-pressed={groupBy === "status"}
                onClick={() => setGroupBy("status")}
                className="px-2.5 text-xs"
              >
                {isZh ? "状态" : "Status"}
              </SegmentedControlItem>
            </SegmentedControl>
            {searchQuery === undefined ? (
              <SearchInput
                size="sm"
                value={localQuery}
                onChange={(e) => setLocalQuery(e.target.value)}
                placeholder={isZh ? "搜索任务…" : "Search…"}
                aria-label={t("nav.searchPlaceholder")}
                className="w-52"
              />
            ) : null}
            {cloudWorkspace?.status === "connected" ? (
              <IconButton
                variant="ghost"
                size="icon-sm"
                disabled={perListTasksQuery.isFetching}
                aria-label={isZh ? "刷新任务列表" : "Refresh tasks"}
                title={isZh ? "刷新任务列表" : "Refresh tasks"}
                onClick={() => {
                  if (selectedListKey === "ALL") {
                    void cloudWorkspace.refresh({ silent: true });
                  } else {
                    void perListTasksQuery.refetch();
                  }
                }}
                className="shrink-0 text-foreground-muted hover:text-foreground"
              >
                <RefreshCw
                  size={14}
                  strokeWidth={1.8}
                  className={cn(perListTasksQuery.isFetching && "animate-spin")}
                />
              </IconButton>
            ) : null}
          </div>
        </header>

        {/* Coss UI Inner White CardPanel (rounded-t-xl, matching Chat & Artifacts) */}
        <div
          role="list"
          className="-mx-px -mb-px flex min-h-0 flex-1 flex-col overflow-y-auto rounded-t-xl border-t border-border-outline bg-surface shadow-xs"
        >
          {/* Mobile Row 2: Roomy Coss SearchInput + crisp SegmentedControl inside CardPanel */}
          <div className="flex shrink-0 items-center gap-2 border-b border-border-outline/60 px-3 py-2 md:hidden">
            {searchQuery === undefined ? (
              <SearchInput
                size="sm"
                value={localQuery}
                onChange={(e) => setLocalQuery(e.target.value)}
                placeholder={isZh ? "搜索任务…" : "Search tasks…"}
                aria-label={t("nav.searchPlaceholder")}
                className="min-w-0 flex-1"
              />
            ) : (
              <div className="flex-1" />
            )}
            <SegmentedControl
              size="sm"
              aria-label={isZh ? "分组方式" : "Group by"}
              className="shrink-0"
            >
              <SegmentedControlItem
                aria-pressed={groupBy === "due_date"}
                onClick={() => setGroupBy("due_date")}
                className="px-2.5 text-xs"
              >
                {isZh ? "排期" : "Due"}
              </SegmentedControlItem>
              <SegmentedControlItem
                aria-pressed={groupBy === "status"}
                onClick={() => setGroupBy("status")}
                className="px-2.5 text-xs"
              >
                {isZh ? "状态" : "Status"}
              </SegmentedControlItem>
            </SegmentedControl>
          </div>

          {createOpen && onCreateLocalTask ? (
            <div
              className="border-b border-border-outline/70 bg-background-secondary/45 px-3 py-2.5 sm:px-4"
              onPaste={(e) => {
                const pasted = extractTransferFiles(e.clipboardData);
                if (pasted.length > 0) {
                  e.preventDefault();
                  void addNewCreateFiles(pasted);
                }
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const dropped = Array.from(e.dataTransfer.files ?? []);
                if (dropped.length > 0) void addNewCreateFiles(dropped);
              }}
            >
            <div className="flex flex-col gap-2.5 rounded-xl border border-border-outline bg-surface p-3 shadow-2xs">
              <FileInput
                inputRef={newImageInputRef}
                multiple
                data-testid="tasks-create-file-input"
                onChange={(e) => {
                  const picked = Array.from(e.currentTarget.files ?? []);
                  e.currentTarget.value = "";
                  if (picked.length > 0) void addNewCreateFiles(picked);
                }}
              />
              <Input
                size="sm"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (isImeComposingEvent(e)) return;
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void handleCreateSubmit();
                  }
                }}
                data-testid="tasks-create-title"
                placeholder={
                  createDraftPlan.effectiveAiEnrich || newImages.length > 0
                    ? newImages.length > 0
                      ? isZh
                        ? "可留空，由本机 PM AI 根据截图与说明自动生成标题…"
                        : "Optional — local PM AI will draft title from screenshot & notes…"
                      : isZh
                        ? "可留空，直接写下方描述，由本机 PM AI 自动生成标题…"
                        : "Optional — write notes below and local PM AI will draft title…"
                    : isZh
                      ? "输入任务标题，可 ⌘V 粘贴图片或文件，按回车创建..."
                      : "Task title, or ⌘V an image or file, press Enter..."
                }
              />
              <Textarea
                rows={2}
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                onKeyDown={(e) => {
                  if (isImeComposingEvent(e)) return;
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    void handleCreateSubmit();
                  }
                }}
                placeholder={
                  createDraftPlan.effectiveAiEnrich &&
                  !createDraftPlan.hasTitle &&
                  newImages.length === 0
                    ? isZh
                      ? "直接写下需求或想法（无需截图），⌘+Enter 创建，AI 会自动整理标题与验收标准..."
                      : "Describe the task (no screenshot needed), ⌘+Enter to create with AI..."
                    : isZh
                      ? "补充描述或验收标准（可选，无需截图也可让 AI 自动整理）..."
                      : "Description or acceptance criteria (optional)..."
                }
                className="text-xs"
              />
              <StagedTaskFileList
                staged={newFiles}
                isZh={isZh}
                disabled={creating}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {cloudTeamLists.length > 0 ? (
                    (() => {
                      const activeTargetKey =
                        newTargetListKey ||
                        (selectedListKey === "ALL"
                          ? personalListKey
                          : selectedListKey);
                      const targetListObj = listMap.get(activeTargetKey);
                      const targetLabel =
                        activeTargetKey === personalListKey
                          ? `${personalListKey} · ${isZh ? "个人" : "Personal"}`
                          : targetListObj
                            ? `${targetListObj.key} · ${targetListObj.name}`
                            : activeTargetKey;
                      return (
                        <Select
                          value={activeTargetKey}
                          onValueChange={(val) => {
                            if (typeof val === "string" && val) {
                              setNewTargetListKey(val);
                            }
                          }}
                        >
                          <SelectTrigger
                            size="sm"
                            aria-label={isZh ? "目标列表" : "Target list"}
                            className="h-7 w-auto min-w-[118px] max-w-[180px] text-[11.5px]"
                          >
                            <SelectValue>{targetLabel}</SelectValue>
                          </SelectTrigger>
                          <SelectPopup>
                            <SelectItem value={personalListKey}>
                              {personalListKey} · {isZh ? "个人" : "Personal"}
                            </SelectItem>
                            {cloudTeamLists.map((list) => (
                              <SelectItem key={list.id} value={list.key}>
                                {list.key} · {list.name}
                              </SelectItem>
                            ))}
                          </SelectPopup>
                        </Select>
                      );
                    })()
                  ) : null}
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={
                      creating || newFiles.items.length >= MAX_NEW_TASK_FILES
                    }
                    onClick={() => newImageInputRef.current?.click()}
                    className="gap-1"
                    title={
                      isZh
                        ? "图片、视频或文件，单个最大 25 MB"
                        : "Images, videos or files, up to 25 MB each"
                    }
                  >
                    <Paperclip size={12} strokeWidth={1.9} />
                    <span>
                      {isZh
                        ? newFiles.items.length > 0
                          ? `附件 (${newFiles.items.length}/${MAX_NEW_TASK_FILES})`
                          : "添加附件"
                        : newFiles.items.length > 0
                          ? `Attachments (${newFiles.items.length}/${MAX_NEW_TASK_FILES})`
                          : "Attach"}
                    </span>
                  </Button>
                  <ActionChip
                    active={createDraftPlan.effectiveAiEnrich}
                    onClick={() => {
                      setNewAiEnrichTouched(true);
                      setNewAiEnrich(!createDraftPlan.effectiveAiEnrich);
                    }}
                    className={cn(
                      "h-7 rounded-lg px-2 text-[11px]",
                      createDraftPlan.effectiveAiEnrich
                        ? "border-brand/40 bg-brand/10 font-medium text-brand"
                        : "text-foreground-secondary",
                    )}
                  >
                    <Sparkles size={11} strokeWidth={1.9} />
                    <span>{isZh ? "本机 PM AI 完善" : "Local PM AI"}</span>
                  </ActionChip>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                      setCreateOpen(false);
                      setNewTitle("");
                      setNewNotes("");
                      newFiles.clear();
                      setNewAiEnrich(false);
                      setNewAiEnrichTouched(false);
                    }}
                  >
                    {isZh ? "取消" : "Cancel"}
                  </Button>
                  <Button
                    type="button"
                    variant="default"
                    size="xs"
                    disabled={!createDraftPlan.canSubmit || creating}
                    onClick={() => void handleCreateSubmit()}
                    data-testid="tasks-create-submit"
                  >
                    {creating ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : createDraftPlan.effectiveAiEnrich ? (
                      <Sparkles size={12} strokeWidth={2} />
                    ) : (
                      <Plus size={12} strokeWidth={2} />
                    )}
                    <span>
                      {createDraftPlan.effectiveAiEnrich
                        ? isZh
                          ? "AI 创建"
                          : "AI Create"
                        : isZh
                          ? "创建"
                          : "Create"}
                    </span>
                  </Button>
                </div>
              </div>
            </div>
            </div>
          ) : null}
          {/* Desktop Inline Quick-Add Bar (Enter to create, parses #tags) */}
          {onCreateLocalTask && !createOpen ? (
            <div className="hidden items-center gap-2 border-b border-border-outline bg-background/40 px-4 py-2.5 sm:flex">
              <Plus size={14} className="shrink-0 text-foreground-muted" />
              <Input
                size="sm"
                value={quickAddValue}
                onChange={(e) => setQuickAddValue(e.target.value)}
                onKeyDown={(e) => {
                  if (isImeComposingEvent(e)) return;
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void handleQuickAddSubmit();
                  }
                }}
                placeholder={
                  isZh
                    ? "快速添加任务，支持 #标签，回车即建…"
                    : "Quick-add task (supports #tags), press Enter…"
                }
                data-testid="tasks-quick-add-input"
                className="flex-1 text-xs"
              />
              {quickAddValue.trim() ? (
                <Button
                  size="xs"
                  variant="default"
                  onClick={() => void handleQuickAddSubmit()}
                >
                  <span>{isZh ? "新建" : "Add"}</span>
                </Button>
              ) : null}
            </div>
          ) : null}

          {visibleTasks.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2.5 px-4 py-10 text-center font-sans text-[12.5px] text-foreground-muted">
              {perListTasksQuery.isLoading || perListTasksQuery.isFetching ? (
                <div className="flex items-center gap-2">
                  <Loader2 size={14} className="animate-spin" />
                  <span>{isZh ? "正在加载任务…" : "Loading tasks…"}</span>
                </div>
              ) : perListTasksQuery.isError ? (
                <>
                  <span className="max-w-xs text-danger">
                    {isZh
                      ? `加载任务失败：${perListTasksQuery.error?.message || "请求超时或网络异常"}`
                      : `Failed to load tasks: ${perListTasksQuery.error?.message || "Request timed out"}`}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      if (selectedListKey === "ALL") {
                        void cloudWorkspace?.refresh();
                      } else {
                        void perListTasksQuery.refetch();
                      }
                    }}
                    className="gap-1.5"
                  >
                    <RefreshCw size={12} strokeWidth={1.9} />
                    <span>{isZh ? "重试" : "Retry"}</span>
                  </Button>
                </>
              ) : (
                <>
                  <span>
                    {isZh
                      ? "当前筛选条件下暂无任务"
                      : "No tasks match the current filter."}
                  </span>
                  {cloudWorkspace?.status === "connected" &&
                  !effectiveQuery.trim() ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => {
                        if (selectedListKey === "ALL") {
                          void cloudWorkspace.refresh();
                        } else {
                          void perListTasksQuery.refetch();
                        }
                      }}
                      className="gap-1.5"
                    >
                      <RefreshCw size={11} strokeWidth={1.9} />
                      <span>{isZh ? "重新加载" : "Reload"}</span>
                    </Button>
                  ) : null}
                </>
              )}
            </div>
          ) : (
            (groupBy === "due_date"
              ? ALL_DUE_DATE_BUCKETS.map((bucket) => ({
                  key: bucket,
                  label: dueDateBucketLabel(bucket, isZh),
                  tone:
                    bucket === "overdue"
                      ? ("danger" as const)
                      : bucket === "today"
                        ? ("brand" as const)
                        : ("default" as const),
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
                  tone: "default" as const,
                  items: visibleTasks.filter((item) => item.status === statusKey),
                }))
            ).map((group) => {
              const groupItems = group.items;
              if (groupItems.length === 0) return null;
              const collapsed =
                Boolean(collapsedGroups[group.key]) && !effectiveQuery.trim();

              return (
                <div key={`${groupBy}:${group.key}`} className="flex flex-col">
                  <UnstyledAction
                    onClick={() => toggleGroupCollapsed(group.key)}
                    aria-expanded={!collapsed}
                    data-testid={`task-group-toggle-${group.key}`}
                    className={cn(
                      "flex cursor-pointer items-center gap-1.5 border-b border-border-outline/70 bg-background-secondary/65 px-4 py-1.5 text-[11px] font-semibold tracking-wide transition-colors hover:bg-background-secondary hover:text-foreground",
                      group.tone === "danger"
                        ? "text-danger"
                        : group.tone === "brand"
                          ? "text-brand"
                          : "text-foreground-muted",
                    )}
                  >
                    {collapsed ? (
                      <ChevronRight size={12} />
                    ) : (
                      <ChevronDown size={12} />
                    )}
                    <span>{group.label}</span>
                    <span className="font-mono text-[10.5px] opacity-75">
                      ({groupItems.length})
                    </span>
                    {collapsed ? (
                      <span className="ml-1 font-normal opacity-70">
                        · {isZh ? "点击展开" : "Click to expand"}
                      </span>
                    ) : null}
                  </UnstyledAction>

                  {!collapsed
                    ? groupItems.map((task) => {
                        const active = selectedTask?.id === task.id;
                        const originList = listMap.get(task.listKey);
                        const localTodo = hubTodoById.get(task.id) ?? null;
                        const showOriginTag =
                          selectedListKey === "ALL" &&
                          !isPromotableLocalTask(task);
                        const rowTags = localTodo?.tags ?? [];
                        const rowDue = localTodo?.due_date ?? task.dueDate ?? null;
                        const rowAgent =
                          (agents ?? []).find(
                            (a) =>
                              (task.agentName &&
                                a.name.toLowerCase() ===
                                  task.agentName.toLowerCase()) ||
                              (localTodo?.source_terminal_id &&
                                a.terminalId === localTodo.source_terminal_id),
                          ) ?? null;
                        // An assignee who is one of this machine's Agents shows its portrait.
                        const assigneeName = task.assigneeName?.trim().toLowerCase();
                        const assigneeAgent = assigneeName
                          ? ((agents ?? []).find(
                              (a) => a.name.trim().toLowerCase() === assigneeName,
                            ) ?? null)
                          : null;

                        return (
                          <div
                            key={task.id}
                            role="listitem"
                            data-testid={`task-row-${task.ref}`}
                            className={cn(
                              "flex w-full items-center justify-between gap-2.5 border-b border-border-outline px-4 py-2.5 transition-colors",
                              active
                                ? "bg-brand/6 text-foreground"
                                : "bg-surface text-foreground hover:bg-surface-hover/35",
                            )}
                          >
                            {/* Clickable status icon menu */}
                            {onUpdateLocalTask ? (
                              <Menu>
                                <MenuTrigger
                                  aria-label={taskStatusLabel(task.status, isZh)}
                                  title={taskStatusLabel(task.status, isZh)}
                                  className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-accent"
                                >
                                  <TaskStatusIcon status={task.status} size={15} />
                                </MenuTrigger>
                                <MenuPopup align="start">
                                  {renderTaskStatusItems(task)}
                                </MenuPopup>
                              </Menu>
                            ) : (
                              <span
                                className="inline-flex size-6 shrink-0 items-center justify-center"
                                title={taskStatusLabel(task.status, isZh)}
                                aria-label={taskStatusLabel(task.status, isZh)}
                              >
                                <TaskStatusIcon status={task.status} size={15} />
                              </span>
                            )}

                            {/* Main clickable row body */}
                            <UnstyledAction
                              onClick={() => {
                                setSelectedTaskId(task.id);
                                onSelectTask?.(task);
                              }}
                              className="flex min-w-0 flex-1 flex-col gap-1 text-left"
                            >
                              <span
                                className={cn(
                                  "inline-flex min-w-0 items-center gap-1.5 font-sans text-[13.5px] font-medium leading-snug",
                                  isTaskEnded(task.status)
                                    ? "text-foreground-muted line-through"
                                    : "text-foreground",
                                )}
                              >
                                <span className="truncate">{task.title}</span>
                                {enrichingTaskMap[task.id] ? (
                                  <Badge
                                    variant="brand"
                                    size="sm"
                                    className="shrink-0 gap-1 text-[10px]"
                                  >
                                    <Sparkles size={10} className="animate-pulse" />
                                    <span>
                                      {isZh ? "AI 完善中" : "AI drafting"}
                                    </span>
                                  </Badge>
                                ) : null}
                              </span>
                              <div className="flex min-w-0 items-center gap-2 overflow-hidden text-[11px] text-foreground-muted">
                                <span className="shrink-0 font-mono text-[10.5px] tracking-tight text-foreground-muted/85">
                                  {task.ref}
                                </span>
                                {showOriginTag ? (
                                  <span className="max-w-[72px] shrink-0 truncate rounded bg-surface-muted px-1.5 py-0 text-[10px] text-foreground-secondary">
                                    {originList
                                      ? originList.name
                                      : task.listKey}
                                  </span>
                                ) : null}
                                {task.assigneeName ? (
                                  <span
                                    className="inline-flex min-w-0 items-center gap-0.5 text-[10.5px] text-foreground-secondary"
                                    title={
                                      isZh
                                        ? `负责人：${task.assigneeName}`
                                        : `Assignee: ${task.assigneeName}`
                                    }
                                  >
                                    {assigneeAgent ? (
                                      <span className="inline-flex size-3.5 shrink-0 overflow-hidden rounded-full">
                                        <AgentPortrait agent={assigneeAgent} />
                                      </span>
                                    ) : (
                                      <User size={9.5} className="shrink-0 opacity-75" />
                                    )}
                                    <span className="max-w-[72px] truncate">
                                      {task.assigneeName}
                                    </span>
                                  </span>
                                ) : null}
                                {(task.attachmentCount ?? 0) > 0 ? (
                                  <span
                                    className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[10.5px] text-foreground-muted"
                                    title={
                                      isZh
                                        ? `${task.attachmentCount} 个附件`
                                        : `${task.attachmentCount} attachment(s)`
                                    }
                                  >
                                    <Paperclip size={10} className="shrink-0 opacity-80" />
                                    <span>{task.attachmentCount}</span>
                                  </span>
                                ) : null}
                                {(task.commentCount ?? 0) > 0 ? (
                                  <span
                                    className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[10.5px] text-foreground-muted"
                                    title={
                                      isZh
                                        ? `${task.commentCount} 条评论`
                                        : `${task.commentCount} comment(s)`
                                    }
                                  >
                                    <MessageSquare size={10} className="shrink-0 opacity-80" />
                                    <span>{task.commentCount}</span>
                                  </span>
                                ) : null}
                                {task.publicToken ? (
                                  <Globe
                                    size={10}
                                    className="shrink-0 text-brand opacity-80"
                                    aria-label={isZh ? "已公开分享" : "Publicly shared"}
                                  />
                                ) : null}
                                {rowTags.slice(0, 1).map((tag) => (
                                  <span
                                    key={tag}
                                    className="hidden shrink-0 rounded bg-surface-muted px-1.5 py-0 text-[10.5px] text-foreground-secondary sm:inline"
                                  >
                                    #{tag}
                                  </span>
                                ))}
                                {(() => {
                                  const formattedDue = formatTaskDueDateLabel(
                                    rowDue,
                                    {
                                      isZh,
                                      dueHasTime: localTodo?.due_has_time,
                                      isDone: isTaskEnded(task.status),
                                    },
                                  );
                                  if (!formattedDue) return null;
                                  return (
                                    <span
                                      className={cn(
                                        "ml-auto inline-flex shrink-0 items-center gap-1 font-sans text-[11px]",
                                        formattedDue.tone === "overdue"
                                          ? "font-medium text-danger"
                                          : formattedDue.tone === "today"
                                            ? "font-medium text-brand"
                                            : "text-foreground-muted",
                                      )}
                                      title={rowDue ?? undefined}
                                    >
                                      <Calendar
                                        size={10.5}
                                        strokeWidth={1.8}
                                        className="shrink-0 opacity-80"
                                      />
                                      <span>{formattedDue.label}</span>
                                    </span>
                                  );
                                })()}
                              </div>
                            </UnstyledAction>

                            {/* Live Agent / Linked Conversations pill */}
                            {(() => {
                              const linked =
                                linkedConversationsByTaskRef.get(task.ref) ?? [];
                              if (linked.length > 0) {
                                const firstAgent = linked[0]?.agent ?? rowAgent;
                                return (
                                  <ActionChip
                                    onClick={() =>
                                      linked.length === 1 &&
                                      onOpenConversationThread
                                        ? onOpenConversationThread(
                                            linked[0].thread.id,
                                          )
                                        : setSelectedTaskId(task.id)
                                    }
                                    className="hidden shrink-0 rounded-full px-2 py-0.5 text-[11px] sm:inline-flex"
                                  >
                                    <MessageSquare size={11} className="text-brand" />
                                    <span className="max-w-[120px] truncate">
                                      {firstAgent
                                        ? isZh
                                          ? `${firstAgent.name} · ${linked.length} 对话`
                                          : `${firstAgent.name} · ${linked.length}`
                                        : isZh
                                          ? `${linked.length} 个对话`
                                          : `${linked.length} chats`}
                                    </span>
                                  </ActionChip>
                                );
                              }
                              if (rowAgent || task.agentName) {
                                return (
                                  <ActionChip
                                    onClick={() => onOpenChat?.(task)}
                                    className="hidden shrink-0 rounded-full px-2 py-0.5 text-[11px] sm:inline-flex"
                                  >
                                    <StatusDot
                                      tone={
                                        rowAgent?.status === "working"
                                          ? "run"
                                          : rowAgent?.status === "waiting"
                                            ? "wa"
                                            : rowAgent?.status === "idle"
                                              ? "ok"
                                              : "offline"
                                      }
                                      size="sm"
                                    />
                                    <span className="inline-flex size-4 shrink-0 overflow-hidden rounded-full">
                                      <AgentPortrait
                                        agent={rowAgent ?? { name: task.agentName ?? "" }}
                                      />
                                    </span>
                                    <span className="max-w-[96px] truncate">
                                      {rowAgent?.name ?? task.agentName}
                                    </span>
                                  </ActionChip>
                                );
                              }
                              return null;
                            })()}
                          </div>
                        );
                      })
                    : null}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Crisp Resizable Divider + Desktop Right Task Detail Panel */}
      {selectedTask ? (
        <>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={isZh ? "拖动调整详情宽度" : "Resize task detail pane"}
            title={
              isZh
                ? "拖动调整宽度 · 双击重置"
                : "Drag to resize · double-click to reset"
            }
            data-testid="task-detail-resizer"
            onPointerDown={(e) => {
              e.preventDefault();
              resizeOriginRef.current = {
                startX: e.clientX,
                startWidth: detailWidth,
              };
              setResizingDetail(true);
            }}
            onDoubleClick={() => setDetailWidth(DEFAULT_DETAIL_WIDTH)}
            className={cn(
              "group relative z-10 hidden w-2.5 shrink-0 cursor-col-resize select-none items-center justify-center bg-transparent transition-colors sm:flex",
            )}
          >
            {/* Always-clear 1px hairline that highlights to 2px brand on hover/drag */}
            <span
              className={cn(
                "h-full transition-all",
                resizingDetail
                  ? "w-[2px] bg-brand"
                  : "w-px bg-border group-hover:w-[2px] group-hover:bg-brand/70",
              )}
            />
            {/* Subtle centered grab pill on hover/drag */}
            <span
              className={cn(
                "pointer-events-none absolute top-1/2 h-8 w-1 -translate-y-1/2 rounded-full transition-opacity",
                resizingDetail
                  ? "bg-brand opacity-100"
                  : "bg-foreground-muted/50 opacity-0 group-hover:opacity-100",
              )}
            />
          </div>
          <aside
            data-testid="task-detail-panel"
            style={{ width: detailWidth }}
            className="hidden max-w-[56%] shrink-0 flex-col overflow-hidden bg-background sm:flex lg:max-w-[65%]"
          >
            {renderTaskDetail(selectedTask)}
          </aside>
        </>
      ) : null}

      {/* Mobile Task Detail Bottom Sheet (official Coss UI Sheet with slide motion) */}
      <Sheet
        open={isMobileViewport && Boolean(selectedTask)}
        onOpenChange={(open) => {
          if (!open) setSelectedTaskId(null);
        }}
      >
        <SheetPopup
          side="bottom"
          showCloseButton={false}
          initialFocus={false}
          className="h-[76dvh] rounded-t-2xl sm:hidden"
        >
          {selectedTask ? renderTaskDetail(selectedTask) : null}
        </SheetPopup>
      </Sheet>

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
    </section>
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
