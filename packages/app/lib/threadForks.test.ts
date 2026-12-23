import { describe, expect, it } from "vitest";
import type { AgentRunInfo, LocalAgentTaskRecord } from "@offdesk/shared";
import {
  EMPTY_THREAD_FORKS,
  collectAgentArchivedEntries,
  collectAgentSidebarEntries,
  derivedThreadCount,
  derivedThreadStatus,
  derivedThreadTree,
  flatThreadList,
  formatAgentArchivedToggle,
  formatDerivedThreadStatus,
  formatSubtaskGroupTitle,
  formatThreadOriginKind,
  hiddenDoneThreads,
  DONE_SUBTASK_LINGER_MS,
  mergeRunChildren,
  mergeSideChats,
  openSideChatCount,
  parseThreadForkSettings,
  resolveDerivedThreadOwner,
  resolveThreadOrigins,
  stripRuntimeSuffix,
  threadOriginKind,
  type ThreadForkLink,
  type ThreadListEntry,
} from "./threadForks";

function rec(
  id: string,
  title: string,
  createdAt: number,
  updatedAt = createdAt,
  agentKind = "claude",
): LocalAgentTaskRecord {
  return {
    id,
    ref: `ODK-${createdAt}`,
    title,
    cwd: "/work/repo",
    machineId: "m1",
    agentKind,
    status: "in-progress",
    createdAt,
    updatedAt,
  };
}

describe("parseThreadForkSettings", () => {
  it("reads thread.fork.* keys and skips malformed or self links", () => {
    const map = parseThreadForkSettings({
      "thread.fork.c1": JSON.stringify({ parentId: "p1", agent: "claude", at: 5 }),
      "thread.fork.c2": "not json",
      "thread.fork.c3": JSON.stringify({ parentId: "c3" }),
      "cloud.config": "{}",
    });
    expect([...map.keys()]).toEqual(["c1"]);
    expect(map.get("c1")).toEqual({ parentId: "p1", agent: "claude", at: 5 });
  });
});

describe("resolveThreadOrigins", () => {
  it("gives each conversation its direct parent only, never the whole chain", () => {
    const threads = [rec("p", "OFF-179 设计", 1), rec("a", "x", 2), rec("b", "y", 3)];
    const forks = new Map<string, ThreadForkLink>([
      ["a", { parentId: "p" }],
      ["b", { parentId: "a", kind: "branch" }],
    ]);
    const origins = resolveThreadOrigins(threads, forks);
    expect(origins.get("a")).toMatchObject({ parentId: "p", kind: "switch" });
    expect(origins.get("b")).toMatchObject({ parentId: "a", kind: "branch" });
    expect(origins.has("p")).toBe(false);
  });

  it("falls back to the ` (Engine)` title suffix for forks saved before links", () => {
    const threads = [
      rec("orig", "✦ OFF-179 设计 Bot", 1, 1, "antigravity"),
      rec("fork1", "OFF-179 设计 Bot (Claude Code)", 2),
      rec("other", "Unrelated (Codex)", 3, 3, "codex"),
    ];
    const origins = resolveThreadOrigins(threads, new Map());
    expect(origins.get("fork1")).toEqual({ parentId: "orig", kind: "switch" });
    expect(origins.has("other")).toBe(false);
    expect(stripRuntimeSuffix("✳ OFF-1 Fix (Codex)")).toBe("OFF-1 Fix");
  });

  it("keeps the origin when the parent is gone, so the row can still say what it is", () => {
    const origins = resolveThreadOrigins([rec("a", "x", 2)], new Map([["a", { parentId: "gone" }]]));
    expect(origins.get("a")?.parentId).toBe("gone");
  });

  it("ignores links to itself", () => {
    const origins = resolveThreadOrigins([rec("a", "x", 2)], new Map([["a", { parentId: "a" }]]));
    expect(origins.size).toBe(0);
  });
});

