import { beforeEach, describe, expect, it } from "vitest";
import {
  LIST_PANE_MAX_WIDTH_DENSE,
  LIST_PANE_MAX_WIDTH_TOUCH,
  LIST_PANE_MIN_WIDTH,
  clampListPaneWidth,
  readPersistedListPaneWidth,
  resetListPaneWidthCacheForTest,
  resolveListPaneBounds,
  writePersistedListPaneWidth,
} from "./listPaneResize";

describe("listPaneResize", () => {
  beforeEach(() => {
    resetListPaneWidthCacheForTest();
  });

  it("clamps foldable touch width while preserving minimum detail pane space", () => {
    // 820px unfolded Galaxy Z Fold: min 220, max min(480, 820 - 300) = 480
    expect(resolveListPaneBounds(820, "touch")).toEqual({
      min: LIST_PANE_MIN_WIDTH,
      max: LIST_PANE_MAX_WIDTH_TOUCH,
    });
    // Narrow 680px foldable: max = 680 - 300 = 380
    expect(resolveListPaneBounds(680, "touch")).toEqual({
      min: LIST_PANE_MIN_WIDTH,
      max: 380,
    });
    expect(
      clampListPaneWidth({ requested: 150, containerWidth: 820, density: "touch" }),
    ).toBe(LIST_PANE_MIN_WIDTH);
    expect(
      clampListPaneWidth({ requested: 260.4, containerWidth: 820, density: "touch" }),
    ).toBe(260);
    expect(
      clampListPaneWidth({ requested: 600, containerWidth: 680, density: "touch" }),
    ).toBe(380);
  });

  it("clamps desktop dense width with desktop minimum detail pane space", () => {
    expect(resolveListPaneBounds(1440, "dense")).toEqual({
      min: LIST_PANE_MIN_WIDTH,
      max: LIST_PANE_MAX_WIDTH_DENSE,
    });
    expect(resolveListPaneBounds(800, "dense")).toEqual({
      min: LIST_PANE_MIN_WIDTH,
      max: 440,
    });
  });

  it("persists touch and dense widths independently in memory/storage", () => {
    expect(readPersistedListPaneWidth("touch")).toBeNull();
    expect(readPersistedListPaneWidth("dense")).toBeNull();

    writePersistedListPaneWidth("touch", 268);
    writePersistedListPaneWidth("dense", 340);

    expect(readPersistedListPaneWidth("touch")).toBe(268);
    expect(readPersistedListPaneWidth("dense")).toBe(340);

    writePersistedListPaneWidth("touch", null);
    expect(readPersistedListPaneWidth("touch")).toBeNull();
    expect(readPersistedListPaneWidth("dense")).toBe(340);
  });
});
