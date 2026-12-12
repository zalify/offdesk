import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  Check,
  Cloud,
  KeyRound,
  Laptop,
  Loader2,
  MessageSquare,
  Plus,
  Save,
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
import type { TodoInfo } from "@/lib/api";
import { MOCK_CLOUD_TASK_LISTS, MOCK_CLOUD_TASKS } from "@/lib/cloudMockData";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";
import {
  ActionChip,
  Badge,
  Button,
  CardFrame,
  CardFrameFooter,
  CardFrameHeader,
  CardFrameTitle,
  CardPanel,
  Input,
  Sheet,
  SheetPopup,
  StatusDot,
  Textarea,
  UnstyledAction,
} from "@/components/odk-ui";

// ── Pure Types & Filtering / Grouping Helpers (tested in CloudMultiListView.test.ts) ──

export type TaskListFilter = "ALL" | string;
export type TaskStatusTab = "all" | "mine" | "in-progress" | "in-review";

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

/** True when a task is a local-only `ODK-*` item eligible for promotion to a Cloud team list. */
export function isPromotableLocalTask(task: CloudTaskItem): boolean {
  return Boolean(task.isLocalOnly || isOdkRef(task.ref));
}

/**
 * Determine whether a task belongs in the `Mine` status tab.
 * Includes local-only `ODK-*` tasks and active tasks assigned to a matching agent (or any active agent when no filter list is given).
 */
