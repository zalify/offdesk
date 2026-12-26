import { describe, expect, it } from "vitest";
import {
  computeDragRowOffsetY,
  computeVerticalDragTargetIndex,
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

  it("computes symmetric midpoint target indices when dragging up or down", () => {
    const rects = [
      { top: 0, height: 60 },
      { top: 60, height: 60 },
      { top: 120, height: 60 },
    ];
    // Dragging index 0 down
    expect(computeVerticalDragTargetIndex({ rects, dragIndex: 0, deltaY: 0 })).toBe(0);
    expect(computeVerticalDragTargetIndex({ rects, dragIndex: 0, deltaY: 59 })).toBe(0);
    expect(computeVerticalDragTargetIndex({ rects, dragIndex: 0, deltaY: 61 })).toBe(1);
    expect(computeVerticalDragTargetIndex({ rects, dragIndex: 0, deltaY: 121 })).toBe(2);

    // Dragging index 2 up
    expect(computeVerticalDragTargetIndex({ rects, dragIndex: 2, deltaY: -59 })).toBe(2);
    expect(computeVerticalDragTargetIndex({ rects, dragIndex: 2, deltaY: -61 })).toBe(1);
    expect(computeVerticalDragTargetIndex({ rects, dragIndex: 2, deltaY: -121 })).toBe(0);
  });

  it("computes visual offsets for dragged row (clamped) and shifted siblings", () => {
    const rects = [
      { top: 100, height: 56 },
      { top: 160, height: 56 },
      { top: 220, height: 56 },
    ]; // stride = 60

    // Dragging row 0 down to slot 2
    expect(computeDragRowOffsetY({ rects, index: 0, dragIndex: 0, targetIndex: 2, deltaY: 105 })).toBe(105);
    expect(computeDragRowOffsetY({ rects, index: 0, dragIndex: 0, targetIndex: 2, deltaY: 500 })).toBe(128);
    expect(computeDragRowOffsetY({ rects, index: 1, dragIndex: 0, targetIndex: 2, deltaY: 105 })).toBe(-60);
    expect(computeDragRowOffsetY({ rects, index: 2, dragIndex: 0, targetIndex: 2, deltaY: 105 })).toBe(-60);

    // Dragging row 2 up to slot 0
    expect(computeDragRowOffsetY({ rects, index: 0, dragIndex: 2, targetIndex: 0, deltaY: -105 })).toBe(60);
    expect(computeDragRowOffsetY({ rects, index: 1, dragIndex: 2, targetIndex: 0, deltaY: -105 })).toBe(60);
    expect(computeDragRowOffsetY({ rects, index: 2, dragIndex: 2, targetIndex: 0, deltaY: -500 })).toBe(-128);
  });
});
