import type { CloudTaskItem, CloudTaskList, CloudTaskStatus } from "@offdesk/shared";

function isEndedStatus(status: CloudTaskStatus): boolean {
  return status === "done" || status === "canceled";
}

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
    if (openOnly && isEndedStatus(task.status)) continue;
    counts.ALL += 1;
    counts[task.listKey] = (counts[task.listKey] ?? 0) + 1;
  }

  return counts;
}
