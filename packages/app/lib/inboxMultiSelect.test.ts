import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type { ImInboxRow } from "./imInboxModel";
import {
  collectVisibleDeletableRows,
  isRowBatchDeletable,
  pruneSelection,
  selectSelectionRange,
  summarizeBatchDeleteTargets,
  toggleSelectionId,
} from "./inboxMultiSelect";

let nextRefNum = 1;

function makeThread(id: string): LocalAgentTaskRecord {
  return {
    id,
    ref: `ODK-${nextRefNum++}`,
    title: `Chat ${id}`,
    cwd: "/srv/offdesk",
    machineId: "mac-1",
    agentKind: "claude",
    status: "in-progress",
    createdAt: 1000,
    updatedAt: 2000,
  };
}

function makeRow(
  id: string,
  overrides: Partial<ImInboxRow> = {},
): ImInboxRow {
  return {
    id,
    kind: "thread",
    title: `Row ${id}`,
    subtitle: "",
    preview: "",
    previewIsLive: false,
    spaceId: null,
    statusLabel: "",
    statusTone: "idle",
    lastActivityMs: 2000,
    unread: false,
    unreadCount: 0,
    needsApproval: false,
    working: false,
    pinned: false,
    primary: false,
    thread: makeThread(id),
    ...overrides,
  };
}

describe("inboxMultiSelect", () => {
  it("marks only thread-backed rows as batch-deletable", () => {
    expect(isRowBatchDeletable(makeRow("t1"))).toBe(true);
    expect(
      isRowBatchDeletable(makeRow("agent-only", { thread: undefined })),
    ).toBe(false);
    expect(
      isRowBatchDeletable(
        makeRow("group:g1", { kind: "group", thread: undefined }),
      ),
    ).toBe(false);
  });

  it("collects visible deletable rows in display order respecting collapsed sections", () => {
    const p1 = makeRow("p1", { pinned: true });
    const r1 = makeRow("r1");
    const rGroup = makeRow("group:g1", { kind: "group", thread: undefined });
    const r2 = makeRow("r2");
    const d1 = makeRow("d1");

    const allExpanded = collectVisibleDeletableRows({
      showPinned: true,
      pinnedCollapsed: false,
      doneFolded: false,
      pins: [p1],
      rows: [r1, rGroup, r2],
      done: [d1],
    });
    expect(allExpanded.map((r) => r.id)).toEqual(["p1", "r1", "r2", "d1"]);

    const collapsed = collectVisibleDeletableRows({
      showPinned: true,
      pinnedCollapsed: true,
      doneFolded: true,
      pins: [p1],
      rows: [r1, rGroup, r2],
      done: [d1],
    });
    expect(collapsed.map((r) => r.id)).toEqual(["r1", "r2"]);
  });

  it("toggles single IDs and selects contiguous Shift-click ranges both forward and backward", () => {
    const ordered = ["a", "b", "c", "d", "e"];
    let sel = toggleSelectionId(new Set(), "b");
    expect([...sel]).toEqual(["b"]);

    // Forward shift-click b -> d
    sel = selectSelectionRange({
      selected: sel,
      orderedIds: ordered,
      anchorId: "b",
      targetId: "d",
    });
    expect([...sel].sort()).toEqual(["b", "c", "d"]);

    // Backward shift-click d -> a
    sel = selectSelectionRange({
      selected: new Set(["d"]),
      orderedIds: ordered,
      anchorId: "d",
      targetId: "a",
    });
    expect([...sel].sort()).toEqual(["a", "b", "c", "d"]);

    // Missing anchor falls back to single toggle
    sel = selectSelectionRange({
      selected: new Set(["b"]),
      orderedIds: ordered,
      anchorId: "gone",
      targetId: "e",
    });
    expect([...sel].sort()).toEqual(["b", "e"]);

    // Toggle off
    sel = toggleSelectionId(sel, "b");
    expect([...sel]).toEqual(["e"]);
  });

  it("prunes stale IDs without allocating when selection is unchanged", () => {
    const initial = new Set(["a", "b"]);
    const valid = new Set(["a", "b", "c"]);
    expect(pruneSelection(initial, valid)).toBe(initial);

    const pruned = pruneSelection(initial, new Set(["b", "c"]));
    expect([...pruned]).toEqual(["b"]);
  });

  it("summarizes plain chats, agent sessions, and preview titles accurately", () => {
    const summary = summarizeBatchDeleteTargets([
      { title: "Chat A", hasAgent: false },
      { title: "Clone B", hasAgent: true },
      { title: "Chat C", hasAgent: false },
      { title: "Clone D", hasAgent: true },
    ]);
    expect(summary).toEqual({
      total: 4,
      agentSessionCount: 2,
      plainChatCount: 2,
      previewTitles: ["Chat A", "Clone B", "Chat C"],
    });
  });
});
