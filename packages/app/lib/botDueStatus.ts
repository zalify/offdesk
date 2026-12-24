/**
 * Generic per-Bot calendar countdown (`due_at` + `due_label`) and one-line
 * status note (`status_text`) formatting, severity grading, tooltip assembly,
 * and collapsed group aggregation.
 *
 * All date diffs use the viewer's local calendar midnight (never UTC parsing)
 * so a `YYYY-MM-DD` date never drifts by 1 day across timezones or DST.
 */

export const BOT_DUE_LABEL_MAX_LEN = 12;
export const BOT_STATUS_TEXT_MAX_LEN = 40;
export const BOT_DUE_SOON_DAYS = 3;

export type BotDueSeverity = "normal" | "soon" | "overdue";

export interface BotDueCountdown {
  dueAt: string;
  label: string;
  daysRemaining: number;
  severity: BotDueSeverity;
  /** Compact pill text, e.g. `交期 剩 3 天` / `交期 今日到期` / `交期 逾期 2 天`. */
  pillText: string;
  /** Pure countdown text without label prefix, e.g. `剩 3 天` / `今日到期` / `逾期 2 天`. */
  countdownText: string;
}

export interface BotDueLike {
  name?: string | null;
  role?: string | null;
  dueAt?: string | null;
  dueLabel?: string | null;
  statusText?: string | null;
}

const STRICT_YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

/**
 * Parse a strict `YYYY-MM-DD` calendar date into local midnight.
 * Returns `null` on invalid shape or impossible calendar dates (e.g. `2026-02-30`).
 */
export function parseLocalYmd(raw: string | null | undefined): Date | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const match = STRICT_YMD_RE.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(year, month - 1, day);
  if (
    dt.getFullYear() !== year ||
    dt.getMonth() !== month - 1 ||
    dt.getDate() !== day
  ) {
    return null;
  }
  return dt;
}

/**
 * Signed local calendar-day delta: `(due local midnight) - (today local midnight)`.
 * Positive = days left, 0 = due today, negative = days overdue.
 */
export function diffLocalCalendarDays(
  dueAt: string | null | undefined,
  now: Date = new Date(),
): number | null {
  const dueDate = parseLocalYmd(dueAt);
  if (!dueDate) return null;
  const todayLocal = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  );
  // Use UTC noon of the two local calendar triples so DST 23h/25h transitions never shift days.
  const dueUtcDay = Date.UTC(
    dueDate.getFullYear(),
    dueDate.getMonth(),
    dueDate.getDate(),
  );
  const todayUtcDay = Date.UTC(
    todayLocal.getFullYear(),
    todayLocal.getMonth(),
    todayLocal.getDate(),
  );
  return Math.round((dueUtcDay - todayUtcDay) / MS_PER_DAY);
}

export function resolveBotDueSeverity(daysRemaining: number): BotDueSeverity {
  if (daysRemaining < 0) return "overdue";
  if (daysRemaining <= BOT_DUE_SOON_DAYS) return "soon";
  return "normal";
}

export function getBotDueSeverity(
  dueAt: string | null | undefined,
  now: Date = new Date(),
): BotDueSeverity | null {
  const days = diffLocalCalendarDays(dueAt, now);
  if (days === null) return null;
  return resolveBotDueSeverity(days);
}

/**
 * Compute countdown metadata & pill text for a Bot's `dueAt` / `dueLabel`.
 * Returns `null` when `dueAt` is unset or invalid.
 */
export function formatBotDueCountdown(
  dueAt: string | null | undefined,
  dueLabel: string | null | undefined,
  isZh: boolean,
  now: Date = new Date(),
): BotDueCountdown | null {
  const days = diffLocalCalendarDays(dueAt, now);
  if (days === null || !dueAt) return null;
  const trimmedDue = dueAt.trim();
  const label = dueLabel?.trim() || (isZh ? "截止" : "Due");
  const severity = resolveBotDueSeverity(days);

  let countdownText: string;
  if (isZh) {
    if (days < 0) {
      countdownText = `逾期 ${Math.abs(days)} 天`;
    } else if (days === 0) {
      countdownText = "今日到期";
    } else {
      countdownText = `剩 ${days} 天`;
    }
  } else if (days < 0) {
    countdownText = `${Math.abs(days)}d overdue`;
  } else if (days === 0) {
    countdownText = "due today";
  } else {
    countdownText = `${days}d left`;
  }

  return {
    dueAt: trimmedDue,
    label,
    daysRemaining: days,
    severity,
    pillText: `${label} ${countdownText}`,
    countdownText,
  };
}

/**
 * True when Layout A should replace the Bot's 2nd line with compact due/status display.
 */
export function hasBotDueOrStatus(
  bot: Pick<BotDueLike, "dueAt" | "statusText">,
  now: Date = new Date(),
): boolean {
  const hasDue = diffLocalCalendarDays(bot.dueAt, now) !== null;
  const hasStatus = Boolean(bot.statusText?.trim());
  return hasDue || hasStatus;
}

/**
 * Build the hover tooltip for a Bot row:
 * - When neither due_at nor status_text is set: preserves existing `name · role` / `name`.
 * - When due_at and/or status_text is set:
 *   `<标签>：<YYYY-MM-DD>（<倒计时文本>）· 状态：<status_text> · 职责：<完整 role>`
 *   (omitting any missing segments cleanly).
 */
export function buildBotSidebarTooltip(
  bot: BotDueLike,
  isZh: boolean,
  now: Date = new Date(),
): string {
  const countdown = formatBotDueCountdown(bot.dueAt, bot.dueLabel, isZh, now);
  const statusText = bot.statusText?.trim() || "";
  const role = bot.role?.trim() || "";
  const name = bot.name?.trim() || "";

  if (!countdown && !statusText) {
    return role ? (name ? `${name} · ${role}` : role) : name;
  }

  const parts: string[] = [];
  if (countdown) {
    parts.push(
      isZh
        ? `${countdown.label}：${countdown.dueAt}（${countdown.countdownText}）`
        : `${countdown.label}: ${countdown.dueAt} (${countdown.countdownText})`,
    );
  }
  if (statusText) {
    parts.push(isZh ? `状态：${statusText}` : `Status: ${statusText}`);
  }
  if (role) {
    parts.push(isZh ? `职责：${role}` : `Role: ${role}`);
  }
  return parts.join(" · ");
}

/**
 * Aggregate overdue (< 0d) and soon (0..=3d) counts for a collapsed Bot group.
 */
export function summarizeBotDueGroup(
  bots: readonly Pick<BotDueLike, "dueAt">[],
  now: Date = new Date(),
): { overdueCount: number; soonCount: number } {
  let overdueCount = 0;
  let soonCount = 0;
  for (const bot of bots) {
    const severity = getBotDueSeverity(bot.dueAt, now);
    if (severity === "overdue") overdueCount += 1;
    else if (severity === "soon") soonCount += 1;
  }
  return { overdueCount, soonCount };
}

/**
 * Tailwind class tokens for the 3-tier restrained countdown pill.
 */
export function getBotDuePillClassName(severity: BotDueSeverity): string {
  switch (severity) {
    case "overdue":
      return "border border-rose-500/25 bg-rose-500/12 text-rose-600 dark:text-rose-400";
    case "soon":
      return "border border-amber-500/25 bg-amber-500/14 text-amber-700 dark:text-amber-300";
    case "normal":
      return "border border-sky-500/20 bg-sky-500/10 text-sky-700 dark:text-sky-300";
  }
}
