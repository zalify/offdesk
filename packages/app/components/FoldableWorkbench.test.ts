import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  MOCK_CLOUD_TASK_LISTS,
  MOCK_CLOUD_TASKS,
} from "../lib/cloudMockData";
import {
  FOLDABLE_HINGE_WIDTH,
  FOLDABLE_RAIL_WIDTH,
  FoldableWorkbench,
  buildTaskListSheetOptions,
  calculateHingeSafeSplit,
  filterTasksByList,
  resolveMobileFormFactor,
} from "./FoldableWorkbench.web";

describe("resolveMobileFormFactor", () => {
  it("classifies viewports narrower than 680px as phone", () => {
    expect(resolveMobileFormFactor(320, 640)).toBe("phone");
    expect(resolveMobileFormFactor(390, 844)).toBe("phone");
    expect(resolveMobileFormFactor(679, 900)).toBe("phone");
  });

  it("classifies viewports between 680px and 1024px (inclusive) as foldable", () => {
    expect(resolveMobileFormFactor(680, 844)).toBe("foldable");
    expect(resolveMobileFormFactor(800, 720)).toBe("foldable");
    expect(resolveMobileFormFactor(1024, 900)).toBe("foldable");
  });

  it("classifies viewports wider than 1024px as desktop", () => {
    expect(resolveMobileFormFactor(1025, 900)).toBe("desktop");
    expect(resolveMobileFormFactor(1440, 900)).toBe("desktop");
  });

  it("falls back to phone for non-finite or non-positive widths", () => {
    expect(resolveMobileFormFactor(0, 800)).toBe("phone");
    expect(resolveMobileFormFactor(-100, 800)).toBe("phone");
    expect(resolveMobileFormFactor(Number.NaN, 800)).toBe("phone");
  });
});

describe("calculateHingeSafeSplit", () => {
  it("centers the 10px hinge spine at the physical fold on an 800px foldable", () => {
    const split = calculateHingeSafeSplit(800);

    expect(split.railWidth).toBe(FOLDABLE_RAIL_WIDTH);
    expect(split.hingeWidth).toBe(FOLDABLE_HINGE_WIDTH);
    expect(split.hingeOffsetX).toBe(395); // (800 - 10) / 2
    expect(split.leftPaneWidth).toBe(339); // 395 - 56
    expect(split.rightPaneWidth).toBe(395);
    expect(
      split.railWidth +
        split.leftPaneWidth +
        split.hingeWidth +
        split.rightPaneWidth,
    ).toBe(800);
  });

  it("preserves total width and min pane widths at the 680px foldable lower bound", () => {
    const split = calculateHingeSafeSplit(680);

    expect(split.leftPaneWidth).toBeGreaterThanOrEqual(220);
    expect(split.rightPaneWidth).toBeGreaterThanOrEqual(220);
    expect(
      split.railWidth +
        split.leftPaneWidth +
        split.hingeWidth +
        split.rightPaneWidth,
    ).toBe(680);
  });

  it("clamps extreme custom leftRatio values to minPaneWidth", () => {
    const narrowLeft = calculateHingeSafeSplit(800, {
      leftRatio: 0.05,
      minPaneWidth: 240,
    });
    expect(narrowLeft.leftPaneWidth).toBe(240);
    expect(narrowLeft.rightPaneWidth).toBe(800 - 56 - 10 - 240);

    const wideLeft = calculateHingeSafeSplit(800, {
      leftRatio: 0.95,
      minPaneWidth: 240,
    });
    expect(wideLeft.rightPaneWidth).toBe(240);
    expect(wideLeft.leftPaneWidth).toBe(800 - 56 - 10 - 240);
  });

  it("handles degenerate viewport widths without negative values", () => {
    const tiny = calculateHingeSafeSplit(40);
    expect(tiny.leftPaneWidth).toBe(0);
    expect(tiny.rightPaneWidth).toBe(0);
    expect(tiny.totalContentWidth).toBe(0);
  });
});

describe("bottom-sheet multi-task-list filtering", () => {
  it("returns all tasks when ALL is selected", () => {
    const all = filterTasksByList(MOCK_CLOUD_TASKS, "ALL");
    expect(all.length).toBe(MOCK_CLOUD_TASKS.length);
  });

  it("filters personal ODK and Cloud OFF / ZAL / MKT task lists accurately", () => {
    const odk = filterTasksByList(MOCK_CLOUD_TASKS, "ODK");
    expect(odk.length).toBeGreaterThan(0);
    expect(odk.every((task) => task.listKey === "ODK")).toBe(true);

    const off = filterTasksByList(MOCK_CLOUD_TASKS, "OFF");
    expect(off.length).toBeGreaterThan(0);
    expect(off.every((task) => task.listKey === "OFF")).toBe(true);

    const zal = filterTasksByList(MOCK_CLOUD_TASKS, "ZAL");
    expect(zal.length).toBeGreaterThan(0);
    expect(zal.every((task) => task.listKey === "ZAL")).toBe(true);

    const mkt = filterTasksByList(MOCK_CLOUD_TASKS, "MKT");
    expect(mkt.length).toBeGreaterThan(0);
    expect(mkt.every((task) => task.listKey === "MKT")).toBe(true);
  });

  it("supports case-insensitive query filtering within a selected list", () => {
    const matched = filterTasksByList(MOCK_CLOUD_TASKS, "OFF", "off-159");
    expect(matched).toHaveLength(1);
    expect(matched[0]?.ref).toBe("OFF-159");
  });

  it("builds bottom-sheet options with accurate counts for All, ODK, OFF, ZAL, MKT", () => {
    const options = buildTaskListSheetOptions(
      MOCK_CLOUD_TASK_LISTS,
      MOCK_CLOUD_TASKS,
    );

    expect(options.map((o) => o.key)).toEqual(["ALL", "ODK", "OFF", "ZAL", "MKT"]);
    expect(options[0]?.count).toBe(MOCK_CLOUD_TASKS.length);

    const sumOfLists = options
      .slice(1)
      .reduce((acc, opt) => acc + opt.count, 0);
    expect(sumOfLists).toBe(MOCK_CLOUD_TASKS.length);
  });
});

describe("FoldableWorkbench SSR rendering", () => {
  it("renders phone mode at 390px with pinned confirm card, ODK threads, and bottom 4-tab bar", () => {
    const html = renderToStaticMarkup(
      createElement(FoldableWorkbench, {
        viewportWidth: 390,
        viewportHeight: 844,
      }),
    );
    expect(html).toContain('data-form-factor="phone"');
    expect(html).toContain('data-testid="pinned-confirm-card"');
    expect(html).toContain('data-testid="inline-canvas-preview-card"');
    expect(html).toContain('data-testid="phone-bottom-tab-bar"');
    expect(html).toContain("ODK-1");
  });

  it("renders foldable mode at 800px with 56px thumb rail, 10px hinge spine, and dual panes", () => {
    const html = renderToStaticMarkup(
      createElement(FoldableWorkbench, {
        viewportWidth: 800,
        viewportHeight: 720,
      }),
    );
    expect(html).toContain('data-form-factor="foldable"');
    expect(html).toContain('data-testid="foldable-thumb-rail"');
    expect(html).toContain('data-testid="foldable-left-pane"');
    expect(html).toContain('data-testid="foldable-hinge-spine"');
    expect(html).toContain('data-testid="foldable-right-pane"');
  });
});
