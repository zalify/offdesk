/**
 * odk-ui 的日历和日期、时间选择示例。只在开发服务器里打开，不进正式构建：
 *   pnpm --filter @offdesk/app dev:web  →  http://localhost:8081/examples/date-time.html
 */
import "../global.css";
import { useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import {
  Calendar,
  DatePicker,
  DateRangePicker,
  DateTimePicker,
  Input,
  RangeCalendar,
  SegmentedControl,
  SegmentedControlItem,
  TimePicker,
  type DateRange,
} from "@/components/odk-ui";
import { addDays, dayOfWeek } from "@/lib/dateTimeValue";
import { I18nProvider, useI18n } from "@/lib/i18n";
import { localTodayKey } from "@/lib/todoHelpers";

const today = localTodayKey();
const isWeekend = (date: string) => dayOfWeek(date) % 6 === 0;

function Example({ title, value, children }: { title: string; value?: unknown; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h2 className="text-[13px] font-semibold">{title}</h2>
      {children}
      {value !== undefined ? (
        <code className="font-mono text-xs text-muted-foreground">{JSON.stringify(value)}</code>
      ) : null}
    </section>
  );
}

function Examples() {
  const { locale, setLocalePreference } = useI18n();
  const [dark, setDark] = useState(document.documentElement.classList.contains("dark"));
  const [day, setDay] = useState<string | null>(today);
  const [range, setRange] = useState<DateRange>({ start: today, end: addDays(today, 3) });
  const [date, setDate] = useState<string | null>(null);
  const [workday, setWorkday] = useState<string | null>(null);
  const [schedule, setSchedule] = useState<DateRange>({ start: today, end: null });
  const [time, setTime] = useState<string | null>("09:30");
  const [exact, setExact] = useState<string | null>(null);
  const [moment, setMoment] = useState<string | null>(null);

  return (
    <main className="h-dvh overflow-y-auto bg-background p-6 font-sans text-foreground max-sm:p-4">
      <div className="mx-auto flex max-w-4xl flex-col gap-6">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="flex-1 text-base font-semibold">Calendar 与日期时间选择</h1>
          <SegmentedControl>
            {([false, true] as const).map((next) => (
              <SegmentedControlItem
                key={String(next)}
                aria-pressed={dark === next}
                onClick={() => {
                  document.documentElement.classList.toggle("dark", next);
                  document.documentElement.style.colorScheme = next ? "dark" : "light";
                  setDark(next);
                }}
              >
                {next ? "暗色" : "亮色"}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
          <SegmentedControl>
            {(["zh-CN", "en-US"] as const).map((next) => (
              <SegmentedControlItem
                key={next}
                aria-pressed={locale === next}
                onClick={() => setLocalePreference(next)}
              >
                {next === "zh-CN" ? "中文" : "English"}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        </div>
        <div className="grid grid-cols-1 gap-8 sm:grid-cols-2">
          <Example title="Calendar" value={day}>
            <Calendar value={day} onValueChange={setDay} />
          </Example>
          <Example title="RangeCalendar" value={range}>
            <RangeCalendar value={range} onValueChange={setRange} />
          </Example>
          <Example title="DatePicker" value={date}>
            <DatePicker aria-label="日期" data-testid="date" value={date} onValueChange={setDate} />
          </Example>
          <Example title="DatePicker：min / max，周末不可选" value={workday}>
            <DatePicker
              aria-label="工作日"
              data-testid="workday"
              value={workday}
              onValueChange={setWorkday}
              min={today}
              max={addDays(today, 30)}
              disabled={isWeekend}
            />
          </Example>
          <Example title="DateRangePicker" value={schedule}>
            <DateRangePicker data-testid="range" value={schedule} onValueChange={setSchedule} endLabel="截止" />
          </Example>
          <Example title="DateTimePicker" value={moment}>
            <DateTimePicker
              aria-label="日期和时间"
              data-testid="moment"
              value={moment}
              onValueChange={setMoment}
              min={`${today}T08:30`}
            />
          </Example>
          <Example title="TimePicker：09:00–18:00" value={time}>
            <TimePicker
              aria-label="时间"
              data-testid="time"
              value={time}
              onValueChange={setTime}
              min="09:00"
              max="18:00"
            />
          </Example>
          <Example title="TimePicker：带秒" value={exact}>
            <TimePicker aria-label="带秒的时间" data-testid="exact" value={exact} onValueChange={setExact} seconds />
          </Example>
          <Example title="小尺寸、禁用，与 Input 对照">
            <Input size="sm" defaultValue="Input" aria-label="Input" />
            <DatePicker size="sm" defaultValue={today} aria-label="小尺寸" />
            <DatePicker size="sm" defaultValue={today} disabled aria-label="禁用" />
          </Example>
        </div>
      </div>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <I18nProvider>
    <Examples />
  </I18nProvider>,
);
