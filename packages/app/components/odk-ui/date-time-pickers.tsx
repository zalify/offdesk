"use client";

import * as React from "react";
import { flushSync } from "react-dom";
import { Calendar as CalendarIcon, Clock } from "lucide-react";
import { cn } from "@/lib/cn";
import {
  asDate,
  asTime,
  clampTime,
  isDateDisabled,
  isTimeOutside,
  isTimePartDisabled,
  parseDateText,
  parseDateTimeText,
  parseTimeText,
  setRangeEnd,
  setTimePart,
  splitDateTime,
  timeLimitsOn,
  timePart,
  timePartOptions,
  type DateLimits,
  type DateRange,
  type RangeEnd,
  type TimeLimits,
  type TimeUnit,
  type WeekStart,
} from "@/lib/dateTimeValue";
import { useI18n } from "@/lib/i18n";
import { isImeComposingEvent } from "@/lib/imeGuard";
import { localTodayKey } from "@/lib/todoHelpers";
import { useControllableValue } from "@/lib/useControllableValue";
import { Calendar, RangeCalendar } from "./calendar";
import { Button, IconButton, InputGroup, InputGroupAddon, InputGroupInput } from "./controls";
import { Popover, PopoverPopup } from "./overlays";

// ---------------------------------------------------------------------------
// Shared: the text field, its popover and the popover's footer
// ---------------------------------------------------------------------------

/** Text being typed, until it is committed (Enter, leaving the field) or dropped. */
function useFieldDraft(commitText: (text: string) => boolean) {
  // The ref is for focus moves inside an event handler, which blur a field before React re-renders
  const ref = React.useRef<string | null>(null);
  const [draft, setDraft] = React.useState<string | null>(null);
  const [invalid, setInvalid] = React.useState(false);
  const update = (text: string | null) => {
    ref.current = text;
    setDraft(text);
    setInvalid(false);
  };
  return {
    draft,
    invalid,
    update,
    reset: () => update(null),
    commit: () => {
      if (ref.current === null) return true;
      const ok = commitText(ref.current.trim());
      if (ok) update(null);
      else setInvalid(true);
      return ok;
    },
  };
}

type FieldDraft = ReturnType<typeof useFieldDraft>;

/** Open state of a picker's popover, and which side of it has the browser's focus. */
function usePickerPopover(isDisabled: boolean) {
  const [open, setOpen] = React.useState(false);
  const focusInside = React.useRef(false);
  const anchorRef = React.useRef<HTMLDivElement>(null);
  const popupRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  const focusFirst = () =>
    popupRef.current?.querySelector<HTMLElement>('[data-date][tabindex="0"], [role="option"][tabindex="0"]') ?? null;

  return {
    open: open && !isDisabled,
    anchorRef,
    popupRef,
    inputRef,
    focusInside,
    focusFirst,
    hasFocusInside: () => Boolean(popupRef.current?.contains(document.activeElement)),
    close: () => {
      // The keyboard goes back to the field before the popover it was in goes away
      if (popupRef.current?.contains(document.activeElement)) inputRef.current?.focus();
      setOpen(false);
    },
    /** `intoPopup` moves the keyboard into the popover; otherwise typing goes on in the field. */
    show: (intoPopup: boolean) => {
      if (isDisabled) return;
      if (open && intoPopup) focusFirst()?.focus({ preventScroll: true });
      focusInside.current = intoPopup;
      setOpen(true);
    },
  };
}

type PickerPopover = ReturnType<typeof usePickerPopover>;

interface PickerFieldProps {
  picker: PickerPopover;
  field: FieldDraft;
  text: string;
  /** The button at its end; none for a field whose calendar is always in sight. */
  icon?: React.ReactNode;
  iconLabel: string;
  inputRef: React.Ref<HTMLInputElement>;
  onOpen?: () => void;
  size?: "sm" | "default";
  /** The field the next pick goes to, while the keyboard is in the popover. */
  active?: boolean;
  disabled?: boolean;
  placeholder: string;
  id?: string;
  label?: string;
  className?: string;
  "data-testid"?: string;
}

