import { describe, expect, it } from "vitest";
import { shouldShowAccountMenuOtaAction } from "./PrecisionAccountMenu.web";

describe("shouldShowAccountMenuOtaAction", () => {
  const inactiveOta = {
    enabled: false,
    readyToApply: false,
    inProgress: false,
    hasError: false,
  };

  it("always shows the update/reload action on phone sheet and foldable popover", () => {
    expect(shouldShowAccountMenuOtaAction("sheet", inactiveOta)).toBe(true);
    expect(shouldShowAccountMenuOtaAction("popover", inactiveOta)).toBe(true);
  });

  it("hides the action on desktop variants when OTA is inactive, and shows it when active", () => {
    expect(shouldShowAccountMenuOtaAction("rail", inactiveOta)).toBe(false);
    expect(shouldShowAccountMenuOtaAction("named", inactiveOta)).toBe(false);

    expect(
      shouldShowAccountMenuOtaAction("rail", { ...inactiveOta, enabled: true }),
    ).toBe(true);
    expect(
      shouldShowAccountMenuOtaAction("named", { ...inactiveOta, readyToApply: true }),
    ).toBe(true);
    expect(
      shouldShowAccountMenuOtaAction("named", { ...inactiveOta, inProgress: true }),
    ).toBe(true);
    expect(
      shouldShowAccountMenuOtaAction("named", { ...inactiveOta, hasError: true }),
    ).toBe(true);
  });
});
