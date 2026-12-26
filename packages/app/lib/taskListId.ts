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
