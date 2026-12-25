import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./orchestrationApi", () => ({ orchRequest: vi.fn() }));

import { orchRequest } from "./orchestrationApi";
import {
  createBotLesson,
  dismissBotLesson,
  filterLessonsClientSide,
  formatLessonSourceHost,
  getBotLessonDetail,
  isSafeHttpUrl,
  listBotLessons,
  patchBotLesson,
  recordLessonFeedback,
  restoreBotLesson,
  type LessonRow,
} from "./botLearningApi";
import { fetchBotLearningSnapshot } from "@/components/PrecisionBotLearningTab.web";

const request = vi.mocked(orchRequest);

function makeLesson(overrides: Partial<LessonRow> = {}): LessonRow {
  return {
    id: "les_1",
    bot_id: "bot_1",
    topic: "seo",
    title: "Use structured FAQ schema",
    summary: "Adding FAQPage JSON-LD improved organic CTR by 12% on product pages.",
    source_kind: "web",
    source_url: "https://www.searchengineland.com/faq-schema-guide",
    source_title: "Search Engine Land",
    status: "active",
    confidence: 0.7,
    helpful_count: 2,
    unhelpful_count: 0,
    score: 0.85,
    superseded_by: null,
    dismiss_reason: null,
    created_at: 1_700_000_000_000,
    updated_at: 1_700_000_000_000,
    dismissed_at: null,
    ...overrides,
  };
}

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue(undefined);
});

describe("botLearningApi REST client", () => {
  it("listBotLessons builds query params cleanly and normalizes counts", async () => {
    const sample = makeLesson();
    request.mockResolvedValueOnce({
      lessons: [sample],
      counts: { active: 3, dismissed: 1, superseded: 2 },
    });

    const ac = new AbortController();
    const res = await listBotLessons(
      "bot/1",
      { status: "active", topic: " seo ", q: " schema ", limit: 25 },
      ac.signal,
    );

    expect(res).toEqual({
      lessons: [sample],
      counts: { active: 3, dismissed: 1, superseded: 2 },
    });
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/terminal-bots/bot%2F1/lessons?status=active&topic=seo&q=schema&limit=25",
      undefined,
      ac.signal,
    );

    // Partial / empty response defaults cleanly
    request.mockResolvedValueOnce({});
    const empty = await listBotLessons("bot_plain");
    expect(empty).toEqual({
      lessons: [],
      counts: { active: 0, dismissed: 0, superseded: 0 },
    });
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/terminal-bots/bot_plain/lessons",
      undefined,
      undefined,
    );
  });

  it("createBotLesson trims required fields and sends only defined optional fields", async () => {
    const created = makeLesson();
    request.mockResolvedValueOnce(created);

    await expect(
      createBotLesson("b/1", {
        topic: " pricing ",
        title: " MOQ framing ",
        summary: " Quote tiered pricing upfront ",
        source_kind: "web",
        source_url: "https://example.com/pricing",
        source_title: "Example Pricing",
        confidence: 0.8,
        supersedes_id: "les_old",
      }),
    ).resolves.toEqual(created);

    expect(request).toHaveBeenLastCalledWith(
      "POST",
      "/api/terminal-bots/b%2F1/lessons",
      {
        topic: "pricing",
        title: "MOQ framing",
        summary: "Quote tiered pricing upfront",
        source_kind: "web",
        source_url: "https://example.com/pricing",
        source_title: "Example Pricing",
        confidence: 0.8,
        supersedes_id: "les_old",
      },
    );

    request.mockResolvedValueOnce(created);
    await createBotLesson("b1", {
      topic: "ops",
      title: "Short title",
      summary: "Summary",
    });
    expect(request).toHaveBeenLastCalledWith(
      "POST",
      "/api/terminal-bots/b1/lessons",
      {
        topic: "ops",
        title: "Short title",
        summary: "Summary",
      },
    );
  });

  it("getBotLessonDetail and patchBotLesson encode ids and send sparse patches", async () => {
    const detail = { lesson: makeLesson(), events: [] };
    request.mockResolvedValueOnce(detail);
    const ac = new AbortController();

    await expect(getBotLessonDetail("b/1", "les/1", ac.signal)).resolves.toEqual(
      detail,
    );
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/terminal-bots/b%2F1/lessons/les%2F1",
      undefined,
      ac.signal,
    );

    request.mockResolvedValueOnce(makeLesson({ title: "Updated" }));
    await patchBotLesson("b/1", "les/1", { title: "Updated" });
    expect(request).toHaveBeenLastCalledWith(
      "PATCH",
      "/api/terminal-bots/b%2F1/lessons/les%2F1",
      { title: "Updated" },
    );
  });

  it("recordLessonFeedback, dismissBotLesson, and restoreBotLesson call exact endpoints", async () => {
    request.mockResolvedValueOnce(makeLesson({ helpful_count: 3 }));
    await recordLessonFeedback("b1", "l/1", {
      helpful: true,
      note: " Saved 30 mins ",
      ref_id: " wi-12 ",
    });
    expect(request).toHaveBeenLastCalledWith(
      "POST",
      "/api/terminal-bots/b1/lessons/l%2F1/feedback",
      { helpful: true, note: "Saved 30 mins", ref_id: "wi-12" },
    );

    request.mockResolvedValueOnce(makeLesson({ unhelpful_count: 1 }));
    await recordLessonFeedback("b1", "l1", { helpful: false, note: "   " });
    expect(request).toHaveBeenLastCalledWith(
      "POST",
      "/api/terminal-bots/b1/lessons/l1/feedback",
      { helpful: false },
    );

    request.mockResolvedValueOnce(makeLesson({ status: "dismissed" }));
    await dismissBotLesson("b1", "l1", " Outdated policy ");
    expect(request).toHaveBeenLastCalledWith(
      "POST",
      "/api/terminal-bots/b1/lessons/l1/dismiss",
      { reason: "Outdated policy" },
    );

    request.mockResolvedValueOnce(makeLesson({ status: "dismissed" }));
    await dismissBotLesson("b1", "l1", "   ");
    expect(request).toHaveBeenLastCalledWith(
      "POST",
      "/api/terminal-bots/b1/lessons/l1/dismiss",
      {},
    );

    request.mockResolvedValueOnce(makeLesson({ status: "active" }));
    await restoreBotLesson("b1", "l/1");
    expect(request).toHaveBeenLastCalledWith(
      "POST",
      "/api/terminal-bots/b1/lessons/l%2F1/restore",
    );
  });
});

