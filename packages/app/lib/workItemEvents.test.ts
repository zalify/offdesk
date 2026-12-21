import { describe, expect, it } from "vitest";
import type { BotAskInfo } from "./botAsksApi";
import type { WorkItemEvent } from "./terminalBotsApi";
import { extractPrLinks, prLinkLabel, workItemActor, workItemEventView } from "./workItemEvents";

const BOT_ID = "ad45ab29-1111-4222-8333-944455556666";

function event(partial: Partial<WorkItemEvent>): WorkItemEvent {
  return {
    id: "e1",
    item_id: "i1",
    seq: 1,
    kind: "made",
    actor_kind: "bot",
    actor_ref: BOT_ID,
    actor_name: "运营助手",
    actor_handle: "ops",
    actor_avatar_url: null,
    payload: {},
    at: 1,
    ...partial,
  };
}

function ask(partial: Partial<BotAskInfo> = {}): BotAskInfo {
  return {
    id: "ask-1",
    user_id: "u1",
    space_id: null,
    bot_id: BOT_ID,
    bot_name: "运营助手",
    terminal_id: "t1",
    item_id: "i1",
    item_number: 51,
    question: "买一送一的赠品用哪个档位？",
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
    created_at: 1,
    ...partial,
  };
}

describe("work item actors", () => {
  it("shows the Hub-resolved name, never the raw id", () => {
    const bot = workItemActor(event({}), true);
    expect(bot).toEqual({ kind: "bot", name: "运营助手", avatarUrl: null, avatarSeed: "ops" });
    const unresolved = workItemActor(event({ actor_name: null }), true);
    expect(unresolved.name).toBe("未知");
    expect(unresolved.kind).toBe("unknown");
    expect(JSON.stringify(unresolved)).not.toContain(BOT_ID);
    // Older hubs send no actor_name at all.
    expect(workItemActor(event({ actor_name: undefined }), false).name).toBe("Unknown");
  });

  it("gives the owner their picture and the system a fixed label", () => {
    const owner = workItemActor(
      event({ actor_kind: "owner", actor_ref: null, actor_name: "Ryan", actor_handle: null, actor_avatar_url: "https://x/a.png" }),
      true,
    );
    expect(owner).toEqual({ kind: "owner", name: "Ryan", avatarUrl: "https://x/a.png", avatarSeed: "Ryan" });
    expect(workItemActor(event({ actor_kind: "system", actor_ref: null, actor_name: null }), true).name).toBe("系统");
  });
});

describe("work item event views", () => {
  it("made shows the title and the summary", () => {
    const view = workItemEventView(
      event({ kind: "made", payload: { title: "圣诞充值包买一送一", summary: "活动页 + 充值包配置", status: "working" } }),
      true,
    );
    expect(view.label).toBe("创建了任务");
    expect(view.headline).toBe("圣诞充值包买一送一");
    expect(view.text).toBe("活动页 + 充值包配置");
  });

  it("asked shows the question and options, and the open ask to answer", () => {
    const open = workItemEventView(
      event({ kind: "asked", payload: { ask_id: "ask-1", question: "买一送一的赠品用哪个档位？" }, ask: ask() }),
      true,
    );
    expect(open.label).toBe("提问");
    expect(open.headline).toBe("买一送一的赠品用哪个档位？");
    expect(open.options).toEqual([
      { label: "30 元档", recommended: false },
      { label: "68 元档", recommended: true },
    ]);
    expect(open.openAsk?.id).toBe("ask-1");
    expect(open.answer).toBeNull();

    const answered = workItemEventView(
      event({ kind: "asked", payload: { ask_id: "ask-1", question: "Q" }, ask: ask({ status: "answered", answer_text: "68 元档" }) }),
      true,
    );
    expect(answered.openAsk).toBeNull();
    expect(answered.answer).toBe("68 元档");

    // An older hub: no ask on the event, the question still shows.
    const legacy = workItemEventView(event({ kind: "asked", payload: { question: "Q?" } }), true);
    expect(legacy.headline).toBe("Q?");
    expect(legacy.openAsk).toBeNull();
  });

  it("progress shows the reported text and highlights PR links", () => {
    const view = workItemEventView(
      event({
        kind: "progress",
        payload: {
          text: "全量测试 6,881/6,881 全过，PR https://github.com/zalify/Offdesk/pull/1196",
          links: ["https://github.com/zalify/Offdesk/pull/1196", "https://github.com/zalify/Offdesk/pull/1200"],
        },
      }),
      true,
    );
    expect(view.label).toBe("进展");
    expect(view.text).toContain("6,881/6,881");
    expect(view.prLinks).toEqual([
      "https://github.com/zalify/Offdesk/pull/1196",
      "https://github.com/zalify/Offdesk/pull/1200",
    ]);
  });

  it("status, comments and review read as sentences", () => {
    expect(workItemEventView(event({ kind: "status", payload: { from: "working", to: "needs_you" } }), true).text).toBe(
      "进行中 → 需你处理",
    );
    expect(workItemEventView(event({ kind: "commented", payload: { text: "hi" } }), true).text).toBe("hi");
    const review = workItemEventView(
      event({ kind: "review", payload: { pr: "https://github.com/zalify/Offdesk/pull/7", note: "done" } }),
      true,
    );
    expect(review.prLinks).toEqual(["https://github.com/zalify/Offdesk/pull/7"]);
    expect(review.text).toBe("done");
  });
});

describe("PR links", () => {
  it("are extracted once and labelled", () => {
    expect(
      extractPrLinks("see https://github.com/a/b/pull/12/files and http://github.com/a/b/pull/12, not /issues/3"),
    ).toEqual(["https://github.com/a/b/pull/12"]);
    expect(prLinkLabel("https://github.com/zalify/Offdesk/pull/1196")).toBe("zalify/Offdesk#1196");
  });
});
