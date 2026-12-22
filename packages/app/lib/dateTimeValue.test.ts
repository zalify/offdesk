import { describe, expect, it } from "vitest";
import {
  addDays,
  addMonths,
  clampTime,
  isDateDisabled,
  isMonthOutside,
  isTimePartDisabled,
  monthWeeks,
  moveCalendarFocus,
  parseDateText,
  parseDateTimeText,
  parseTimeText,
  setRangeEnd,
  setTimePart,
  splitDateTime,
  timeLimitsOn,
  timePartOptions,
  weekdayLabels,
} from "./dateTimeValue";

describe("days", () => {
  it("moves across months, years and leap days", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2026-12-22", 1)).toBe("2027-01-22");
    expect(addMonths("2028-02-29", -12)).toBe("2027-02-28");
  });

  it("lays a month out in six weeks from either first day", () => {
    const sunday = monthWeeks("2026-12", 0);
    expect(sunday).toHaveLength(6);
    expect(sunday[0]).toEqual([
      "2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05",
    ]);
    expect(sunday[5][6]).toBe("2027-01-09");
    expect(monthWeeks("2026-12", 1)[0][0]).toBe("2026-11-30");
    // A month that starts on the last day of the week
    expect(monthWeeks("2026-11", 1)[0][6]).toBe("2026-11-01");
  });

  it("names the columns in the order of the week", () => {
    expect(weekdayLabels("en-US", 0).map((d) => d.short)).toEqual(["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"]);
    expect(weekdayLabels("zh-CN", 1).map((d) => d.short)).toEqual(["一", "二", "三", "四", "五", "六", "日"]);
  });

  it("limits days by min, max and disabled", () => {
    const limits = { min: "2026-12-10", max: "2026-12-20", disabled: ["2026-12-15"] };
    expect(["2026-12-09", "2026-12-10", "2026-12-15", "2026-12-20", "2026-12-21"].map((d) => isDateDisabled(d, limits)))
      .toEqual([true, false, true, false, true]);
    expect(isDateDisabled("2026-12-12", { disabled: (d) => d.endsWith("12") })).toBe(true);
    expect(isDateDisabled("2026-12-12", { disabled: true })).toBe(true);
    expect(isMonthOutside("2026-11", limits)).toBe(true);
    expect(isMonthOutside("2026-12", limits)).toBe(false);
    expect(isMonthOutside("2027-01", limits)).toBe(true);
  });

  it("maps keys to the day they move to", () => {
    const move = (key: string, shiftKey = false) => moveCalendarFocus("2026-12-22", key, { shiftKey, weekStart: 1 });
    expect(move("ArrowLeft")).toBe("2026-12-21");
    expect(move("ArrowRight")).toBe("2026-12-23");
    expect(move("ArrowUp")).toBe("2026-12-15");
    expect(move("ArrowDown")).toBe("2026-12-29");
    expect(move("Home")).toBe("2026-12-21");
    expect(move("End")).toBe("2026-12-27");
    expect(move("PageDown")).toBe("2027-01-22");
    expect(move("PageUp", true)).toBe("2025-12-22");
    expect(move("a")).toBeNull();
  });

  it("reads typed dates and rejects days that don't exist", () => {
    for (const text of ["2026-12-05", "2026/12/5", "20261205", "12-05", "12/5", "2026年12月5日"]) {
      expect(parseDateText(text, "2026-01-01"), text).toBe("2026-12-05");
    }
    for (const text of ["", "2026-02-30", "2026-13-01", "tomorrow"]) {
      expect(parseDateText(text, "2026-01-01"), text).toBeNull();
    }
  });
});

describe("ranges", () => {
  it("never runs backwards: the other end comes along", () => {
    const range = { start: "2026-12-05", end: "2026-12-08" };
    expect(setRangeEnd(range, "start", "2026-12-22")).toEqual({ start: "2026-12-22", end: "2026-12-22" });
    expect(setRangeEnd(range, "end", "2026-12-01")).toEqual({ start: "2026-12-01", end: "2026-12-01" });
    expect(setRangeEnd(range, "end", "2026-12-31")).toEqual({ start: "2026-12-05", end: "2026-12-31" });
  });

  it("keeps one end when the other is empty or cleared", () => {
    expect(setRangeEnd({ start: null, end: null }, "end", "2026-12-08")).toEqual({ start: null, end: "2026-12-08" });
    expect(setRangeEnd({ start: "2026-12-05", end: "2026-12-08" }, "start", null)).toEqual({
      start: null,
      end: "2026-12-08",
    });
  });
});

describe("times", () => {
  it("reads typed times", () => {
    for (const text of ["9:30", "09:30", "0930", "930", "9：30"]) expect(parseTimeText(text), text).toBe("09:30");
    expect(parseTimeText("9")).toBe("09:00");
    expect(parseTimeText("093015", true)).toBe("09:30:15");
    expect(parseTimeText("9:30", true)).toBe("09:30:00");
    for (const text of ["24:00", "12:60", "noon", ""]) expect(parseTimeText(text), text).toBeNull();
  });

  it("keeps a picked part inside min and max", () => {
    const limits = { min: "09:30", max: "18:00" };
    expect(setTimePart(null, "hour", "09", limits)).toBe("09:30");
    expect(setTimePart("10:45", "hour", "18", limits)).toBe("18:00");
    expect(setTimePart("10:45", "minute", "15", limits)).toBe("10:15");
    expect(clampTime("20:00:00", { max: "18:00" })).toBe("18:00:59");
    expect(isTimePartDisabled("10:00", "hour", "08", limits)).toBe(true);
    expect(isTimePartDisabled("10:00", "hour", "09", limits)).toBe(false);
    expect(isTimePartDisabled("09:30", "minute", "15", limits)).toBe(true);
    expect(isTimePartDisabled("18:00", "minute", "05", limits)).toBe(true);
  });

  it("lists steps, and a time between two steps", () => {
    expect(timePartOptions("hour", 1, null)).toHaveLength(24);
    expect(timePartOptions("minute", 15, "07")).toEqual(["00", "07", "15", "30", "45"]);
  });
});

describe("moments", () => {
  it("splits and reads a day with a time", () => {
    expect(splitDateTime("2026-12-22T17:00")).toEqual({ date: "2026-12-22", time: "17:00" });
    expect(splitDateTime("2026-12-22")).toEqual({ date: "2026-12-22", time: null });
    expect(parseDateTimeText("2026-12-22 17:00", "2026-01-01", "09:00")).toBe("2026-12-22T17:00");
    expect(parseDateTimeText("12/22", "2026-01-01", "09:00")).toBe("2026-12-22T09:00");
    expect(parseDateTimeText("2026-12-22 25:00", "2026-01-01", "09:00")).toBeNull();
  });

  it("limits times only on the first and last day", () => {
    const limits = { min: "2026-12-22T08:30", max: "2026-12-24T18:00" };
    expect(timeLimitsOn("2026-12-22", limits)).toEqual({ min: "08:30:00", max: null });
    expect(timeLimitsOn("2026-12-23", limits)).toEqual({ min: null, max: null });
    expect(timeLimitsOn("2026-12-24", limits)).toEqual({ min: null, max: "18:00" });
    // A day on its own is open until midnight
    expect(timeLimitsOn("2026-12-24", { max: "2026-12-24" })).toEqual({ min: null, max: null });
  });
});
