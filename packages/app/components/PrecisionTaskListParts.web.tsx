import React from "react";
import { ChevronDown, ChevronRight, Loader2, Plus, RefreshCw, Search } from "lucide-react";
import type { CloudTaskStatus } from "@offdesk/shared";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import {
  IconButton,
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
  SearchInput,
  UnstyledAction,
} from "@/components/odk-ui";
import type { InboxDensity } from "./PrecisionInboxParts.web";

export function TaskStatusIcon({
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

/** How a shell places the tasks page: what surrounds the list, and whether the task is beside it. */
export interface TasksPageLayout {
  split: boolean;
  density: InboxDensity;
  headerLeading?: React.ReactNode;
  listFooter?: React.ReactNode;
  listClassName?: string;
  onNewTask?: () => void;
}

export interface TaskListChoice {
  key: string;
  /** Its short key, e.g. ACM; none for "all". */
  code?: string;
  name: string;
  count: number;
}

/**
 * One row over the task list, like the one over the messages: the list being shown (its name
 * opens the other lists and how they are grouped), search and +.
 */
export function TaskListHeader({
  leading,
  density,
  lists,
  selectedKey,
  onSelectList,
  groupBy,
  onGroupBy,
  onRefresh,
  refreshing = false,
  query,
  onQueryChange,
  onNewTask,
}: {
  /** The avatar, where the shell has no rail for it. */
  leading?: React.ReactNode;
  density: InboxDensity;
  lists: readonly TaskListChoice[];
  selectedKey: string;
  onSelectList: (key: string) => void;
  groupBy: "due_date" | "status";
  onGroupBy: (next: "due_date" | "status") => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  /** `undefined` when the page around it has the search. */
  query?: string;
  onQueryChange?: (next: string) => void;
  onNewTask?: () => void;
}) {
  const { locale, t } = useI18n();
  const isZh = locale === "zh-CN";
  const touch = density === "touch";
  const [searchOpen, setSearchOpen] = React.useState(false);
  const selected = lists.find((list) => list.key === selectedKey);
  const showsAll = selectedKey === "ALL" || !selected;
  const closeSearch = () => {
    setSearchOpen(false);
    onQueryChange?.("");
  };
  const buttonSize = touch ? "icon-lg" : "icon-sm";
  return (
    <div data-testid="tasks-list-header" className="shrink-0">
      <div
        data-tauri-drag-region
        className={cn(
          "box-border flex h-[52px] w-full items-center",
          touch ? "gap-1.5 pr-2 pl-3" : "gap-0.5 pr-2 pl-1.5",
        )}
      >
        {leading}
        <h2 className="m-0 min-w-0 flex-1">
          <Menu>
            <MenuTrigger
              data-testid="tasks-list-menu"
              className={cn(
                "group/title inline-flex max-w-full cursor-pointer items-center gap-1 rounded-lg px-2 text-left font-semibold text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-accent",
                touch ? "h-9 text-[17px]" : "h-8 text-[15px]",
              )}
            >
              <span className="min-w-0 truncate">
                {showsAll ? t("nav.tasks") : selected.name}
              </span>
              <ChevronDown
                size={touch ? 16 : 14}
                strokeWidth={2}
                aria-hidden="true"
                className="shrink-0 text-muted-foreground"
              />
            </MenuTrigger>
            <MenuPopup align="start" className="w-60">
              {lists.length > 1 ? (
                <>
                  <MenuGroup>
                    <MenuGroupLabel>{isZh ? "列表" : "Lists"}</MenuGroupLabel>
                    <MenuRadioGroup value={selectedKey} onValueChange={(key) => onSelectList(String(key))}>
                      {lists.map((list) => (
                        <MenuRadioItem
                          key={list.key}
                          value={list.key}
                          closeOnClick
                          data-testid={`tasks-list-${list.key}`}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <span className="min-w-0 truncate">{list.name}</span>
                            {list.code ? (
                              <span className="shrink-0 text-xs text-muted-foreground">
                                {list.code}
                              </span>
                            ) : null}
                            <span className="ml-auto shrink-0 pl-2 text-xs tabular-nums text-muted-foreground">
                              {list.count}
                            </span>
                          </span>
                        </MenuRadioItem>
                      ))}
                    </MenuRadioGroup>
                  </MenuGroup>
                  <MenuSeparator />
                </>
              ) : null}
              <MenuGroup>
                <MenuGroupLabel>{isZh ? "分组" : "Group by"}</MenuGroupLabel>
                <MenuRadioGroup
                  value={groupBy}
                  onValueChange={(next) => onGroupBy(next as "due_date" | "status")}
                >
                  <MenuRadioItem value="due_date" closeOnClick>
                    {isZh ? "按日期" : "Due date"}
                  </MenuRadioItem>
                  <MenuRadioItem value="status" closeOnClick>
                    {isZh ? "按状态" : "Status"}
                  </MenuRadioItem>
                </MenuRadioGroup>
              </MenuGroup>
              {onRefresh ? (
                <>
                  <MenuSeparator />
                  <MenuItem onClick={onRefresh} disabled={refreshing}>
                    <RefreshCw />
                    <span>{isZh ? "刷新" : "Refresh"}</span>
                  </MenuItem>
                </>
              ) : null}
            </MenuPopup>
          </Menu>
        </h2>
        {refreshing ? (
          <Loader2
            size={14}
            aria-label={isZh ? "正在刷新" : "Refreshing"}
            className="mr-1 shrink-0 animate-spin text-muted-foreground"
          />
        ) : null}
        {query !== undefined ? (
          <IconButton
            variant="ghost"
            size={buttonSize}
            active={searchOpen}
            aria-pressed={searchOpen}
            aria-label={isZh ? "搜索任务" : "Search tasks"}
            title={isZh ? "搜索任务" : "Search tasks"}
            data-testid="tasks-search-toggle"
            onClick={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
          >
            <Search size={touch ? 19 : 16} strokeWidth={1.8} />
          </IconButton>
        ) : null}
        {onNewTask ? (
          <IconButton
            variant="ghost"
            size={buttonSize}
            aria-label={isZh ? "新建任务" : "New task"}
            title={isZh ? "新建任务 (⌘T)" : "New task (⌘T)"}
            data-testid="tasks-new"
            onClick={onNewTask}
          >
            <Plus size={touch ? 21 : 18} strokeWidth={1.8} />
          </IconButton>
        ) : null}
      </div>
      {searchOpen && query !== undefined ? (
        <div className={cn("pb-2", touch ? "px-3.5 pt-0.5" : "px-2.5")}>
          <SearchInput
            size={touch ? undefined : "sm"}
            value={query}
            onChange={(e) => onQueryChange?.(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") closeSearch();
            }}
            placeholder={isZh ? "搜索任务" : "Search tasks"}
            aria-label={isZh ? "搜索任务" : "Search tasks"}
            autoFocus
            data-testid="tasks-search"
          />
        </div>
      ) : null}
    </div>
  );
}

/** A group's name. Only the ended ones fold: there is nothing left to do in them. */
export function TaskGroupHeading({
  groupKey,
  label,
  count,
  danger = false,
  foldable,
  collapsed,
  density,
  onToggle,
}: {
  groupKey: string;
  label: string;
  count: number;
  danger?: boolean;
  foldable: boolean;
  collapsed: boolean;
  density: InboxDensity;
  onToggle: (key: string) => void;
}) {
  const touch = density === "touch";
  if (!foldable) {
    return (
      <h3
        data-testid={`task-group-${groupKey}`}
        className={cn(
          "m-0 shrink-0 font-normal",
          danger ? "text-danger" : "text-muted-foreground",
          touch ? "px-[18px] pt-3 pb-1 text-xs" : "px-3.5 pt-2.5 pb-1 text-[11.5px]",
        )}
      >
        {label}
      </h3>
    );
  }
  const Chevron = collapsed ? ChevronRight : ChevronDown;
  return (
    <UnstyledAction
      data-testid={`task-group-toggle-${groupKey}`}
      aria-expanded={!collapsed}
      onClick={() => onToggle(groupKey)}
      className={cn(
        "flex shrink-0 items-center text-left text-muted-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        touch
          ? "mx-2 mt-1.5 min-h-11 gap-1.5 rounded-xl px-2.5 text-[13px]"
          : "mx-1.5 mt-1.5 min-h-8 gap-1.5 rounded-[10px] px-2 text-xs",
      )}
    >
      <Chevron size={touch ? 15 : 13} strokeWidth={2} aria-hidden="true" className="shrink-0" />
      <span className="min-w-0 truncate">{label}</span>
      <span className="tabular-nums">{count}</span>
    </UnstyledAction>
  );
}

/** One task: its status, the title, then the ref, whose move it is, and the date. */
export function TaskListRow({
  taskRef,
  title,
  meta,
  due,
  dueTitle,
  ended,
  active,
  density,
  badge,
  statusControl,
  onOpen,
}: {
  taskRef: string;
  title: string;
  meta: string;
  due: { label: string; tone: string } | null;
  dueTitle?: string;
  ended: boolean;
  active: boolean;
  density: InboxDensity;
  badge?: React.ReactNode;
  /** The status icon, with its menu where the status can be changed. */
  statusControl: React.ReactNode;
  onOpen: () => void;
}) {
  const touch = density === "touch";
  return (
    <div
      role="listitem"
      data-testid={`task-row-${taskRef}`}
      data-active={active ? "" : undefined}
      className={cn(
        "relative flex shrink-0 items-start transition-colors",
        touch ? "mx-2 rounded-xl pl-1" : "mx-1.5 rounded-[10px] pl-0.5",
        active ? "bg-brand/10" : "hover:bg-accent active:bg-accent",
      )}
    >
      <span className={cn("flex shrink-0", touch ? "pt-[3px]" : "pt-[3px]")}>{statusControl}</span>
      <UnstyledAction
        onClick={onOpen}
        aria-current={active ? "true" : undefined}
        className={cn(
          "flex min-w-0 flex-1 flex-col rounded-[inherit] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          touch ? "gap-1 py-[9px] pr-2.5 pl-1" : "gap-[3px] py-2 pr-2 pl-0.5",
        )}
      >
        <span className="flex min-w-0 max-w-full items-center gap-1.5">
          <span
            className={cn(
              "min-w-0 truncate font-medium leading-tight",
              touch ? "text-[15px]" : "text-[13.5px]",
              ended ? "text-muted-foreground line-through" : "text-foreground",
            )}
          >
            {title}
          </span>
          {badge}
        </span>
        <span
          className={cn(
            "flex w-full min-w-0 items-center gap-2 leading-tight text-muted-foreground",
            touch ? "min-h-[18px] text-[13px]" : "min-h-4 text-xs",
          )}
        >
          <span className="min-w-0 flex-1 truncate">
            {taskRef}
            {meta ? ` · ${meta}` : ""}
          </span>
          {due ? (
            <span
              title={dueTitle}
              className={cn(
                "shrink-0 tabular-nums",
                due.tone === "overdue" && "text-danger",
              )}
            >
              {due.label}
            </span>
          ) : null}
        </span>
      </UnstyledAction>
    </div>
  );
}

/** Stands where the task goes on wide screens until one is picked. */
export function TaskDetailPlaceholder() {
  const { locale } = useI18n();
  return (
    <div
      data-testid="task-detail-placeholder"
      className="flex h-full flex-1 items-center justify-center px-6 text-center text-sm text-muted-foreground"
    >
      {locale === "zh-CN" ? "选一个任务，在这里看详情" : "Pick a task to see it here"}
    </div>
  );
}
