/**
 * The dates and times the odk-ui pickers read and write, as plain strings:
 * a day is `YYYY-MM-DD`, a time `HH:mm` (`HH:mm:ss` with seconds) and a moment
 * `YYYY-MM-DDTHH:mm` on the reader's own clock. All of them sort as text, so
 * comparing two of the same kind is comparing strings. Day arithmetic runs in
 * UTC, where every day is 24 hours long.
 */
import { isValidDateKey } from "./todoHelpers";

/** Days that can't be picked, besides those outside `min`/`max`. */
export type DisabledDates = readonly string[] | ((date: string) => boolean);

export interface DateLimits {
  /** First day that can be picked, `YYYY-MM-DD`. */
  min?: string | null;
  /** Last day that can be picked, `YYYY-MM-DD`. */
  max?: string | null;
  disabled?: boolean | DisabledDates;
}

export interface DateRange {
  start: string | null;
  end: string | null;
}

export type RangeEnd = "start" | "end";

/** 0 = Sunday, 1 = Monday. */
export type WeekStart = 0 | 1;

const DAY_MS = 86_400_000;
const pad = (n: number, width = 2) => String(n).padStart(width, "0");

function toUtc(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function fromUtc(d: Date): string {
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** The value when it is a real day, otherwise null. */
export function asDate(value: string | null | undefined): string | null {
  return value && isValidDateKey(value) ? value : null;
}

export function addDays(date: string, days: number): string {
  return fromUtc(new Date(toUtc(date).getTime() + days * DAY_MS));
}

/** Same day of another month; the last day when that month is shorter. */
export function addMonths(date: string, months: number): string {
  const d = toUtc(date);
  const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0));
  first.setUTCDate(Math.min(d.getUTCDate(), last.getUTCDate()));
  return fromUtc(first);
}

/** `YYYY-MM` of a day. */
export function monthOf(date: string): string {
  return date.slice(0, 7);
}

export function dayOfWeek(date: string): number {
  return toUtc(date).getUTCDay();
}

function startOfWeek(date: string, weekStart: WeekStart): string {
  return addDays(date, -((dayOfWeek(date) - weekStart + 7) % 7));
}

/** Six weeks covering a month, so the calendar never changes height. */
export function monthWeeks(month: string, weekStart: WeekStart): string[][] {
  const first = startOfWeek(`${month}-01`, weekStart);
  return Array.from({ length: 6 }, (_, week) =>
    Array.from({ length: 7 }, (_, day) => addDays(first, week * 7 + day)),
  );
}

export function clampDate(date: string, { min, max }: DateLimits): string {
  if (min && date < min) return min;
  if (max && date > max) return max;
  return date;
}

export function isDateDisabled(date: string, { min, max, disabled }: DateLimits): boolean {
  if ((min && date < min) || (max && date > max)) return true;
  if (typeof disabled === "function") return disabled(date);
  if (typeof disabled === "object") return disabled.includes(date);
  return disabled === true;
}

/** Whether no day of a month is between `min` and `max`. */
export function isMonthOutside(month: string, { min, max }: DateLimits): boolean {
  return Boolean((min && month < monthOf(min)) || (max && month > monthOf(max)));
}

/** Where a key moves the calendar's focus, or null when the key isn't one of its own. */
export function moveCalendarFocus(
  date: string,
  key: string,
  { shiftKey = false, weekStart }: { shiftKey?: boolean; weekStart: WeekStart },
): string | null {
  switch (key) {
    case "ArrowLeft":
      return addDays(date, -1);
    case "ArrowRight":
      return addDays(date, 1);
    case "ArrowUp":
      return addDays(date, -7);
    case "ArrowDown":
      return addDays(date, 7);
    case "Home":
      return startOfWeek(date, weekStart);
    case "End":
      return addDays(startOfWeek(date, weekStart), 6);
    case "PageUp":
      return addMonths(date, shiftKey ? -12 : -1);
    case "PageDown":
      return addMonths(date, shiftKey ? 12 : 1);
    default:
      return null;
  }
}

/**
 * Set one end of a range. A start after the end (or an end before the start)
 * takes the other end along, so a range never runs backwards.
 */
export function setRangeEnd(range: DateRange, which: RangeEnd, date: string | null): DateRange {
  const next = { ...range, [which]: date };
  if (date && next.start && next.end && next.start > next.end) return { start: date, end: date };
  return next;
}

/** What someone typed into a date field: 2026-12-22, 2026/12/22, 20261222 or 12-22 (this year). */
export function parseDateText(text: string, today: string): string | null {
  const s = text.trim();
  const full = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/.exec(s) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  const short = full ? null : /^(\d{1,2})[-/.月](\d{1,2})日?$/.exec(s);
  const parts = full ? full.slice(1) : short ? [today.slice(0, 4), ...short.slice(1)] : null;
  if (!parts) return null;
  return asDate(`${parts[0]}-${pad(Number(parts[1]))}-${pad(Number(parts[2]))}`);
}

export interface TimeLimits {
  /** Earliest time that can be picked, `HH:mm`. */
  min?: string | null;
  /** Latest time that can be picked, `HH:mm`. */
  max?: string | null;
}

export type TimeUnit = "hour" | "minute" | "second";

const UNIT_INDEX: Record<TimeUnit, number> = { hour: 0, minute: 1, second: 2 };

