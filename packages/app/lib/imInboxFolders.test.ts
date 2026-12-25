import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import { buildImInboxRows } from "@/lib/imInboxModel";
import { ORG_OVERVIEW_SCOPE_ID, type UnifiedSpace } from "@/lib/unifiedSpaces";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";
import {
  IM_INBOX_COLLAPSED_STORAGE_KEY,
  IM_INBOX_CUSTOM_FOLDERS_STORAGE_KEY,
  IM_INBOX_VIEW_MODE_STORAGE_KEY,
  assignRowToImInboxFolder,
  buildImInboxSections,
  createImInboxCustomFolder,
  deleteImInboxCustomFolder,
  isImInboxSectionCollapsed,
  loadImInboxCollapsedMap,
  loadImInboxCustomFolders,
  loadImInboxViewMode,
  renameImInboxCustomFolder,
  saveImInboxCollapsedMap,
  saveImInboxCustomFolders,
  saveImInboxViewMode,
  summarizeTeamGroup,
  toggleImInboxCollapsed,
  type StorageLike,
} from "./imInboxFolders";

function createMemoryStorage(): StorageLike {
  const data = new Map<string, string>();
  return {
    getItem(key: string) {
      return data.has(key) ? data.get(key)! : null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
  };
}

let refSeq = 1;
function makeThread(
  id: string,
  overrides: Partial<LocalAgentTaskRecord> = {},
): LocalAgentTaskRecord {
  return {
    id,
    ref: `ODK-${refSeq++}`,
    title: `Chat ${id}`,
    cwd: "/srv/offdesk",
    machineId: "m1",
    agentKind: "claude",
    status: "in-progress",
    createdAt: 1_000,
    updatedAt: 2_000,
    ...overrides,
  };
}

function makeAgent(
  id: string,
  name: string,
  overrides: Partial<PrecisionAgentMember> = {},
): PrecisionAgentMember {
  return {
    id,
    terminalId: `term-${id}`,
    machineId: "m1",
    name,
    status: "idle",
    ...overrides,
  };
}

function makeGroup(
  id: string,
  name: string,
  overrides: Partial<BotGroupSummary> = {},
): BotGroupSummary {
  return {
    id,
    user_id: "u1",
    space_id: null,
    name,
    stopped_through_seq: 0,
    latest_seq: 1,
    created_at: 1_000,
    updated_at: 2_000,
    members: [
      {
        group_id: id,
        bot_id: "b1",
        bot_name: "Bot1",
        bot_handle: "b1",
        bot_role: "Dev",
        sleep_state: "active",
        last_seen_seq: 1,
        added_at: 1_000,
      },
    ],
    last_message: null,
    ...overrides,
  };
}

const sampleSpaces: UnifiedSpace[] = [
  {
    id: "sp-growth",
    name: "独立站增长",
    kind: "local",
    color: "#2563eb",
    localSpaceId: "sp-growth",
    cloudListId: null,
    cloudListKey: null,
    orgId: null,
    orgName: null,
    orgSlug: null,
    openTaskCount: 3,
    botGroupOrder: ["核心中台", "已上线运营"],
  },
  {
    id: "sp-ops",
    name: "基础运维",
    kind: "cloud",
    color: "#059669",
    localSpaceId: "sp-ops-local",
    cloudListId: "cloud-ops",
    cloudListKey: "OPS",
    orgId: "org-1",
    orgName: "Offdesk",
    orgSlug: "offdesk",
    openTaskCount: 1,
  },
];

describe("imInboxFolders persistence helpers", () => {
  it("uses exact localStorage keys and defaults safely in SSR (no window/storage)", () => {
    expect(IM_INBOX_VIEW_MODE_STORAGE_KEY).toBe("odk:im-inbox-view-mode:v1");
    expect(IM_INBOX_COLLAPSED_STORAGE_KEY).toBe("odk:im-inbox-collapsed:v1");
    expect(IM_INBOX_CUSTOM_FOLDERS_STORAGE_KEY).toBe(
      "odk:im-inbox-custom-folders:v1",
    );

    expect(loadImInboxViewMode(null)).toBe("stream");
    expect(loadImInboxCollapsedMap(null)).toEqual({});
    expect(loadImInboxCustomFolders(null)).toEqual({
      folders: [],
      assignments: {},
    });
  });

  it("persists and reloads viewMode, collapsed map, and custom folders with corruption sanitization", () => {
    const store = createMemoryStorage();
    expect(loadImInboxViewMode(store)).toBe("stream");

    saveImInboxViewMode("grouped", store);
    expect(loadImInboxViewMode(store)).toBe("grouped");

    const map1 = toggleImInboxCollapsed({}, "__pinned__");
    const map2 = toggleImInboxCollapsed(map1, "team:核心中台");
    saveImInboxCollapsedMap(map2, store);
    expect(loadImInboxCollapsedMap(store)).toEqual({
      __pinned__: true,
      "team:核心中台": true,
    });
    expect(toggleImInboxCollapsed(map2, "__pinned__")).toEqual({
      __pinned__: false,
      "team:核心中台": true,
    });

    // Corrupted JSON falls back cleanly
    store.setItem(IM_INBOX_COLLAPSED_STORAGE_KEY, "{bad json");
    expect(loadImInboxCollapsedMap(store)).toEqual({});

    // Custom folders CRUD + orphan assignment cleanup
    const created = createImInboxCustomFolder(
      { folders: [], assignments: {} },
      "  重点客户  ",
      "vip",
    );
    expect(created.folder).toEqual({ id: "vip", name: "重点客户" });

    const assigned = assignRowToImInboxFolder(created.state, "t-1", "vip");
    saveImInboxCustomFolders(assigned, store);
    expect(loadImInboxCustomFolders(store)).toEqual({
      folders: [{ id: "vip", name: "重点客户" }],
      assignments: { "t-1": "vip" },
    });

    // Orphan assignments pointing to removed folders are pruned on load
    store.setItem(
      IM_INBOX_CUSTOM_FOLDERS_STORAGE_KEY,
      JSON.stringify({
        folders: [{ id: "vip", name: "重点客户" }],
        assignments: { "t-1": "vip", "t-orphan": "deleted-id" },
      }),
    );
    expect(loadImInboxCustomFolders(store)).toEqual({
      folders: [{ id: "vip", name: "重点客户" }],
      assignments: { "t-1": "vip" },
    });
  });

  it("supports creating, renaming, assigning, unassigning, and deleting custom folders with zero data loss", () => {
    let state = { folders: [], assignments: {} } as ReturnType<
      typeof loadImInboxCustomFolders
    >;
    const res1 = createImInboxCustomFolder(state, "紧急项目", "f1");
    state = res1.state;
    const res2 = createImInboxCustomFolder(state, "外贸客户", "f2");
    state = res2.state;

    // Blank name is ignored
    expect(createImInboxCustomFolder(state, "   ").folder).toBeNull();

    state = assignRowToImInboxFolder(state, "row-a", "f1");
    state = assignRowToImInboxFolder(state, "row-b", "f2");
    expect(state.assignments).toEqual({ "row-a": "f1", "row-b": "f2" });

    // Rename keeps assignments intact
    state = renameImInboxCustomFolder(state, "f1", "核心攻坚");
    expect(state.folders.find((f) => f.id === "f1")?.name).toBe("核心攻坚");
    expect(state.assignments["row-a"]).toBe("f1");

    // Unassign single row
    state = assignRowToImInboxFolder(state, "row-a", null);
    expect(state.assignments).toEqual({ "row-b": "f2" });

    // Delete folder f2 removes f2 and its assignments only
    state = deleteImInboxCustomFolder(state, "f2");
    expect(state.folders).toEqual([{ id: "f1", name: "核心攻坚" }]);
    expect(state.assignments).toEqual({});
  });
});

describe("buildImInboxSections", () => {
  const fixedNow = new Date(2026, 11, 25, 10, 0, 0);

  const rows = buildImInboxRows({
    threads: [
      makeThread("t-pin", {
        title: "置顶主线会话",
        spaceId: "sp-growth",
        updatedAt: 9_000,
      }),
      makeThread("t-growth-1", {
        title: "独立站落地页",
        spaceId: "sp-growth",
        updatedAt: 8_000,
      }),
      makeThread("t-growth-2", {
        title: "广告投放复盘",
        spaceId: "sp-growth",
        updatedAt: 7_000,
      }),
      makeThread("t-ops-1", {
        title: "生产灰度发布",
        spaceId: "cloud-ops",
        updatedAt: 6_000,
      }),
      makeThread("t-adhoc", {
        title: "临时脚本调试",
        updatedAt: 5_000,
      }),
    ],
    agents: [
      makeAgent("a-pin", "总控官", {
        terminalId: "t-pin",
        spaceId: "sp-growth",
        group: "核心中台",
        status: "working",
      }),
      makeAgent("a-g1", "增长顾问", {
        terminalId: "t-growth-1",
        spaceId: "sp-growth",
        group: "已上线运营",
        status: "waiting",
        waitingCount: 1,
        unread: true,
        dueAt: "2026-12-23",
        dueLabel: "交期",
      }),
      makeAgent("a-g2", "投放专员", {
        terminalId: "t-growth-2",
        spaceId: "sp-growth",
        group: "核心中台",
        status: "offline",
        sleepState: "hibernated",
        dueAt: "2026-12-27",
        dueLabel: "复盘",
      }),
      makeAgent("a-ops", "运维管家", {
        terminalId: "t-ops-1",
        spaceId: "cloud-ops",
        group: "核心中台",
        status: "idle",
        unread: true,
      }),
    ],
    botGroups: [
      makeGroup("g-space", "增长作战群", { space_id: "sp-growth" }),
      makeGroup("g-global", "跨空间群聊", { space_id: null }),
    ],
    pinnedThreadIds: ["t-pin"],
    isZh: true,
    now: fixedNow,
  });

  it("in stream mode splits into __pinned__, custom folders (including empty on filter=all), and __recent__", () => {
    const customFolders = {
      folders: [
        { id: "vip", name: "重点客户" },
        { id: "empty-f", name: "待整理" },
      ],
      assignments: {
        "t-growth-1": "vip",
        "t-pin": "vip", // pinned stays in __pinned__
      },
    };

    const sections = buildImInboxSections({
      rows,
      viewMode: "stream",
      customFolders,
      unifiedSpaces: sampleSpaces,
      activeSpaceId: ORG_OVERVIEW_SCOPE_ID,
      filter: "all",
      query: "",
      isZh: true,
    });

    expect(sections.map((s) => s.id)).toEqual([
      "__pinned__",
      "custom:vip",
      "custom:empty-f",
      "__recent__",
    ]);
    expect(sections[0].rows.map((r) => r.id)).toEqual(["t-pin"]);
    expect(sections[1].rows.map((r) => r.id)).toEqual(["t-growth-1"]);
    expect(sections[1].approvalCount).toBe(1);
    expect(sections[1].unreadCount).toBe(1);
    expect(sections[1].overdueCount).toBe(1);
    expect(sections[1].dueUrgentCount).toBe(1);
    expect(sections[2].rows).toEqual([]);
    expect(sections[3].rows.map((r) => r.id)).not.toContain("t-growth-1");
    expect(sections[3].rows.map((r) => r.id)).not.toContain("t-pin");

    // When filtering or searching, empty custom folders are hidden
    const filteredSections = buildImInboxSections({
      rows: rows.filter((r) => r.unread),
      viewMode: "stream",
      customFolders,
      filter: "unread",
      query: "",
      isZh: true,
    });
    expect(filteredSections.map((s) => s.id)).toEqual([
      "custom:vip",
      "__recent__",
    ]);
  });

  it("in grouped mode on All Spaces groups remaining rows by Space (with color), then 群聊, then 其他对话", () => {
    const sections = buildImInboxSections({
      rows,
      viewMode: "grouped",
      customFolders: {
        folders: [{ id: "vip", name: "重点客户" }],
        assignments: { "t-growth-1": "vip" },
      },
      unifiedSpaces: sampleSpaces,
      activeSpaceId: ORG_OVERVIEW_SCOPE_ID,
      isZh: true,
    });

    expect(sections.map((s) => s.id)).toEqual([
      "__pinned__",
      "custom:vip",
      "space:sp-growth",
      "space:sp-ops",
      "groups",
      "other",
    ]);

    const growthSec = sections.find((s) => s.id === "space:sp-growth")!;
    expect(growthSec.title).toBe("独立站增长");
    expect(growthSec.color).toBe("#2563eb");
    // Contains t-growth-2 (sleeping, due soon) and group:g-space (online)
    expect(growthSec.rows.map((r) => r.id).sort()).toEqual([
      "group:g-space",
      "t-growth-2",
    ]);
    expect(growthSec.onlineCount).toBe(1);
    expect(growthSec.dueUrgentCount).toBe(1);
    expect(growthSec.overdueCount).toBe(0);

    const opsSec = sections.find((s) => s.id === "space:sp-ops")!;
    expect(opsSec.title).toBe("基础运维");
    expect(opsSec.color).toBe("#059669");
    expect(opsSec.rows.map((r) => r.id)).toEqual(["t-ops-1"]);
    expect(opsSec.unreadCount).toBe(1);
    expect(opsSec.onlineCount).toBe(1);

    const groupsSec = sections.find((s) => s.id === "groups")!;
    expect(groupsSec.title).toBe("群聊");
    expect(groupsSec.rows.map((r) => r.id)).toEqual(["group:g-global"]);

    const otherSec = sections.find((s) => s.id === "other")!;
    expect(otherSec.title).toBe("其他对话");
    expect(otherSec.rows.map((r) => r.id)).toEqual(["t-adhoc"]);
  });

  it("in grouped mode inside a specific Space groups by agent.group respecting space.botGroupOrder, then 群聊, then 其他对话", () => {
    const spaceRows = rows.filter(
      (r) => r.spaceId === "sp-growth" || r.id === "t-adhoc",
    );
    const sections = buildImInboxSections({
      rows: spaceRows,
      viewMode: "grouped",
      unifiedSpaces: sampleSpaces,
      activeSpaceId: "sp-growth",
      isZh: true,
    });

    expect(sections.map((s) => s.id)).toEqual([
      "__pinned__",
      "botgroup:核心中台",
      "botgroup:已上线运营",
      "groups",
      "other",
    ]);
    expect(sections[1].rows.map((r) => r.id)).toEqual(["t-growth-2"]);
    expect(sections[2].rows.map((r) => r.id)).toEqual(["t-growth-1"]);
    expect(sections[3].rows.map((r) => r.id)).toEqual(["group:g-space"]);
    expect(sections[4].rows.map((r) => r.id)).toEqual(["t-adhoc"]);
  });

  it("overrides collapsed state when search query is non-empty", () => {
    const collapsedMap = {
      __pinned__: true,
      "space:sp-growth": true,
    };
    expect(
      isImInboxSectionCollapsed({
        sectionId: "__pinned__",
        collapsedMap,
        query: "",
      }),
    ).toBe(true);
    expect(
      isImInboxSectionCollapsed({
        sectionId: "__pinned__",
        collapsedMap,
        query: "   ",
      }),
    ).toBe(true);
    expect(
      isImInboxSectionCollapsed({
        sectionId: "__pinned__",
        collapsedMap,
        query: "总控",
      }),
    ).toBe(false);
  });
});

describe("summarizeTeamGroup", () => {
  it("computes online/total, unread, approval, and earliest urgent due rollup for Team drawers", () => {
    const fixedNow = new Date(2026, 11, 25, 10, 0, 0);
    const members: PrecisionAgentMember[] = [
      makeAgent("a1", "研发 A", {
        status: "working",
        unread: true,
        dueAt: "2026-12-27",
        dueLabel: "发版",
      }),
      makeAgent("a2", "审批 B", {
        status: "waiting",
        waitingCount: 2,
        unread: true,
        dueAt: "2026-12-23",
        dueLabel: "交期",
      }),
      makeAgent("a3", "休眠 C", {
        status: "offline",
        sleepState: "hibernated",
        unread: false,
      }),
    ];

    const summary = summarizeTeamGroup(members, true, fixedNow);
    expect(summary).toEqual({
      totalCount: 3,
      onlineCount: 2,
      unreadCount: 2,
      approvalCount: 1,
      overdueCount: 1,
      soonCount: 1,
      urgentDueText: "交期 逾期 2 天",
      urgentDueSeverity: "overdue",
    });
  });
});
