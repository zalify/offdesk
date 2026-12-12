import { describe, expect, it } from "vitest";
import {
  getNativeIosTabBarSuppressionCount,
  isValidNativeIosTabId,
  pushNativeIosTabBarSuppression,
} from "./iosTabBar";

describe("iosTabBar", () => {
  it("accepts all 5 native tab ids including bots", () => {
    expect(isValidNativeIosTabId("chat")).toBe(true);
    expect(isValidNativeIosTabId("bots")).toBe(true);
    expect(isValidNativeIosTabId("tasks")).toBe(true);
    expect(isValidNativeIosTabId("docs")).toBe(true);
    expect(isValidNativeIosTabId("files")).toBe(true);
    expect(isValidNativeIosTabId("settings")).toBe(false);
    expect(isValidNativeIosTabId(null)).toBe(false);
    expect(isValidNativeIosTabId(123)).toBe(false);
  });

  it("reference-counts overlay suppression and releases idempotently", () => {
    expect(getNativeIosTabBarSuppressionCount()).toBe(0);
    const releaseA = pushNativeIosTabBarSuppression();
    expect(getNativeIosTabBarSuppressionCount()).toBe(1);
    const releaseB = pushNativeIosTabBarSuppression();
    expect(getNativeIosTabBarSuppressionCount()).toBe(2);

    releaseA();
    expect(getNativeIosTabBarSuppressionCount()).toBe(1);
    // Double-release must be a no-op
    releaseA();
    expect(getNativeIosTabBarSuppressionCount()).toBe(1);

    releaseB();
    expect(getNativeIosTabBarSuppressionCount()).toBe(0);
  });
});