function PickerField({
  picker,
  field,
  text,
  icon,
  iconLabel,
  inputRef,
  onOpen,
  size = "default",
  active = false,
  disabled,
  placeholder,
  id,
  label,
  className,
  "data-testid": testId,
}: PickerFieldProps): React.ReactElement {
  const ownRef = React.useRef<HTMLInputElement>(null);
  const show = (intoPopup: boolean) => {
    onOpen?.();
    picker.show(intoPopup);
  };
  return (
    <InputGroup className={cn(active && "border-ring ring-[3px]", className)}>
      <InputGroupInput
        ref={(node: HTMLInputElement | null) => {
          ownRef.current = node;
          if (typeof inputRef === "function") inputRef(node);
          else if (inputRef) inputRef.current = node;
        }}
        id={id}
        size={size}
        role="combobox"
        aria-haspopup="dialog"
        aria-expanded={picker.open}
        aria-label={label}
        aria-invalid={field.invalid || undefined}
        data-testid={testId}
        // Phones pick in the popover: their keyboard would cover it
        inputMode="none"
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        placeholder={placeholder}
        value={field.draft ?? text}
        onChange={(e) => field.update(e.target.value)}
        onClick={() => show(false)}
        onBlur={() => {
          if (!field.commit()) field.reset();
        }}
        onKeyDown={(e) => {
          if (isImeComposingEvent(e)) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            show(true);
          } else if (e.key === "Enter" && (picker.open || field.draft !== null)) {
            e.preventDefault();
            if (field.commit()) picker.close();
          } else if (e.key === "Escape") {
            field.reset();
          }
        }}
        className="min-w-0 tabular-nums"
      />
      {icon ? <InputGroupAddon align="inline-end">
        <IconButton
          size="icon-xs"
          tabIndex={-1}
          aria-label={iconLabel}
          disabled={disabled}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (picker.open && (active || !onOpen)) {
              picker.close();
              return;
            }
            ownRef.current?.focus();
            show(false);
          }}
          className="text-muted-foreground"
        >
          {icon}
        </IconButton>
      </InputGroupAddon> : null}
    </InputGroup>
  );
}

