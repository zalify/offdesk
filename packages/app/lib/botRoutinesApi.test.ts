import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./orchestrationApi", () => ({ orchRequest: vi.fn() }));

import { orchRequest } from "./orchestrationApi";
import {
  createRoutine,
  deleteRoutine,
  formatSchedule,
  formatWeekdays,
  listRoutineRuns,
  localUtcOffsetMinutes,
  runRoutineNow,
  updateRoutine,
} from "./botRoutinesApi";

const request = vi.mocked(orchRequest);

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue(undefined);
});

describe("formatSchedule", () => {
  const daily = (at_minute: number, weekdays: number[]) =>
    formatSchedule({ schedule_kind: "daily", at_minute, weekdays, every_hours: 0 });

  it("shows every day, a weekday range, a set of days and every N hours", () => {
    expect(daily(540, [0, 1, 2, 3, 4, 5, 6])).toBe("每天 09:00");
    expect(daily(540, [])).toBe("每天 09:00");
    expect(daily(540, [0, 1, 2, 3, 4])).toBe("每天 09:00（周一至周五）");
    expect(daily(1439, [5, 6])).toBe("每天 23:59（周六至周日）");
    expect(daily(0, [0, 2, 4])).toBe("每天 00:00（周一、周三、周五）");
    expect(daily(75, [6])).toBe("每天 01:15（周日）");
    expect(formatSchedule({ schedule_kind: "every_hours", at_minute: 0, weekdays: [], every_hours: 4 })).toBe("每 4 小时");
    expect(formatSchedule({ schedule_kind: "every_hours", at_minute: 0, weekdays: [], every_hours: 1 })).toBe("每小时");
    expect(formatSchedule({ schedule_kind: "every_minutes", at_minute: 0, weekdays: [], every_hours: 0, every_minutes: 5 })).toBe("每 5 分钟");
    expect(formatSchedule({ schedule_kind: "every_minutes", at_minute: 0, weekdays: [], every_hours: 0, every_minutes: 1 })).toBe("每分钟");
  });

  it("ignores duplicate and unordered weekdays", () => {
    expect(formatWeekdays([4, 0, 1, 1, 3, 2])).toBe("周一至周五");
    expect(formatWeekdays([3])).toBe("周四");
  });
});

describe("requests", () => {
  it("creates with this device's UTC offset unless one is given", async () => {
    await createRoutine("bot 1", { name: "Standup", kind: "remind", schedule_kind: "daily", at: "09:00", prompt: "hi" });
    expect(request).toHaveBeenLastCalledWith("POST", "/api/terminal-bots/bot%201/routines", {
      name: "Standup",
      kind: "remind",
      schedule_kind: "daily",
      at: "09:00",
      prompt: "hi",
      utc_offset_minutes: localUtcOffsetMinutes(),
    });
    await createRoutine("b", { name: "N", kind: "tidy", schedule_kind: "every_hours", every_hours: 6, utc_offset_minutes: -300 });
    expect(request.mock.lastCall?.[2]).toMatchObject({ utc_offset_minutes: -300, every_hours: 6 });
    await createRoutine("gefei", {
      name: "SEO 研究",
      kind: "study",
      schedule_kind: "daily",
      at: "08:00",
      prompt: "调研 B2B SEO 案例",
      utc_offset_minutes: 480,
    });
    expect(request).toHaveBeenLastCalledWith("POST", "/api/terminal-bots/gefei/routines", {
      name: "SEO 研究",
      kind: "study",
      schedule_kind: "daily",
      at: "08:00",
      prompt: "调研 B2B SEO 案例",
      utc_offset_minutes: 480,
    });
  });

  it("patches, deletes, runs and lists runs on the routine routes", async () => {
    await updateRoutine("r/1", { enabled: false });
    expect(request).toHaveBeenLastCalledWith("PATCH", "/api/bot-routines/r%2F1", { enabled: false });
    await deleteRoutine("r1");
    expect(request).toHaveBeenLastCalledWith("DELETE", "/api/bot-routines/r1");
    await runRoutineNow("r1");
    expect(request).toHaveBeenLastCalledWith("POST", "/api/bot-routines/r1/run");
    await listRoutineRuns("r1");
    expect(request).toHaveBeenLastCalledWith("GET", "/api/bot-routines/r1/runs", undefined, undefined);
  });

  it("derives the offset from the date's timezone offset", () => {
    const date = { getTimezoneOffset: () => -480 } as Date;
    expect(localUtcOffsetMinutes(date)).toBe(480);
    expect(localUtcOffsetMinutes({ getTimezoneOffset: () => 300 } as Date)).toBe(-300);
    expect(Object.is(localUtcOffsetMinutes({ getTimezoneOffset: () => 0 } as Date), 0)).toBe(true);
  });
});
