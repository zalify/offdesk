import type { CloudTaskItem, CloudTaskList } from "@offdesk/shared";
import { findPersonalTaskList, LOCAL_PERSONAL_LIST_ID } from "./personalTaskList";

/** The id of the person's own list among these. */
export function personalTaskListId(lists: readonly CloudTaskList[]): string {
  return findPersonalTaskList(lists)?.id ?? LOCAL_PERSONAL_LIST_ID;
}

/**
 * The id of the list a task is in. Lists are matched by id only: the start of a task's number
 * (`OFF` in OFF-12) is what people read, it can be renamed, tasks keep older ones, and two
 * organizations can use the same.
 */
export function taskListId(
  task: Pick<CloudTaskItem, "listId" | "teamId">,
  personalListId: string,
): string {
  return task.listId ?? task.teamId ?? personalListId;
}

/** Whether a task from Cloud is in this Cloud list. */
export function isInCloudList(
  task: Pick<CloudTaskItem, "teamId">,
  list: Pick<CloudTaskList, "id" | "kind">,
): boolean {
  return list.kind === "personal" ? !task.teamId : task.teamId === list.id;
}

/**
 * Tasks in the order of their lists, each list's own order kept as it came. Which list
 * answered first then moves nothing: a refresh that brings no change leaves every row in place.
 */
export function orderTasksByList<T extends Pick<CloudTaskItem, "teamId">>(
  tasks: readonly T[],
  lists: readonly Pick<CloudTaskList, "id" | "kind">[],
): T[] {
  const personalAt = lists.findIndex((list) => list.kind === "personal");
  const teamAt = new Map<string, number>();
  lists.forEach((list, index) => {
    if (list.kind !== "personal" && !teamAt.has(list.id)) teamAt.set(list.id, index);
  });
  const rank = (task: T) =>
    task.teamId ? (teamAt.get(task.teamId) ?? lists.length) : personalAt < 0 ? -1 : personalAt;
  return tasks
    .map((task, index) => ({ task, index, rank: rank(task) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.task);
}
