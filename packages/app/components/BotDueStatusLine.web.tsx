import React from "react";
import { cn } from "@/lib/cn";
import {
  formatBotDueCountdown,
  getBotDuePillClassName,
  type BotDueLike,
} from "@/lib/botDueStatus";

export interface BotDueStatusLineProps {
  bot: BotDueLike;
  isZh: boolean;
  now?: Date;
  /** Optional fallback text when neither dueAt nor statusText is set (defaults to `bot.role`). */
  fallbackText?: string | null;
  className?: string;
  testIdPrefix?: string;
}

/**
 * Layout A (compact single-line replacement of the Bot's 2nd line in sidebars):
 * - Zero regression when both `dueAt` and `statusText` are absent: renders `fallbackText ?? bot.role`.
 * - When `dueAt` and/or `statusText` is present: renders one compact non-wrapping line
 *   `[交期 剩 3 天] 等客户补素材` without increasing row height.
 */
export function BotDueStatusLine({
  bot,
  isZh,
  now,
  fallbackText,
  className,
  testIdPrefix,
}: BotDueStatusLineProps) {
  const countdown = formatBotDueCountdown(bot.dueAt, bot.dueLabel, isZh, now);
  const statusText = bot.statusText?.trim() || "";

  if (!countdown && !statusText) {
    const fallback = (fallbackText !== undefined ? fallbackText : bot.role)?.trim();
    if (!fallback) return null;
    return (
      <span className={cn("truncate text-[11px] text-foreground-muted", className)}>
        {fallback}
      </span>
    );
  }

  return (
    <span
      className={cn(
        "flex min-w-0 items-center gap-1.5 text-[11px] leading-[15px]",
        className,
      )}
      data-testid={testIdPrefix ? `${testIdPrefix}-due-status` : undefined}
    >
      {countdown ? (
        <span
          className={cn(
            "inline-flex shrink-0 items-center rounded px-1 py-[0.5px] text-[10px] font-medium leading-[14px] whitespace-nowrap",
            getBotDuePillClassName(countdown.severity),
          )}
          data-due-severity={countdown.severity}
          data-testid={testIdPrefix ? `${testIdPrefix}-due-pill` : undefined}
        >
          {countdown.pillText}
        </span>
      ) : null}
      {statusText ? (
        <span
          className="min-w-0 truncate text-foreground-muted"
          data-testid={testIdPrefix ? `${testIdPrefix}-status-text` : undefined}
        >
          {statusText}
        </span>
      ) : null}
    </span>
  );
}