describe("origin kinds", () => {
  it("tells subtasks, side chats and engine switches apart", () => {
    expect(threadOriginKind({ parentId: "p", kind: "branch", fromRun: true })).toBe("subtask");
    expect(threadOriginKind({ parentId: "p", kind: "branch" })).toBe("branch");
    expect(threadOriginKind({ parentId: "p" })).toBe("switch");
    expect(threadOriginKind(null)).toBe("switch");
    expect(formatThreadOriginKind("subtask", true)).toBe("子任务");
    expect(formatThreadOriginKind("subtask", false)).toBe("Subtask");
    expect(formatThreadOriginKind("branch", true)).toBe("支线");
    expect(formatThreadOriginKind("branch", false)).toBe("Side chat");
    expect(formatThreadOriginKind("switch", true)).toBe("临时切换");
    expect(formatThreadOriginKind("switch", false)).toBe("Switched engine");
  });

  it("reads where a derived conversation stands", () => {
    expect(derivedThreadStatus({ parentId: "p", kind: "branch", state: "done" })).toBe("done");
    expect(derivedThreadStatus({ parentId: "p", kind: "branch", state: "review" })).toBe("needs-you");
    expect(derivedThreadStatus({ parentId: "p", kind: "branch", fromRun: true, runStatus: "waiting" })).toBe("needs-you");
    expect(derivedThreadStatus({ parentId: "p", kind: "branch", fromRun: true, runStatus: "working" })).toBe("running");
    expect(derivedThreadStatus(undefined)).toBe("running");
    expect(formatDerivedThreadStatus("needs-you", true)).toBe("等你回复");
    expect(formatDerivedThreadStatus("done", false)).toBe("Done");
  });
});

const ids = (entries: ThreadListEntry[]) =>
  entries.map((e) => (e.type === "thread" ? e.record.id : `group:${e.group.parentId}`));

describe("flatThreadList", () => {
  it("keeps every conversation top-level in the given order", () => {
    const ordered = [rec("fork", "t (Claude Code)", 3), rec("x", "x", 2), rec("p", "t", 1)];
    const origins = resolveThreadOrigins(ordered, new Map([["fork", { parentId: "p" }]]));
    expect(ids(flatThreadList(ordered, origins))).toEqual(["fork", "x", "p"]);
  });

  it("leaves out hidden conversations", () => {
    const ordered = [rec("a", "a", 2), rec("b", "b", 1)];
    expect(ids(flatThreadList(ordered, new Map(), new Set(["a"])))).toEqual(["b"]);
  });

  it("folds three or more subtasks of one conversation into a row where the first of them is", () => {
    const forks = new Map<string, ThreadForkLink>([
      ["w1", { parentId: "lead", kind: "branch", state: "active", fromRun: true, runStatus: "working" }],
      ["w2", { parentId: "lead", kind: "branch", state: "active", fromRun: true, runStatus: "waiting" }],
      ["w3", { parentId: "lead", kind: "branch", state: "active", fromRun: true, runStatus: "idle" }],
      ["mine", { parentId: "lead", kind: "branch", state: "active" }],
      ["sw", { parentId: "lead" }],
    ]);
    const ordered = [
      rec("x", "x", 1, 90),
      rec("w2", "w2", 2, 80),
      rec("mine", "mine", 3, 70),
      rec("w1", "w1", 4, 95),
      rec("sw", "sw", 5, 60),
      rec("w3", "w3", 6, 50),
      rec("lead", "lead", 7, 40),
    ];
    const entries = flatThreadList(ordered, resolveThreadOrigins(ordered, forks));
    expect(ids(entries)).toEqual(["x", "group:lead", "mine", "sw", "lead"]);
    const group = entries.find((e) => e.type === "subtasks");
    if (group?.type !== "subtasks") throw new Error("no group");
    expect(group.group.records.map((r) => r.id)).toEqual(["w2", "w1", "w3"]);
    expect(group.group.running).toBe(2);
    expect(group.group.latest.id).toBe("w1");
    expect(formatSubtaskGroupTitle(group.group, true)).toBe("3 个子任务 · 2 进行中");
    expect(formatSubtaskGroupTitle(group.group, false)).toBe("3 subtasks · 2 running");
    expect(formatSubtaskGroupTitle({ ...group.group, running: 0 }, true)).toBe("3 个子任务");
  });

  it("keeps two subtasks, or three once a done one is hidden, as their own rows", () => {
    const sub = (state: "active" | "done"): ThreadForkLink => ({
      parentId: "lead", kind: "branch", state, fromRun: true, runStatus: "working",
    });
    const forks = new Map([["w1", sub("active")], ["w2", sub("active")], ["w3", sub("done")]]);
    const ordered = [rec("w1", "w1", 1), rec("w2", "w2", 2), rec("w3", "w3", 3), rec("lead", "lead", 4)];
    const origins = resolveThreadOrigins(ordered, forks);
    expect(ids(flatThreadList(ordered, origins, hiddenDoneThreads(forks, null)))).toEqual(["w1", "w2", "lead"]);
    expect(ids(flatThreadList(ordered, origins))).toEqual(["group:lead", "lead"]);
  });
});

