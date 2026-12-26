import type { CloudTaskItem, LocalAgentTaskRecord } from "@offdesk/shared";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";
import { splitTaskRef } from "./imInboxModel";
import type { WorkItem, WorkItemStatus } from "./terminalBotsApi";

/** A task a conversation is about, as the way there shows it. */
export interface ChatTask {
  /** `OFF-12` */
  ref: string;
  /** Null while the task itself isn't loaded. */
  title: string | null;
  /** Its id on Offdesk Cloud, when known. */
  taskId: string | null;
  /** How the agent is doing on it, where it keeps that. */
  status: WorkItemStatus | null;
}

const STATUS_ORDER: readonly WorkItemStatus[] = [
  "needs_you",
  "working",
  "review",
  "waiting",
  "planned",
];

const STATUS_WORDS: Record<WorkItemStatus, [zh: string, en: string]> = {
  needs_you: ["等你", "Needs you"],
  working: ["进行中", "In progress"],
  review: ["待审核", "In review"],
  waiting: ["等外部", "Waiting"],
  planned: ["未开始", "Not started"],
  done: ["已完成", "Done"],
  canceled: ["已取消", "Canceled"],
};

export function chatTaskStatusWord(status: WorkItemStatus, isZh: boolean): string {
  const words = STATUS_WORDS[status];
  return words ? words[isZh ? 0 : 1] : status;
}

/**
 * The tasks a conversation leads to: the one it was started from, and on an agent's own chat
 * also what that agent has open. A number that is no task anyone here can open is left out: a
 * conversation has a number of its own (`ODK-3`), and a title can start with one.
 */
export function chatTasks({
  thread,
  agent,
  isOwn,
  items,
  tasks,
  listKeys,
}: {
  thread: Pick<LocalAgentTaskRecord, "id" | "ref" | "title" | "cloudBinding">;
  agent: Pick<PrecisionAgentMember, "id" | "sessionTaskRefs"> | null;
  /** It is the agent's own chat, not one it has about a task. */
  isOwn: boolean;
  items: readonly WorkItem[];
  tasks: readonly Pick<CloudTaskItem, "id" | "ref" | "title">[];
  /** The task lists there are, by the start of their numbers: OFF. */
  listKeys: readonly string[];
}): ChatTask[] {
  const found = new Map<string, ChatTask>();
  const taskByRef = new Map(tasks.map((task) => [task.ref.toUpperCase(), task]));
  const itemByRef = new Map<string, WorkItem>();
  for (const item of items) {
    const ref = (item.cloud_ref ?? item.ref)?.toUpperCase();
    if (ref) itemByRef.set(ref, item);
  }
  const lists = new Set(listKeys.map((key) => key.toUpperCase()));

  const add = (raw: string | null | undefined) => {
    const ref = raw?.trim().toUpperCase();
    if (!ref || found.has(ref)) return;
    const task = taskByRef.get(ref);
    const item = itemByRef.get(ref);
    if (!task && !item) {
      const named = lists.has(ref.slice(0, ref.lastIndexOf("-")));
      if (!named || ref === thread.ref.toUpperCase()) return;
    }
    found.set(ref, {
      ref,
      title: task?.title ?? item?.title ?? null,
      taskId: task?.id ?? item?.cloud_task_id ?? null,
      status: item?.status ?? null,
    });
  };

  add(agent?.sessionTaskRefs?.[thread.id]);
  add(thread.cloudBinding?.cloudRef);
  if (!isOwn) {
    add(splitTaskRef(thread.title).ref);
    // It is about one task: the link counts for more than what its title starts with
    return [...found.values()].slice(0, 1);
  }
  if (!agent) return [...found.values()];
  // One that is only on this Hub opens too, being on the tasks page
  const refOf = (item: WorkItem) => {
    if (item.cloud_ref) return item.cloud_ref;
    return item.ref && taskByRef.has(item.ref.toUpperCase()) ? item.ref : null;
  };
  const open = items
    .filter(
      (item) =>
        item.bot_id === agent.id &&
        Boolean(refOf(item)) &&
        STATUS_ORDER.includes(item.status),
    )
    .sort(
      (a, b) =>
        STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) ||
        b.updated_at - a.updated_at,
    );
  for (const item of open) add(refOf(item));
  return [...found.values()];
}
