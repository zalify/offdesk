import { describe, expect, it } from "vitest";
import {
  assignGridSlotAt,
  expandGridSlots,
  focusOrAssignGridSlot,
  readPersistedCommandGrid,
  reconcileGridSlots,
  slotCountForMode,
  swapGridSlots,
  writePersistedCommandGrid,
} from "./commandGrid";

function makeStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

describe("commandGrid helpers", () => {
  it("maps modes to expected slot counts", () => {
    expect(slotCountForMode("single")).toBe(1);
    expect(slotCountForMode("cols-2")).toBe(2);
    expect(slotCountForMode("cols-3")).toBe(3);
    expect(slotCountForMode("grid-2x2")).toBe(4);
  });

  it("expands slots prioritizing activeThreadId, pinnedThreadIds, running threads, then recent threads", () => {
    const threads = [
      { id: "t-idle-1", status: "not-started" as const },
      { id: "t-run-1", status: "in-progress" as const },
      { id: "t-pin-1", status: "not-started" as const },
      { id: "t-active", status: "not-started" as const },
      { id: "t-idle-2", status: "not-started" as const },
    ];

    const slots = expandGridSlots({
      nextMode: "grid-2x2",
      currentSlotIds: [],
      activeThreadId: "t-active",
      pinnedThreadIds: ["t-pin-1"],
      threads,
    });

    expect(slots).toEqual(["t-active", "t-pin-1", "t-run-1", "t-idle-1"]);
  });

  it("preserves existing slots when expanding from 2 columns to 2x2", () => {
    const threads = [
      { id: "t1", status: "not-started" as const },
      { id: "t2", status: "not-started" as const },
      { id: "t3", status: "in-progress" as const },
      { id: "t4", status: "not-started" as const },
    ];

    const expanded = expandGridSlots({
      nextMode: "grid-2x2",
      currentSlotIds: ["t2", "t1"],
      activeThreadId: "t2",
      pinnedThreadIds: ["t4"],
      threads,
    });

    expect(expanded).toEqual(["t2", "t1", "t4", "t3"]);
  });

  it("reconciles deleted threads to null without refilling intentionally cleared slots", () => {
    const valid = new Set(["t1", "t3"]);
    expect(
      reconcileGridSlots({
        mode: "grid-2x2",
        slotIds: ["t1", null, "t-deleted", "t3"],
        validThreadIds: valid,
      }),
    ).toEqual(["t1", null, null, "t3"]);
  });

  it("focusOrAssignGridSlot focuses existing slot without replacing others", () => {
    const res = focusOrAssignGridSlot({
      mode: "cols-3",
      slotIds: ["t1", "t2", "t3"],
      focusedSlot: 0,
      threadId: "t3",
    });
    expect(res).toEqual({ slotIds: ["t1", "t2", "t3"], focusedSlot: 2 });
  });

  it("focusOrAssignGridSlot fills first empty slot before replacing focused slot", () => {
    const fillEmpty = focusOrAssignGridSlot({
      mode: "cols-3",
      slotIds: ["t1", null, "t3"],
      focusedSlot: 0,
      threadId: "t4",
    });
    expect(fillEmpty).toEqual({ slotIds: ["t1", "t4", "t3"], focusedSlot: 1 });

    const replaceFocused = focusOrAssignGridSlot({
      mode: "cols-2",
      slotIds: ["t1", "t2"],
      focusedSlot: 1,
      threadId: "t9",
    });
    expect(replaceFocused).toEqual({ slotIds: ["t1", "t9"], focusedSlot: 1 });
  });

  it("assignGridSlotAt swaps instead of duplicating an already-open thread", () => {
    expect(
      assignGridSlotAt({
        mode: "cols-3",
        slotIds: ["t1", "t2", "t3"],
        index: 0,
        threadId: "t3",
      }),
    ).toEqual(["t3", "t2", "t1"]);

    expect(
      assignGridSlotAt({
        mode: "cols-2",
        slotIds: ["t1", "t2"],
        index: 1,
        threadId: null,
      }),
    ).toEqual(["t1", null]);
  });

  it("swaps grid slots cleanly", () => {
    expect(
      swapGridSlots({
        mode: "grid-2x2",
        slotIds: ["t1", "t2", "t3", "t4"],
        fromIndex: 0,
        toIndex: 3,
      }),
    ).toEqual(["t4", "t2", "t3", "t1"]);
  });

  it("round-trips persisted state safely and ignores corrupt JSON", () => {
    const storage = makeStorage();
    writePersistedCommandGrid(
      { mode: "cols-3", slotIds: ["t1", "t2", null], focusedSlot: 1 },
      storage,
    );
    expect(readPersistedCommandGrid(storage)).toEqual({
      mode: "cols-3",
      slotIds: ["t1", "t2", null],
      focusedSlot: 1,
    });

    storage.setItem("odk.commandGrid.v1", "{bad-json");
    expect(readPersistedCommandGrid(storage)).toEqual({
      mode: "single",
      slotIds: [],
      focusedSlot: 0,
    });
  });
});
