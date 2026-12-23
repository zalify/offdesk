import React from "react";
import { Ban, RotateCcw } from "lucide-react";
import type { TaskCancelScope } from "@/lib/taskStatus";
import {
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
} from "@/components/odk-ui";

export interface TaskCancelMenuItemsProps {
  /** Whether the task is canceled: then it can only be reopened. */
  canceled: boolean;
  /** Whether canceling can skip just this one (a repeating Cloud task). */
  repeats: boolean;
  isZh: boolean;
  onCancel: (scope?: TaskCancelScope) => void;
  onReopen: () => void;
}

/**
 * "Cancel task" for a status menu or a ⋯ menu: "Reopen" once it is canceled, and for a
 * repeating task the choice between this one and all of them.
 */
export function TaskCancelMenuItems({
  canceled,
  repeats,
  isZh,
  onCancel,
  onReopen,
}: TaskCancelMenuItemsProps) {
  if (canceled) {
    return (
      <MenuItem onClick={onReopen} data-testid="task-reopen">
        <RotateCcw size={14} strokeWidth={1.8} />
        <span>{isZh ? "重新打开" : "Reopen"}</span>
      </MenuItem>
    );
  }
  if (!repeats) {
    return (
      <MenuItem onClick={() => onCancel()} data-testid="task-cancel">
        <Ban size={14} strokeWidth={1.8} />
        <span>{isZh ? "取消任务" : "Cancel task"}</span>
      </MenuItem>
    );
  }
  return (
    <MenuGroup>
      <MenuGroupLabel>{isZh ? "取消重复任务" : "Cancel repeating task"}</MenuGroupLabel>
      <MenuItem onClick={() => onCancel("this")} data-testid="task-cancel-this">
        <Ban size={14} strokeWidth={1.8} />
        <span>{isZh ? "只取消这次" : "Only this one"}</span>
      </MenuItem>
      <MenuItem onClick={() => onCancel("series")} data-testid="task-cancel-series">
        <Ban size={14} strokeWidth={1.8} />
        <span>{isZh ? "以后都不做了" : "This and all future ones"}</span>
      </MenuItem>
    </MenuGroup>
  );
}
