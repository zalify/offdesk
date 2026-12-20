import { describe, expect, it } from "vitest";
import type { AgentRunInfo, LocalAgentTaskRecord } from "@offdesk/shared";
import {
  EMPTY_THREAD_FORKS,
  foldedSideChats,
  forkChildRowClass,
  mergeRunChildren,
  nestedOriginIds,
  mergeSideChats,
  openSideChatCount,
  formatForkRowLabel,
  nestForkedThreads,
  parseThreadForkSettings,
  resolveThreadParents,
  stripRuntimeSuffix,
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

describe("resolveThreadParents", () => {
  it("uses explicit Hub links and collapses chains to the root", () => {
    const threads = [rec("p", "OFF-179 设计", 1), rec("a", "x", 2), rec("b", "y", 3)];
    const forks = new Map([
      ["a", { parentId: "p" }],
      ["b", { parentId: "a" }],
    ]);
    const parents = resolveThreadParents(threads, forks);
    expect(parents.get("a")).toBe("p");
    expect(parents.get("b")).toBe("p");
    expect(parents.has("p")).toBe(false);
  });

  it("falls back to the ` (Engine)` title suffix for forks saved before links", () => {
    const threads = [
      rec("orig", "✦ OFF-179 设计 Bot", 1, 1, "antigravity"),
      rec("fork1", "OFF-179 设计 Bot (Claude Code)", 2),
      rec("other", "Unrelated (Codex)", 3, 3, "codex"),
    ];
    const parents = resolveThreadParents(threads, new Map());
    expect(parents.get("fork1")).toBe("orig");
    expect(parents.has("other")).toBe(false);
  });

  it("ignores links whose parent is gone", () => {
    const threads = [rec("a", "x", 2)];
    const parents = resolveThreadParents(threads, new Map([["a", { parentId: "gone" }]]));
    expect(parents.size).toBe(0);
  });
});

describe("nestForkedThreads", () => {
  it("puts forks under their parent at the family's highest position", () => {
    const ordered = [
      rec("fork", "t (Claude Code)", 3),
      rec("x", "x", 2),
      rec("p", "t", 1),
    ];
    const rows = nestForkedThreads(ordered, new Map([["fork", "p"]]));
    expect(rows.map((r) => [r.record.id, r.depth, r.isLastChild])).toEqual([
      ["p", 0, false],
      ["fork", 1, true],
      ["x", 0, false],
    ]);
  });

  it("spaces a family apart from its neighbours", () => {
    const ordered = [rec("y", "y", 4), rec("fork", "t (Codex)", 3), rec("p", "t", 2), rec("x", "x", 1)];
    const rows = nestForkedThreads(ordered, new Map([["fork", "p"]]));
    expect(rows.map((r) => [r.record.id, !!r.gapBefore])).toEqual([
      ["y", false],
      ["p", true],
      ["fork", false],
      ["x", true],
    ]);
  });

  it("keeps a fork top-level when its parent is not in the list", () => {
    const rows = nestForkedThreads([rec("fork", "t", 1)], new Map([["fork", "p"]]));
    expect(rows).toEqual([
      { record: expect.objectContaining({ id: "fork" }), depth: 0, isLastChild: false, gapBefore: false },
    ]);
  });
});

describe("labels and classes", () => {
  it("labels forks by engine and strips the suffix", () => {
    expect(stripRuntimeSuffix("✳ OFF-1 Fix (Codex)")).toBe("OFF-1 Fix");
    expect(formatForkRowLabel({ title: "a (Codex)", agentKind: "claude" }, true)).toBe(
      "Codex · 临时切换",
    );
    expect(formatForkRowLabel({ title: "a", agentKind: "claude" }, false)).toBe(
      "Claude Code · temporary switch",
    );
  });

  it("stops the guide line midway on the last child", () => {
    expect(forkChildRowClass(true)).toContain("before:h-[calc(50%+8px)]");
    expect(forkChildRowClass(false)).toContain("before:bottom-0");
  });
  it("side chats keep their kind and are labelled 支线对话", () => {
    const links = parseThreadForkSettings({
      "thread.fork.side": JSON.stringify({ parentId: "main", agent: "claude", kind: "branch" }),
      "thread.fork.sw": JSON.stringify({ parentId: "main", agent: "codex" }),
      "thread.fork.gone": "",
    });
    expect(links.get("side")?.kind).toBe("branch");
    expect(links.get("sw")?.kind).toBeUndefined();
    expect(links.has("gone")).toBe(false);
    expect(formatForkRowLabel(rec("side", "主对话 · 支线", 2), true, links.get("side"))).toBe("支线对话");
    expect(formatForkRowLabel(rec("side", "x", 2), false, links.get("side"))).toBe("Side chat");
    expect(formatForkRowLabel(rec("sw", "主对话", 2, 2, "codex"), true, links.get("sw"))).toBe("Codex · 临时切换");
    // Nests under its parent like a switch does
    const threads = [rec("main", "主对话", 1), rec("side", "主对话 · 支线", 2)];
    const parents = resolveThreadParents(threads, links);
    expect(parents.get("side")).toBe("main");
    expect(nestForkedThreads(threads, parents).map((e) => [e.record.id, e.depth])).toEqual([
      ["main", 0],
      ["side", 1],
    ]);
  });
  it("the Hub's side chats carry their state, and done ones fold away outside their family", () => {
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
    expect(formatForkRowLabel(rec("a", "x", 2), true, links.get("a"))).toBe("支线 · 等你确认");
    expect(formatForkRowLabel(rec("b", "x", 2), true, links.get("b"))).toBe("支线 · 已完成");

    const threads = [rec("main", "主对话", 1), rec("a", "a", 2), rec("b", "b", 3), rec("c", "c", 4), rec("other", "其他", 5)];
    const parents = resolveThreadParents(threads, links);
    // Somewhere else: the done one folds away
    expect([...foldedSideChats(links, parents, "other")]).toEqual(["b"]);
    expect(nestForkedThreads(threads, parents, foldedSideChats(links, parents, "other")).map((e) => e.record.id))
      .toEqual(["main", "a", "c", "other"]);
    // In its conversation, or in one of its side chats, or in it: it shows
    expect(foldedSideChats(links, parents, "main").size).toBe(0);
    expect(foldedSideChats(links, parents, "c").size).toBe(0);
    expect(foldedSideChats(links, parents, "b").size).toBe(0);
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
    expect(merged.get("t-w1")).toEqual({ parentId: "t-lead", at: 5, kind: "branch", state: "active", fromRun: true });
    expect(merged.get("t-w2")?.state).toBe("done");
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

describe("nestedOriginIds", () => {
  it("names the parent of a side chat opened from another nested conversation", () => {
    const forks = new Map([
      ["me", { parentId: "root" }],
      ["worker", { parentId: "me", kind: "branch" as const }],
      ["deeper", { parentId: "worker", kind: "branch" as const }],
    ]);
    const roots = new Map([["me", "root"], ["worker", "root"], ["deeper", "root"]]);
    expect(nestedOriginIds(forks, roots)).toEqual(new Map([["worker", "me"], ["deeper", "worker"]]));
  });
});
