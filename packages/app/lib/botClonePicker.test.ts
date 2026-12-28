import { describe, expect, it } from "vitest";
import type { ImInboxRow } from "./imInboxModel";
import type { ThreadForkMap } from "./threadForks";
import {
  buildBotCloneSummaries,
  filterAgentChatsByQuery,
  filterBotCloneEntries,
} from "./botClonePicker";

function makeRow(overrides: Partial<ImInboxRow> & Pick<ImInboxRow, "id" | "title">): ImInboxRow {
  return {
    kind: "thread",
    primary: false,
    preview: "",
    previewIsLive: false,
    statusTone: "idle",
    statusLabel: "就绪",
    pinned: false,
    unread: false,
    unreadCount: 0,
    needsApproval: false,
    working: false,
    dueBadge: null,
    lastActivityMs: 1_000,
    spaceId: null,
    ...overrides,
  };
}

describe("botClonePicker", () => {
  const agent = {
    id: "bot-wm",
    name: "webmux 开发",
    terminalId: "wm-main",
    machineId: "m1",
    status: "idle" as const,
  };

  it("groups non-done clones per Bot, orders review/working/unread first, and computes pillTone", () => {
    const rows: ImInboxRow[] = [
      makeRow({ id: "wm-main", title: "webmux 开发", primary: true, agent, lastActivityMs: 5000 }),
      makeRow({ id: "wm-old", title: "旧分身", agent, lastActivityMs: 1000 }),
      makeRow({ id: "wm-work", title: "跑测试", agent, working: true, statusTone: "working", lastActivityMs: 2000 }),
      makeRow({ id: "wm-rev", title: "修折叠屏", agent, lastActivityMs: 1500 }),
      makeRow({ id: "wm-done", title: "已完成", agent, lastActivityMs: 4000 }),
    ];
    const threadForks: ThreadForkMap = new Map([
      ["wm-rev", { parentId: "wm-main", kind: "branch", state: "review" }],
      ["wm-done", { parentId: "wm-main", kind: "branch", state: "done" }],
    ]);
    const summaries = buildBotCloneSummaries({
      rows,
      doneIds: new Set(["wm-done"]),
      threadForks,
    });

    const summary = summaries.get("bot-wm")!;
    expect(summary.mainRow?.id).toBe("wm-main");
    expect(summary.totalClones).toBe(3);
    expect(summary.activeClones).toBe(2);
    expect(summary.hasReview).toBe(true);
    expect(summary.hasWorking).toBe(true);
    expect(summary.pillTone).toBe("wa");
    expect(summary.clones.map((c) => c.row.id)).toEqual(["wm-rev", "wm-work", "wm-old"]);
    expect(summary.clones[0].isBranch).toBe(true);
    expect(summary.clones[1].isBranch).toBe(false);
  });

  it("sets pillTone to run when only working clones exist and null when all are idle", () => {
    const workingRows: ImInboxRow[] = [
      makeRow({ id: "wm-main", title: "webmux 开发", primary: true, agent }),
      makeRow({ id: "wm-work", title: "跑测试", agent, working: true, statusTone: "working" }),
    ];
    expect(buildBotCloneSummaries({ rows: workingRows }).get("bot-wm")?.pillTone).toBe("run");

    const idleRows: ImInboxRow[] = [
      makeRow({ id: "wm-main", title: "webmux 开发", primary: true, agent }),
      makeRow({ id: "wm-idle", title: "历史分身", agent }),
    ];
    expect(buildBotCloneSummaries({ rows: idleRows }).get("bot-wm")?.pillTone).toBeNull();
  });

  it("filters clone entries and agent chats case-insensitively", () => {
    const rows: ImInboxRow[] = [
      makeRow({ id: "wm-main", title: "webmux 开发", primary: true, agent }),
      makeRow({ id: "wm-1", title: "Grok 订阅调研", preview: "支持 xAI API", agent }),
      makeRow({ id: "wm-2", title: "Alma 架构对比", preview: "写入 Notes", agent }),
    ];
    const clones = buildBotCloneSummaries({ rows }).get("bot-wm")!.clones;
    expect(filterBotCloneEntries(clones, "grok").map((c) => c.row.id)).toEqual(["wm-1"]);
    expect(filterBotCloneEntries(clones, "notes").map((c) => c.row.id)).toEqual(["wm-2"]);
    expect(filterBotCloneEntries(clones, "")).toHaveLength(2);

    const chats = [
      { terminalId: "wm-main", label: "主对话", isPrimary: true, tone: null },
      { terminalId: "wm-1", label: "Grok 订阅", isPrimary: false, tone: null },
    ];
    expect(filterAgentChatsByQuery(chats, "grok").map((c) => c.terminalId)).toEqual(["wm-1"]);
  });
});
