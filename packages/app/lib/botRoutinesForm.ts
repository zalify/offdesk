// Pure helpers for the 定时任务 tab: the add/edit form, its validation into a hub payload,
// and the labels for kinds and run statuses. Limits mirror crates/hub/src/db/bot_routines.rs.

import {
  formatAt,
  type BotRoutine,
  type BotRoutineRun,
  type RoutineInput,
  type RoutineKind,
  type RoutineScheduleKind,
} from "./botRoutinesApi";

export const MAX_NAME = 60;
export const MAX_REMIND_PROMPT = 1_000;
export const MAX_PROMPT = 4_000;
export const MAX_GRACE_MINUTES = 24 * 60;
export const DEFAULT_GRACE_MINUTES = 120;
export const ALL_WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];

export const KIND_LABELS: Record<RoutineKind, string> = {
  remind: "提醒",
  patrol: "巡查",
  tidy: "整理记忆",
  study: "自主学习",
};

export const KIND_HINTS: Record<RoutineKind, string> = {
  remind: "到点把这段话发进 Bot 的终端（你正在输入时会等一等）。",
  patrol: "到点让 Bot 在后台只读地巡查一遍，结果保存在运行记录里。",
  tidy: "到点让 Bot 在后台整理自己的记忆（合并、改写、忘掉），改动都可以撤销。",
  study: "到点让 Bot 在后台自主联网调研并沉淀经验到「学习」经验库，全程只读不改文件或规矩。",
};

export const WEEKDAY_CHIPS = ["一", "二", "三", "四", "五", "六", "日"];

export interface RoutineForm {
  name: string;
  kind: RoutineKind;
  scheduleKind: RoutineScheduleKind;
  /** "HH:MM" */
  at: string;
  weekdays: number[];
  /** Kept as text so the field can be edited freely. */
  everyHours: string;
  everyMinutes?: string;
  prompt: string;
  graceMinutes: string;
}

export const emptyRoutineForm = (): RoutineForm => ({
  name: "",
  kind: "remind",
  scheduleKind: "daily",
  at: "09:00",
  weekdays: [...ALL_WEEKDAYS],
  everyHours: "4",
  everyMinutes: "5",
  prompt: "",
  graceMinutes: String(DEFAULT_GRACE_MINUTES),
});

export function routineToForm(r: BotRoutine): RoutineForm {
  return {
    name: r.name,
    kind: r.kind,
    scheduleKind: r.schedule_kind,
    at: formatAt(r.at_minute),
    weekdays: r.weekdays.length > 0 ? [...r.weekdays] : [...ALL_WEEKDAYS],
    everyHours: String(r.every_hours || 4),
    everyMinutes: String(r.every_minutes || 5),
    prompt: r.prompt,
    graceMinutes: String(r.grace_minutes),
  };
}

export type FormResult = { ok: true; input: RoutineInput } | { ok: false; error: string };

const wholeNumber = (text: string): number | null => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : null);

/** The form as a hub payload, or the first thing wrong with it in Chinese. */
export function buildRoutineInput(form: RoutineForm): FormResult {
  const name = form.name.trim();
  if (!name) return { ok: false, error: "请填写名称。" };
  if ([...name].length > MAX_NAME) return { ok: false, error: `名称最多 ${MAX_NAME} 个字。` };

  const input: RoutineInput = { name, kind: form.kind, schedule_kind: form.scheduleKind };

  if (form.scheduleKind === "daily") {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(form.at)) return { ok: false, error: "请选择有效的时间（HH:MM）。" };
    const days = [...new Set(form.weekdays)].filter((d) => d >= 0 && d <= 6).sort((a, b) => a - b);
    if (days.length === 0) return { ok: false, error: "至少选一天。" };
    input.at = form.at;
    // Every day is the default: leave `weekdays` out.
    if (days.length < 7) input.weekdays = days;
  } else if (form.scheduleKind === "every_minutes") {
    const n = wholeNumber(form.everyMinutes ?? "");
    if (n == null || n < 1 || n > 1440) return { ok: false, error: "间隔要是 1 到 1440 之间的整数分钟。" };
    input.every_minutes = n;
  } else {
    const n = wholeNumber(form.everyHours);
    if (n == null || n < 1 || n > 24) return { ok: false, error: "间隔要是 1 到 24 之间的整数小时。" };
    input.every_hours = n;
  }

  if (form.kind !== "tidy") {
    const prompt = form.prompt.trim();
    if (!prompt) {
      const error =
        form.kind === "remind"
          ? "请填写提醒内容。"
          : form.kind === "study"
            ? "请填写想让它自主研究的内容。"
            : "请填写巡查要做什么。";
      return { ok: false, error };
    }
    const max = form.kind === "remind" ? MAX_REMIND_PROMPT : MAX_PROMPT;
    if ([...prompt].length > max) return { ok: false, error: `内容最多 ${max} 个字。` };
    input.prompt = prompt;
  } else {
    input.prompt = "";
  }

  const grace = wholeNumber(form.graceMinutes);
  if (grace == null || grace < 1 || grace > MAX_GRACE_MINUTES) {
    return { ok: false, error: `补跑宽限要是 1 到 ${MAX_GRACE_MINUTES} 之间的整数分钟。` };
  }
  input.grace_minutes = grace;
  return { ok: true, input };
}

export const RUN_STATUS_LABELS: Record<BotRoutineRun["status"], string> = {
  running: "运行中",
  done: "完成",
  failed: "失败",
  missed: "错过",
  skipped: "跳过",
};

export const runStatusLabel = (status: BotRoutineRun["status"]): string => RUN_STATUS_LABELS[status] ?? status;

/** First non-empty line of a result, shortened for a list row (null when there is none). */
export function firstLine(text: string | null | undefined, max = 80): string | null {
  const line = (text ?? "").split("\n").map((l) => l.trim()).find((l) => l.length > 0);
  if (!line) return null;
  const chars = [...line];
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : line;
}

/** A routine's run is still going: the newest run is `running`. */
export const hasRunningRun = (runs: BotRoutineRun[] | null | undefined): boolean =>
  (runs ?? []).some((r) => r.status === "running");

/** Runs newest first. */
export const sortRuns = (runs: BotRoutineRun[]): BotRoutineRun[] =>
  [...runs].sort((a, b) => b.slot - a.slot || b.started_at - a.started_at);
