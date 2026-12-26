import { describe, expect, it } from "vitest";
import {
  dragTargetIndex,
  dragTileOffset,
  moveItemInList,
  reorderVisiblePinnedIds,
  resolvePinnedRowKey,
} from "./pinnedOrder";

describe("pinnedOrder", () => {
  it("moves items cleanly without mutating the input array", () => {
    const items = ["a", "b", "c", "d"];
    expect(moveItemInList(items, 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveItemInList(items, 3, 1)).toEqual(["a", "d", "b", "c"]);
    expect(moveItemInList(items, 1, 1)).toEqual(["a", "b", "c", "d"]);
    expect(items).toEqual(["a", "b", "c", "d"]);
  });

  it("reorders visible pinned IDs while preserving hidden/other-space pins at their slots", () => {
    const all = ["other-1", "a", "other-2", "b", "c", "other-3"];
    expect(reorderVisiblePinnedIds(all, ["c", "a", "b"])).toEqual([
      "other-1",
      "c",
      "other-2",
      "a",
      "b",
      "other-3",
    ]);
  });

  it("ignores unknown or duplicate IDs safely during reorder", () => {
    const all = ["a", "b", "c"];
    expect(reorderVisiblePinnedIds(all, ["c", "ghost", "a", "c", "b"])).toEqual([
      "c",
      "a",
      "b",
    ]);
    expect(reorderVisiblePinnedIds(all, ["a"])).toEqual(["a", "b", "c"]);
  });

  it("resolves canonical pin keys across row id, thread id, terminalId, and agent id", () => {
    const pinned = new Set(["term-1", "bot-offline"]);
    expect(resolvePinnedRowKey({ id: "term-1" }, pinned)).toBe("term-1");
    expect(
      resolvePinnedRowKey(
        { id: "term-offline", agent: { id: "bot-offline", terminalId: "term-offline" } },
        pinned,
      ),
    ).toBe("bot-offline");
  });

  // Two rows of three
  const rects = [0, 1, 2, 3, 4].map((i) => ({
    left: (i % 3) * 60,
    top: Math.floor(i / 3) * 80,
    width: 60,
    height: 80,
  }));

  it("finds the slot a dragged tile is over, in its row and in the next one", () => {
    expect(dragTargetIndex(rects, 0, { x: 0, y: 0 })).toBe(0);
    expect(dragTargetIndex(rects, 0, { x: 29, y: 0 })).toBe(0);
    expect(dragTargetIndex(rects, 0, { x: 31, y: 0 })).toBe(1);
    expect(dragTargetIndex(rects, 0, { x: 62, y: 75 })).toBe(4);
    expect(dragTargetIndex(rects, 4, { x: -60, y: -80 })).toBe(0);
    expect(dragTargetIndex(rects, 0, { x: 900, y: 900 })).toBe(4);
  });

  it("moves the tiles in between aside by one slot, across the end of a row", () => {
    expect(dragTileOffset(rects, 1, 0, 3)).toEqual({ x: -60, y: 0 });
    expect(dragTileOffset(rects, 3, 0, 3)).toEqual({ x: 120, y: -80 });
    expect(dragTileOffset(rects, 4, 0, 3)).toEqual({ x: 0, y: 0 });
    expect(dragTileOffset(rects, 2, 4, 1)).toEqual({ x: -120, y: 80 });
  });
});
