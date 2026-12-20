import { describe, expect, it } from "vitest";
import { chatBubbleFullTime, chatBubbleTimeLabel } from "./chatTimeLabel";

describe("chatBubbleTimeLabel", () => {
  const now = new Date(2026, 11, 20, 15, 0).getTime();
  const at = (y: number, m: number, d: number, h = 14, min = 32) =>
    new Date(y, m, d, h, min).getTime();

  it("shows only the clock for today", () => {
    expect(chatBubbleTimeLabel(at(2026, 11, 20), true, now)).toBe("14:32");
    expect(chatBubbleTimeLabel(at(2026, 11, 20, 0, 5), false, now)).toBe("00:05");
  });

  it("says yesterday", () => {
    expect(chatBubbleTimeLabel(at(2026, 11, 19), true, now)).toBe("昨天 14:32");
    expect(chatBubbleTimeLabel(at(2026, 11, 19), false, now)).toBe("Yesterday 14:32");
  });

  it("names the day earlier this year, and the year before that", () => {
    expect(chatBubbleTimeLabel(at(2026, 11, 3), true, now)).toBe("12月3日 14:32");
    expect(chatBubbleTimeLabel(at(2026, 11, 3), false, now)).toBe("Dec 3, 14:32");
    expect(chatBubbleTimeLabel(at(2025, 11, 3), true, now)).toBe("2025年12月3日 14:32");
    expect(chatBubbleTimeLabel(at(2025, 11, 3), false, now)).toBe("Dec 3, 2025, 14:32");
  });

  it("says yesterday across New Year, then names the year", () => {
    const newYear = new Date(2027, 0, 1, 9, 0).getTime();
    expect(chatBubbleTimeLabel(at(2026, 11, 31), true, newYear)).toBe("昨天 14:32");
    expect(chatBubbleTimeLabel(at(2026, 11, 30), true, newYear)).toBe("2026年12月30日 14:32");
  });

  it("gives the full date and time for the tooltip", () => {
    const full = chatBubbleFullTime(at(2025, 11, 3), true);
    expect(full).toContain("2025");
    expect(full).toContain("12月3日");
    expect(full).toContain("14:32");
    expect(chatBubbleFullTime(undefined, false)).toBe("");
  });

  it("is empty without a time", () => {
    expect(chatBubbleTimeLabel(undefined, true, now)).toBe("");
  });
});
