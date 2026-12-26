import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";
import {
  computePullDownOffset,
  filterPullDownResults,
  PULL_DOWN_ACTIVATION_PX,
  PULL_DOWN_MAX_PX,
  PULL_DOWN_TRIGGER_PX,
  readStoredRecentEntries,
  recordRecentMobileEntry,
  resolveRecentMobileItems,
} from "./mobilePullDown";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

describe("mobilePullDown", () => {
  it("computes smooth rubber-band pull offset and armed threshold", () => {
    expect(computePullDownOffset(0)).toEqual({ offset: 0, armed: false });
    expect(computePullDownOffset(PULL_DOWN_ACTIVATION_PX)).toEqual({
      offset: 0,
      armed: false,
    });
    const mild = computePullDownOffset(40);
    expect(mild.offset).toBeGreaterThan(0);
    expect(mild.armed).toBe(false);

    const deep = computePullDownOffset(240);
    expect(deep.offset).toBeGreaterThanOrEqual(PULL_DOWN_TRIGGER_PX);
    expect(deep.offset).toBeLessThanOrEqual(PULL_DOWN_MAX_PX);
    expect(deep.armed).toBe(true);
  });

  it("records, deduplicates, and caps recently used mobile entries", () => {
    const store = memoryStorage();
    recordRecentMobileEntry({ kind: "agent", id: "a1" }, 100, store);
    recordRecentMobileEntry({ kind: "thread", id: "t1" }, 200, store);
    recordRecentMobileEntry({ kind: "agent", id: "a1" }, 300, store);

    const list = readStoredRecentEntries(store);
    expect(list.map((e) => `${e.kind}:${e.id}`)).toEqual(["agent:a1", "thread:t1"]);
    expect(list[0].at).toBe(300);
  });

  it("resolves recent entries with deduplication and active fallback", () => {
    const agents = [
      { id: "a1", name: "Alpha", handle: "alpha", terminalId: "t1", unread: true },
      { id: "a2", name: "Beta", handle: "beta", terminalId: "t2" },
    ] as PrecisionAgentMember[];
    const threads = [
      { id: "t1", title: "Alpha chat", updatedAt: 500 },
      { id: "t3", title: "Standalone chat", updatedAt: 900 },
    ] as LocalAgentTaskRecord[];

    const resolved = resolveRecentMobileItems({
      stored: [{ kind: "thread", id: "t1", at: 1000 }],
      agents,
      threads,
      max: 4,
    });
    // t1 promotes cleanly to its owning Agent a1, then backfills t3 and a2 without duplicates.
    expect(resolved.map((r) => r.key)).toEqual(["agent:a1", "thread:t3", "agent:a2"]);
  });

  it("filters agents, threads, and bot groups by query", () => {
    const agents = [
      { id: "a1", name: "Webmux 开发", handle: "webmux", role: "全栈开发", terminalId: "t1" },
      { id: "a2", name: "运营助手", handle: "ops", role: "日常运营", terminalId: "t2" },
    ] as PrecisionAgentMember[];
    const threads = [
      { id: "t1", title: "Webmux 开发" },
      { id: "t3", title: "移动端下拉搜索设计", cwd: "/work/wechat-tray" },
    ] as LocalAgentTaskRecord[];
    const groups = [{ id: "g1", name: "前端开发群" }] as BotGroupSummary[];

    const res = filterPullDownResults({
      query: "开发",
      agents,
      threads,
      botGroups: groups,
    });
    expect(res.agents.map((a) => a.id)).toEqual(["a1"]);
    expect(res.threads).toEqual([]); // t1 owned by matched agent a1
    expect(res.groups.map((g) => g.id)).toEqual(["g1"]);

    const res2 = filterPullDownResults({
      query: "wechat",
      agents,
      threads,
      botGroups: groups,
    });
    expect(res2.threads.map((t) => t.id)).toEqual(["t3"]);
  });
});
