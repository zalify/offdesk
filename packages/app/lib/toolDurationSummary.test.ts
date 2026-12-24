import { describe, expect, it } from "vitest";
import {
  computeToolGroupDurationMs,
  formatToolGroupDuration,
  formatToolGroupSummaryLabel,
} from "./toolDurationSummary";

describe("toolDurationSummary", () => {
  it("computes elapsed duration from first tool to last tool or next assistant message", () => {
    expect(
      computeToolGroupDurationMs([
        { at_ms: 10_000 },
        { at_ms: 25_000 },
        { at_ms: 97_000 },
      ]),
    ).toBe(87_000);

    // Next assistant message extends the end timestamp
    expect(
      computeToolGroupDurationMs(
        [{ at_ms: 10_000 }, { at_ms: 20_000 }],
        97_000,
      ),
    ).toBe(87_000);

    // Earlier or invalid nextAssistantAtMs does not shrink elapsed time
    expect(
      computeToolGroupDurationMs(
        [{ at_ms: 10_000 }, { at_ms: 50_000 }],
        30_000,
      ),
    ).toBe(40_000);
  });

  it("returns null when timestamps are missing or duration is under 1s", () => {
    expect(computeToolGroupDurationMs([{}, {}])).toBeNull();
    expect(
      computeToolGroupDurationMs([{ at_ms: 10_000 }, { at_ms: 10_500 }]),
    ).toBeNull();
    expect(
      computeToolGroupDurationMs([{ at_ms: 10_000 }], 10_999),
    ).toBeNull();
  });

  it("formats durations cleanly in Chinese and English", () => {
    expect(formatToolGroupDuration(null, true)).toBeNull();
    expect(formatToolGroupDuration(999, false)).toBeNull();

    expect(formatToolGroupDuration(12_000, true)).toBe("12 秒");
    expect(formatToolGroupDuration(12_000, false)).toBe("12s");

    expect(formatToolGroupDuration(87_000, true)).toBe("1 分 27 秒");
    expect(formatToolGroupDuration(87_000, false)).toBe("1m 27s");

    expect(formatToolGroupDuration(120_000, true)).toBe("2 分");
    expect(formatToolGroupDuration(120_000, false)).toBe("2m");

    expect(formatToolGroupDuration(3_900_000, true)).toBe("1 小时 5 分");
    expect(formatToolGroupDuration(3_900_000, false)).toBe("1h 5m");

    expect(formatToolGroupDuration(7_200_000, true)).toBe("2 小时");
    expect(formatToolGroupDuration(7_200_000, false)).toBe("2h");
  });

  it("builds full summary labels and falls back gracefully when duration is unavailable", () => {
    const tools = [
      { at_ms: 1_000 },
      { at_ms: 10_000 },
      { at_ms: 30_000 },
      { at_ms: 60_000 },
      { at_ms: 88_000 },
    ];
    expect(formatToolGroupSummaryLabel(tools, true)).toBe(
      "工作了 1 分 27 秒 · 5 次调用",
    );
    expect(formatToolGroupSummaryLabel(tools, false)).toBe(
      "Worked for 1m 27s · 5 calls",
    );

    // Uses nextAssistantAtMs when tools lack spread
    expect(
      formatToolGroupSummaryLabel([{ at_ms: 1_000 }, { at_ms: 1_000 }], false, 46_000),
    ).toBe("Worked for 45s · 2 calls");

    // Fallback when timestamps are missing
    expect(formatToolGroupSummaryLabel([{}, {}, {}], true)).toBe("3 次工具调用");
    expect(formatToolGroupSummaryLabel([{}, {}, {}], false)).toBe("3 tool calls");
    expect(formatToolGroupSummaryLabel([{}], false)).toBe("1 tool call");
  });
});
