// Client for Bot routines: scheduled reminders, patrols, memory tidies and autonomous studies
// (hub routes in crates/hub/src/routes/bot_routines.rs).

import { orchRequest } from "./orchestrationApi";

export type RoutineKind = "remind" | "patrol" | "tidy" | "study";
export type RoutineScheduleKind = "daily" | "every_hours" | "every_minutes";
export type RoutineRunStatus = "running" | "done" | "failed" | "missed" | "skipped";

export interface BotRoutine {
  id: string;
  bot_id: string;
  name: string;
  kind: RoutineKind;
  schedule_kind: RoutineScheduleKind;
  /** Daily: minutes after local midnight (0..1439). */
  at_minute: number;
  /** Daily: 0 = Monday .. 6 = Sunday; all seven when it runs every day. */
  weekdays: number[];
  /** `every_hours`: the interval, 1..=24, counted from local midnight. */
  every_hours: number;
  /** `every_minutes`: the interval, 1..=1440, counted from local midnight. */
  every_minutes?: number;
  /** Offset the times are in; fixed, daylight-saving changes are not followed. */
  utc_offset_minutes: number;
  prompt: string;
  enabled: boolean;
  /** How late a run may still happen after an outage, in minutes. */
  grace_minutes: number;
  last_run_at: number | null;
  last_result: string | null;
  missed_count: number;
  created_at: number;
  updated_at: number;
}

export interface BotRoutineRun {
  id: string;
  routine_id: string;
  /** Unix seconds of the scheduled minute. */
  slot: number;
  status: RoutineRunStatus;
  started_at: number;
  finished_at: number | null;
  result: string | null;
}

export interface RoutineInput {
  name: string;
  kind: RoutineKind;
  schedule_kind: RoutineScheduleKind;
  /** Daily: "HH:MM" local time. */
  at?: string;
  /** Daily: omit for every day. */
  weekdays?: number[];
  every_hours?: number;
  every_minutes?: number;
  /** Defaults to this device's offset (see `localUtcOffsetMinutes`). */
  utc_offset_minutes?: number;
  prompt?: string;
  grace_minutes?: number;
}

export type RoutinePatch = Partial<RoutineInput> & { enabled?: boolean };

/** This device's offset from UTC in minutes (UTC+8 is 480). */
export const localUtcOffsetMinutes = (date: Date = new Date()): number => -date.getTimezoneOffset() || 0;

const WEEKDAY_NAMES = ["一", "二", "三", "四", "五", "六", "日"];

/** 0 = Monday .. 6 = Sunday to the phrase after 每天 09:00（…）; null when it is every day. */
export function formatWeekdays(weekdays: number[]): string | null {
  const days = [...new Set(weekdays)].filter((d) => d >= 0 && d <= 6).sort((a, b) => a - b);
  if (days.length === 0 || days.length === 7) return null;
  if (days.length > 1 && days[days.length - 1] - days[0] === days.length - 1) {
    return `周${WEEKDAY_NAMES[days[0]]}至周${WEEKDAY_NAMES[days[days.length - 1]]}`;
  }
  return days.map((d) => `周${WEEKDAY_NAMES[d]}`).join("、");
}

export const formatAt = (minute: number): string =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

/** 「每天 09:00（周一至周五）」, 「每 4 小时」, or 「每 5 分钟」. */
export function formatSchedule(
  r: Pick<BotRoutine, "schedule_kind" | "at_minute" | "weekdays" | "every_hours" | "every_minutes">,
): string {
  if (r.schedule_kind === "every_minutes") {
    const mins = r.every_minutes || 5;
    return mins === 1 ? "每分钟" : `每 ${mins} 分钟`;
  }
  if (r.schedule_kind === "every_hours") {
    return r.every_hours === 1 ? "每小时" : `每 ${r.every_hours} 小时`;
  }
  const days = formatWeekdays(r.weekdays);
  return `每天 ${formatAt(r.at_minute)}${days ? `（${days}）` : ""}`;
}

const bot = (id: string) => `/api/terminal-bots/${encodeURIComponent(id)}`;
const routine = (id: string) => `/api/bot-routines/${encodeURIComponent(id)}`;

export const listRoutines = (botId: string, signal?: AbortSignal) =>
  orchRequest<BotRoutine[]>("GET", `${bot(botId)}/routines`, undefined, signal);
export const createRoutine = (botId: string, input: RoutineInput) =>
  orchRequest<BotRoutine>("POST", `${bot(botId)}/routines`, {
    ...input,
    utc_offset_minutes: input.utc_offset_minutes ?? localUtcOffsetMinutes(),
  });
export const updateRoutine = (id: string, patch: RoutinePatch) =>
  orchRequest<BotRoutine>("PATCH", routine(id), patch);
export const deleteRoutine = (id: string) => orchRequest<void>("DELETE", routine(id));
export const runRoutineNow = (id: string) => orchRequest<BotRoutineRun>("POST", `${routine(id)}/run`);
export const listRoutineRuns = (id: string, signal?: AbortSignal) =>
  orchRequest<BotRoutineRun[]>("GET", `${routine(id)}/runs`, undefined, signal);
