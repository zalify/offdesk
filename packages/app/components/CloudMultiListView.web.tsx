import React, { useMemo, useState } from "react";
import {
  ArrowUpRight,
  Cloud,
  KeyRound,
  Laptop,
  MessageSquare,
  Plus,
  Server,
  ShieldCheck,
  Terminal,
  Wifi,
} from "lucide-react";
import {
  isOdkRef,
  type CloudTaskItem,
  type CloudTaskList,
  type CloudTaskStatus,
  type LocalAgentTaskRecord,
} from "@offdesk/shared";
import { MOCK_CLOUD_TASK_LISTS, MOCK_CLOUD_TASKS } from "@/lib/cloudMockData";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import {
  Badge,
  Button,
  CardFrame,
  CardFrameFooter,
  CardFrameHeader,
  CardFrameTitle,
  CardPanel,
  Input,
} from "./ui";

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
  /** Optional initial selected list key (`ALL`, `ODK`, `OFF`, `ZAL`, `MKT`). */
  initialListKey?: TaskListFilter;
  /** Optional initial status tab. */
  initialStatusTab?: TaskStatusTab;
  /** Optional search query controlled from parent. */
  searchQuery?: string;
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
  initialListKey = "ALL",
  initialStatusTab = "all",
  searchQuery,
  onMoveToCloud,
  onOpenChat,
  onSelectTask,
  className,
}: CloudMultiListViewProps) {
  const { locale, t } = useI18n();
  const isZh = locale === "zh-CN";

  const [selectedListKey, setSelectedListKey] = useState<TaskListFilter>(initialListKey);
  const [statusTab, setStatusTab] = useState<TaskStatusTab>(initialStatusTab);
  const [localQuery, setLocalQuery] = useState("");
  const [promotingTaskId, setPromotingTaskId] = useState<string | null>(null);

  const effectiveQuery = searchQuery ?? localQuery;

  const allTasks = useMemo(
    () => (localRecords ? mergeLocalTasksWithCloudTasks(localRecords, tasks) : tasks),
    [localRecords, tasks],
  );

  const listCounts = useMemo(
    () => countTasksByList(allTasks, lists, false),
    [allTasks, lists],
  );

  const tasksInSelectedList = useMemo(
    () =>
      filterCloudTasks(allTasks, {
        listKey: selectedListKey,
        statusTab: "all",
        query: effectiveQuery,
      }),
    [allTasks, selectedListKey, effectiveQuery],
  );

  const statusCounts = useMemo(
    () => countTasksByStatusTab(tasksInSelectedList),
    [tasksInSelectedList],
  );

  const visibleTasks = useMemo(
    () =>
      filterCloudTasks(allTasks, {
        listKey: selectedListKey,
        statusTab,
        query: effectiveQuery,
      }),
    [allTasks, selectedListKey, statusTab, effectiveQuery],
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

  const statusTabs: readonly { id: TaskStatusTab; label: string }[] = [
    { id: "all", label: isZh ? "全部" : "All" },
    { id: "mine", label: isZh ? "与我相关" : "Mine" },
    { id: "in-progress", label: isZh ? "进行中" : "In Progress" },
    { id: "in-review", label: isZh ? "评审中" : "In Review" },
  ];

  const handlePromoteSelect = (task: CloudTaskItem, targetListKey: string) => {
    setPromotingTaskId(null);
    onMoveToCloud?.(task, targetListKey);
  };

  return (
    <section
      data-testid="cloud-multi-list-view"
      aria-label={t("nav.tasks")}
      className={cn(
        "flex h-full min-h-0 flex-col overflow-hidden bg-background text-foreground md:grid md:grid-cols-[minmax(196px,232px)_minmax(0,1fr)]",
        className,
      )}
    >
      {/* Mobile / narrow horizontal list switcher strip */}
      <div
        aria-label={isZh ? "任务清单" : "Task lists"}
        className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border-outline bg-background px-3 py-2 md:hidden"
      >
        <button
          type="button"
          onClick={() => setSelectedListKey("ALL")}
          className={cn(
            "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition-colors",
            selectedListKey === "ALL"
              ? "border-border-outline bg-surface font-semibold text-foreground shadow-xs"
              : "border-transparent bg-transparent font-medium text-foreground-secondary",
          )}
        >
          <span>{t("tasks.all")}</span>
          <span className="font-mono text-[11px] text-foreground-muted">
            {listCounts.ALL ?? 0}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setSelectedListKey("ODK")}
          className={cn(
            "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition-colors",
            selectedListKey === "ODK"
              ? "border-border-outline bg-surface font-semibold text-foreground shadow-xs"
              : "border-transparent bg-transparent font-medium text-foreground-secondary",
          )}
        >
          <span className="font-mono text-[10.5px] text-foreground-muted">
            {personalList?.key ?? "ODK"}
          </span>
          <span>{t("tasks.personalLocal")}</span>
          <span className="font-mono text-[11px] text-foreground-muted">
            {listCounts.ODK ?? 0}
          </span>
        </button>
        {cloudTeamLists.map((list) => {
          const active = selectedListKey === list.key;
          return (
            <button
              key={`mobile-${list.id}`}
              type="button"
              onClick={() => setSelectedListKey(list.key)}
              className={cn(
                "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition-colors",
                active
                  ? "border-border-outline bg-surface font-semibold text-foreground shadow-xs"
                  : "border-transparent bg-transparent font-medium text-foreground-secondary",
              )}
            >
              <span className={cn("font-mono text-[10.5px]", active ? "text-brand" : "text-foreground-muted")}>
                {list.key}
              </span>
              <span>{list.name}</span>
              <span className="font-mono text-[11px] text-foreground-muted">
                {listCounts[list.key] ?? 0}
              </span>
            </button>
          );
        })}
      </div>

      {/* Desktop left list switcher rail */}
      <aside
        aria-label={isZh ? "任务清单" : "Task lists"}
        className="hidden flex-col gap-3.5 overflow-y-auto border-r border-border-outline bg-background-secondary px-2.5 py-3 md:flex"
      >
        <div className="flex flex-col gap-1">
          <button
            type="button"
            data-testid="list-switch-ALL"
            aria-current={selectedListKey === "ALL" ? "page" : undefined}
            onClick={() => setSelectedListKey("ALL")}
            className={cn(
              "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left font-sans text-[12.5px] transition-colors",
              selectedListKey === "ALL"
                ? "border-border-outline bg-surface font-semibold text-foreground shadow-sm"
                : "border-transparent bg-transparent font-medium text-foreground-secondary hover:bg-surface-hover/60 hover:text-foreground",
            )}
          >
            <span>{t("tasks.all")}</span>
            <span className="font-mono text-[11px] text-foreground-muted">
              {listCounts.ALL ?? 0}
            </span>
          </button>

          <button
            type="button"
            data-testid="list-switch-ODK"
            aria-current={selectedListKey === "ODK" ? "page" : undefined}
            onClick={() => setSelectedListKey("ODK")}
            className={cn(
              "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left font-sans text-[12.5px] transition-colors",
              selectedListKey === "ODK"
                ? "border-border-outline bg-surface font-semibold text-foreground shadow-sm"
                : "border-transparent bg-transparent font-medium text-foreground-secondary hover:bg-surface-hover/60 hover:text-foreground",
            )}
          >
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <span className="font-mono text-[10.5px] text-foreground-muted">
                {personalList?.key ?? "ODK"}
              </span>
              <span className="truncate">{t("tasks.personalLocal")}</span>
            </span>
            <span className="font-mono text-[11px] text-foreground-muted">
              {listCounts.ODK ?? 0}
            </span>
          </button>
        </div>

        {/* Cloud team lists */}
        <div className="flex flex-col gap-1">
          <div className="px-2.5 font-sans text-[10.5px] font-semibold tracking-wide text-foreground-muted">
            {isZh ? "云端团队清单" : "Cloud Team Lists"}
          </div>

          {cloudTeamLists.map((list) => {
            const active = selectedListKey === list.key;
            return (
              <button
                key={list.id}
                type="button"
                data-testid={`list-switch-${list.key}`}
                aria-current={active ? "page" : undefined}
                onClick={() => setSelectedListKey(list.key)}
                className={cn(
                  "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left font-sans text-[12.5px] transition-colors",
                  active
                    ? "border-border-outline bg-surface font-semibold text-foreground shadow-sm"
                    : "border-transparent bg-transparent font-medium text-foreground-secondary hover:bg-surface-hover/60 hover:text-foreground",
                )}
              >
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <span
                    className={cn(
                      "font-mono text-[10.5px]",
                      active ? "text-brand" : "text-foreground-muted",
                    )}
                  >
                    {list.key}
                  </span>
                  <span className="truncate">{list.name}</span>
                </span>
                <span className="font-mono text-[11px] text-foreground-muted">
                  {listCounts[list.key] ?? 0}
                </span>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Main task list pane */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Header + status tabs on Coss muted surface */}
        <header className="flex flex-col bg-transparent">
          <div
            data-tauri-drag-region
            className="flex flex-wrap items-center justify-between gap-2 px-3 pb-1.5 pt-2.5 sm:px-4 sm:pt-3"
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

            {searchQuery === undefined ? (
              <Input
                type="search"
                inputSize="sm"
                value={localQuery}
                onChange={(e) => setLocalQuery(e.target.value)}
                placeholder={t("nav.searchPlaceholder")}
                aria-label={t("nav.searchPlaceholder")}
                className="w-full sm:w-60"
                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
              />
            ) : null}
          </div>

          <div
            role="tablist"
            aria-label={isZh ? "任务状态筛选" : "Task status filter"}
            className="flex min-h-[34px] items-center gap-0.5 overflow-x-auto px-2"
          >
            {statusTabs.map((tab) => {
              const selected = statusTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  data-testid={`status-tab-${tab.id}`}
                  onClick={() => setStatusTab(tab.id)}
                  className={cn(
                    "inline-flex h-[34px] shrink-0 cursor-pointer items-center gap-1.5 border-b-2 px-2.5 font-sans text-[13px] transition-colors",
                    selected
                      ? "border-brand font-semibold text-foreground"
                      : "border-transparent font-medium text-foreground-secondary hover:text-foreground",
                  )}
                >
                  <span>{tab.label}</span>
                  <span className="font-mono text-[11px] text-foreground-muted">
                    {statusCounts[tab.id]}
                  </span>
                </button>
              );
            })}
          </div>
        </header>

        {/* Coss UI Inner White CardPanel (rounded-t-xl) */}
        <div
          role="list"
          className="-mb-px -mr-px flex min-h-0 flex-1 flex-col overflow-y-auto rounded-t-xl border-t border-border-outline bg-surface shadow-sm"
        >
          {visibleTasks.length === 0 ? (
            <div className="px-4 py-8 text-center font-sans text-[12.5px] text-foreground-muted">
              {isZh ? "当前筛选条件下暂无任务" : "No tasks match the current filter."}
            </div>
          ) : (
            visibleTasks.map((task) => {
              const promotable = isPromotableLocalTask(task);
              const hasActiveChat = Boolean(task.agentName);
              const originList = listMap.get(task.listKey);
              const showPromotePicker = promotingTaskId === task.id;

              return (
                <div
                  key={task.id}
                  role="listitem"
                  data-testid={`task-row-${task.ref}`}
                  className="flex flex-col gap-2 border-b border-border-outline bg-surface px-3.5 py-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    {/* Left: status dot + monospace ref + title + quiet origin tag */}
                    <div
                      onClick={() => onSelectTask?.(task)}
                      className={cn(
                        "flex min-w-0 flex-1 items-center gap-2",
                        onSelectTask ? "cursor-pointer" : "cursor-default",
                      )}
                    >
                      <span
                        className={cn(
                          "h-1.5 w-1.5 shrink-0 rounded-full",
                          statusDotClass(task.status),
                        )}
                        title={statusLabel(task.status, isZh)}
                        aria-label={statusLabel(task.status, isZh)}
                      />
                      <span className="shrink-0 font-mono text-[11.5px] font-semibold text-foreground-secondary">
                        {task.ref}
                      </span>
                      <span className="truncate font-sans text-[13px] font-medium text-foreground">
                        {task.title}
                      </span>
                      <Badge variant="muted" className="shrink-0 text-[11px]">
                        {promotable
                          ? isZh
                            ? "本地 ODK"
                            : "Local ODK"
                          : `${task.listKey}${originList ? ` · ${originList.name}` : ""}`}
                      </Badge>
                    </div>

                    {/* Right: active Agent status dot + Move to Cloud + Open/Start Chat */}
                    <div className="inline-flex shrink-0 flex-wrap items-center gap-2">
                      {task.agentName || task.machineName ? (
                        <Badge
                          variant="mono"
                          dot={task.agentName ? "run" : "idle"}
                        >
                          {task.agentName ?? task.machineName}
                        </Badge>
                      ) : null}

                      {promotable ? (
                        <Button
                          type="button"
                          variant="secondary"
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
                        >
                          <ArrowUpRight size={12} strokeWidth={1.75} />
                          <span>{t("tasks.moveToCloud")}</span>
                        </Button>
                      ) : null}

                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        data-testid={`chat-action-${task.ref}`}
                        onClick={() => onOpenChat?.(task)}
                      >
                        <MessageSquare size={12} strokeWidth={1.75} />
                        <span>
                          {hasActiveChat ? t("tasks.openChat") : t("tasks.startChat")}
                        </span>
                      </Button>
                    </div>
                  </div>

                  {/* Inline target Cloud list picker when promoting an ODK-* task */}
                  {promotable && showPromotePicker && cloudTeamLists.length > 0 ? (
                    <div
                      data-testid={`promote-picker-${task.ref}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-background px-2.5 py-2"
                    >
                      <span className="font-sans text-[11.5px] text-foreground-secondary">
                        {isZh ? "选择目标云端清单：" : "Select destination Cloud list:"}
                      </span>
                      <div className="inline-flex flex-wrap items-center gap-1.5">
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
              );
            })
          )}
        </div>
      </div>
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
                inputSize="sm"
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
              inputSize="sm"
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