describe("hiddenDoneThreads", () => {
  it("hides done side chats and subtasks everywhere but when one is open", () => {
    const settings = parseThreadForkSettings({
      "thread.fork.sw": JSON.stringify({ parentId: "main", agent: "codex" }),
      "thread.fork.a": JSON.stringify({ parentId: "main", agent: "claude", kind: "branch" }),
    });
    const at = { created_at_ms: 1, updated_at_ms: 2 };
    const links = mergeSideChats(settings, [
      { terminal_id: "a", parent_terminal_id: "main", state: "review", summary: "Token 过期", ...at },
      { terminal_id: "b", parent_terminal_id: "main", state: "done", ...at },
      { terminal_id: "c", parent_terminal_id: "main", state: "active", ...at },
      { terminal_id: "loop", parent_terminal_id: "loop", state: "active", ...at },
    ]);
    expect(links.get("a")).toMatchObject({ kind: "branch", state: "review", summary: "Token 过期", agent: "claude" });
    expect(links.get("sw")?.kind).toBeUndefined();
    expect(links.has("loop")).toBe(false);
    expect(mergeSideChats(settings, undefined)).toBe(settings);
    expect(openSideChatCount(links, "main")).toBe(2);

    // Not tied to the family any more: open the parent and it still stays hidden
    expect([...hiddenDoneThreads(links, "main")]).toEqual(["b"]);
    expect([...hiddenDoneThreads(links, "other")]).toEqual(["b"]);
    expect(hiddenDoneThreads(links, "b").size).toBe(0);
  });

  it("keeps a subtask another agent started listed for a while after its run ends", () => {
    const ended = 1_000_000;
    const links = new Map<string, ThreadForkLink>([
      ["w", { parentId: "lead", kind: "branch", state: "done", fromRun: true, runStatus: "done", endedAt: ended }],
      ["side", { parentId: "lead", kind: "branch", state: "done" }],
    ]);
    expect([...hiddenDoneThreads(links, null, ended + 60_000)]).toEqual(["side"]);
    expect([...hiddenDoneThreads(links, null, ended + DONE_SUBTASK_LINGER_MS)]).toEqual(["w", "side"]);
  });
});