/** `HH:mm`, or `HH:mm:ss` with seconds; null when it isn't a time. */
export function asTime(value: string | null | undefined, seconds = false): string | null {
  const m = /^(\d{2}):(\d{2})(?::(\d{2}))?/.exec(value ?? "");
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59 || Number(m[3] ?? 0) > 59) return null;
  return seconds ? `${m[1]}:${m[2]}:${m[3] ?? "00"}` : `${m[1]}:${m[2]}`;
}

/** What someone typed into a time field: 9:30, 09:30, 0930, 9 or 09:30:15. */
export function parseTimeText(text: string, seconds = false): string | null {
  const s = text.trim().replace(/：/g, ":");
  const m =
    /^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/.exec(s) ??
    /^(\d{1,2})(\d{2})(\d{2})?$/.exec(s) ??
    /^(\d{1,2})$/.exec(s);
  if (!m) return null;
  return asTime([m[1], m[2] ?? "0", m[3] ?? "0"].map((n) => pad(Number(n))).join(":"), seconds);
}

const fullTime = (time: string, fill: string) => (time.length === 5 ? `${time}:${fill}` : time);

export function isTimeOutside(time: string, { min, max }: TimeLimits): boolean {
  const t = fullTime(time, "00");
  return Boolean((min && t < fullTime(min, "00")) || (max && t > fullTime(max, "59")));
}

export function clampTime(time: string, { min, max }: TimeLimits): string {
  const seconds = time.length > 5;
  const t = fullTime(time, "00");
  if (min && t < fullTime(min, "00")) return asTime(min, seconds) ?? time;
  if (max && t > fullTime(max, "59")) return asTime(seconds ? fullTime(max, "59") : max, seconds) ?? time;
  return time;
}

export function timePart(time: string, unit: TimeUnit): string {
  return time.split(":")[UNIT_INDEX[unit]] ?? "00";
}

/** Change one part of a time; the smaller parts give way when that leaves `min`/`max`. */
export function setTimePart(
  time: string | null,
  unit: TimeUnit,
  part: string,
  limits: TimeLimits,
  seconds = false,
): string {
  const parts = (asTime(time, true) ?? "00:00:00").split(":");
  parts[UNIT_INDEX[unit]] = part;
  return clampTime(asTime(parts.join(":"), seconds) as string, limits);
}

/** Whether every time with this hour (or this hour and minute, …) is outside `min`/`max`. */
export function isTimePartDisabled(
  time: string | null,
  unit: TimeUnit,
  part: string,
  { min, max }: TimeLimits,
): boolean {
  const known = (asTime(time, true) ?? "00:00:00").split(":").slice(0, UNIT_INDEX[unit]);
  const first = [...known, part, "00", "00"].slice(0, 3).join(":");
  const last = [...known, part, "59", "59"].slice(0, 3).join(":");
  return Boolean((min && last < fullTime(min, "00")) || (max && first > fullTime(max, "59")));
}

/** `00`, `05`, … and the current one when it falls between two steps. */
export function timePartOptions(unit: TimeUnit, step: number, current: string | null): string[] {
  const count = unit === "hour" ? 24 : 60;
  const size = Math.max(1, Math.floor(step));
  const options = Array.from({ length: Math.ceil(count / size) }, (_, i) => pad(i * size));
  return current && !options.includes(current) ? [...options, current].sort() : options;
}

export function splitDateTime(
  value: string | null | undefined,
  seconds = false,
): { date: string | null; time: string | null } {
  const [date, time] = (value ?? "").split(/[T ]/);
  return { date: asDate(date), time: asTime(time, seconds) };
}

/** What someone typed into a date and time field; the time may be left out. */
export function parseDateTimeText(
  text: string,
  today: string,
  fallbackTime: string,
  seconds = false,
): string | null {
  const [datePart, timePartText, ...rest] = text.trim().split(/[T\s]+/);
  if (rest.length > 0) return null;
  const date = parseDateText(datePart, today);
  const time = parseTimeText(timePartText ?? fallbackTime, seconds);
  return date && time ? `${date}T${time}` : null;
}

/** The part of a moment's `min`/`max` that applies to the times of one day. */
export function timeLimitsOn(
  date: string | null,
  { min, max }: { min?: string | null; max?: string | null },
): TimeLimits {
  const from = splitDateTime(min, true);
  const to = splitDateTime(max, (max ?? "").length > 16);
  return {
    min: date && date === from.date ? from.time : null,
    max: date && date === to.date ? to.time : null,
  };
}

/** Weeks start on Monday in Chinese and on Sunday in English. */
export function localeWeekStart(locale: string): WeekStart {
  return locale.startsWith("zh") ? 1 : 0;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function format(date: string, locale: string, options: Intl.DateTimeFormatOptions): string {
  const key = `${locale}|${JSON.stringify(options)}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
    formatters.set(key, formatter);
  }
  return formatter.format(toUtc(date));
}

export function monthLabel(month: string, locale: string): string {
  return format(`${month}-01`, locale, { year: "numeric", month: "long" });
}

export function dayLabel(date: string, locale: string): string {
  return format(date, locale, { year: "numeric", month: "long", day: "numeric", weekday: "long" });
}

/** Column headings: 一 二 三 in Chinese, Su Mo Tu in English, and the full name for screen readers. */
export function weekdayLabels(locale: string, weekStart: WeekStart): { short: string; long: string }[] {
  // 2026-02-01 was a Sunday
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays("2026-02-01", weekStart + i);
    const short = locale.startsWith("zh")
      ? format(date, locale, { weekday: "narrow" })
      : format(date, locale, { weekday: "short" }).slice(0, 2);
    return { short, long: format(date, locale, { weekday: "long" }) };
  });
}
