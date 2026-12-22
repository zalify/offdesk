import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n";
import { Calendar, RangeCalendar } from "./calendar";
import { DatePicker, DateRangePicker, DateTimePicker, TimePicker } from "./date-time-pickers";

const render = (element: ReactElement) =>
  renderToStaticMarkup(createElement(I18nProvider, { initialPreference: "zh-CN", children: element }));

/** The opening tag of a day's button. */
const day = (html: string, date: string) => new RegExp(`<button[^>]*data-date="${date}"[^>]*>`).exec(html)?.[0] ?? "";
const values = (html: string) => [...html.matchAll(/<input[^>]*\svalue="([^"]*)"/g)].map((m) => m[1]);

describe("odk-ui date and time components", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 22, 10, 0));
  });
  afterEach(() => vi.useRealTimers());

  it("opens on today's month, with today marked and one day in the tab order", () => {
    const html = render(createElement(Calendar));
    expect(html).toContain("2026年12月");
    expect(day(html, "2026-12-22")).toContain('aria-current="date"');
    expect(html.match(/aria-current="date"/g)).toHaveLength(1);
    expect(html.match(/<button[^>]*data-date[^>]*tabindex="0"/gi)).toHaveLength(1);
    expect(html).not.toContain('data-selected="true"');
  });

  it("opens on the selected day", () => {
    const html = render(createElement(Calendar, { value: "2027-02-03" }));
    expect(html).toContain("2027年2月");
    expect(day(html, "2027-02-03")).toContain('data-selected="true"');
    expect(day(html, "2027-02-03")).toContain('tabindex="0"');
  });

  it("marks disabled days and stops the arrows at min and max", () => {
    const html = render(
      createElement(Calendar, { min: "2026-12-10", max: "2026-12-28", disabled: ["2026-12-24"] }),
    );
    for (const date of ["2026-12-09", "2026-12-24", "2026-12-29"]) {
      expect(day(html, date), date).toContain('aria-disabled="true"');
    }
    expect(day(html, "2026-12-23")).not.toContain("aria-disabled");
    expect(html).toMatch(/<button[^>]*\sdisabled=""[^>]*aria-label="上个月"|aria-label="上个月"[^>]*\sdisabled=""/);
    expect(html).toMatch(/<button[^>]*\sdisabled=""[^>]*aria-label="下个月"|aria-label="下个月"[^>]*\sdisabled=""/);
  });

  it("shows both ends of a range and the days between them", () => {
    const html = render(
      createElement(RangeCalendar, { value: { start: "2026-12-22", end: "2026-12-25" } }),
    );
    expect(html.match(/data-selected="true"/g)).toHaveLength(2);
    expect(html.match(/data-in-range="true"/g)).toHaveLength(4);
  });

  it("shows values in the fields in one format", () => {
    expect(values(render(createElement(DatePicker, { value: "2026-12-22" })))).toEqual(["2026-12-22"]);
    expect(
      values(render(createElement(DateRangePicker, { value: { start: "2026-12-22", end: null } }))),
    ).toEqual(["2026-12-22", ""]);
    expect(values(render(createElement(TimePicker, { value: "09:30:15" })))).toEqual(["09:30"]);
    expect(values(render(createElement(TimePicker, { value: "09:30", seconds: true })))).toEqual(["09:30:00"]);
    expect(values(render(createElement(DateTimePicker, { value: "2026-12-22T17:00" })))).toEqual([
      "2026-12-22 17:00",
    ]);
    // Not a day: the field stays empty instead of showing it
    expect(values(render(createElement(DatePicker, { value: "2026-02-30" })))).toEqual([""]);
  });
});
