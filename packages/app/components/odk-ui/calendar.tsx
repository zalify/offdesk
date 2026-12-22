"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/cn";
import {
  addMonths,
  asDate,
  clampDate,
  dayLabel,
  isDateDisabled,
  isMonthOutside,
  localeWeekStart,
  monthLabel,
  monthOf,
  monthWeeks,
  moveCalendarFocus,
  setRangeEnd,
  weekdayLabels,
  type DateLimits,
  type DateRange,
  type RangeEnd,
  type WeekStart,
} from "@/lib/dateTimeValue";
import { useI18n } from "@/lib/i18n";
import { localTodayKey } from "@/lib/todoHelpers";
import { useControllableValue } from "@/lib/useControllableValue";
import { IconButton } from "./controls";

export type { DateLimits, DateRange, DisabledDates, RangeEnd, WeekStart } from "@/lib/dateTimeValue";

interface CalendarBaseProps extends DateLimits {
  /** Month shown while nothing is selected, `YYYY-MM`. Today's month by default. */
  defaultMonth?: string;
  onMonthChange?: (month: string) => void;
  /** 0 = Sunday, 1 = Monday. Follows the app's language by default. */
  weekStart?: WeekStart;
  className?: string;
  "aria-label"?: string;
}

interface MonthGridProps extends CalendarBaseProps {
  selected: DateRange;
  /** The day the calendar opens on, and moves to when it or `anchorKey` changes. */
  anchor: string | null;
  anchorKey?: string;
  onPick: (date: string) => void;
}