describe("derived conversations", () => {
  it("lists what came from a conversation as a tree, done ones included, three levels deep", () => {
    const forks = new Map<string, ThreadForkLink>([
      ["sw", { parentId: "root" }],
      ["r1", { parentId: "root", kind: "branch", fromRun: true, state: "active", runStatus: "working" }],
      ["side", { parentId: "r1", kind: "branch", state: "review" }],
      ["deep", { parentId: "side", kind: "branch" }],
      ["deeper", { parentId: "deep", kind: "branch" }],
      ["r2", { parentId: "root", kind: "branch", fromRun: true, state: "done" }],
      ["elsewhere", { parentId: "other", kind: "branch" }],
    ]);
    const threads = [
      rec("root", "root", 1),
      rec("r2", "r2", 6),
      rec("sw", "sw", 2),
      rec("r1", "r1", 3),
      rec("side", "side", 4),
      rec("deep", "deep", 5),
      rec("deeper", "deeper", 7),
      rec("elsewhere", "elsewhere", 8),
    ];
    const origins = resolveThreadOrigins(threads, forks);
    expect(derivedThreadCount("root", origins)).toBe(3);
    expect(derivedThreadCount("r1", origins)).toBe(1);
    expect(derivedThreadCount("sw", origins)).toBe(0);
    const tree = derivedThreadTree("root", threads, origins);
    expect(tree.map((n) => [n.record.id, n.depth, n.origin.kind])).toEqual([
      ["sw", 1, "switch"],
      ["r1", 1, "subtask"],
      ["side", 2, "branch"],
      ["deep", 3, "branch"],
      ["r2", 1, "subtask"],
    ]);
    expect(derivedThreadStatus(tree[4].origin.link)).toBe("done");
  });

  it("does not loop on a cycle", () => {
    const forks = new Map<string, ThreadForkLink>([
      ["a", { parentId: "b" }],
      ["b", { parentId: "a" }],
    ]);
    const threads = [rec("a", "a", 1), rec("b", "b", 2)];
    expect(derivedThreadTree("a", threads, resolveThreadOrigins(threads, forks)).map((n) => n.record.id)).toEqual(["b"]);
  });
});

describe("mergeRunChildren", () => {
  const run = (over: Partial<AgentRunInfo>): AgentRunInfo => ({
    id: "r", machine_id: "m", agent: "claude", cwd: "/", status: "working",
    started_at_ms: 1, updated_at_ms: 1, ...over,
  });
  it("nests an agent another agent started under that agent's conversation", () => {
    const runs = [
      run({ id: "lead", terminal_id: "t-lead" }),
      run({ id: "w1", terminal_id: "t-w1", parent_run_id: "lead", started_at_ms: 5 }),
      run({ id: "w2", terminal_id: "t-w2", parent_run_id: "lead", ended_at_ms: 9 }),
      run({ id: "orphan", terminal_id: "t-o", parent_run_id: "gone-run" }),
      run({ id: "self", terminal_id: "t-lead", parent_run_id: "lead" }),
    ];
    const merged = mergeRunChildren(EMPTY_THREAD_FORKS, runs);
    expect(merged.get("t-w1")).toEqual({
      parentId: "t-lead", at: 5, kind: "branch", state: "active", fromRun: true, runStatus: "working",
    });
    expect(merged.get("t-w2")).toMatchObject({ state: "done", endedAt: 9 });
    expect(merged.has("t-o")).toBe(false);
    expect(merged.has("t-lead")).toBe(false);
  });
  it("keeps a saved link or a Hub side chat over the run's parent", () => {
    const links = new Map([["t-w1", { parentId: "t-other", kind: "branch" as const, state: "review" as const }]]);
    const merged = mergeRunChildren(links, [
      run({ id: "lead", terminal_id: "t-lead" }),
      run({ id: "w1", terminal_id: "t-w1", parent_run_id: "lead" }),
    ]);
    expect(merged.get("t-w1")?.parentId).toBe("t-other");
    expect(mergeRunChildren(links, [])).toBe(links);
  });
});

