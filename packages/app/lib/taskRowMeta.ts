import type { CloudTaskStatus } from "@offdesk/shared";
import { taskStatusLabel } from "./taskStatus";

/** Who is on a task, as its row says it. */
export interface TaskRowPerson {
  name: string;
  /** The person looking at the list: said as "you", or left out. */
  isMe?: boolean;
  /** An agent on this Hub, which can be at work on it. */
  isAgent?: boolean;
}

/**
 * The words after a task's ref in the list: whose move it is. A task nobody has started on
 * says only who has it, since its icon and group already say the rest.
 */
export function taskRowMeta(
  status: CloudTaskStatus,
  person: TaskRowPerson | null,
  isZh: boolean,
): string {
  const other = person && !person.isMe ? person.name : null;
  switch (status) {
    case "in-review":
      // An agent hands its work to the person who gave it
      if (!other || person?.isAgent) return isZh ? "等你审核" : "Waiting for your review";
      return `${other} · ${taskStatusLabel(status, isZh)}`;
    case "in-progress":
      if (!other) return taskStatusLabel(status, isZh);
      return isZh ? `${other} 在做` : `${other} is on it`;
    default:
      return other ?? "";
  }
}
