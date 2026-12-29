import { describe, expect, it } from "vitest";
import type { CloudTaskItem } from "@offdesk/shared";
import { chatTaskGroups, taskKeysInChat, tasksNamedInChat, sameTaskKeys } from "./chatTaskMentions";
import type { WorkItem } from "./terminalBotsApi";
import type { TerminalTranscriptMessage } from "./terminalTranscriptApi";

const say = (role: TerminalTranscriptMessage["role"], text: string, i: number): TerminalTranscriptMessage => ({
  id: `m${i}`,
  role,
  text,
});
const ID = "0107a283-a259-48aa-8edf-8316c3a731dd";

describe("the tasks a chat names", () => {
  const messages = [
    say("user", "先看 ZAL-387，编码是 UTF-8", 0),
    say("tool", "ODK-1 ODK-2 ODK-3", 1),
    say("agent", `已记到你的个人待办 **ME-494「做成案例」**，另见 [ODK-361 秒开](odk://task/${ID})`, 2),
    say("user", "ZAL-387 还有收尾吗", 3),
  ];

  it("reads refs and links from what was said, the latest first, not from what tools printed", () => {
    expect(taskKeysInChat(messages)).toEqual(["ZAL-387", ID, "ODK-361", "ME-494", "UTF-8"]);
    expect(taskKeysInChat([say("agent", "见 feature/ODK-12-x 和 x-ODK-13", 0)])).toEqual([]);
  });

  it("keeps only those that are tasks, each once, and not the chat's own", () => {
    const item = { id: "i1", number: 3, ref: "ODK-361", cloud_task_id: ID, title: "秒开" } as WorkItem;
    const cloud = [
      { id: "c1", ref: "ME-494", title: "做成案例", status: "not-started", listKey: "ME" },
      { id: "c2", ref: "ZAL-387", title: "Offers", status: "in-progress", listKey: "ZAL" },
    ] as CloudTaskItem[];
    const named = tasksNamedInChat(taskKeysInChat(messages), [item], cloud, "ZAL-387");
    expect(named.map((t) => `${t.kind}:${t.ref}`)).toEqual(["item:ODK-361", "cloud:ME-494"]);
  });

  it("knows the same list when it sees it", () => {
    expect(sameTaskKeys(["A-1"], ["A-1"])).toBe(true);
    expect(sameTaskKeys(undefined, [])).toBe(false);
    expect(sameTaskKeys(["A-1"], ["A-2"])).toBe(false);
  });
});

describe("the tasks of a chat", () => {
  const item = (ref: string, bot: string, status: string, at: number) =>
    ({ id: ref, number: at, ref, bot_id: bot, title: ref, body: "", status, updated_at: at }) as WorkItem;
  const items = [item("ODK-1", "b1", "working", 3), item("ODK-2", "b1", "done", 2), item("ODK-3", "b2", "working", 1), item("ZAL-9", "b1", "working", 5)];
  const cloud = [{ id: "c1", ref: "ME-494", title: "案例", status: "not-started", listKey: "ME" }] as CloudTaskItem[];
  const refs = (list: readonly { ref?: string }[]) => list.map((t) => t.ref);

  it("in a chat for one task: what it names, and the agent's others apart", () => {
    const g = chatTaskGroups({ items, cloudTasks: cloud, keys: ["ME-494", "ODK-3", "ZAL-9"], botId: "b1", ownChat: false, currentRef: "ZAL-9" });
    expect(refs(g.open)).toEqual(["ME-494", "ODK-3"]);
    expect(refs(g.closed)).toEqual([]);
    expect(refs(g.others)).toEqual(["ODK-1", "ODK-2"]);
  });

  it("in the agent's own chat: what it names, then all the agent has, the finished apart", () => {
    const g = chatTaskGroups({ items, cloudTasks: cloud, keys: ["ME-494"], botId: "b1", ownChat: true });
    expect(refs(g.open)).toEqual(["ME-494", "ZAL-9", "ODK-1"]);
    expect(refs(g.closed)).toEqual(["ODK-2"]);
    expect(g.others).toEqual([]);
  });

  it("without an agent: what it names", () => {
    const g = chatTaskGroups({ items, cloudTasks: cloud, keys: ["ODK-3"], ownChat: false });
    expect(refs(g.open)).toEqual(["ODK-3"]);
  });
});
