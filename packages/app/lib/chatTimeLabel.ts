function startOfDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * The time under a chat bubble: `14:32` today, then 「昨天 14:32」, 「12月3日 14:32」,
 * 「2025年12月3日 14:32」 (English: `Yesterday 14:32`, `Dec 3, 14:32`,
 * `Dec 3, 2025, 14:32`), so an older message says which day it was (OFF-177).
 */
export function chatBubbleTimeLabel(
  ms: number | null | undefined,
  isZh: boolean,
  now = Date.now(),
): string {
  if (!ms) return "";
  const d = new Date(ms);
  const clock = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const days = Math.round((startOfDay(now) - startOfDay(ms)) / 86_400_000);
  if (days <= 0) return clock;
  if (days === 1) return isZh ? `昨天 ${clock}` : `Yesterday ${clock}`;
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  if (isZh) {
    const md = `${d.getMonth() + 1}月${d.getDate()}日`;
    return sameYear ? `${md} ${clock}` : `${d.getFullYear()}年${md} ${clock}`;
  }
  const md = d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
  return `${md}, ${clock}`;
}

/** The full date and time, for the timestamp's tooltip. */
export function chatBubbleFullTime(
  ms: number | null | undefined,
  isZh: boolean,
): string {
  if (!ms) return "";
  return new Date(ms).toLocaleString(isZh ? "zh-CN" : "en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}
