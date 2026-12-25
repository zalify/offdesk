import { describe, expect, it } from "vitest";
import type { AgentRunInfo, LocalAgentTaskRecord } from "@offdesk/shared";
import {
  DONE_SUBTASK_LINGER_MS,
  doneThreadIds,
  EMPTY_THREAD_FORKS,
  derivedThreadStatus,
  derivedThreadTree,
  formatDerivedThreadStatus,
  formatThreadOriginKind,
  mergeRunChildren,
  parseThreadForkSettings,
  resolveThreadOrigins,
  stripRuntimeSuffix,
  threadOriginKind,
  type ThreadForkLink,
  canUnnest,
  mergeSideChats,
  openSideChatCount,
  resolveDerivedThreadOwner,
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

describe("side chats", () => {
  it("merges the Hub's side chats over the saved links and counts the open ones", () => {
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
  });

  it("belong to the agent of the conversation they came from, however deep", () => {
    const forks = new Map<string, ThreadForkLink>([
      ["s1", { parentId: "m1", kind: "branch", state: "active" }],
      ["s1b", { parentId: "s1", kind: "branch", state: "active" }],
    ]);
    const owners = new Map([["m1", "agent-a"]]);
    expect(resolveDerivedThreadOwner("s1", owners, forks)).toBe("agent-a");
    expect(resolveDerivedThreadOwner("s1b", owners, forks)).toBe("agent-a");
    expect(resolveDerivedThreadOwner("unknown", owners, forks)).toBeUndefined();
  });

  it("fold away once they are done, a run's subtask some time after it ended", () => {
    const now = 1_700_000_000_000;
    const forks = new Map<string, ThreadForkLink>([
      ["done", { parentId: "main", kind: "branch", state: "done" }],
      ["active", { parentId: "main", kind: "branch", state: "active" }],
      ["switched", { parentId: "main", agent: "codex", state: "done" }],
      ["just", { parentId: "main", kind: "branch", state: "done", fromRun: true, endedAt: now - 60_000 }],
      [
        "long-ago",
        {
          parentId: "main",
          kind: "branch",
          state: "done",
          fromRun: true,
          endedAt: now - DONE_SUBTASK_LINGER_MS,
        },
      ],
    ]);
    expect([...doneThreadIds(forks, null, now)]).toEqual(["done", "long-ago"]);
    // The one being read stays where it is
    expect([...doneThreadIds(forks, "done", now)]).toEqual(["long-ago"]);
  });

  it("can move to the main list, unless a run started them", () => {
    const forks = new Map<string, ThreadForkLink>([
      ["side", { parentId: "main", kind: "branch", state: "active" }],
      ["sub", { parentId: "main", kind: "branch", state: "active", fromRun: true }],
    ]);
    expect(canUnnest(forks, "side")).toBe(true);
    expect(canUnnest(forks, "sub")).toBe(false);
    expect(canUnnest(forks, "main")).toBe(false);
    expect(canUnnest(undefined, "side")).toBe(false);
  });
});
