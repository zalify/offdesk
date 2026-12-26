import { afterEach, describe, expect, it, vi } from "vitest";
import type { TodoInfo } from "./api";
import { changeBotTask, onlyBotTasks, progressOfItem } from "./botTasks";
import { deriveMergedListsAndTasks } from "./precisionLiveDerivations";
import * as botsApi from "./terminalBotsApi";
import type { WorkItem, WorkItemEvent, WorkItemStatus } from "./terminalBotsApi";

const NOW = Date.UTC(2026, 11, 27);
const DAY = 86_400_000;

const item = (id: string, over: Partial<WorkItem> = {}): WorkItem => ({
  id, ref: `ODK-${id}`, number: 1, space_id: null, bot_id: "ada", title: `Task ${id}`, body: "", done_means: "",
  status: "working", waiting_on: "", close_note: "", canceled_by_owner: false, created_at: NOW, updated_at: NOW,
  stale: false, waited_days: 0, ...over,
});
const todo = (id: string, over: Partial<TodoInfo> = {}) =>
  ({ id: `t${id}`, ref: `ODK-${id}`, title: `Todo ${id}`, status: "open", project_group: "~", ...over }) as TodoInfo;

const derive = (over: Partial<Parameters<typeof deriveMergedListsAndTasks>[0]>) =>
  deriveMergedListsAndTasks({
    hubTodos: [], cloudLists: [], cloudTasks: [], recordsCount: 0, isZh: false, now: NOW,
    bots: [{ id: "ada", name: "Ada" }], ...over,
  });

describe("Bots' tasks in the list", () => {
  it("shows them on a Hub without Cloud, with their Bot", () => {
    const { mergedLists, mergedTasks } = derive({ workItems: [item("7", { status: "review" })] });
    expect(mergedTasks).toMatchObject([
      { id: "7", itemId: "7", ref: "ODK-7", status: "in-review", agentId: "ada", agentName: "Ada", listId: "local-odk" },
    ]);
    expect(mergedLists).toMatchObject([{ id: "local-odk", openCount: 1 }]);
  });

  it("is one task with the to-do it was taken from, under the to-do's own number", () => {
    const { mergedTasks } = derive({
      hubTodos: [todo("4"), todo("3", { item_id: "i3" })],
      workItems: [item("i3", { ref: "ODK-3", todo_id: "t3" })],
    });
    expect(mergedTasks.map((t) => [t.id, t.ref, t.itemId, t.agentName])).toEqual([
      ["t4", "ODK-4", undefined, undefined],
      ["t3", "ODK-3", "i3", "Ada"],
    ]);
  });

  it("isn't there twice once it is on Cloud, and is there while Cloud is out of reach", () => {
    const onCloud = item("5", { cloud_task_id: "c5", cloud_ref: "OFF-5" });
    const cloudTask = { id: "c9", ref: "OFF-9", listKey: "OFF", title: "x", status: "done" as const };
    expect(derive({ workItems: [onCloud], cloudTasks: [cloudTask] }).mergedTasks.map((t) => t.id)).toEqual(["c9"]);
    expect(derive({ workItems: [onCloud] }).mergedTasks.map((t) => t.ref)).toEqual(["OFF-5"]);
  });

  it("leaves out long closed ones, and one whose to-do went to another Bot or the archive", () => {
    const items = [
      item("1", { status: "done", closed_at: NOW - 15 * DAY }),
      item("2", { status: "done", closed_at: NOW - DAY }),
      item("old", { ref: "ODK-3", status: "canceled", closed_at: NOW }),
      item("4", { todo_id: "archived" }),
      item("6", { ref: undefined }),
    ];
    expect(derive({ hubTodos: [todo("3")], workItems: items }).mergedTasks.map((t) => t.id)).toEqual(["t3", "2"]);
    expect(
      onlyBotTasks({ items: [], shown: new Set(), cloudLoaded: false, botNames: new Map(), listKey: "ODK", listId: "x", now: NOW }),
    ).toEqual([]);
  });
});

describe("the person's change to one", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each<[WorkItemStatus, "done" | "canceled" | "in-progress", "accept" | "patch" | null, object | null]>([
    ["review", "done", "accept", null],
    ["working", "done", "patch", { status: "done", note: "Marked done on the task" }],
    ["working", "canceled", "patch", { status: "canceled", note: "Canceled on the task" }],
    ["review", "in-progress", "patch", { status: "working" }],
    // It is under way already, whatever the Bot waits for
    ["waiting", "in-progress", null, null],
  ])("from %s to %s", async (from, to, call, sent) => {
    const accept = vi.spyOn(botsApi, "acceptWorkItem").mockResolvedValue(item("1"));
    const patch = vi.spyOn(botsApi, "patchWorkItem").mockResolvedValue(item("1"));
    await changeBotTask({ id: "1", status: from }, { status: to }, false);
    expect([accept.mock.calls.length, patch.mock.calls.length]).toEqual([
      Number(call === "accept"),
      Number(call === "patch"),
    ]);
    if (sent) expect(patch).toHaveBeenCalledWith("1", sent);
  });
});

describe("its log as progress", () => {
  const event = (kind: string, payload: Record<string, unknown>, actor: "bot" | "owner" = "bot"): WorkItemEvent => ({
    id: kind, item_id: "1", seq: 1, kind, actor_kind: actor, actor_name: actor === "bot" ? "Ada" : "Sam", payload, at: NOW,
  });

  it("keeps what was said, and moves that say why", () => {
    const rows = progressOfItem(
      [
        event("made", { title: "x" }),
        event("status", { from: "planned", to: "working" }),
        event("progress", { text: "Half way" }),
        event("commented", { text: "Use the new logo" }, "owner"),
        event("review", { pr: "https://github.com/acme/site/pull/3" }),
        event("status", { from: "review", to: "working", note: "Too dark" }, "owner"),
      ],
      false,
    );
    expect(rows.map((r) => [r.author_name, r.via, r.body])).toEqual([
      ["Ada", "bot", "Half way"],
      ["", "", "Use the new logo"],
      ["Ada", "bot", "https://github.com/acme/site/pull/3"],
      ["", "", "In review → In progress: Too dark"],
    ]);
    expect(rows.every((r) => r.logged)).toBe(true);
  });
});
