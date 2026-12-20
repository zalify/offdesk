import { describe, expect, it } from "vitest";
import { currentUsageBuckets, staleUsageNote } from "./usage";

const H = 3_600_000;
const now = Date.parse("2026-12-20T08:00:00Z");

describe("staleUsageNote", () => {
  it("says how old Claude Code's cached numbers are", () => {
    expect(staleUsageNote({ agent: "claude", updated_at_ms: now - 26 * H }, "zh", now)).toBe(
      "数据更新于 1 天前，Claude Code 只偶尔刷新它",
    );
    expect(staleUsageNote({ agent: "codex", updated_at_ms: now - 2 * H }, "zh", now)).toBe("数据更新于 2 小时前");
    expect(staleUsageNote({ agent: "claude", updated_at_ms: now - 5 * 60_000 }, "zh", now)).toBeNull();
    expect(staleUsageNote({ agent: "claude" }, "zh", now)).toBeNull();
  });
});

describe("currentUsageBuckets", () => {
  it("shows a window that reset after the numbers were read as full", () => {
    const buckets = currentUsageBuckets(
      {
        updated_at_ms: now - 26 * H,
        buckets: [
          { id: "5h", label: "5h", remaining_percent: 10, resets_at: new Date(now - H).toISOString() },
          { id: "7d", label: "7d", remaining_percent: 80, resets_at: new Date(now + 70 * H).toISOString() },
        ],
      },
      now,
    );
    expect(buckets[0]).toMatchObject({ remaining_percent: 100, resetSinceRead: true });
    expect(buckets[1]).toMatchObject({ remaining_percent: 80 });
    expect(buckets[1].resetSinceRead).toBeUndefined();
  });
});
