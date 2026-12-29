import { describe, expect, it } from "vitest";
import {
  IM_INBOX_AGENTS_OVER_LIST_MAX,
  agentOrderAfterMove,
  nextAgentsLayoutPref,
  orderInboxAgents,
  OLDER_CHAT_AFTER_MS,
  parseAgentOrder,
  parseAgentsLayoutPref,
  shouldShowAgentsOnTop,
  splitOlderChats,
  splitTaskRef,
} from "./imInboxAgents";
import type { ImInboxRow } from "./imInboxModel";

const NOW = 1_800_000_000_000;
const row = (id: string, over: Partial<ImInboxRow> = {}): ImInboxRow => ({
  id,
  kind: "thread",
  agent: { id: "a1", name: "Acme Dev" } as ImInboxRow["agent"],
  title: id,
  primary: false,
  preview: "",
  previewIsLive: false,
  statusTone: "idle",
  statusLabel: "",
  pinned: false,
  unread: false,
  unreadCount: 0,
  needsApproval: false,
  working: false,
  lastActivityMs: NOW - OLDER_CHAT_AFTER_MS - 1000,
  spaceId: null,
  ...over,
});

describe("the agents over the message list", () => {
  it("keeps the person's order, with agents they never placed after it", () => {
    const agents = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
    expect(orderInboxAgents(agents, []).map((a) => a.id)).toEqual(["a", "b", "c", "d"]);
    expect(orderInboxAgents(agents, ["c", "gone", "a"]).map((a) => a.id)).toEqual(["c", "a", "b", "d"]);
    expect(parseAgentOrder('["c",1,"a"]')).toEqual(["c", "a"]);
    expect(parseAgentOrder("not json")).toEqual([]);
    expect(parseAgentOrder(null)).toEqual([]);
  });

  it("saves a move of the ones that show without losing the others", () => {
    expect(agentOrderAfterMove(["a", "b", "c", "d", "e", "f"], ["b", "a", "c", "d"])).toEqual([
      "b", "a", "c", "d", "e", "f",
    ]);
  });
});

describe("side chats put away", () => {
  it("puts away only a side chat without a task that has been quiet for a week", () => {
    const rows = [
      row("quiet"),
      row("fresh", { lastActivityMs: NOW - 1000 }),
      row("task", { taskRef: "OFF-229" }),
      row("own", { primary: true }),
      row("unread", { unreadCount: 2 }),
      row("asks", { needsApproval: true }),
      row("works", { working: true }),
      row("pinned", { pinned: true }),
      row("open"),
      row("no-agent", { agent: null }),
      row("group", { kind: "group" }),
    ];
    const { recent, older } = splitOlderChats(rows, { nowMs: NOW, isActive: (r) => r.id === "open" });
    expect(older.map((r) => r.id)).toEqual(["quiet"]);
    expect(recent.map((r) => r.id)).toEqual(rows.filter((r) => r.id !== "quiet").map((r) => r.id));
  });
});

describe("a task's number on its tile", () => {
  it("splits the list from the number", () => {
    expect(splitTaskRef("OFF-229")).toEqual({ list: "OFF", number: "229" });
    expect(splitTaskRef(" me-476 ")).toEqual({ list: "ME", number: "476" });
    expect(splitTaskRef("229")).toBeNull();
    expect(splitTaskRef("OFF-229 · title")).toBeNull();
  });
});

describe("adaptive agents-over-list layout", () => {
  it("parses persisted preference values safely", () => {
    expect(parseAgentsLayoutPref(null)).toBe("auto");
    expect(parseAgentsLayoutPref(undefined)).toBe("auto");
    expect(parseAgentsLayoutPref("")).toBe("auto");
    expect(parseAgentsLayoutPref("invalid")).toBe("auto");
    expect(parseAgentsLayoutPref("top")).toBe("top");
    expect(parseAgentsLayoutPref("list")).toBe("list");
  });

  it("shows agents over the list up to the threshold and falls back to rows for larger teams", () => {
    expect(
      shouldShowAgentsOnTop({ agentCount: 0, searching: false, filter: "all", pref: "auto" }),
    ).toBe(false);
    expect(
      shouldShowAgentsOnTop({
        agentCount: IM_INBOX_AGENTS_OVER_LIST_MAX,
        searching: false,
        filter: "all",
        pref: "auto",
      }),
    ).toBe(true);
    expect(
      shouldShowAgentsOnTop({
        agentCount: IM_INBOX_AGENTS_OVER_LIST_MAX + 1,
        searching: false,
        filter: "all",
        pref: "auto",
      }),
    ).toBe(false);
    expect(
      shouldShowAgentsOnTop({ agentCount: 45, searching: false, filter: "all", pref: "auto" }),
    ).toBe(false);
  });

  it("respects explicit user override while always returning to rows in search or filtered views", () => {
    expect(
      shouldShowAgentsOnTop({ agentCount: 45, searching: false, filter: "all", pref: "top" }),
    ).toBe(true);
    expect(
      shouldShowAgentsOnTop({ agentCount: 3, searching: false, filter: "all", pref: "list" }),
    ).toBe(false);
    expect(
      shouldShowAgentsOnTop({ agentCount: 3, searching: true, filter: "all", pref: "top" }),
    ).toBe(false);
    expect(
      shouldShowAgentsOnTop({ agentCount: 3, searching: false, filter: "unread", pref: "top" }),
    ).toBe(false);
  });

  it("returns auto when toggling back to the natural default for the current team size", () => {
    expect(nextAgentsLayoutPref(true, 4)).toBe("list");
    expect(nextAgentsLayoutPref(false, 4)).toBe("auto");
    expect(nextAgentsLayoutPref(false, 20)).toBe("top");
    expect(nextAgentsLayoutPref(true, 20)).toBe("auto");
  });
});