describe("collectAgentSidebarEntries & resolveDerivedThreadOwner", () => {
  it("returns only side chats beneath a single-thread Agent and hides done ones unless active", () => {
    const main = rec("t-main", "AGY 调研问卷", 1);
    const sideActive = rec("t-side-1", "AGY 调研问卷 · side chat", 2);
    const sideDone = rec("t-side-done", "已完成支线", 3);
    const subtask = rec("t-sub", "worker", 4);
    const all = [main, sideActive, sideDone, subtask];
    const forks = new Map<string, ThreadForkLink>([
      ["t-side-1", { parentId: "t-main", kind: "branch", state: "review" }],
      ["t-side-done", { parentId: "t-main", kind: "branch", state: "done" }],
      ["t-sub", { parentId: "t-main", kind: "branch", state: "active", fromRun: true, runStatus: "working" }],
    ]);
    const origins = resolveThreadOrigins(all, forks);

    const hidden = hiddenDoneThreads(forks, "t-main");
    const entries = collectAgentSidebarEntries([main], all, origins, hidden);
    expect(entries.map((e) => [e.record.id, e.depth])).toEqual([["t-side-1", 1]]);

    // When the done side chat itself is active, it stays visible so the user sees where they are
    const hiddenWithDoneOpen = hiddenDoneThreads(forks, "t-side-done");
    const entriesWithDoneOpen = collectAgentSidebarEntries([main], all, origins, hiddenWithDoneOpen);
    expect(entriesWithDoneOpen.map((e) => e.record.id)).toEqual(["t-side-1", "t-side-done"]);
  });

  it("places each main thread's side chats directly beneath it for multi-thread Agents", () => {
    const m1 = rec("m1", "Thread 1", 10);
    const m2 = rec("m2", "Thread 2", 20);
    const s1 = rec("s1", "Side of m1", 15);
    const s1b = rec("s1b", "Side of s1", 16);
    const all = [m2, m1, s1, s1b];
    const forks = new Map<string, ThreadForkLink>([
      ["s1", { parentId: "m1", kind: "branch", state: "active" }],
      ["s1b", { parentId: "s1", kind: "branch", state: "active" }],
    ]);
    const origins = resolveThreadOrigins(all, forks);
    const entries = collectAgentSidebarEntries([m2, m1], all, origins);
    expect(entries.map((e) => [e.record.id, e.depth])).toEqual([
      ["m2", 0],
      ["m1", 0],
      ["s1", 1],
      ["s1b", 2],
    ]);

    const owners = new Map([["m1", "agent-a"]]);
    expect(resolveDerivedThreadOwner("s1", owners, forks)).toBe("agent-a");
    expect(resolveDerivedThreadOwner("s1b", owners, forks)).toBe("agent-a");
    expect(resolveDerivedThreadOwner("unknown", owners, forks)).toBeUndefined();
  });

  it("collects folded completed side chats newest-first via collectAgentArchivedEntries", () => {
    const main = rec("t-main", "主会话", 10);
    const activeSide = rec("t-side-active", "进行中支线", 20);
    const doneOlder = rec("t-side-done-1", "问卷调研", 30);
    const doneNewer = rec("t-side-done-2", "竞品汇总", 50);
    const all = [main, activeSide, doneOlder, doneNewer];
    const forks = new Map<string, ThreadForkLink>([
      ["t-side-active", { parentId: "t-main", kind: "branch", state: "active" }],
      ["t-side-done-1", { parentId: "t-main", kind: "branch", state: "done", summary: "问卷已回收" }],
      ["t-side-done-2", { parentId: "t-main", kind: "branch", state: "done", summary: "汇总已提交" }],
    ]);
    const origins = resolveThreadOrigins(all, forks);
    const hidden = hiddenDoneThreads(forks, "t-main");

    const archived = collectAgentArchivedEntries([main], all, origins, hidden);
    expect(archived.map((e) => e.record.id)).toEqual(["t-side-done-2", "t-side-done-1"]);
    expect(formatAgentArchivedToggle(2, false, true)).toBe("已结单 / 历史会话 (2)");
    expect(formatAgentArchivedToggle(2, true, true)).toBe("收起已结单 / 历史会话 (2)");
    expect(formatAgentArchivedToggle(2, false, false)).toBe("Completed / Archived (2)");
  });
});
