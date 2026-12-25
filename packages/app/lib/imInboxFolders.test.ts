import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import { buildImInboxRows } from "@/lib/imInboxModel";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";
import {
  IM_INBOX_COLLAPSED_STORAGE_KEY,
  IM_INBOX_CUSTOM_FOLDERS_STORAGE_KEY,
  assignRowToImInboxFolder,
  buildImInboxSections,
  createImInboxCustomFolder,
  deleteImInboxCustomFolder,
  isImInboxSectionCollapsed,
  loadImInboxCollapsedMap,
  loadImInboxCustomFolders,
  mergeImInboxCustomFolders,
  renameImInboxCustomFolder,
  saveImInboxCollapsedMap,
  saveImInboxCustomFolders,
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

describe("imInboxFolders persistence helpers", () => {
  it("keeps its keys, and starts empty", () => {
    expect(IM_INBOX_COLLAPSED_STORAGE_KEY).toBe("odk:im-inbox-collapsed:v1");
    expect(IM_INBOX_CUSTOM_FOLDERS_STORAGE_KEY).toBe(
      "odk:im-inbox-custom-folders:v1",
    );

    expect(loadImInboxCollapsedMap(createMemoryStorage())).toEqual({});
    expect(loadImInboxCustomFolders(createMemoryStorage())).toEqual({
      folders: [],
      assignments: {},
    });
  });

  it("persists and reloads the collapsed map and custom folders with corruption sanitization", () => {
    const store = createMemoryStorage();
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

  const customFolders = {
    folders: [
      { id: "vip", name: "重点客户" },
      { id: "empty-f", name: "待整理" },
    ],
    assignments: { "t-growth-1": "vip", "t-growth-2": "vip", "t-pin": "vip" },
  };
  const idsIn = (narrowed: boolean, from = rows) =>
    buildImInboxSections({ rows: from, customFolders, narrowed, isZh: true }).map((s) => [
      s.id,
      s.rows.map((r) => r.id),
    ]);

  it("puts each conversation in one place: waiting for the user, pinned, its group, or recent", () => {
    expect(idsIn(false)).toEqual([
      // Waiting for the user beats its group, and pinned beats its group
      ["__approval__", ["t-growth-1"]],
      ["__pinned__", ["t-pin"]],
      ["custom:vip", ["t-growth-2"]],
      ["custom:empty-f", []],
      ["__recent__", expect.arrayContaining(["t-ops-1", "t-adhoc", "group:g-space", "group:g-global"])],
    ]);
  });

  it("leaves empty groups out while searching or filtering", () => {
    expect(idsIn(true, rows.filter((r) => r.unread)).map(([id]) => id)).toEqual([
      "__approval__",
      "__recent__",
    ]);
  });

  it("keeps finished side chats at the end, folded, unless they are pinned, grouped or have news", () => {
    const doneIds = new Set(["t-pin", "t-growth-2", "t-ops-1", "t-adhoc"]);
    const sections = buildImInboxSections({ rows, customFolders, doneIds, isZh: true });
    expect(sections.map((s) => s.id)).toEqual([
      "__approval__",
      "__pinned__",
      "custom:vip",
      "custom:empty-f",
      "__recent__",
      "__done__",
    ]);
    const done = sections[sections.length - 1];
    expect(done.rows.map((r) => r.id)).toEqual(["t-adhoc"]);
    expect(isImInboxSectionCollapsed({ section: done, collapsedMap: {} })).toBe(true);
    expect(isImInboxSectionCollapsed({ section: done, collapsedMap: { __done__: false } })).toBe(false);
    expect(isImInboxSectionCollapsed({ section: done, collapsedMap: {}, query: "脚本" })).toBe(false);
  });

  it("folds only the user's own groups, and opens them while searching", () => {
    const collapsedMap = { "custom:vip": true, __pinned__: true };
    const vip = { id: "custom:vip", kind: "custom" as const };
    expect(isImInboxSectionCollapsed({ section: vip, collapsedMap })).toBe(true);
    expect(isImInboxSectionCollapsed({ section: vip, collapsedMap, query: "   " })).toBe(true);
    expect(isImInboxSectionCollapsed({ section: vip, collapsedMap, query: "总控" })).toBe(false);
    expect(
      isImInboxSectionCollapsed({ section: { id: "__pinned__", kind: "pinned" }, collapsedMap }),
    ).toBe(false);
  });
});

describe("mergeImInboxCustomFolders", () => {
  it("joins groups of the same name, keeps the rest, and lets the Hub decide where both placed a chat", () => {
    const merged = mergeImInboxCustomFolders(
      { folders: [{ id: "h1", name: "Acme" }], assignments: { a: "h1" } },
      {
        folders: [
          { id: "d1", name: "Acme" },
          { id: "h1", name: "视频" },
        ],
        assignments: { a: "h1", b: "d1", c: "h1" },
      },
    );
    const video = merged.folders.find((f) => f.name === "视频")!;
    expect(merged.folders.map((f) => f.name)).toEqual(["Acme", "视频"]);
    expect(video.id).not.toBe("h1");
    expect(merged.assignments).toEqual({ a: "h1", b: "h1", c: video.id });
  });
});
