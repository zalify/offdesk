import { RefreshCw } from "lucide-react";
import type { CloudTaskStatus } from "@offdesk/shared";
import { useI18n } from "@/lib/i18n";
import {
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
} from "@/components/odk-ui";

export function TaskStatusIcon({ status, size = 15 }: { status: CloudTaskStatus; size?: number }) {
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
          <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.5" />
          <path d="M8 3.75A4.25 4.25 0 0 0 8 12.25Z" fill="currentColor" />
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
          <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.5" />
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
          <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      );
  }
}

export interface TaskListChoice {
  /** The list's id, or `ALL`. */
  key: string;
  /** Its short key, e.g. ACM; none for "all". */
  code?: string;
  name: string;
  count: number;
}

/** What the page's name opens: the lists, how the tasks are grouped, and reading them again. */
export function TaskListMenuItems({
  lists,
  selectedKey,
  onSelectList,
  groupBy,
  onGroupBy,
  onRefresh,
  refreshing = false,
}: {
  lists: readonly TaskListChoice[];
  selectedKey: string;
  onSelectList: (key: string) => void;
  groupBy: "due_date" | "status";
  onGroupBy: (next: "due_date" | "status") => void;
  onRefresh?: () => void;
  refreshing?: boolean;
}) {
  const isZh = useI18n().locale === "zh-CN";
  return (
    <>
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
                  data-testid={`tasks-list-${list.code ?? list.key}`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="min-w-0 truncate">{list.name}</span>
                    {list.code ? (
                      <span className="shrink-0 text-xs text-muted-foreground">{list.code}</span>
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
    </>
  );
}
