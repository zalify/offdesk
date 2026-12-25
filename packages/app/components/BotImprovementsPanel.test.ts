import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type {
  BotImprovementRow,
  BotImprovementsListResponse,
} from "@/lib/botImprovementsApi";
import {
  BotImprovementsPanel,
  fetchBotImprovementsSnapshot,
  filterImprovementsClientSide,
  formatImprovementEventSource,
  formatImprovementRelativeTime,
  totalImprovementCount,
} from "./BotImprovementsPanel.web";

const SAMPLE_ROWS: BotImprovementRow[] = [
  {
    id: "imp-42",
    seq: 42,
    ref_code: "I-42",
    space_id: "space-sales",
    area: "rule",
    key_label: "moq-before-quote",
    observation: "首次回复报价时未先确认起订量（MOQ）与交期。",
    status: "open",
    severity: "urgent",
    occurrence_count: 5,
    distinct_bots_count: 2,
    distinct_tasks_count: 3,
    linked_work_item_ref: null,
    maintainer_bot_id: "bot-webmux",
    resolution_note: null,
    last_notified_at: null,
    first_seen_at: 1_700_000_000_000,
    last_seen_at: 1_700_000_600_000,
    updated_at: 1_700_000_600_000,
  },
  {
    id: "imp-43",
    seq: 43,
    ref_code: "I-43",
    space_id: "space-sales",
    area: "tool",
    key_label: "browser-timeout",
    observation: "网页抓取超时后没有自动重试。",
    status: "linked",
    severity: "normal",
    occurrence_count: 2,
    distinct_bots_count: 1,
    distinct_tasks_count: 2,
    linked_work_item_ref: "ODK-188",
    maintainer_bot_id: "bot-webmux",
    resolution_note: null,
    last_notified_at: 1_700_000_400_000,
    first_seen_at: 1_700_000_100_000,
    last_seen_at: 1_700_000_500_000,
    updated_at: 1_700_000_500_000,
  },
];

const SAMPLE_LIST_RESPONSE: BotImprovementsListResponse = {
  improvements: SAMPLE_ROWS,
  counts: {
    open: 3,
    linked: 2,
    verifying: 1,
    resolved: 4,
    dismissed: 1,
    ready: 2,
  },
};

describe("BotImprovementsPanel pure helpers", () => {
  it("filters improvements across ref_code, area, key_label, observation, and linked ref", () => {
    expect(filterImprovementsClientSide(SAMPLE_ROWS, "").length).toBe(2);
    expect(
      filterImprovementsClientSide(SAMPLE_ROWS, "I-42").map((r) => r.ref_code),
    ).toEqual(["I-42"]);
    expect(
      filterImprovementsClientSide(SAMPLE_ROWS, "规则约束 moq").map(
        (r) => r.ref_code,
      ),
    ).toEqual(["I-42"]);
    expect(
      filterImprovementsClientSide(SAMPLE_ROWS, "ODK-188").map(
        (r) => r.ref_code,
      ),
    ).toEqual(["I-43"]);
    expect(filterImprovementsClientSide(SAMPLE_ROWS, "nonexistent")).toEqual(
      [],
    );
  });

  it("computes total count, formats event sources, and formats relative time", () => {
    expect(totalImprovementCount(SAMPLE_LIST_RESPONSE.counts)).toBe(11);
    expect(formatImprovementEventSource("user", true)).toBe("用户标记");
    expect(formatImprovementEventSource("bot", false)).toBe("Bot");
    expect(formatImprovementEventSource("hub_reject", true)).toBe("任务打回");
    expect(formatImprovementEventSource("hub_delivery_fail", false)).toBe(
      "Delivery failed",
    );

    const now = 1_700_001_000_000;
    expect(formatImprovementRelativeTime(now - 10_000, true, now)).toBe("刚刚");
    expect(formatImprovementRelativeTime(now - 5 * 60_000, true, now)).toBe(
      "5 分钟前",
    );
    expect(formatImprovementRelativeTime(now - 2 * 3600_000, false, now)).toBe(
      "2h ago",
    );
  });

  it("gracefully degrades to supported=false when Hub returns 404", async () => {
    const api = await import("@/lib/botImprovementsApi");
    const spy = vi
      .spyOn(api, "listBotImprovements")
      .mockRejectedValueOnce(Object.assign(new Error("Not Found"), { status: 404 }));

    const snap = await fetchBotImprovementsSnapshot({ status: "open" });
    expect(snap).toEqual({
      improvements: [],
      counts: {
        open: 0,
        linked: 0,
        verifying: 0,
        resolved: 0,
        dismissed: 0,
        ready: 0,
      },
      supported: false,
    });
    spy.mockRestore();
  });
});

describe("BotImprovementsPanel SSR rendering", () => {
  it("renders status filter pills, ref_code, area & urgent badges, counts, and quick actions", () => {
    const html = renderToStaticMarkup(
      createElement(BotImprovementsPanel, {
        spaceId: "space-sales",
        isZh: true,
        initialStatus: "all",
        initialData: SAMPLE_LIST_RESPONSE,
      }),
    );

    expect(html).toContain('data-testid="bot-improvements-panel"');
    expect(html).toContain('data-testid="improvement-filter-open"');
    expect(html).toContain("待处理 (3)");
    expect(html).toContain('data-testid="improvement-filter-linked"');
    expect(html).toContain("已关联 (2)");
    expect(html).toContain('data-testid="improvement-filter-resolved"');
    expect(html).toContain("已解决 (4)");
    expect(html).toContain('data-testid="improvement-filter-all"');
    expect(html).toContain("全部 (11)");

    expect(html).toContain('data-testid="improvement-card-I-42"');
    expect(html).toContain("I-42");
    expect(html).toContain("规则约束");
    expect(html).toContain('data-testid="improvement-urgent-badge"');
    expect(html).toContain("紧急");
    expect(html).toContain("出现 5 次");
    expect(html).toContain("2 个 Bot");
    expect(html).toContain("3 个任务");
    expect(html).toContain("首次回复报价时未先确认起订量（MOQ）与交期。");
    expect(html).toContain('data-testid="improvement-resolve-btn-I-42"');
    expect(html).toContain("标记已解决");
    expect(html).toContain('data-testid="improvement-dismiss-btn-I-42"');
    expect(html).toContain("忽略");
    expect(html).toContain('data-testid="improvement-events-toggle-I-42"');

    expect(html).toContain('data-testid="improvement-card-I-43"');
    expect(html).toContain("ODK-188");
  });

  it("renders a clean empty state when no improvements match", () => {
    const html = renderToStaticMarkup(
      createElement(BotImprovementsPanel, {
        isZh: false,
        initialStatus: "open",
        initialData: {
          improvements: [],
          counts: {
            open: 0,
            linked: 0,
            verifying: 0,
            resolved: 0,
            dismissed: 0,
            ready: 0,
          },
        },
      }),
    );

    expect(html).toContain('data-testid="bot-improvements-empty"');
    expect(html).toContain("No open improvements.");
  });
});
