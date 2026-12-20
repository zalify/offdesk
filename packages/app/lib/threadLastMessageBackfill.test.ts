import { describe, expect, it } from "vitest";
import { backfillTargets, latestMessageAt } from "./threadLastMessageBackfill";

describe("latestMessageAt", () => {
  it("takes the latest real message time and ignores messages without one", () => {
    expect(latestMessageAt([{ at_ms: 5 }, {}, { at_ms: 9 }, { at_ms: Number.NaN }])).toBe(9);
    expect(latestMessageAt([{}, {}])).toBe(0);
  });
});

describe("backfillTargets", () => {
  const rec = (id: string, updatedAt: number, machineId: string | null = "m") =>
    ({ id, updatedAt, machineId }) as { id: string; updatedAt: number; machineId: string };
  it("reads conversations not read yet, most recent first, once per session", () => {
    const known = new Map([["seen", 100]]);
    const tried = new Set(["tried"]);
    const targets = backfillTargets(
      [rec("old", 1), rec("seen", 50), rec("tried", 60), rec("new", 70), rec("nomachine", 80, null)],
      (id) => known.get(id),
      tried,
    );
    expect(targets.map((t) => t.id)).toEqual(["new", "old"]);
    expect(backfillTargets([rec("a", 1), rec("b", 2), rec("c", 3)], () => undefined, new Set(), 2).map((t) => t.id)).toEqual(["c", "b"]);
  });
});
