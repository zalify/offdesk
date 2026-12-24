import { describe, expect, it } from "vitest";
import {
  buildBotSidebarTooltip,
  diffLocalCalendarDays,
  formatBotDueCountdown,
  getBotDueSeverity,
  hasBotDueOrStatus,
  parseLocalYmd,
  summarizeBotDueGroup,
} from "./botDueStatus";

describe("botDueStatus", () => {
  const localNow = new Date(2026, 11, 24, 22, 30, 0); // 2026-12-24 22:30 local

  it("parses valid local YYYY-MM-DD and rejects invalid dates", () => {
    const d = parseLocalYmd("2026-12-30");
    expect(d).not.toBeNull();
    expect(d?.getFullYear()).toBe(2026);
    expect(d?.getMonth()).toBe(11);
    expect(d?.getDate()).toBe(30);

    expect(parseLocalYmd("2026-02-30")).toBeNull();
    expect(parseLocalYmd("2026-12-1")).toBeNull();
    expect(parseLocalYmd("not-a-date")).toBeNull();
    expect(parseLocalYmd("")).toBeNull();
    expect(parseLocalYmd(null)).toBeNull();
  });

  it("calculates local calendar day diff without UTC off-by-one drift", () => {
    const earlyMorning = new Date(2026, 11, 24, 0, 5, 0);
    const lateNight = new Date(2026, 11, 24, 23, 55, 0);
    expect(diffLocalCalendarDays("2026-12-24", earlyMorning)).toBe(0);
    expect(diffLocalCalendarDays("2026-12-24", lateNight)).toBe(0);
    expect(diffLocalCalendarDays("2026-12-27", lateNight)).toBe(3);
    expect(diffLocalCalendarDays("2026-12-22", earlyMorning)).toBe(-2);
  });

  it("grades 3-tier countdown severity and Chinese/English copy", () => {
    // > 3 days -> normal
    const normalZh = formatBotDueCountdown("2026-12-29", "交期", true, localNow);
    expect(normalZh?.severity).toBe("normal");
    expect(normalZh?.pillText).toBe("交期 剩 5 天");

    // 1..3 days -> soon
    const soonZh = formatBotDueCountdown("2026-12-26", "交期", true, localNow);
    expect(soonZh?.severity).toBe("soon");
    expect(soonZh?.pillText).toBe("交期 剩 2 天");

    // 0 days -> soon (due today)
    const todayZh = formatBotDueCountdown("2026-12-24", null, true, localNow);
    expect(todayZh?.severity).toBe("soon");
    expect(todayZh?.label).toBe("截止");
    expect(todayZh?.pillText).toBe("截止 今日到期");

    // < 0 days -> overdue
    const overdueZh = formatBotDueCountdown("2026-12-22", "上线", true, localNow);
    expect(overdueZh?.severity).toBe("overdue");
    expect(overdueZh?.pillText).toBe("上线 逾期 2 天");

    // English copy
    const overdueEn = formatBotDueCountdown("2026-12-22", null, false, localNow);
    expect(overdueEn?.pillText).toBe("Due 2d overdue");
    const todayEn = formatBotDueCountdown("2026-12-24", "Ship", false, localNow);
    expect(todayEn?.pillText).toBe("Ship due today");
  });

  it("preserves legacy tooltip when unset and builds complete Layout A tooltip when set", () => {
    expect(
      buildBotSidebarTooltip(
        { name: "研发助手", role: "负责核心服务开发" },
        true,
        localNow,
      ),
    ).toBe("研发助手 · 负责核心服务开发");

    expect(
      buildBotSidebarTooltip(
        {
          name: "欧卓斯",
          role: "负责官网建站与调研",
          dueAt: "2026-12-27",
          dueLabel: "交期",
          statusText: "等客户补素材",
        },
        true,
        localNow,
      ),
    ).toBe("交期：2026-12-27（剩 3 天） · 状态：等客户补素材 · 职责：负责官网建站与调研");

    expect(
      buildBotSidebarTooltip(
        {
          name: "测试",
          role: "自动化回归",
          statusText: "等待确认方案",
        },
        true,
        localNow,
      ),
    ).toBe("状态：等待确认方案 · 职责：自动化回归");
  });

  it("summarizes overdue and soon counts for collapsed Bot groups", () => {
    expect(
      summarizeBotDueGroup(
        [
          { dueAt: "2026-12-22" }, // overdue (-2)
          { dueAt: "2026-12-23" }, // overdue (-1)
          { dueAt: "2026-12-24" }, // soon (0)
          { dueAt: "2026-12-27" }, // soon (+3)
          { dueAt: "2026-12-28" }, // normal (+4)
          { dueAt: null },
        ],
        localNow,
      ),
    ).toEqual({ overdueCount: 2, soonCount: 2 });

    expect(hasBotDueOrStatus({ dueAt: null, statusText: null }, localNow)).toBe(false);
    expect(hasBotDueOrStatus({ dueAt: "2026-12-28", statusText: null }, localNow)).toBe(true);
    expect(hasBotDueOrStatus({ dueAt: null, statusText: "等素材" }, localNow)).toBe(true);
    expect(getBotDueSeverity("2026-12-24", localNow)).toBe("soon");
  });
});
