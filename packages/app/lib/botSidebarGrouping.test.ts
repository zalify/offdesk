import { describe, expect, it } from "vitest";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";
import {
  UNGROUPED_BOT_GROUP_ID,
  collectDistinctBotGroups,
  filterAgentsByQuery,
  groupAgentsForSidebar,
  hasAnyBotGroup,
  moveBotGroupInOrder,
  parseBotGroupCollapsedMap,
  parseBotGroupOrderMap,
  setBotGroupCollapsedInJson,
  setBotGroupOrderInJson,
} from "./botSidebarGrouping";

function makeAgent(
  id: string,
  patch: Partial<PrecisionAgentMember> = {},
): PrecisionAgentMember {
  return {
    id,
    terminalId: `term-${id}`,
    machineId: "m1",
    name: `Bot ${id}`,
    handle: id,
    role: "",
    status: "idle",
    unread: false,
    waitingCount: 0,
    group: null,
    ...patch,
  };
}

describe("botSidebarGrouping", () => {
  it("reports hasAnyBotGroup=false for Spaces with no grouped Bots (zero-regression flat mode)", () => {
    const flat = [
      makeAgent("a", { group: null }),
      makeAgent("b", { group: "   " }),
      makeAgent("c", { group: undefined }),
    ];
    expect(hasAnyBotGroup(flat)).toBe(false);
    expect(hasAnyBotGroup([...flat, makeAgent("d", { group: "核心中台" })])).toBe(
      true,
    );
  });

  it("partitions Bots by group in custom Space order and places ungrouped Bots last", () => {
    const agents = [
      makeAgent("c1", { group: "调研 / 问卷中", unread: true }),
      makeAgent("m1", { group: "核心中台", status: "working" }),
      makeAgent("u1", { group: null, waitingCount: 2, status: "waiting" }),
      makeAgent("o1", { group: "已上线运营", unread: true, waitingCount: 1 }),
      makeAgent("m2", { group: "核心中台", unread: true }),
      makeAgent("d1", { group: "准上线 / 开发中" }),
    ];

    const groups = groupAgentsForSidebar(agents, {
      groupOrder: ["核心中台", "已上线运营", "准上线 / 开发中", "调研 / 问卷中"],
      isZh: true,
    });

    expect(groups.map((g) => g.label)).toEqual([
      "核心中台",
      "已上线运营",
      "准上线 / 开发中",
      "调研 / 问卷中",
      "未分组",
    ]);

    // Aggregates for collapsed group header badges
    expect(groups[0]).toMatchObject({
      totalCount: 2,
      unreadCount: 1,
      waitingCount: 0,
      workingCount: 1,
      attentionCount: 1,
    });
    expect(groups[1]).toMatchObject({
      totalCount: 1,
      unreadCount: 1,
      waitingCount: 1,
      waitingAgentCount: 1,
      attentionCount: 1,
    });
    expect(groups[4]).toMatchObject({
      id: UNGROUPED_BOT_GROUP_ID,
      isUngrouped: true,
      totalCount: 1,
      waitingCount: 2,
      waitingAgentCount: 1,
      attentionCount: 1,
    });
  });

  it("preserves first-seen order for groups not listed in custom groupOrder", () => {
    const agents = [
      makeAgent("a", { group: "新分组B" }),
      makeAgent("b", { group: "核心中台" }),
      makeAgent("c", { group: "新分组A" }),
    ];
    expect(collectDistinctBotGroups(agents, ["核心中台"])).toEqual([
      "核心中台",
      "新分组B",
      "新分组A",
    ]);
  });

  it("filters Bots by name, @handle, role, or group name", () => {
    const agents = [
      makeAgent("a1", {
        name: "建站总控",
        handle: "agy",
        role: "总调度",
        group: "核心中台",
      }),
      makeAgent("a2", {
        name: "博奥纺织运营",
        handle: "boao-ops",
        role: "客户独立站",
        group: "准上线 / 开发中",
      }),
    ];

    expect(filterAgentsByQuery(agents, "  ")).toHaveLength(2);
    expect(filterAgentsByQuery(agents, "@boao").map((a) => a.id)).toEqual(["a2"]);
    expect(filterAgentsByQuery(agents, "总调度").map((a) => a.id)).toEqual(["a1"]);
    expect(filterAgentsByQuery(agents, "准上线").map((a) => a.id)).toEqual(["a2"]);
    expect(filterAgentsByQuery(agents, "不存在")).toEqual([]);
  });

  it("reorders named groups up and down safely", () => {
    const order = ["核心中台", "已上线运营", "调研 / 问卷中"];
    expect(moveBotGroupInOrder(order, "已上线运营", "up")).toEqual([
      "已上线运营",
      "核心中台",
      "调研 / 问卷中",
    ]);
    expect(moveBotGroupInOrder(order, "已上线运营", "down")).toEqual([
      "核心中台",
      "调研 / 问卷中",
      "已上线运营",
    ]);
    // Boundary no-op
    expect(moveBotGroupInOrder(order, "核心中台", "up")).toEqual(order);
    expect(moveBotGroupInOrder(order, "调研 / 问卷中", "down")).toEqual(order);
  });

  it("persists collapsed state and custom group order per Space scope", () => {
    let rawCollapsed: string | null = null;
    rawCollapsed = setBotGroupCollapsedInJson(
      rawCollapsed,
      "sp-ops",
      "调研 / 问卷中",
      true,
    );
    expect(parseBotGroupCollapsedMap(rawCollapsed)).toEqual({
      "sp-ops": { "调研 / 问卷中": true },
    });
    rawCollapsed = setBotGroupCollapsedInJson(
      rawCollapsed,
      "sp-ops",
      "调研 / 问卷中",
      false,
    );
    expect(parseBotGroupCollapsedMap(rawCollapsed)).toEqual({});

    let rawOrder: string | null = null;
    rawOrder = setBotGroupOrderInJson(rawOrder, "sp-ops", [
      "核心中台",
      "已上线运营",
      "核心中台",
    ]);
    expect(parseBotGroupOrderMap(rawOrder)).toEqual({
      "sp-ops": ["核心中台", "已上线运营"],
    });
  });
});
