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
import { colors } from "@/lib/colors";
import { MOCK_CLOUD_TASK_LISTS, MOCK_CLOUD_TASKS } from "@/lib/cloudMockData";
import { useI18n } from "@/lib/i18n";
import { rem } from "@/lib/rem";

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
      return "odk-dot run";
    case "in-review":
      return "odk-dot wa";
    case "done":
      return "odk-dot ok";
    case "not-started":
    default:
      return "odk-dot";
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
    () => filterCloudTasks(allTasks, { listKey: selectedListKey, statusTab: "all", query: effectiveQuery }),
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
      className={className}
      style={{
        display: "grid",
        gridTemplateColumns: "minmax(196px, 232px) minmax(0, 1fr)",
        height: "100%",
        minHeight: 0,
        background: colors.bg0,
        color: colors.fg0,
        overflow: "hidden",
      }}
    >
      {/* Left list switcher rail */}
      <aside
        aria-label={isZh ? "任务清单" : "Task lists"}
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 14,
          padding: "12px 10px",
          background: colors.bg1,
          borderRight: `1px solid ${colors.lineSoft}`,
          overflowY: "auto",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
          <button
            type="button"
            data-testid="list-switch-ALL"
            aria-current={selectedListKey === "ALL" ? "page" : undefined}
            onClick={() => setSelectedListKey("ALL")}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              padding: "7px 9px",
              borderRadius: 4,
              border: `1px solid ${selectedListKey === "ALL" ? colors.line : "transparent"}`,
              background: selectedListKey === "ALL" ? colors.bg2 : "transparent",
              color: selectedListKey === "ALL" ? colors.fg0 : colors.fg2,
              cursor: "pointer",
              fontFamily: "var(--font-sans)",
              fontSize: rem(12.5),
              fontWeight: selectedListKey === "ALL" ? 600 : 500,
              textAlign: "left",
            }}
          >
            <span>{t("tasks.all")}</span>
            <span style={{ fontFamily: "var(--font-mono)", fontSize: rem(11), color: colors.fg3 }}>
              {listCounts.ALL ?? 0}
            </span>
          </button>

          <button
            type="button"
            data-testid="list-switch-ODK"
            aria-current={selectedListKey === "ODK" ? "page" : undefined}
            onClick={() => setSelectedListKey("ODK")}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              padding: "7px 9px",
              borderRadius: 4,
              border: `1px solid ${selectedListKey === "ODK" ? colors.line : "transparent"}`,
              background: selectedListKey === "ODK" ? colors.bg2 : "transparent",
              color: selectedListKey === "ODK" ? colors.fg0 : colors.fg2,
              cursor: "pointer",
              fontFamily: "var(--font-sans)",
              fontSize: rem(12.5),
              fontWeight: selectedListKey === "ODK" ? 600 : 500,
              textAlign: "left",
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 }}>
              <span
                style={{
                  fontFamily: "var(--font-mono)",
                  fontSize: rem(10.5),
                  color: colors.fg3,
                }}
              >
                {personalList?.key ?? "ODK"}
              </span>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {t("tasks.personalLocal")}
              </span>
            </span>
            <span style={{ fontFamily: "var(--font-mono)", fontSize: rem(11), color: colors.fg3 }}>
              {listCounts.ODK ?? 0}
            </span>
          </button>
        </div>

        {/* Cloud team lists */}
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <div
            style={{
              padding: "0 9px",
              fontFamily: "var(--font-display)",
              fontSize: rem(10.5),
              fontWeight: 600,
              color: colors.fg3,
              letterSpacing: "0.02em",
            }}
          >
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
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  padding: "7px 9px",
                  borderRadius: 4,
                  border: `1px solid ${active ? colors.line : "transparent"}`,
                  background: active ? colors.bg2 : "transparent",
                  color: active ? colors.fg0 : colors.fg2,
                  cursor: "pointer",
                  fontFamily: "var(--font-sans)",
                  fontSize: rem(12.5),
                  fontWeight: active ? 600 : 500,
                  textAlign: "left",
                }}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                  <span
                    style={{
                      fontFamily: "var(--font-mono)",
                      fontSize: rem(10.5),
                      color: active ? "var(--color-brand, #4F46E5)" : colors.fg3,
                    }}
                  >
                    {list.key}
                  </span>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {list.name}
                  </span>
                </span>
                <span style={{ fontFamily: "var(--font-mono)", fontSize: rem(11), color: colors.fg3 }}>
                  {listCounts[list.key] ?? 0}
                </span>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Main task list pane */}
      <div style={{ display: "flex", flexDirection: "column", minWidth: 0, minHeight: 0 }}>
        {/* Header + status tabs on Coss muted CardFrame surface */}
        <header
          style={{
            display: "flex",
            flexDirection: "column",
            background: "transparent",
          }}
        >
          <div
            data-tauri-drag-region
            style={
              {
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                padding: "12px 18px 6px",
                flexWrap: "wrap",
                WebkitAppRegion: "drag",
              } as React.CSSProperties
            }
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <h2
                style={{
                  margin: 0,
                  fontFamily: "var(--font-sans)",
                  fontSize: rem(15),
                  fontWeight: 600,
                  color: colors.fg0,
                }}
              >
                {selectedListKey === "ALL"
                  ? t("tasks.all")
                  : selectedListKey === "ODK"
                    ? t("tasks.personalLocal")
                    : (listMap.get(selectedListKey)?.name ?? selectedListKey)}
              </h2>
              <span className="odk-chip" style={{ fontFamily: "var(--font-mono)", color: colors.fg2 }}>
                {t("tasks.count", { count: visibleTasks.length })}
              </span>
            </div>

            {searchQuery === undefined ? (
              <input
                type="search"
                className="odk-input"
                value={localQuery}
                onChange={(e) => setLocalQuery(e.target.value)}
                placeholder={t("nav.searchPlaceholder")}
                aria-label={t("nav.searchPlaceholder")}
                style={
                  {
                    width: 240,
                    height: 32,
                    fontSize: rem(13.5),
                    fontFamily: "var(--font-sans)",
                    WebkitAppRegion: "no-drag",
                  } as React.CSSProperties
                }
              />
            ) : null}
          </div>

          <div
            role="tablist"
            aria-label={isZh ? "任务状态筛选" : "Task status filter"}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 2,
              padding: "0 8px",
              minHeight: 34,
              overflowX: "auto",
            }}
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
                  className="odk-tab"
                  onClick={() => setStatusTab(tab.id)}
                  style={{
                    height: 34,
                    borderBottomColor: selected ? "var(--color-brand, #4F46E5)" : "transparent",
                  }}
                >
                  <span>{tab.label}</span>
                  <span className="odk-tab-meta">{statusCounts[tab.id]}</span>
                </button>
              );
            })}
          </div>
        </header>

        {/* Coss UI Inner White CardPanel (rounded-t-xl 12px) */}
        <div
          role="list"
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            margin: "0 -1px -1px 0",
            borderTop: `1px solid ${colors.lineSoft}`,
            borderRadius: "12px 12px 0 0",
            background: colors.bg2,
            backgroundClip: "padding-box",
            boxShadow: "0 -1px 2px rgb(0 0 0 / 0.02)",
          }}
        >
          {visibleTasks.length === 0 ? (
            <div
              style={{
                padding: "32px 16px",
                textAlign: "center",
                fontFamily: "var(--font-sans)",
                fontSize: rem(12.5),
                color: colors.fg3,
              }}
            >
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
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                    padding: "10px 14px",
                    background: colors.bg2,
                    borderBottom: `1px solid ${colors.lineSoft}`,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 12,
                      flexWrap: "wrap",
                    }}
                  >
                    {/* Left: status dot + monospace ref + title + quiet origin tag */}
                    <div
                      onClick={() => onSelectTask?.(task)}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        flex: "1 1 280px",
                        minWidth: 0,
                        cursor: onSelectTask ? "pointer" : "default",
                      }}
                    >
                      <span
                        className={statusDotClass(task.status)}
                        title={statusLabel(task.status, isZh)}
                        aria-label={statusLabel(task.status, isZh)}
                      />
                      <span
                        style={{
                          fontFamily: "var(--font-mono)",
                          fontSize: rem(11.5),
                          fontWeight: 600,
                          color: colors.fg1,
                          flexShrink: 0,
                        }}
                      >
                        {task.ref}
                      </span>
                      <span
                        style={{
                          fontFamily: "var(--font-sans)",
                          fontSize: rem(13),
                          fontWeight: 500,
                          color: colors.fg0,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {task.title}
                      </span>
                      <span
                        className="odk-chip"
                        style={{
                          flexShrink: 0,
                          color: colors.fg3,
                          borderColor: colors.lineSoft,
                          background: colors.bg1,
                        }}
                      >
                        {promotable
                          ? isZh
                            ? "本地 ODK"
                            : "Local ODK"
                          : `${task.listKey}${originList ? ` · ${originList.name}` : ""}`}
                      </span>
                    </div>

                    {/* Right: active Agent status dot + Move to Cloud + Open/Start Chat */}
                    <div
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 8,
                        flexShrink: 0,
                        flexWrap: "wrap",
                      }}
                    >
                      {task.agentName || task.machineName ? (
                        <span
                          className="odk-chip"
                          style={{
                            color: colors.fg2,
                            borderColor: colors.lineSoft,
                          }}
                        >
                          <span
                            className={task.agentName ? "odk-dot run" : "odk-dot"}
                            aria-hidden="true"
                          />
                          <span style={{ fontFamily: "var(--font-mono)" }}>
                            {task.agentName ?? task.machineName}
                          </span>
                        </span>
                      ) : null}

                      {promotable ? (
                        <button
                          type="button"
                          data-testid={`move-to-cloud-${task.ref}`}
                          className="odk-btn odk-btn--xs odk-btn--secondary"
                          onClick={() => {
                            if (cloudTeamLists.length === 1 && cloudTeamLists[0]) {
                              handlePromoteSelect(task, cloudTeamLists[0].key);
                            } else {
                              setPromotingTaskId((prev) => (prev === task.id ? null : task.id));
                            }
                          }}
                          style={{ textTransform: "none", gap: 4 }}
                        >
                          <ArrowUpRight size={12} strokeWidth={1.75} />
                          <span>{t("tasks.moveToCloud")}</span>
                        </button>
                      ) : null}

                      <button
                        type="button"
                        data-testid={`chat-action-${task.ref}`}
                        className="odk-btn odk-btn--xs odk-btn--ghost"
                        onClick={() => onOpenChat?.(task)}
                        style={{
                          textTransform: "none",
                          gap: 5,
                          borderColor: colors.lineSoft,
                          color: colors.fg1,
                        }}
                      >
                        <MessageSquare size={12} strokeWidth={1.75} />
                        <span>{hasActiveChat ? t("tasks.openChat") : t("tasks.startChat")}</span>
                      </button>
                    </div>
                  </div>

                  {/* Inline target Cloud list picker when promoting an ODK-* task */}
                  {promotable && showPromotePicker && cloudTeamLists.length > 0 ? (
                    <div
                      data-testid={`promote-picker-${task.ref}`}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        padding: "7px 10px",
                        borderRadius: 4,
                        background: colors.bg1,
                        border: `1px solid ${colors.lineSoft}`,
                        flexWrap: "wrap",
                      }}
                    >
                      <span
                        style={{
                          fontFamily: "var(--font-sans)",
                          fontSize: rem(11.5),
                          color: colors.fg2,
                        }}
                      >
                        {isZh ? "选择目标云端清单：" : "Select destination Cloud list:"}
                      </span>
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        {cloudTeamLists.map((dest) => (
                          <button
                            key={dest.id}
                            type="button"
                            className="odk-chip"
                            onClick={() => handlePromoteSelect(task, dest.key)}
                            style={{
                              cursor: "pointer",
                              color: colors.fg0,
                              background: colors.bg2,
                            }}
                          >
                            <Plus size={11} strokeWidth={1.75} />
                            <span>
                              {dest.key} · {dest.name}
                            </span>
                          </button>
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
  { id: "mac-studio-m3", name: "mac-studio-m3", online: true, relayMode: "direct", lastSeen: "now" },
  { id: "linux-dev-01", name: "linux-dev-01", online: true, relayMode: "encrypted", lastSeen: "2m ago" },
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
    <section
      data-testid="no-hub-degraded-view"
      aria-label={isZh ? "未检测到本地 Hub" : "No local Hub connected"}
      className={`odk-confirm ${className ?? ""}`.trim()}
      style={{
        maxWidth: 580,
        width: "100%",
        margin: "0 auto",
      }}
    >
      <div className="odk-confirm-hd">
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span className="odk-dot wa" aria-hidden="true" />
          <span>{isZh ? "尚未连接到计算节点（No-Hub 模式）" : "No compute node connected"}</span>
        </div>
        <span className="odk-chip">{t("relay.notConnected")}</span>
      </div>

      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 14,
          padding: "14px 14px 12px",
          background: colors.bg1,
        }}
      >
        <p
          style={{
            margin: 0,
            fontFamily: "var(--font-sans)",
            fontSize: rem(12.5),
            lineHeight: 1.5,
            color: colors.fg2,
          }}
        >
          {isZh
            ? "选择账号下可达机器、开启本机节点，或输入 6 位局域网配对码立即接入。"
            : "Connect to a reachable machine on your account, enable this device as a local node, or enter a 6-digit LAN pair code."}
        </p>

        {/* Account reachable machines */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            background: colors.bg2,
            border: `1px solid ${colors.lineSoft}`,
            borderRadius: 6,
            overflow: "hidden",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "7px 10px",
              borderBottom: `1px solid ${colors.lineSoft}`,
              fontFamily: "var(--font-display)",
              fontSize: rem(11),
              color: colors.fg3,
            }}
          >
            <span>{isZh ? "账号下可达机器" : "Reachable account machines"}</span>
            <span style={{ fontFamily: "var(--font-mono)" }}>{machines.length}</span>
          </div>

          {machines.map((machine, idx) => (
            <div
              key={machine.id}
              data-testid={`reachable-machine-${machine.id}`}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                padding: "9px 10px",
                borderTop: idx > 0 ? `1px solid ${colors.lineSoft}` : 0,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                <span className={machine.online ? "odk-dot ok" : "odk-dot"} aria-hidden="true" />
                <Laptop size={13} strokeWidth={1.75} style={{ color: colors.fg2, flexShrink: 0 }} />
                <span
                  style={{
                    fontFamily: "var(--font-mono)",
                    fontSize: rem(12),
                    fontWeight: 500,
                    color: colors.fg0,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {machine.name}
                </span>
                {machine.relayMode ? (
                  <span className="odk-chip">
                    {machine.relayMode === "direct" ? t("relay.direct") : t("relay.encrypted")}
                  </span>
                ) : null}
              </div>

              <button
                type="button"
                className="odk-btn odk-btn--xs odk-btn--secondary"
                disabled={!machine.online}
                onClick={() => onConnectMachine?.(machine.id)}
                style={{ textTransform: "none" }}
              >
                {isZh ? "连接" : "Connect"}
              </button>
            </div>
          ))}
        </div>

        {/* Enable local node + 6-digit LAN pair code */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
            gap: 10,
          }}
        >
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              gap: 10,
              padding: 12,
              background: colors.bg2,
              border: `1px solid ${colors.lineSoft}`,
              borderRadius: 6,
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  fontFamily: "var(--font-display)",
                  fontSize: rem(12),
                  fontWeight: 600,
                  color: colors.fg0,
                }}
              >
                <Server size={13} strokeWidth={1.75} />
                <span>{isZh ? "启用本机节点" : "Enable local node"}</span>
              </div>
              <p
                style={{
                  margin: 0,
                  fontFamily: "var(--font-sans)",
                  fontSize: rem(11.5),
                  lineHeight: 1.45,
                  color: colors.fg3,
                }}
              >
                {isZh
                  ? "在本机直接启动 OffDesk 节点，立即可用本地 Agent、文件与终端。"
                  : "Start the local OffDesk daemon on this machine for instant local Agents, Files, and Terminal."}
              </p>
            </div>
            <button
              type="button"
              data-testid="enable-local-node-btn"
              className="odk-btn odk-btn--sm odk-btn--primary"
              onClick={onEnableLocalNode}
              style={{ textTransform: "none", width: "100%" }}
            >
              {isZh ? "启动本机节点" : "Enable local node"}
            </button>
          </div>

          <form
            onSubmit={handlePairSubmit}
            style={{
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              gap: 10,
              padding: 12,
              background: colors.bg2,
              border: `1px solid ${colors.lineSoft}`,
              borderRadius: 6,
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 6,
                }}
              >
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    fontFamily: "var(--font-display)",
                    fontSize: rem(12),
                    fontWeight: 600,
                    color: colors.fg0,
                  }}
                >
                  <Wifi size={13} strokeWidth={1.75} />
                  <span>{isZh ? "6 位局域网配对码" : "6-digit LAN pair code"}</span>
                </span>
                <span
                  data-testid="lan-pair-code-display"
                  className="odk-chip"
                  style={{ fontFamily: "var(--font-mono)", fontWeight: 600, color: colors.fg0 }}
                >
                  {formatSixDigitCode(pairCode)}
                </span>
              </div>
              <input
                type="text"
                inputMode="numeric"
                maxLength={7}
                className="odk-input"
                value={formatSixDigitCode(inputCode)}
                onChange={(e) => setInputCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder={isZh ? "输入 6 位配对码（如 482 917）" : "Enter 6-digit code (e.g. 482 917)"}
                aria-label={isZh ? "6 位局域网配对码" : "6-digit LAN pair code"}
                style={{ height: 34, fontFamily: "var(--font-mono)", letterSpacing: "0.08em" }}
              />
            </div>

            <button
              type="submit"
              data-testid="lan-pair-submit-btn"
              className="odk-btn odk-btn--sm odk-btn--secondary"
              disabled={normalizedDigits.length !== 6}
              style={{ textTransform: "none", width: "100%", gap: 6 }}
            >
              <KeyRound size={12} strokeWidth={1.75} />
              <span>{isZh ? "使用配对码连接" : "Pair over LAN"}</span>
            </button>
          </form>
        </div>
      </div>
    </section>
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
    <section
      data-testid="logged-out-cloud-card"
      aria-label={isZh ? "未登录云端" : "Cloud signed out"}
      className={`odk-confirm ${className ?? ""}`.trim()}
      style={{
        maxWidth: 520,
        width: "100%",
        margin: "0 auto",
      }}
    >
      <div className="odk-confirm-hd">
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Cloud size={14} strokeWidth={1.75} style={{ color: colors.fg2 }} />
          <span>{isZh ? "连接 OffDesk 云端以同步团队清单" : "Connect OffDesk Cloud for team lists"}</span>
        </div>
        <span className="odk-chip">offdesk.so</span>
      </div>

      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 12,
          padding: "14px",
          background: colors.bg1,
        }}
      >
        <p
          style={{
            margin: 0,
            fontFamily: "var(--font-sans)",
            fontSize: rem(12.5),
            lineHeight: 1.55,
            color: colors.fg2,
          }}
        >
          {isZh
            ? "登录后可跨设备访问云端多清单（OFF、ZAL、MKT）、文档与实时画布，并将本地 ODK-* 任务一键移至云端。"
            : "Sign in to sync multi-team Cloud task lists (OFF, ZAL, MKT), Docs, and Live Canvases across devices, and promote local ODK-* tasks."}
        </p>

        {/* Actions */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            data-testid="sign-in-offdesk-btn"
            className="odk-btn odk-btn--sm odk-btn--primary"
            onClick={onSignInCloud}
            style={{ textTransform: "none" }}
          >
            {isZh ? "登录 offdesk.so" : "Sign in to offdesk.so"}
          </button>

          <button
            type="button"
            data-testid="connect-self-hosted-btn"
            className="odk-btn odk-btn--sm odk-btn--secondary"
            onClick={() => {
              if (!showSelfHostedForm && !onConnectSelfHosted) {
                setShowSelfHostedForm(true);
              } else {
                setShowSelfHostedForm((prev) => !prev);
              }
            }}
            style={{ textTransform: "none", gap: 6 }}
          >
            <Server size={12} strokeWidth={1.75} />
            <span>{isZh ? "连接自托管服务器" : "Connect self-hosted server"}</span>
          </button>
        </div>

        {showSelfHostedForm ? (
          <form
            onSubmit={handleSelfHostedSubmit}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              paddingTop: 2,
            }}
          >
            <input
              type="url"
              className="odk-input"
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
              placeholder="https://offdesk.internal.company"
              aria-label={isZh ? "自托管服务器地址" : "Self-hosted server URL"}
              style={{ height: 34, fontSize: rem(12) }}
            />
            <button
              type="submit"
              className="odk-btn odk-btn--sm odk-btn--secondary"
              disabled={!serverUrl.trim()}
              style={{ textTransform: "none", flexShrink: 0 }}
            >
              {isZh ? "连接" : "Connect"}
            </button>
          </form>
        ) : null}

        {/* Reassurance strip: Local Agents, Files, and Terminal keep working */}
        <div
          data-testid="local-capabilities-note"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "9px 10px",
            borderRadius: 4,
            background: colors.bg2,
            border: `1px solid ${colors.lineSoft}`,
            fontFamily: "var(--font-sans)",
            fontSize: rem(12),
            color: colors.fg1,
          }}
        >
          <span className="odk-dot ok" aria-hidden="true" />
          <Terminal size={13} strokeWidth={1.75} style={{ color: colors.fg2, flexShrink: 0 }} />
          <span>
            {isZh
              ? "未登录云端不影响本地工作：本地 Agents、文件浏览与终端均持续离线可用。"
              : "Local Agents, Files, and Terminal continue working normally without signing in."}
          </span>
          <ShieldCheck
            size={13}
            strokeWidth={1.75}
            style={{ color: colors.fg3, marginLeft: "auto", flexShrink: 0 }}
          />
        </div>
      </div>
    </section>
  );
}

export default CloudMultiListView;
