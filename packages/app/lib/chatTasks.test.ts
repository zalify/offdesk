import { describe, expect, it } from "vitest";
import { chatTasks } from "./chatTasks";
import type { WorkItem } from "./terminalBotsApi";

const thread = { id: "t1", ref: "ODK-3" as const, title: "Fix the cart" };
const agent = { id: "dev", sessionTaskRefs: {} as Record<string, string> };
const item = (ref: string | null, more: Partial<WorkItem> = {}) =>
  ({
    id: ref ?? "local",
    number: 1,
    bot_id: "dev",
    title: `Item ${ref}`,
    status: "working",
    updated_at: 1,
    cloud_ref: ref,
    cloud_task_id: ref ? `id-${ref}` : null,
    ...more,
  }) as WorkItem;
const base = { thread, agent, isOwn: false, items: [], tasks: [], listKeys: ["ACM", "ODK"] };

describe("chatTasks", () => {
  it("finds the task a chat was started from, however it is kept", () => {
    const tasks = [{ id: "c-12", ref: "ACM-12", title: "Fix the cart" }];
    const found = [{ ref: "ACM-12", title: "Fix the cart", taskId: "c-12", status: null }];
    for (const more of [
      { agent: { ...agent, sessionTaskRefs: { t1: "acm-12" } } },
      { thread: { ...thread, title: "ACM-12 · Fix the cart" }, agent: null },
      {
        thread: { ...thread, cloudBinding: { cloudRef: "ACM-12", listKey: "ACM", taskId: "t1" } },
        agent: { ...agent, sessionTaskRefs: { t1: "ACM-12" } },
      },
    ]) {
      expect(chatTasks({ ...base, tasks, ...more })).toEqual(found);
    }
  });

  it("keeps a number whose list is known although the task isn't loaded yet", () => {
    expect(chatTasks({ ...base, agent: { ...agent, sessionTaskRefs: { t1: "ACM-40" } } })).toEqual([
      { ref: "ACM-40", title: null, taskId: null, status: null },
    ]);
  });

  it("leaves out numbers that are no tasks", () => {
    // Its own number, given to the agent when the chat was handed over
    expect(chatTasks({ ...base, agent: { ...agent, sessionTaskRefs: { t1: "ODK-3" } } })).toEqual([]);
    expect(chatTasks({ ...base, thread: { ...thread, title: "GPT-40 · prices" } })).toEqual([]);
  });

  it("lists what an agent has open on its own chat only, what needs the person first", () => {
    const items = [
      item("ACM-1", { status: "review", updated_at: 9 }),
      item("ACM-2", { updated_at: 3 }),
      item("ACM-3", { updated_at: 5 }),
      item("ACM-4", { status: "done" }),
      item("ACM-5", { bot_id: "other" }),
      item("ACM-6", { status: "needs_you" }),
      item(null),
    ];
    expect(chatTasks({ ...base, items, isOwn: true }).map((task) => task.ref)).toEqual([
      "ACM-6",
      "ACM-3",
      "ACM-2",
      "ACM-1",
    ]);
    expect(chatTasks({ ...base, items })).toEqual([]);
  });
});
