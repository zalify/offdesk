import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { BotAskInfo } from "../lib/botAsksApi";
import type { WorkItemEvent } from "../lib/terminalBotsApi";
import { WorkItemActivityFeed } from "./WorkItemActivityFeed.web";

const BOT_ID = "ad45ab29-1111-4222-8333-944455556666";

const openAsk: BotAskInfo = {
  id: "ask-1",
  user_id: "u1",
  space_id: null,
  bot_id: BOT_ID,
  bot_name: "运营助手",
  terminal_id: "t1",
  item_id: "i1",
  item_number: 51,
  question: "赠品用哪个档位？",
  options: [
    { id: "1", label: "30 元档" },
    { id: "2", label: "68 元档" },
  ],
  recommended: "2",
  allow_free_text: true,
  status: "open",
  answer_option_id: null,
  answer_text: null,
  answered_by_device: null,
  answered_at: null,
  delivery_status: null,
  delivered_at: null,
  created_at: 2,
};

function ev(seq: number, kind: string, payload: Record<string, unknown>, extra: Partial<WorkItemEvent> = {}): WorkItemEvent {
  return {
    id: `e${seq}`,
    item_id: "i1",
    seq,
    kind,
    actor_kind: "bot",
    actor_ref: BOT_ID,
    actor_name: "运营助手",
    actor_handle: "ops",
    actor_avatar_url: null,
    payload,
    at: seq * 1000,
    ...extra,
  };
}

function render(events: WorkItemEvent[]): string {
  return renderToStaticMarkup(
    createElement(WorkItemActivityFeed, { events, isZh: true, onAnswerAsk: () => {}, onSkipAsk: () => {} }),
  );
}

describe("WorkItemActivityFeed", () => {
  it("renders made, asked and progress with the author's name instead of the id", () => {
    const html = render([
      ev(1, "made", { title: "圣诞充值包买一送一", summary: "活动页 + 充值包配置" }),
      ev(2, "asked", { ask_id: "ask-1", question: "赠品用哪个档位？" }, { ask: openAsk }),
      ev(3, "progress", {
        text: "全量测试 6,881/6,881 全过",
        links: ["https://github.com/zalify/Offdesk/pull/1196"],
      }),
    ]);
    expect(html).not.toContain(BOT_ID);
    expect(html).toContain("运营助手");
    expect(html).toContain('data-testid="work-item-event-made"');
    expect(html).toContain("圣诞充值包买一送一");
    expect(html).toContain("活动页 + 充值包配置");
    // The open question is answerable in place: its options and the answer controls.
    expect(html).toContain('data-testid="work-item-ask-ask-1"');
    expect(html).toContain("赠品用哪个档位？");
    expect(html).toContain("30 元档");
    expect(html).toContain("68 元档");
    expect(html).toContain("确认选择");
    expect(html).toContain("跳过");
    // Progress text and its PR as a chip.
    expect(html).toContain('data-testid="work-item-event-progress"');
    expect(html).toContain("全量测试 6,881/6,881 全过");
    expect(html).toContain('data-testid="work-item-event-pr"');
    expect(html).toContain("zalify/Offdesk#1196");
  });

  it("shows an answered question with its options and the answer, without controls", () => {
    const html = render([
      ev(2, "asked", { ask_id: "ask-1", question: "赠品用哪个档位？" }, {
        ask: { ...openAsk, status: "answered", answer_option_id: "2", answer_text: "68 元档" },
      }),
    ]);
    expect(html).toContain('data-testid="work-item-event-options"');
    expect(html).toContain('data-testid="work-item-event-answer"');
    expect(html).not.toContain("确认选择");
  });

  it("labels an unresolvable author 未知", () => {
    const html = render([ev(1, "commented", { text: "hi" }, { actor_name: null })]);
    expect(html).toContain("未知");
    expect(html).not.toContain(BOT_ID);
  });
});