function PickerPopup({
  picker,
  label,
  footer,
  children,
}: {
  picker: PickerPopover;
  label?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <Popover
      open={picker.open}
      onOpenChange={(next, details) => {
        if (next) return;
        // The field belongs to the picker: pressing or focusing it isn't leaving
        const event = details.event as Event & { relatedTarget?: EventTarget | null };
        const target = details.reason === "focus-out" ? event.relatedTarget : event.target;
        if (
          details.reason !== "escape-key" &&
          target instanceof Node &&
          picker.anchorRef.current?.contains(target)
        ) {
          details.cancel();
          return;
        }
        picker.close();
      }}
    >
      <PopoverPopup
        ref={picker.popupRef}
        anchor={picker.anchorRef}
        align="start"
        aria-label={label}
        initialFocus={() => (picker.focusInside.current ? picker.focusFirst() : false)}
        finalFocus={false}
        // Pressing a day keeps the focus where it was: in the field, or on the day the keyboard is at
        onMouseDown={(e) => e.preventDefault()}
      >
        <div data-slot="calendar" className="w-max">
          {children}
          {footer ? <div className="mt-2 flex items-center gap-1.5 border-t pt-2">{footer}</div> : null}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/** Closes the popover when Tab moves on from the field. */
function closeOnLeave(picker: PickerPopover) {
  return (e: React.FocusEvent<HTMLDivElement>) => {
    const to = e.relatedTarget;
    if (to && !e.currentTarget.contains(to) && !picker.popupRef.current?.contains(to)) picker.close();
  };
}

function FooterButton(props: React.ComponentProps<typeof Button>): React.ReactElement {
  return <Button size="xs" {...props} />;
}

interface PickerBaseProps {
  size?: "sm" | "default";
  /** Whether the value can be emptied. True by default. */
  clearable?: boolean;
  placeholder?: string;
  id?: string;
  className?: string;
  "aria-label"?: string;
  "data-testid"?: string;
}

interface DateFieldOptions extends DateLimits {
  /** 0 = Sunday, 1 = Monday. Follows the app's language by default. */
  weekStart?: WeekStart;
}

// ---------------------------------------------------------------------------
// DatePicker
// ---------------------------------------------------------------------------

export interface DatePickerProps extends PickerBaseProps, DateFieldOptions {
  /** `YYYY-MM-DD`, or null when empty. */
  value?: string | null;
  defaultValue?: string | null;
  onValueChange?: (date: string | null) => void;
}

/**
 * ODK DatePicker — a date field with a calendar. `disabled` turns the field off, or,
 * given a list or a function, only those days.
 *
 * Click the field or press ↓ to open; type a date and press Enter to set it; Esc closes.
 *
 * @example
 * <DatePicker value={due} onValueChange={setDue} min="2026-12-01" aria-label="截止日期" />
 */
export function DatePicker({
  value,
  defaultValue = null,
  onValueChange,
  min,
  max,
  disabled,
  weekStart,
  size,
  clearable = true,
  placeholder = "YYYY-MM-DD",
  id,
  className,
  "aria-label": label,
  "data-testid": testId,
}: DatePickerProps): React.ReactElement {
  const { t } = useI18n();
  const [raw, setValue] = useControllableValue(value, defaultValue, onValueChange);
  const date = asDate(raw);
  const limits = { min, max, disabled };
  const today = localTodayKey();
  const picker = usePickerPopover(disabled === true);
  const set = (next: string | null) => {
    if (next !== date) setValue(next);
  };
  const field = useFieldDraft((text) => {
    const next = text ? parseDateText(text, today) : null;
    if (text ? !next || isDateDisabled(next, limits) : !clearable) return false;
    set(next);
    return true;
  });
  const pick = (next: string | null) => {
    field.reset();
    set(next);
    picker.close();
  };

  return (
    <div ref={picker.anchorRef} className={cn("w-full min-w-0", className)} onBlur={closeOnLeave(picker)}>
      <PickerField
        picker={picker}
        field={field}
        inputRef={picker.inputRef}
        text={date ?? ""}
        icon={<CalendarIcon />}
        iconLabel={t("dateTime.openCalendar")}
        size={size}
        disabled={disabled === true}
        placeholder={placeholder}
        id={id}
        label={label}
        data-testid={testId}
      />
      <PickerPopup
        picker={picker}
        label={label ?? t("dateTime.openCalendar")}
        footer={
          <>
            {clearable && date ? (
              <FooterButton onClick={() => pick(null)}>{t("dateTime.clear")}</FooterButton>
            ) : null}
            <FooterButton
              className="ms-auto"
              disabled={isDateDisabled(today, limits)}
              onClick={() => pick(today)}
            >
              {t("dateTime.today")}
            </FooterButton>
          </>
        }
      >
        <Calendar
          {...limits}
          weekStart={weekStart}
          value={date}
          onValueChange={pick}
        />
      </PickerPopup>
    </div>
  );
}

// ---------------------------------------------------------------------------
// DateRangePicker
// ---------------------------------------------------------------------------

export interface DateRangePickerProps
  extends Omit<PickerBaseProps, "id" | "aria-label">,
    DateFieldOptions {
  /** Both ends `YYYY-MM-DD`; either can be null. */
  value?: DateRange;
  defaultValue?: DateRange;
  onValueChange?: (range: DateRange) => void;
  /** Names of the two fields; also shown beside them when they stack in a narrow place. */
  startLabel?: string;
  endLabel?: string;
  /** Shows the calendar under the fields instead of in a popover, for a picker that is in one. */
  inline?: boolean;
  /** `inline` only: the end was picked, so the popover around it can close. */
  onDone?: () => void;
}

const EMPTY_RANGE: DateRange = { start: null, end: null };

/**
 * ODK DateRangePicker — two date fields on one calendar. Picking the start goes on to
 * the end; a start after the end (or an end before the start) takes the other end along.
 * Either end can stay empty.
 *
 * @example
 * <DateRangePicker value={{ start, end }} onValueChange={({ start, end }) => save(start, end)} />
 */
export function DateRangePicker({
  value,
  defaultValue = EMPTY_RANGE,
  onValueChange,
  min,
  max,
  disabled,
  weekStart,
  startLabel,
  endLabel,
  size,
  clearable = true,
  placeholder = "YYYY-MM-DD",
  className,
  inline = false,
  onDone,
  "data-testid": testId,
}: DateRangePickerProps): React.ReactElement {
  const { t } = useI18n();
  const [raw, setValue] = useControllableValue(value, defaultValue, onValueChange);
  const range: DateRange = { start: asDate(raw.start), end: asDate(raw.end) };
  const limits = { min, max, disabled };
  const today = localTodayKey();
  // Beside an open calendar the first press is a pick, and most are of the end
  const [active, setActive] = React.useState<RangeEnd>(inline ? "end" : "start");
  const popover = usePickerPopover(disabled === true);
  const inputs = {
    start: React.useRef<HTMLInputElement>(null),
    end: React.useRef<HTMLInputElement>(null),
  };
  const picker: PickerPopover = inline
    ? {
        ...popover,
        open: true,
        show: (intoPopup) => {
          if (intoPopup) popover.focusFirst()?.focus({ preventScroll: true });
        },
        // The start goes on to the end; after the end there is nothing left to pick
        close: () => {
          if (active === "end") {
            onDone?.();
            return;
          }
          setActive("end");
          inputs.end.current?.focus();
        },
      }
    : popover;
  const labels = {
    start: startLabel ?? t("dateTime.start"),
    end: endLabel ?? t("dateTime.end"),
  };

  const set = (which: RangeEnd, date: string | null) => {
    const next = setRangeEnd(range, which, date);
    if (next.start !== range.start || next.end !== range.end) setValue(next);
  };
  const commit = (which: RangeEnd) => (text: string) => {
    const next = text ? parseDateText(text, today) : null;
    if (text ? !next || isDateDisabled(next, limits) : !clearable) return false;
    set(which, next);
    return true;
  };
  const fields = { start: useFieldDraft(commit("start")), end: useFieldDraft(commit("end")) };

  const pick = (date: string | null) => {
    fields[active].reset();
    set(active, date);
    if (active === "end" || !date) {
      picker.close();
      return;
    }
    setActive("end");
    if (!picker.hasFocusInside()) inputs.end.current?.focus();
  };

  const renderField = (which: RangeEnd) => (
    <div className="flex min-w-0 items-center gap-1.5">
      <span aria-hidden className="w-8 shrink-0 truncate text-[11px] text-muted-foreground @[260px]/range:hidden">
        {labels[which]}
      </span>
      <PickerField
        picker={picker}
        field={fields[which]}
        inputRef={(node) => {
          inputs[which].current = node;
          if (which === active) picker.inputRef.current = node;
        }}
        onOpen={() => setActive(which)}
        active={picker.open && which === active}
        text={range[which] ?? ""}
        icon={inline ? undefined : <CalendarIcon />}
        iconLabel={t("dateTime.openCalendar")}
        size={size}
        disabled={disabled === true}
        placeholder={placeholder}
        label={labels[which]}
        data-testid={testId ? `${testId}-${which}` : undefined}
      />
    </div>
  );

  const footer = (
    <>
      {clearable && range[active] ? (
        <FooterButton onClick={() => pick(null)}>
          {t("dateTime.clearNamed", { name: labels[active] })}
        </FooterButton>
      ) : null}
      <FooterButton
        className="ms-auto"
        disabled={isDateDisabled(today, limits)}
        onClick={() => pick(today)}
      >
        {t("dateTime.today")}
      </FooterButton>
    </>
  );
  const calendar = (
    <RangeCalendar
      {...limits}
      weekStart={weekStart}
      value={range}
      activeEnd={active}
      onValueChange={(next) => pick(next[active])}
    />
  );

  return (
    <div
      ref={picker.anchorRef}
      className={cn("@container/range w-full min-w-0", className)}
      data-testid={testId}
      onBlur={inline ? undefined : closeOnLeave(picker)}
    >
      <div className="grid grid-cols-1 gap-1.5 @[260px]/range:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] @[260px]/range:items-center">
        {renderField("start")}
        <span aria-hidden className="hidden text-muted-foreground/72 @[260px]/range:inline">
          →
        </span>
        {renderField("end")}
      </div>
      {inline ? (
        // Pressing a day keeps the focus where it was: in the field, or on the day the keyboard is at
        <div
          ref={picker.popupRef}
          data-slot="calendar"
          className="mt-3"
          onMouseDown={(e) => e.preventDefault()}
        >
          <div className="mx-auto w-max">{calendar}</div>
          <div className="mt-2 flex items-center gap-1.5">{footer}</div>
        </div>
      ) : (
        <PickerPopup picker={picker} label={labels[active]} footer={footer}>
          {calendar}
        </PickerPopup>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// TimePicker and DateTimePicker
// ---------------------------------------------------------------------------

interface TimeOptions {
  /** Also pick seconds; values become `HH:mm:ss`. */
  seconds?: boolean;
  /** Minutes between two options in the list; any minute can be typed. 5 by default. */
  minuteStep?: number;
}

const UNIT_LABEL = {
  hour: "dateTime.hour",
  minute: "dateTime.minute",
  second: "dateTime.second",
} as const;

function TimeColumn({
  unit,
  time,
  step,
  limits,
  disabled,
  onPick,
  onDone,
}: {
  unit: TimeUnit;
  time: string | null;
  step: number;
  limits: TimeLimits;
  disabled: boolean;
  onPick: (part: string) => void;
  /** Enter on an option: go on to the next column, or finish. */
  onDone: (column: HTMLElement) => void;
}): React.ReactElement {
  const { t } = useI18n();
  const ref = React.useRef<HTMLDivElement>(null);
  const selected = time ? timePart(time, unit) : null;
  const options = timePartOptions(unit, step, selected);
  const isOff = (part: string) => disabled || isTimePartDisabled(time, unit, part, limits);
  const preferred = selected ?? (unit === "hour" ? "09" : "00");
  const entry = isOff(preferred) ? (options.find((part) => !isOff(part)) ?? preferred) : preferred;

  React.useLayoutEffect(() => {
    const column = ref.current;
    const option = column?.querySelector<HTMLElement>('[tabindex="0"]');
    if (column && option) {
      column.scrollTop = option.offsetTop - (column.clientHeight - option.offsetHeight) / 2;
    }
  }, [entry]);

  return (
    <div
      ref={ref}
      role="listbox"
      aria-label={t(UNIT_LABEL[unit])}
      className="relative h-60 w-12 overflow-y-auto overscroll-contain [scrollbar-width:none] max-sm:h-44 [&::-webkit-scrollbar]:hidden"
      onKeyDown={(e) => {
        const column = e.currentTarget;
        const current = document.activeElement as HTMLElement | null;
        const focus = (el: Element | null | undefined) => {
          e.preventDefault();
          (el as HTMLElement | null | undefined)?.focus();
        };
        const enabled = [...column.querySelectorAll<HTMLElement>('[role="option"]:not([aria-disabled])')];
        const at = current ? enabled.indexOf(current) : -1;
        if (e.key === "ArrowDown") focus(enabled[Math.min(at + 1, enabled.length - 1)]);
        else if (e.key === "ArrowUp") focus(enabled[Math.max(at - 1, 0)]);
        else if (e.key === "Home") focus(enabled[0]);
        else if (e.key === "End") focus(enabled.at(-1));
        else if (e.key === "ArrowRight") focus(entryOf(column.nextElementSibling));
        else if (e.key === "ArrowLeft") focus(entryOf(column.previousElementSibling));
        else if (e.key === "Enter" && at >= 0) {
          e.preventDefault();
          // Rendered first: the pick can change which options the next column offers
          flushSync(() => current?.click());
          onDone(column);
        }
      }}
    >
      {options.map((part) => (
        <button
          key={part}
          type="button"
          role="option"
          aria-selected={part === selected}
          aria-disabled={isOff(part) || undefined}
          tabIndex={part === entry ? 0 : -1}
          onClick={() => {
            if (!isOff(part)) onPick(part);
          }}
          className={cn(
            "flex h-8 w-full cursor-default items-center justify-center rounded-lg text-[13px] text-foreground tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset max-sm:h-10 pointer-coarse:h-10",
            isOff(part) ? "text-muted-foreground/40" : part !== selected && "hover:bg-foreground/8",
            part === selected && "bg-primary text-primary-foreground",
          )}
        >
          {part}
        </button>
      ))}
    </div>
  );
}

function entryOf(column: Element | null): HTMLElement | null {
  return column?.querySelector<HTMLElement>('[role="option"][tabindex="0"]') ?? null;
}

function TimeColumns({
  time,
  onPick,
  onFinish,
  limits,
  seconds,
  minuteStep,
  disabled = false,
  className,
}: {
  time: string | null;
  onPick: (time: string) => void;
  onFinish: () => void;
  limits: TimeLimits;
  seconds: boolean;
  minuteStep: number;
  disabled?: boolean;
  className?: string;
}): React.ReactElement {
  const units: TimeUnit[] = seconds ? ["hour", "minute", "second"] : ["hour", "minute"];
  return (
    <div className={cn("flex justify-center gap-1", className)}>
      {units.map((unit) => (
        <TimeColumn
          key={unit}
          unit={unit}
          time={time}
          step={unit === "hour" ? 1 : unit === "minute" ? minuteStep : 5}
          limits={limits}
          disabled={disabled}
          onPick={(part) => onPick(setTimePart(time, unit, part, limits, seconds))}
          onDone={(column) => {
            const next = entryOf(column.nextElementSibling);
            if (next) next.focus();
            else onFinish();
          }}
        />
      ))}
    </div>
  );
}

function nowTime(seconds: boolean): string {
  const now = new Date();
  const text = [now.getHours(), now.getMinutes(), now.getSeconds()]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
  return asTime(text, seconds) as string;
}

export interface TimePickerProps extends PickerBaseProps, TimeOptions, TimeLimits {
  /** `HH:mm` (`HH:mm:ss` with `seconds`), or null when empty. */
  value?: string | null;
  defaultValue?: string | null;
  onValueChange?: (time: string | null) => void;
  disabled?: boolean;
}

/**
 * ODK TimePicker — a 24-hour time field with hour and minute lists.
 *
 * @example
 * <TimePicker value={time} onValueChange={setTime} min="09:00" max="18:00" aria-label="提醒时间" />
 */
export function TimePicker({
  value,
  defaultValue = null,
  onValueChange,
  min,
  max,
  disabled = false,
  seconds = false,
  minuteStep = 5,
  size,
  clearable = true,
  placeholder = seconds ? "HH:mm:ss" : "HH:mm",
  id,
  className,
  "aria-label": label,
  "data-testid": testId,
}: TimePickerProps): React.ReactElement {
  const { t } = useI18n();
  const [raw, setValue] = useControllableValue(value, defaultValue, onValueChange);
  const time = asTime(raw, seconds);
  const limits = { min, max };
  const picker = usePickerPopover(disabled);
  const set = (next: string | null) => {
    if (next !== time) setValue(next);
  };
  const field = useFieldDraft((text) => {
    const next = text ? parseTimeText(text, seconds) : null;
    if (text ? !next || isTimeOutside(next, limits) : !clearable) return false;
    set(next);
    return true;
  });
  const pick = (next: string | null) => {
    field.reset();
    set(next);
  };
  const now = nowTime(seconds);

  return (
    <div ref={picker.anchorRef} className={cn("w-full min-w-0", className)} onBlur={closeOnLeave(picker)}>
      <PickerField
        picker={picker}
        field={field}
        inputRef={picker.inputRef}
        text={time ?? ""}
        icon={<Clock />}
        iconLabel={t("dateTime.openTime")}
        size={size}
        disabled={disabled}
        placeholder={placeholder}
        id={id}
        label={label}
        data-testid={testId}
      />
      <PickerPopup
        picker={picker}
        label={label ?? t("dateTime.openTime")}
        footer={
          <>
            {clearable && time ? (
              <FooterButton
                onClick={() => {
                  pick(null);
                  picker.close();
                }}
              >
                {t("dateTime.clear")}
              </FooterButton>
            ) : null}
            <FooterButton
              className="ms-auto"
              disabled={isTimeOutside(now, limits)}
              onClick={() => pick(nowTime(seconds))}
            >
              {t("dateTime.now")}
            </FooterButton>
            <FooterButton variant="primary" onClick={picker.close}>
              {t("dateTime.done")}
            </FooterButton>
          </>
        }
      >
        <TimeColumns
          time={time}
          onPick={pick}
          onFinish={picker.close}
          limits={limits}
          seconds={seconds}
          minuteStep={minuteStep}
        />
      </PickerPopup>
    </div>
  );
}

export interface DateTimePickerProps extends PickerBaseProps, TimeOptions {
  /** `YYYY-MM-DDTHH:mm` on the reader's own clock, or null when empty. */
  value?: string | null;
  defaultValue?: string | null;
  onValueChange?: (dateTime: string | null) => void;
  /** First moment that can be picked: a day, or a day and time. */
  min?: string | null;
  /** Last moment that can be picked: a day, or a day and time. */
  max?: string | null;
  disabled?: DateLimits["disabled"];
  weekStart?: WeekStart;
  /** Time a day gets when it is picked first. 09:00 by default. */
  defaultTime?: string;
}

/**
 * ODK DateTimePicker — one field for a day and a time. The value is wall-clock time
 * without a time zone, as in `<input type="datetime-local">`.
 *
 * @example
 * <DateTimePicker value={at} onValueChange={setAt} min="2026-12-22T09:00" aria-label="提醒时间" />
 */
export function DateTimePicker({
  value,
  defaultValue = null,
  onValueChange,
  min,
  max,
  disabled,
  weekStart,
  defaultTime = "09:00",
  seconds = false,
  minuteStep = 5,
  size,
  clearable = true,
  placeholder = seconds ? "YYYY-MM-DD HH:mm:ss" : "YYYY-MM-DD HH:mm",
  id,
  className,
  "aria-label": label,
  "data-testid": testId,
}: DateTimePickerProps): React.ReactElement {
  const { t } = useI18n();
  const [raw, setValue] = useControllableValue(value, defaultValue, onValueChange);
  const { date, time: ownTime } = splitDateTime(raw, seconds);
  const time = date ? (ownTime ?? asTime(defaultTime, seconds)) : null;
  const current = date ? `${date}T${time}` : null;
  const limits: DateLimits = {
    min: splitDateTime(min).date,
    max: splitDateTime(max).date,
    disabled,
  };
  const today = localTodayKey();
  const picker = usePickerPopover(disabled === true);
  const isOff = (next: string) => {
    const parts = splitDateTime(next, seconds);
    return (
      !parts.date ||
      !parts.time ||
      isDateDisabled(parts.date, limits) ||
      isTimeOutside(parts.time, timeLimitsOn(parts.date, { min, max }))
    );
  };
  const set = (next: string | null) => {
    if (next !== current) setValue(next);
  };
  const field = useFieldDraft((text) => {
    const next = text ? parseDateTimeText(text, today, time ?? defaultTime, seconds) : null;
    if (text ? !next || isOff(next) : !clearable) return false;
    set(next);
    return true;
  });
  const pick = (next: string | null) => {
    field.reset();
    set(next);
  };
  const now = `${today}T${nowTime(seconds)}`;

  return (
    <div ref={picker.anchorRef} className={cn("w-full min-w-0", className)} onBlur={closeOnLeave(picker)}>
      <PickerField
        picker={picker}
        field={field}
        inputRef={picker.inputRef}
        text={current ? current.replace("T", " ") : ""}
        icon={<CalendarIcon />}
        iconLabel={t("dateTime.openCalendar")}
        size={size}
        disabled={disabled === true}
        placeholder={placeholder}
        id={id}
        label={label}
        data-testid={testId}
      />
      <PickerPopup
        picker={picker}
        label={label ?? t("dateTime.openCalendar")}
        footer={
          <>
            {clearable && current ? (
              <FooterButton
                onClick={() => {
                  pick(null);
                  picker.close();
                }}
              >
                {t("dateTime.clear")}
              </FooterButton>
            ) : null}
            <FooterButton
              className="ms-auto"
              disabled={isOff(now)}
              onClick={() => pick(`${today}T${nowTime(seconds)}`)}
            >
              {t("dateTime.now")}
            </FooterButton>
            <FooterButton variant="primary" onClick={picker.close}>
              {t("dateTime.done")}
            </FooterButton>
          </>
        }
      >
        <div className="flex gap-2 max-sm:flex-col">
          <Calendar
            {...limits}
            weekStart={weekStart}
            value={date}
            onValueChange={(next) => {
              if (!next) return;
              const nextTime = time ?? (asTime(defaultTime, seconds) as string);
              flushSync(() => pick(`${next}T${clampTime(nextTime, timeLimitsOn(next, { min, max }))}`));
              // On a phone the times are below the calendar
              picker.popupRef.current
                ?.querySelector('[data-slot="popover-viewport"]')
                ?.scrollTo({ top: 1000, behavior: "smooth" });
              // Enter on a day goes on to the hours
              if (picker.hasFocusInside()) {
                entryOf(picker.popupRef.current?.querySelector('[role="listbox"]') ?? null)?.focus();
              }
            }}
          />
          <TimeColumns
            time={time}
            onPick={(next) => date && pick(`${date}T${next}`)}
            onFinish={picker.close}
            limits={timeLimitsOn(date, { min, max })}
            seconds={seconds}
            minuteStep={minuteStep}
            disabled={!date}
            className="border-s ps-2 max-sm:border-s-0 max-sm:border-t max-sm:ps-0 max-sm:pt-2"
          />
        </div>
      </PickerPopup>
    </div>
  );
}
