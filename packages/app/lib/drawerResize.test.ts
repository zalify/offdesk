import { describe, expect, it } from "vitest";
import {
  clampDrawerWidth,
  computeResizedDrawerWidth,
} from "./drawerResize";

describe("clampDrawerWidth", () => {
  it("clamps width within minWidth and 96% of viewport", () => {
    expect(clampDrawerWidth({ width: 200, viewportWidth: 960 })).toBe(320);
    expect(clampDrawerWidth({ width: 640, viewportWidth: 960 })).toBe(640);
    expect(clampDrawerWidth({ width: 1200, viewportWidth: 960 })).toBe(921);
  });

  it("respects maxWidthCap and minClearance for docked panels", () => {
    expect(
      clampDrawerWidth({
        width: 1000,
        viewportWidth: 1200,
        minWidth: 360,
        minClearance: 340,
      }),
    ).toBe(860);
    expect(
      clampDrawerWidth({
        width: 1200,
        viewportWidth: 1600,
        minWidth: 360,
        maxWidthCap: 1100,
      }),
    ).toBe(1100);
  });
});

describe("computeResizedDrawerWidth", () => {
  it("widens when dragging left and narrows when dragging right", () => {
    // Dragging left by 180px from a 440px drawer on a 960px foldable widens to 620px.
    expect(
      computeResizedDrawerWidth(440, 520, 340, { viewportWidth: 960 }),
    ).toBe(620);

    // Dragging right by 200px narrows and clamps at 320px.
    expect(
      computeResizedDrawerWidth(440, 520, 720, { viewportWidth: 960 }),
    ).toBe(320);
  });
});
