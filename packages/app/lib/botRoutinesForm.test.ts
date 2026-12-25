import { describe, expect, it } from "vitest";

import type { BotRoutine, BotRoutineRun } from "./botRoutinesApi";
import {
  buildRoutineInput,
  emptyRoutineForm,
  firstLine,
  hasRunningRun,
  KIND_HINTS,
  KIND_LABELS,
  routineToForm,
  runStatusLabel,
  sortRuns,
  type RoutineForm,
} from "./botRoutinesForm";

const form = (patch: Partial<RoutineForm> = {}): RoutineForm => ({ ...emptyRoutineForm(), name: "Standup", prompt: "stand up", ...patch });
const error = (f: RoutineForm) => {
  const r = buildRoutineInput(f);
  return r.ok ? null : r.error;
};

describe("buildRoutineInput", () => {
  it("builds a daily every-day reminder without weekdays and with the default grace", () => {
    expect(buildRoutineInput(form())).toEqual({
      ok: true,
      input: { name: "Standup", kind: "remind", schedule_kind: "daily", at: "09:00", prompt: "stand up", grace_minutes: 120 },
    });
  });

  it("sends the chosen weekdays sorted and de-duplicated", () => {
    const r = buildRoutineInput(form({ weekdays: [4, 0, 2, 2] }));
    expect(r.ok && r.input.weekdays).toEqual([0, 2, 4]);
  });

  it("builds an every-N-hours patrol and drops the time", () => {
    const r = buildRoutineInput(form({ kind: "patrol", scheduleKind: "every_hours", everyHours: " 6 ", graceMinutes: "30" }));
    expect(r).toEqual({
      ok: true,
      input: { name: "Standup", kind: "patrol", schedule_kind: "every_hours", every_hours: 6, prompt: "stand up", grace_minutes: 30 },
    });
  });

  it("needs no prompt for a tidy and sends an empty one", () => {
    const r = buildRoutineInput(form({ kind: "tidy", prompt: "" }));
    expect(r.ok && r.input.prompt).toBe("");
  });

  it("builds a daily study routine with labels, hints, and prompt validation", () => {
    expect(KIND_LABELS.study).toBe("自主学习");
    expect(KIND_HINTS.study).toContain("经验库");

    const r = buildRoutineInput(
      form({
        name: "SEO 研究",
        kind: "study",
        scheduleKind: "daily",
        at: "08:00",
        prompt: "  调研 B2B 外贸独立站 SEO 案例  ",
      }),
    );
    expect(r).toEqual({
      ok: true,
      input: {
        name: "SEO 研究",
        kind: "study",
        schedule_kind: "daily",
        at: "08:00",
        prompt: "调研 B2B 外贸独立站 SEO 案例",
        grace_minutes: 120,
      },
    });
  });

  it("explains what is wrong in Chinese", () => {
    expect(error(form({ name: "  " }))).toContain("名称");
    expect(error(form({ name: "x".repeat(61) }))).toContain("名称");
    expect(error(form({ at: "24:00" }))).toContain("HH:MM");
    expect(error(form({ at: "" }))).toContain("HH:MM");
    expect(error(form({ weekdays: [] }))).toContain("至少选一天");
    expect(error(form({ scheduleKind: "every_hours", everyHours: "0" }))).toContain("1 到 24");
    expect(error(form({ scheduleKind: "every_hours", everyHours: "25" }))).toContain("1 到 24");
    expect(error(form({ scheduleKind: "every_hours", everyHours: "2.5" }))).toContain("1 到 24");
    expect(error(form({ prompt: " " }))).toContain("提醒内容");
    expect(error(form({ kind: "patrol", prompt: "" }))).toContain("巡查");
    expect(error(form({ kind: "study", prompt: "   " }))).toBe("请填写想让它自主研究的内容。");
    expect(error(form({ prompt: "x".repeat(1001) }))).toContain("1000");
    expect(error(form({ kind: "patrol", prompt: "x".repeat(1001) }))).toBeNull();
    expect(error(form({ kind: "study", prompt: "x".repeat(1001) }))).toBeNull();
    expect(error(form({ kind: "study", prompt: "x".repeat(4001) }))).toContain("4000");
    expect(error(form({ graceMinutes: "0" }))).toContain("宽限");
    expect(error(form({ graceMinutes: "1441" }))).toContain("宽限");
  });
});

describe("routineToForm", () => {
  it("round-trips a stored routine", () => {
    const r = {
      name: "Standup", kind: "remind", schedule_kind: "daily", at_minute: 545, weekdays: [0, 1, 2, 3, 4],
      every_hours: 0, prompt: "stand up", grace_minutes: 60,
    } as BotRoutine;
    const f = routineToForm(r);
    expect(f).toMatchObject({ at: "09:05", weekdays: [0, 1, 2, 3, 4], everyHours: "4", graceMinutes: "60" });
    const built = buildRoutineInput(f);
    expect(built.ok && built.input).toMatchObject({ at: "09:05", weekdays: [0, 1, 2, 3, 4], grace_minutes: 60 });
  });
});

describe("run helpers", () => {
  const run = (id: string, slot: number, status: BotRoutineRun["status"]): BotRoutineRun => ({
    id, routine_id: "r", slot, status, started_at: slot * 1000, finished_at: null, result: null,
  });

  it("labels every status", () => {
    expect(["running", "done", "failed", "missed", "skipped"].map((s) => runStatusLabel(s as BotRoutineRun["status"]))).toEqual([
      "运行中", "完成", "失败", "错过", "跳过",
    ]);
  });

  it("sorts newest first and detects a running run", () => {
    const runs = [run("a", 100, "done"), run("b", 300, "running"), run("c", 200, "done")];
    expect(sortRuns(runs).map((r) => r.id)).toEqual(["b", "c", "a"]);
    expect(hasRunningRun(runs)).toBe(true);
    expect(hasRunningRun([run("a", 1, "done")])).toBe(false);
    expect(hasRunningRun(null)).toBe(false);
  });

  it("shortens the first non-empty result line", () => {
    expect(firstLine("\n  hello  \nworld")).toBe("hello");
    expect(firstLine("a".repeat(100), 10)).toBe(`${"a".repeat(10)}…`);
    expect(firstLine("  \n ")).toBeNull();
    expect(firstLine(null)).toBeNull();
  });
});
