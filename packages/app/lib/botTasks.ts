/**
 * What a Bot keeps about a task on the Hub (a work item), as the tasks page shows it: a Hub
 * without Cloud has its Bots' tasks nowhere else.
 */
import type { CloudTaskItem, CloudTaskStatus } from "@offdesk/shared";
import type { ItemCommentInfo } from "@/lib/api";
import {
  acceptWorkItem,
  patchWorkItem,
  type WorkItem,
  type WorkItemEvent,
  type WorkItemStatus,
} from "@/lib/terminalBotsApi";
import { workItemEventView } from "@/lib/workItemEvents";

const DAY_MS = 86_400_000;
/** A closed task leaves the list after this long, as on Cloud. */
const CLOSED_SHOWN_MS = 14 * DAY_MS;

export function taskStatusOfItem(status: WorkItemStatus): CloudTaskStatus {
  switch (status) {
    case "planned":
      return "not-started";
    case "review":
      return "in-review";
    case "done":
    case "canceled":
      return status;
    default:
      return "in-progress";
  }
}

export const itemStatusOfTask: Record<CloudTaskStatus, WorkItemStatus> = {
  "not-started": "planned",
  "in-progress": "working",
  "in-review": "review",
  done: "done",
  canceled: "canceled",
};

/**
 * The Bots' tasks that are nowhere else in the list: not a to-do somebody has it on, and not
 * on Cloud, unless Cloud can't be reached.
 */
export function onlyBotTasks({
  items,
  shown,
  cloudLoaded,
  botNames,
  listKey,
  listId,
  now,
}: {
  items: readonly WorkItem[];
  /** The Cloud tasks in the list by id, and every number in it. */
  shown: ReadonlySet<string>;
  cloudLoaded: boolean;
  botNames: ReadonlyMap<string, string>;
  listKey: string;
  listId: string;
  now: number;
}): CloudTaskItem[] {
  return items
    .filter((item) => {
      // The to-do stands for it, also once that one is archived
      if (item.todo_id) return false;
      if (item.cloud_task_id && (cloudLoaded || shown.has(item.cloud_task_id))) return false;
      // Older Hubs have no numbers of their own: those are not told apart from others'
      const ref = item.cloud_ref ?? item.ref;
      if (!ref || shown.has(ref)) return false;
      const closed = item.status === "done" || item.status === "canceled";
      return !closed || (item.closed_at ?? item.updated_at) > now - CLOSED_SHOWN_MS;
    })
    .map((item) => ({
      id: item.id,
      ref: item.cloud_ref ?? item.ref ?? "",
      listKey,
      listId,
      teamId: null,
      title: item.title,
      description: item.body,
      status: taskStatusOfItem(item.status),
      isLocalOnly: true,
      createdAt: new Date(item.created_at).toISOString(),
      updatedAt: new Date(item.updated_at).toISOString(),
      agentId: item.bot_id,
      agentName: botNames.get(item.bot_id),
      itemId: item.id,
    }));
}

/** The person's change to a task only a Bot has. The Hub tells the Bot. */
export async function changeBotTask(
  item: Pick<WorkItem, "id" | "status">,
  patch: { title?: string; notes?: string; status?: CloudTaskStatus },
  isZh: boolean,
): Promise<void> {
  if (patch.title !== undefined || patch.notes !== undefined) {
    await patchWorkItem(item.id, {
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.notes !== undefined ? { body: patch.notes } : {}),
    });
  }
  if (patch.status === undefined || patch.status === taskStatusOfItem(item.status)) return;
  if (patch.status === "done" && item.status === "review") {
    await acceptWorkItem(item.id, isZh ? "通过" : "Approved");
    return;
  }
  const note =
    patch.status === "done"
      ? isZh ? "在任务里标记为完成" : "Marked done on the task"
      : patch.status === "canceled"
        ? isZh ? "在任务里取消" : "Canceled on the task"
        : undefined;
  await patchWorkItem(item.id, {
    status: itemStatusOfTask[patch.status],
    ...(note ? { note } : {}),
  });
}

export type ProgressRow = ItemCommentInfo & {
  /** Part of the Bot's log: it can't be taken out. */
  logged?: boolean;
};

const SAID_KINDS = new Set(["commented", "progress", "review", "asked", "answered"]);

/** The Bot's log as progress on the task: what was said, and moves that say why. */
export function progressOfItem(events: readonly WorkItemEvent[], isZh: boolean): ProgressRow[] {
  const rows: ProgressRow[] = [];
  for (const event of events) {
    const why = event.kind === "status" && typeof event.payload?.note === "string" && event.payload.note.trim();
    if (!SAID_KINDS.has(event.kind) && !why) continue;
    const view = workItemEventView(event, isZh);
    const links = view.prLinks.filter((link) => !view.text.includes(link));
    const body = [view.headline, view.text, view.answer, ...links].filter(Boolean).join("\n\n");
    if (!body) continue;
    rows.push({
      id: event.id,
      target_kind: "todo",
      target_id: event.item_id,
      body,
      author_name: view.actor.kind === "owner" ? "" : view.actor.name,
      via: view.actor.kind === "owner" ? "" : "bot",
      created_at: event.at,
      logged: true,
    });
  }
  return rows;
}
