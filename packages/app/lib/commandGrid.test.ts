import { describe, expect, it } from "vitest";
import {
  closeStackPane,
  enterStackMode,
  MAX_STACKED_PANES,
  openInStack,
  readPersistedCommandGrid,
  reconcileStackSlots,
  reorderStackPanes,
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

describe("stacked panes helpers", () => {
  it("enters stack mode with activeThread + best companion (pinned -> in-progress -> recent)", () => {
    const threads = [
      { id: "t-idle", status: "not-started" as const },
      { id: "t-run", status: "in-progress" as const },
      { id: "t-pin", status: "not-started" as const },
      { id: "t-active", status: "not-started" as const },
    ];

    expect(
      enterStackMode({
        currentSlotIds: [],
        activeThreadId: "t-active",
        pinnedThreadIds: ["t-pin"],
        threads,
      }),
    ).toEqual({
      slotIds: ["t-active", "t-pin"],
      focusedSlot: 0,
    });

    expect(
      enterStackMode({
        currentSlotIds: [],
        activeThreadId: "t-active",
        pinnedThreadIds: [],
        threads,
      }),
    ).toEqual({
      slotIds: ["t-active", "t-run"],
      focusedSlot: 0,
    });
  });

  it("openInStack focuses existing pane without duplicating, and inserts beside afterIndex", () => {
    expect(
      openInStack({
        slotIds: ["t1", "t2", "t3"],
        focusedSlot: 0,
        threadId: "t3",
      }),
    ).toEqual({ slotIds: ["t1", "t2", "t3"], focusedSlot: 2 });

    expect(
      openInStack({
        slotIds: ["t1", "t2"],
        focusedSlot: 0,
        threadId: "t-child",
        afterIndex: 0,
      }),
    ).toEqual({ slotIds: ["t1", "t-child", "t2"], focusedSlot: 1 });
  });

  it("caps stacked panes at MAX_STACKED_PANES by evicting oldest pane", () => {
    const full = Array.from({ length: MAX_STACKED_PANES }, (_, i) => `t${i}`);
    const res = openInStack({
      slotIds: full,
      focusedSlot: MAX_STACKED_PANES - 1,
      threadId: "t-new",
    });
    expect(res.slotIds).toHaveLength(MAX_STACKED_PANES);
    expect(res.slotIds[0]).toBe("t1");
    expect(res.slotIds[res.slotIds.length - 1]).toBe("t-new");
    expect(res.focusedSlot).toBe(MAX_STACKED_PANES - 1);
  });

  it("closeStackPane exits stack cleanly when only 1 pane remains", () => {
    expect(
      closeStackPane({
        slotIds: ["t1", "t2", "t3"],
        focusedSlot: 1,
        index: 1,
      }),
    ).toEqual({
      slotIds: ["t1", "t3"],
      focusedSlot: 1,
      remainingActiveId: "t3",
      shouldExitStack: false,
    });

    expect(
      closeStackPane({
        slotIds: ["t1", "t2"],
        focusedSlot: 1,
        index: 1,
      }),
    ).toEqual({
      slotIds: ["t1"],
      focusedSlot: 0,
      remainingActiveId: "t1",
      shouldExitStack: true,
    });
  });

  it("reconciles deleted threads and reorders panes cleanly", () => {
    expect(
      reconcileStackSlots({
        slotIds: ["t1", "deleted", "t2", "t1"],
        validThreadIds: new Set(["t1", "t2"]),
      }),
    ).toEqual(["t1", "t2"]);

    expect(
      reorderStackPanes({
        slotIds: ["t1", "t2", "t3"],
        fromIndex: 2,
        toIndex: 0,
      }),
    ).toEqual(["t3", "t1", "t2"]);
  });

  it("round-trips persisted state and migrates legacy v1 grid modes to stack", () => {
    const storage = makeStorage();
    writePersistedCommandGrid(
      { mode: "stack", slotIds: ["t1", "t2", "t3"], focusedSlot: 2 },
      storage,
    );
    expect(readPersistedCommandGrid(storage)).toEqual({
      mode: "stack",
      slotIds: ["t1", "t2", "t3"],
      focusedSlot: 2,
    });

    const legacyStorage = makeStorage();
    legacyStorage.setItem(
      "odk.commandGrid.v1",
      JSON.stringify({ mode: "grid-2x2", slotIds: ["t1", "t2"], focusedSlot: 1 }),
    );
    expect(readPersistedCommandGrid(legacyStorage)).toEqual({
      mode: "stack",
      slotIds: ["t1", "t2"],
      focusedSlot: 1,
    });
  });
});
