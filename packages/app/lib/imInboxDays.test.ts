import { describe, expect, it } from "vitest";
import { formatInboxTimeUnder, groupRowsByDay, type ImInboxRow } from "./imInboxModel";

const NOW = new Date(2027, 0, 2, 10, 30).getTime();
const at = (month: number, day: number, hour: number, minute = 0) =>
  new Date(month === 12 ? 2026 : 2027, month - 1, day, hour, minute).getTime();
const row = (id: string, lastActivityMs: number, working = false) =>
  ({ id, lastActivityMs, working }) as ImInboxRow;

describe("the message list by day", () => {
  it("parts rows at midnight, keeps their order, and leaves out a day without any", () => {
    const rows = [
      row("a", at(1, 2, 10)),
      row("b", at(1, 2, 0)),
      row("c", at(1, 1, 23, 59)),
      row("d", at(12, 31, 23, 59)),
      row("e", 0),
    ];
    expect(groupRowsByDay(rows, NOW).map((g) => [g.day, g.rows.map((r) => r.id)])).toEqual([
      ["today", ["a", "b"]],
      ["yesterday", ["c"]],
      ["earlier", ["d", "e"]],
    ]);
    expect(groupRowsByDay([row("d", at(12, 31, 9))], NOW).map((g) => g.day)).toEqual(["earlier"]);
  });

  it("has a chat at work under today, whenever it was last written in", () => {
    expect(groupRowsByDay([row("a", at(12, 20, 9), true)], NOW)[0].day).toBe("today");
  });

  it("says the time of day under 昨天, where 昨天 is said already", () => {
    expect(formatInboxTimeUnder("yesterday", at(1, 1, 19, 5), NOW, true)).toBe("19:05");
    expect(formatInboxTimeUnder("yesterday", at(1, 1, 0, 5), NOW, false)).toBe("12:05 AM");
    expect(formatInboxTimeUnder(undefined, at(1, 1, 19, 5), NOW, true)).toBe("昨天");
  });
});
