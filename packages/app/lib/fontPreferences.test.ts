import { describe, expect, it } from "vitest";
import { uiRootFontSize } from "./fontPreferences";
import { rem } from "./rem";

describe("Interface text size", () => {
  it("keeps the browser's root size at the default and out of range", () => {
    for (const size of [0, 9, 14, 21, NaN]) expect(uiRootFontSize(size)).toBe("");
  });
  it("scales the root so rem sizes follow the setting", () => {
    expect(uiRootFontSize(20)).toBe("142.8571%");
    expect(uiRootFontSize(12)).toBe("85.7143%");
    // rem(13) is 13px at the default and 13 * 20 / 14 px at 20.
    expect(parseFloat(rem(13)) * 16).toBe(13);
    expect(parseFloat(rem(13)) * 16 * (parseFloat(uiRootFontSize(20)) / 100)).toBeCloseTo((13 * 20) / 14, 2);
  });
});