function MonthGrid({
  selected,
  anchor,
  anchorKey,
  onPick,
  min,
  max,
  disabled,
  defaultMonth,
  onMonthChange,
  weekStart: weekStartProp,
  className,
  "aria-label": ariaLabel,
}: MonthGridProps): React.ReactElement {
  const { locale, t } = useI18n();
  const labelId = React.useId();
  const gridRef = React.useRef<HTMLDivElement>(null);
  const limits = { min, max, disabled };
  const weekStart = weekStartProp ?? localeWeekStart(locale);
  const today = localTodayKey();

  // The month on screen is always the focused day's, so there is one state to keep
  const [focused, setFocusedState] = React.useState(() =>
    clampDate(anchor ?? asDate(`${defaultMonth}-01`) ?? today, limits),
  );
  const nextAnchorKey = `${anchorKey ?? ""}${anchor ?? ""}`;
  const [lastAnchorKey, setLastAnchorKey] = React.useState(nextAnchorKey);
  if (nextAnchorKey !== lastAnchorKey) {
    setLastAnchorKey(nextAnchorKey);
    if (anchor) setFocusedState(anchor);
  }
  const month = monthOf(focused);

  const setFocused = (date: string) => {
    setFocusedState(date);
    if (monthOf(date) !== month) onMonthChange?.(monthOf(date));
  };

  // Browser focus follows only when it is already on a day
  React.useEffect(() => {
    const grid = gridRef.current;
    if (grid?.contains(document.activeElement)) {
      grid.querySelector<HTMLElement>('[tabindex="0"]')?.focus({ preventScroll: true });
    }
  }, [focused]);

  const pick = (date: string) => {
    if (isDateDisabled(date, limits)) return;
    setFocused(date);
    onPick(date);
  };

  const { start, end } = selected;
  const isRange = Boolean(start && end && start < end);

  return (
    <div data-slot="calendar" className={cn("w-fit select-none", className)}>
      <div className="mb-1 flex items-center gap-1 ps-2">
        <div id={labelId} aria-live="polite" className="flex-1 text-[13px] font-semibold text-foreground">
          {monthLabel(month, locale)}
        </div>
        {([-1, 1] as const).map((step) => (
          <IconButton
            key={step}
            size="icon-xs"
            aria-label={t(step < 0 ? "dateTime.previousMonth" : "dateTime.nextMonth")}
            disabled={disabled === true || isMonthOutside(monthOf(addMonths(focused, step)), limits)}
            onClick={() => setFocused(clampDate(addMonths(focused, step), limits))}
          >
            {step < 0 ? <ChevronLeft /> : <ChevronRight />}
          </IconButton>
        ))}
      </div>
      <div
        ref={gridRef}
        role="grid"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabel ? undefined : labelId}
        aria-disabled={disabled === true || undefined}
        onKeyDown={(e) => {
          if (e.altKey || e.ctrlKey || e.metaKey) return;
          const next = moveCalendarFocus(focused, e.key, { shiftKey: e.shiftKey, weekStart });
          if (!next) return;
          e.preventDefault();
          setFocused(clampDate(next, limits));
        }}
      >
        <div role="row" className="grid grid-cols-7">
          {weekdayLabels(locale, weekStart).map(({ short, long }) => (
            <div
              key={long}
              role="columnheader"
              aria-label={long}
              className="flex h-7 items-center justify-center text-[11px] text-muted-foreground"
            >
              {short}
            </div>
          ))}
        </div>
        {/* Keyed by position: the focused button stays mounted when the month changes */}
        {monthWeeks(month, weekStart).map((week, weekIndex) => (
          <div key={weekIndex} role="row" className="mt-0.5 grid grid-cols-7">
            {week.map((date, dayIndex) => {
              const isEdge = date === start || date === end;
              const inRange = isRange && date >= start! && date <= end!;
              const isOutside = isDateDisabled(date, { min, max });
              const isDisabled = isOutside || isDateDisabled(date, limits);
              return (
                <div
                  key={dayIndex}
                  role="gridcell"
                  aria-selected={isEdge || inRange}
                  data-in-range={inRange || undefined}
                  className={cn(
                    inRange && "bg-foreground/8 first:rounded-s-lg last:rounded-e-lg",
                    inRange && date === start && "rounded-s-lg",
                    inRange && date === end && "rounded-e-lg",
                  )}
                >
                  <button
                    type="button"
                    data-date={date}
                    data-selected={isEdge || undefined}
                    tabIndex={date === focused ? 0 : -1}
                    aria-label={dayLabel(date, locale)}
                    aria-current={date === today ? "date" : undefined}
                    aria-disabled={isDisabled || undefined}
                    onClick={() => pick(date)}
                    className={cn(
                      "relative flex size-8 cursor-default items-center justify-center rounded-lg text-[13px] text-foreground tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-popover max-sm:size-10 pointer-coarse:size-10",
                      monthOf(date) !== month && "text-muted-foreground/64",
                      date === today &&
                        "font-semibold after:absolute after:bottom-1 after:size-1 after:rounded-full after:bg-current",
                      isDisabled
                        ? cn("text-muted-foreground/40", !isOutside && disabled !== true && "line-through")
                        : !isEdge && "hover:bg-foreground/8",
                      isEdge && "bg-primary text-primary-foreground",
                    )}
                  >
                    {Number(date.slice(8))}
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

export interface CalendarProps extends CalendarBaseProps {
  /** The selected day, `YYYY-MM-DD`. */
  value?: string | null;
  defaultValue?: string | null;
  onValueChange?: (date: string | null) => void;
}

/**
 * ODK Calendar — a month to pick one day from. Values are `YYYY-MM-DD`.
 *
 * Arrows move by day and week, Home/End to the ends of the week, Page Up/Down by
 * month (with Shift by year), Enter or Space picks.
 *
 * @example
 * <Calendar value={date} onValueChange={setDate} min="2026-12-01" disabled={isWeekend} />
 */
export function Calendar({
  value,
  defaultValue = null,
  onValueChange,
  ...props
}: CalendarProps): React.ReactElement {
  const [raw, setValue] = useControllableValue(value, defaultValue, onValueChange);
  const date = asDate(raw);
  return <MonthGrid {...props} selected={{ start: date, end: date }} anchor={date} onPick={setValue} />;
}

const EMPTY_RANGE: DateRange = { start: null, end: null };

export interface RangeCalendarProps extends CalendarBaseProps {
  value?: DateRange;
  defaultValue?: DateRange;
  onValueChange?: (range: DateRange) => void;
  /** The end the next pick sets. The first pick sets the start, the second the end. */
  activeEnd?: RangeEnd;
  onActiveEndChange?: (which: RangeEnd) => void;
}

/**
 * ODK RangeCalendar — a month to pick a start and an end day from. Picking a start
 * after the end (or an end before the start) takes the other end along.
 */
export function RangeCalendar({
  value,
  defaultValue = EMPTY_RANGE,
  onValueChange,
  activeEnd,
  onActiveEndChange,
  ...props
}: RangeCalendarProps): React.ReactElement {
  const [raw, setRange] = useControllableValue(value, defaultValue, onValueChange);
  const [active, setActive] = useControllableValue<RangeEnd>(activeEnd, "start", onActiveEndChange);
  const range = { start: asDate(raw.start), end: asDate(raw.end) };
  return (
    <MonthGrid
      {...props}
      selected={range}
      anchor={range[active] ?? range.start ?? range.end}
      anchorKey={active}
      onPick={(date) => {
        setRange(setRangeEnd(range, active, date));
        setActive(active === "start" ? "end" : "start");
      }}
    />
  );
}