describe("botLearningApi pure helpers", () => {
  it("isSafeHttpUrl permits only http/https URLs", () => {
    expect(isSafeHttpUrl("https://docs.example.com/a?b=1")).toBe(true);
    expect(isSafeHttpUrl("http://localhost:3000/test")).toBe(true);
    expect(isSafeHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeHttpUrl("data:text/html,hi")).toBe(false);
    expect(isSafeHttpUrl("odk://work-item/12")).toBe(false);
    expect(isSafeHttpUrl("not a url")).toBe(false);
    expect(isSafeHttpUrl(null)).toBe(false);
    expect(isSafeHttpUrl("")).toBe(false);
  });

  it("formatLessonSourceHost extracts clean hostname and falls back to title or sourceKind", () => {
    expect(
      formatLessonSourceHost(
        "https://www.shopify.com/blog/conversion-rate",
        "Shopify Blog",
        "web",
      ),
    ).toBe("shopify.com");
    expect(
      formatLessonSourceHost("http://news.ycombinator.com/item?id=1"),
    ).toBe("news.ycombinator.com");
    expect(
      formatLessonSourceHost("odk://work-item/42", "客户报价复盘", "work_item"),
    ).toBe("客户报价复盘");
    expect(formatLessonSourceHost(null, "Internal Playbook", "study")).toBe(
      "Internal Playbook",
    );
    expect(formatLessonSourceHost(null, null, "work_item", true)).toBe("任务复盘");
    expect(formatLessonSourceHost(null, null, "work_item", false)).toBe(
      "Work item",
    );
    expect(formatLessonSourceHost(null, null, "feedback", true)).toBe("反馈沉淀");
    expect(formatLessonSourceHost(null, null, "owner", false)).toBe(
      "Owner note",
    );
    expect(formatLessonSourceHost(null, null, "study", true)).toBe("自主学习");
    expect(formatLessonSourceHost(null, null, undefined, false)).toBe(
      "Self-study",
    );
  });

  it("filterLessonsClientSide matches multi-term queries across fields case-insensitively", () => {
    const lessons: LessonRow[] = [
      makeLesson({
        id: "1",
        topic: "seo",
        title: "Structured FAQ schema",
        summary: "Boosts CTR on product pages",
        source_url: "https://moz.com/learn/seo",
      }),
      makeLesson({
        id: "2",
        topic: "email",
        title: "Warm up new domains",
        summary: "Keep daily volume under 50 for week 1",
        source_title: "Deliverability Playbook",
        source_url: null,
      }),
      makeLesson({
        id: "3",
        topic: "pricing",
        title: "Avoid discounting on first reply",
        summary: "Anchor value before talking MOQ",
        status: "dismissed",
        dismiss_reason: "Outdated for VIP accounts",
      }),
    ];

    expect(filterLessonsClientSide(lessons, "").map((l) => l.id)).toEqual([
      "1",
      "2",
      "3",
    ]);
    expect(
      filterLessonsClientSide(lessons, "faq moz.com").map((l) => l.id),
    ).toEqual(["1"]);
    expect(
      filterLessonsClientSide(lessons, "deliverability volume").map((l) => l.id),
    ).toEqual(["2"]);
    expect(
      filterLessonsClientSide(lessons, "vip outdated").map((l) => l.id),
    ).toEqual(["3"]);
    expect(filterLessonsClientSide(lessons, "nonexistent")).toEqual([]);
  });

  it("fetchBotLearningSnapshot gracefully degrades on 404 from older Hubs", async () => {
    const err404 = Object.assign(new Error("Not Found"), { status: 404 });
    request.mockRejectedValueOnce(err404);

    const snapshot = await fetchBotLearningSnapshot("bot_old_hub");
    expect(snapshot).toEqual({
      lessons: [],
      counts: { active: 0, dismissed: 0, superseded: 0 },
      supported: false,
    });
  });
});