export function isMineTask(
  task: CloudTaskItem,
  mineAgentNames?: readonly string[],
): boolean {
  if (task.status === "done") return false;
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
        openCount: items.filter((t) => t.status !== "done").length,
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
    if (openOnly && task.status === "done") continue;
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

function statusLabel(status: CloudTaskStatus, isZh: boolean): string {
  switch (status) {
    case "in-progress":
      return isZh ? "进行中" : "In Progress";
    case "in-review":
      return isZh ? "评审中" : "In Review";
    case "done":
      return isZh ? "已完成" : "Done";
    case "not-started":
    default:
      return isZh ? "未开始" : "Not Started";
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
  /** Called when the user creates a new local Hub personal task. */
  onCreateLocalTask?: (input: {
    title: string;
    notes?: string;
    projectGroup?: string;
  }) => Promise<void> | void;
  /** Called when the user updates a local Hub personal task. */
  onUpdateLocalTask?: (
    taskId: string,
    patch: { title?: string; notes?: string; status?: CloudTaskStatus },
  ) => Promise<void> | void;
  /** Called when the user deletes a local Hub personal task. */
  onDeleteLocalTask?: (taskId: string) => Promise<void> | void;
  /** Called when the user dispatches a task to a specific Bot. */
  onAssignTaskToBot?: (task: CloudTaskItem, agent: PrecisionAgentMember) => void;
  /** Called when the user promotes a local `ODK-*` task to a Cloud team list. */
  onMoveToCloud?: (task: CloudTaskItem, targetListKey: string) => void;
  /** Called when the user clicks `Open Chat` or `Start Chat` on a task row. */
  onOpenChat?: (task: CloudTaskItem) => void;
  /** Called when the user selects a task row to inspect its stage. */
  onSelectTask?: (task: CloudTaskItem) => void;
  className?: string;
}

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
  onUpdateLocalTask,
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
  const selectedListKey = controlledListKey ?? internalListKey;
  const setSelectedListKey = (next: TaskListFilter) => {
    setInternalListKey(next);
    onSelectListKey?.(next);
  };
  const [localQuery, setLocalQuery] = useState("");
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [promotingTaskId, setPromotingTaskId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newNotes, setNewNotes] = useState("");
  const [creating, setCreating] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(max-width: 767px)").matches
      : false,
  );

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(max-width: 767px)");
    setIsMobileViewport(mq.matches);
    const onChange = (event: MediaQueryListEvent) => {
      setIsMobileViewport(event.matches);
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const effectiveQuery = searchQuery ?? localQuery;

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

  const cloudTeamLists = useMemo(
    () => lists.filter((list) => list.kind === "team"),
    [lists],
  );

  const personalList = useMemo(
    () => lists.find((list) => list.kind === "personal" || list.key === "ODK"),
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
    }
    return map;
  }, [hubTodos]);

  const selectedHubTodo = selectedTask
    ? (hubTodoById.get(selectedTask.id) ?? null)
    : null;

  useEffect(() => {
    if (!selectedHubTodo) {
      setEditTitle("");
      setEditNotes("");
      return;
    }
    setEditTitle(selectedHubTodo.title);
    setEditNotes(selectedHubTodo.notes ?? "");
  }, [selectedHubTodo?.id, selectedHubTodo?.title, selectedHubTodo?.notes]);

  const handleCreateSubmit = async () => {
    const title = newTitle.trim();
    if (!title || !onCreateLocalTask || creating) return;
    setCreating(true);
    try {
      const projectGroup =
        selectedListKey !== "ALL" && selectedListKey !== "ODK"
          ? (listMap.get(selectedListKey)?.name ?? selectedListKey)
          : undefined;
      await onCreateLocalTask({
        title,
        notes: newNotes.trim() || undefined,
        projectGroup,
      });
      setNewTitle("");
      setNewNotes("");
      setCreateOpen(false);
    } finally {
      setCreating(false);
    }
  };

  const handlePromoteSelect = (task: CloudTaskItem, targetListKey: string) => {
    setPromotingTaskId(null);
    onMoveToCloud?.(task, targetListKey);
  };

  const renderTaskDetail = (task: CloudTaskItem) => {
    const promotable = isPromotableLocalTask(task);
    const originList = listMap.get(task.listKey);
    const showPromotePicker = promotingTaskId === task.id;
    const localTodo = hubTodoById.get(task.id) ?? null;
    const isEditDirty =
      Boolean(localTodo) &&
      (editTitle.trim() !== localTodo!.title ||
        editNotes !== (localTodo!.notes ?? ""));

    return (
      <div className="flex h-full min-h-0 flex-col bg-background text-foreground">
        {/* Detail Header */}
        <div className="flex h-12 shrink-0 items-center justify-between gap-2 px-4">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={cn(
                "h-2 w-2 shrink-0 rounded-full",
                statusDotClass(task.status),
              )}
            />
            <span className="font-mono text-xs font-semibold text-foreground-secondary">
              {task.ref}
            </span>
          </div>
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={() => setSelectedTaskId(null)}
            aria-label={isZh ? "关闭详情" : "Close detail"}
          >
            <X size={15} strokeWidth={1.8} />
          </Button>
        </div>

        {/* Inner White CardPanel */}
        <div className="-mx-px -mb-px flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto rounded-t-xl border-t border-border-outline bg-surface p-4">
          <div className="flex flex-col gap-2.5">
            {localTodo && onUpdateLocalTask ? (
              <>
                <Input
                  size="sm"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  placeholder={isZh ? "任务标题" : "Task title"}
                  className="font-sans text-[14px] font-semibold"
                />
                <Textarea
                  rows={4}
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
                        if (!editTitle.trim()) return;
                        setSavingEdit(true);
                        try {
                          await onUpdateLocalTask(localTodo.id, {
                            title: editTitle.trim(),
                            notes: editNotes,
                          });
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
                      <span>{isZh ? "保存修改" : "Save changes"}</span>
                    </Button>
                  </div>
                ) : null}
              </>
            ) : (
              <h3 className="m-0 font-sans text-[15px] font-semibold leading-snug text-foreground">
                {task.title}
              </h3>
            )}

            <div className="flex flex-wrap items-center gap-1.5">
              {localTodo && onUpdateLocalTask ? (
                <>
                  <ActionChip
                    active={task.status !== "done"}
                    onClick={() =>
                      void onUpdateLocalTask(localTodo.id, {
                        status: "not-started",
                      })
                    }
                    className="rounded-md px-2 py-0.5 text-[11px]"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-brand" />
                    <span>{isZh ? "待办" : "Open"}</span>
                  </ActionChip>
                  <ActionChip
                    active={task.status === "done"}
                    onClick={() =>
                      void onUpdateLocalTask(localTodo.id, { status: "done" })
                    }
                    className="rounded-md px-2 py-0.5 text-[11px]"
                  >
                    <Check size={11} className="text-success" />
                    <span>{isZh ? "已完成" : "Done"}</span>
                  </ActionChip>
                </>
              ) : (
                <Badge variant="secondary" className="gap-1.5">
                  <span
                    className={cn(
                      "h-1.5 w-1.5 rounded-full",
                      statusDotClass(task.status),
                    )}
                  />
                  <span>{statusLabel(task.status, isZh)}</span>
                </Badge>
              )}
              <Badge variant="secondary">
                {promotable
                  ? isZh
                    ? "本地任务"
                    : "Local Task"
                  : `${task.listKey}${originList ? ` · ${originList.name}` : ""}`}
              </Badge>
              {task.machineName ? (
                <Badge variant="mono">{task.machineName}</Badge>
              ) : null}
            </div>
          </div>

          {/* Assign to Bot section */}
          {agents && agents.length > 0 && onAssignTaskToBot ? (
            <div className="flex flex-col gap-2 border-t border-border-outline pt-4">
              <span className="inline-flex items-center gap-1.5 font-sans text-[11.5px] font-medium text-foreground-muted">
                <Sparkles size={12} strokeWidth={1.8} />
                <span>{isZh ? "指派给智能体执行" : "Assign to Agent"}</span>
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {agents.map((agent) => (
                  <ActionChip
                    key={agent.id}
                    onClick={() => onAssignTaskToBot(task, agent)}
                    className="rounded-md px-2.5 py-1 text-xs"
                  >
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
                    <span>{agent.name}</span>
                  </ActionChip>
                ))}
              </div>
            </div>
          ) : null}

          {/* Actions section */}
          <div className="flex flex-col gap-2.5 border-t border-border-outline pt-4">
            <span className="font-sans text-[11.5px] font-medium text-foreground-muted">
              {isZh ? "操作" : "Actions"}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="default"
                size="sm"
                data-testid={`chat-action-${task.ref}`}
                onClick={() => onOpenChat?.(task)}
              >
                <MessageSquare size={14} strokeWidth={1.8} />
                <span>{t("tasks.openChat")}</span>
              </Button>

              {promotable && cloudTeamLists.length > 0 ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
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
                >
                  <ArrowUpRight size={14} strokeWidth={1.8} />
                  <span>{t("tasks.moveToCloud")}</span>
                </Button>
              ) : null}

              {localTodo && onDeleteLocalTask ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={deletingId === localTodo.id}
                  onClick={async () => {
                    setDeletingId(localTodo.id);
                    try {
                      await onDeleteLocalTask(localTodo.id);
                      setSelectedTaskId(null);
                    } finally {
                      setDeletingId(null);
                    }
                  }}
                >
                  <Trash2 size={14} strokeWidth={1.8} />
                  <span>{isZh ? "删除" : "Delete"}</span>
                </Button>
              ) : null}
            </div>

            {promotable && showPromotePicker && cloudTeamLists.length > 0 ? (
              <div
                data-testid={`promote-picker-${task.ref}`}
                className="flex flex-col gap-2 rounded-xl border border-border-outline bg-background p-3"
              >
                <span className="font-sans text-xs text-foreground-secondary">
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
        "relative flex h-full min-h-0 overflow-hidden bg-background text-foreground",
        className,
      )}
    >
      {/* Main full-width task list pane (no inner left sidebar, no status tabs) */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Mobile-only list switcher strip (only shown when Cloud team lists exist) */}
        {cloudTeamLists.length > 0 ? (
          <div
            aria-label={isZh ? "任务清单" : "Task lists"}
            className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border-outline bg-background px-3 py-2 md:hidden"
          >
            <ActionChip
              active={selectedListKey === "ALL"}
              onClick={() => setSelectedListKey("ALL")}
              className={cn(
                "h-7 shrink-0 rounded-lg px-2.5",
                selectedListKey === "ALL"
                  ? "font-semibold"
                  : "border-transparent bg-transparent",
              )}
            >
              <span>{t("tasks.all")}</span>
              <span className="font-mono text-[11px] text-foreground-muted">
                {listCounts.ALL ?? 0}
              </span>
            </ActionChip>
            <ActionChip
              active={selectedListKey === "ODK"}
              onClick={() => setSelectedListKey("ODK")}
              className={cn(
                "h-7 shrink-0 rounded-lg px-2.5",
                selectedListKey === "ODK"
                  ? "font-semibold"
                  : "border-transparent bg-transparent",
              )}
            >
              <span className="font-mono text-[10.5px] text-foreground-muted">
                {personalList?.key ?? "ODK"}
              </span>
              <span>{t("tasks.personalLocal")}</span>
              <span className="font-mono text-[11px] text-foreground-muted">
                {listCounts.ODK ?? 0}
              </span>
            </ActionChip>
            {cloudTeamLists.map((list) => {
              const active = selectedListKey === list.key;
              return (
                <ActionChip
                  key={`mobile-${list.id}`}
                  active={active}
                  onClick={() => setSelectedListKey(list.key)}
                  className={cn(
                    "h-7 shrink-0 rounded-lg px-2.5",
                    active
                      ? "font-semibold"
                      : "border-transparent bg-transparent",
                  )}
                >
                  <span
                    className={cn(
                      "font-mono text-[10.5px]",
                      active ? "text-brand" : "text-foreground-muted",
                    )}
                  >
                    {list.key}
                  </span>
                  <span>{list.name}</span>
                  <span className="font-mono text-[11px] text-foreground-muted">
                    {listCounts[list.key] ?? 0}
                  </span>
                </ActionChip>
              );
            })}
          </div>
        ) : null}

        {/* Clean 48px Coss muted header (title + count + search) */}
        <header
          data-tauri-drag-region
          className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 px-4 py-2"
          style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
        >
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="m-0 truncate font-sans text-[15px] font-semibold text-foreground">
              {selectedListKey === "ALL"
                ? t("tasks.all")
                : selectedListKey === "ODK"
                  ? t("tasks.personalLocal")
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
            {searchQuery === undefined ? (
              <Input
                type="search"
                size="sm"
                value={localQuery}
                onChange={(e) => setLocalQuery(e.target.value)}
                placeholder={t("nav.searchPlaceholder")}
                aria-label={t("nav.searchPlaceholder")}
                className="w-40 sm:w-56"
              />
            ) : null}
            {onCreateLocalTask ? (
              <Button
                type="button"
                variant={createOpen ? "outline" : "default"}
                size="sm"
                onClick={() => setCreateOpen((prev) => !prev)}
              >
                <Plus size={14} strokeWidth={1.9} />
                <span>{isZh ? "新建任务" : "New Task"}</span>
              </Button>
            ) : null}
          </div>
        </header>

        {/* Coss UI Inner White CardPanel (rounded-t-xl) */}
        <div
          role="list"
          className="-mb-px -mr-px flex min-h-0 flex-1 flex-col overflow-y-auto rounded-t-xl border-t border-border-outline bg-surface shadow-sm"
        >
          {createOpen && onCreateLocalTask ? (
            <div className="flex flex-col gap-2.5 border-b border-border-outline bg-background/60 px-4 py-3">
              <Input
                size="sm"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void handleCreateSubmit();
                  }
                }}
                placeholder={
                  isZh ? "输入任务标题，按回车创建..." : "Task title, press Enter..."
                }
              />
              <Textarea
                rows={2}
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                placeholder={
                  isZh
                    ? "补充描述或验收标准（可选）..."
                    : "Description or acceptance criteria (optional)..."
                }
                className="text-xs"
              />
              <div className="flex items-center justify-end gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    setCreateOpen(false);
                    setNewTitle("");
                    setNewNotes("");
                  }}
                >
                  {isZh ? "取消" : "Cancel"}
                </Button>
                <Button
                  type="button"
                  variant="default"
                  size="xs"
                  disabled={!newTitle.trim() || creating}
                  onClick={() => void handleCreateSubmit()}
                >
                  {creating ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : (
                    <Plus size={12} strokeWidth={2} />
                  )}
                  <span>{isZh ? "创建" : "Create"}</span>
                </Button>
              </div>
            </div>
          ) : null}
          {visibleTasks.length === 0 ? (
            <div className="px-4 py-8 text-center font-sans text-[12.5px] text-foreground-muted">
              {isZh ? "当前筛选条件下暂无任务" : "No tasks match the current filter."}
            </div>
          ) : (
            visibleTasks.map((task) => {
              const active = selectedTask?.id === task.id;
              const originList = listMap.get(task.listKey);
              const showOriginTag =
                selectedListKey === "ALL" && !isPromotableLocalTask(task);

              return (
                <UnstyledAction
                  key={task.id}
                  role="listitem"
                  data-testid={`task-row-${task.ref}`}
                  onClick={() => {
                    setSelectedTaskId(task.id);
                    onSelectTask?.(task);
                  }}
                  className={cn(
                    "flex w-full items-center justify-between gap-3 border-b border-border-outline px-4 py-3 text-left transition-colors",
                    active
                      ? "bg-surface-hover/55 text-foreground"
                      : "bg-surface text-foreground hover:bg-surface-hover/35",
                  )}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span
                      className={cn(
                        "h-1.5 w-1.5 shrink-0 rounded-full",
                        statusDotClass(task.status),
                      )}
                      title={statusLabel(task.status, isZh)}
                      aria-label={statusLabel(task.status, isZh)}
                    />
                    <span className="shrink-0 font-mono text-xs font-semibold text-foreground-secondary">
                      {task.ref}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-sans text-[13.5px] font-medium text-foreground">
                      {task.title}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {showOriginTag ? (
                      <Badge variant="secondary" className="text-[11px]">
                        {originList ? originList.name : task.listKey}
                      </Badge>
                    ) : null}
                    <span className="text-xs text-foreground-muted">
                      {statusLabel(task.status, isZh)}
                    </span>
                  </div>
                </UnstyledAction>
              );
            })
          )}
        </div>
      </div>

      {/* Desktop Right Task Detail Panel */}
      {selectedTask ? (
        <aside
          data-testid="task-detail-panel"
          className="hidden w-[340px] shrink-0 flex-col overflow-hidden border-l border-border-outline bg-background md:flex lg:w-[380px]"
        >
          {renderTaskDetail(selectedTask)}
        </aside>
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
          className="h-[72dvh] rounded-t-2xl md:hidden"
        >
          {selectedTask ? renderTaskDetail(selectedTask) : null}
        </SheetPopup>
      </Sheet>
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
  /** Called when the user clicks "Sign in to offdesk.so". */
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
        <Badge variant="mono">offdesk.so</Badge>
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
            {isZh ? "登录 offdesk.so" : "Sign in to offdesk.so"}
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
