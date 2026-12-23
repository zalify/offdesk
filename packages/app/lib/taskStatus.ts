import type { CloudTaskStatus, TodoStatus } from "@offdesk/shared";

/** Every status, in the order lists group them: what is still open first, canceled last. */
export const TASK_STATUSES: readonly CloudTaskStatus[] = [
  "in-progress",
  "in-review",
  "not-started",
  "done",
  "canceled",
];

/** The statuses a menu sets directly; canceling has its own entries (`TaskCancelMenuItems`). */
export const SETTABLE_TASK_STATUSES: readonly CloudTaskStatus[] = TASK_STATUSES.filter(
  (status) => status !== "canceled",
);

/**
 * Nothing is left to do on it: done, or canceled. Whatever counts or lists what is still
 * open asks this; only what was achieved asks for `done`.
 */
export function isTaskEnded(status: CloudTaskStatus | TodoStatus | string): boolean {
  return status === "done" || status === "canceled";
}

/** Canceling a repeating task: only this one (the next is created), or the whole series. */
export type TaskCancelScope = "this" | "series";

export function taskStatusLabel(status: string, isZh: boolean): string {
  switch (status) {
    case "in-progress":
      return isZh ? "进行中" : "In Progress";
    case "in-review":
      return isZh ? "评审中" : "In Review";
    case "done":
      return isZh ? "已完成" : "Done";
    case "canceled":
      return isZh ? "已取消" : "Canceled";
    default:
      return isZh ? "未开始" : "Not Started";
  }
}

/**
 * Why a status couldn't be saved. A Hub or Cloud from before tasks could be canceled answers
 * `invalid status 'canceled' (expected …)`; that says nothing to a person, so say what to do.
 */
export function describeTaskStatusError(
  err: unknown,
  isZh: boolean,
  where: "hub" | "cloud",
): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (/invalid status \\?["']canceled/i.test(raw)) {
    if (where === "hub") {
      return isZh
        ? "你连接的 Hub 版本较旧，还不支持取消任务。请先更新 Hub，再试一次。"
        : "The connected Hub is too old to cancel tasks. Update the Hub, then try again.";
    }
    return isZh
      ? "你连接的云端版本较旧，还不支持取消任务。"
      : "The connected Cloud server is too old to cancel tasks.";
  }
  // The Hub client's message is "<status>: <JSON body>"
  const body = /^\d{3}: (\{[\s\S]*\})$/.exec(raw)?.[1];
  if (body) {
    try {
      const parsed = JSON.parse(body) as { error?: unknown };
      if (typeof parsed.error === "string" && parsed.error) return parsed.error;
    } catch {
      // Not JSON after all: show it as it came
    }
  }
  return raw || (isZh ? "保存失败" : "Couldn't save");
}
