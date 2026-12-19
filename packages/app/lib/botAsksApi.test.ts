import { describe, expect, it } from "vitest";
import { ApiError } from "./api";
import {
  filterOpenBotAsksForThread,
  isBotAskAlreadyClosedError,
  type BotAskInfo,
} from "./botAsksApi";

function makeAsk(overrides: Partial<BotAskInfo> & Pick<BotAskInfo, "id">): BotAskInfo {
  return {
    user_id: "u1",
    space_id: null,
    bot_id: "bot-1",
    bot_name: "ODK开发",
    terminal_id: "term-1",
    item_id: null,
    item_number: null,
    question: "发哪一个版本？",
    options: [
      { id: "opt-1", label: "v0.49.6" },
      { id: "opt-2", label: "v0.50.0" },
    ],
    recommended: "opt-1",
    allow_free_text: true,
    status: "open",
    answer_option_id: null,
    answer_text: null,
    answered_by_device: null,
    answered_at: null,
    delivery_status: null,
    delivered_at: null,
    created_at: 1000,
    ...overrides,
  };
}

describe("filterOpenBotAsksForThread", () => {
  it("matches open asks raised from this thread only, oldest first", () => {
    const asks: BotAskInfo[] = [
      makeAsk({ id: "a-late", terminal_id: "term-1", created_at: 2000 }),
      makeAsk({ id: "a-early", terminal_id: "term-1", created_at: 1000 }),
      makeAsk({ id: "a-closed", terminal_id: "term-1", status: "answered", created_at: 500 }),
      makeAsk({ id: "a-other-bot", terminal_id: "term-2", bot_id: "bot-2", created_at: 800 }),
    ];

    expect(
      filterOpenBotAsksForThread(asks, "term-1").map((a) => a.id),
    ).toEqual(["a-early", "a-late"]);
    expect(filterOpenBotAsksForThread(asks, null)).toEqual([]);
  });

  it("does not show a Bot's ask in its other conversations", () => {
    const asks: BotAskInfo[] = [
      makeAsk({ id: "a-elsewhere", terminal_id: "term-other", bot_id: "bot-1" }),
    ];

    expect(filterOpenBotAsksForThread(asks, "term-1")).toEqual([]);
  });
});

describe("isBotAskAlreadyClosedError", () => {
  it("detects 409/404 ApiErrors and already-closed messages", () => {
    expect(isBotAskAlreadyClosedError(new ApiError(409, "already closed"))).toBe(
      true,
    );
    expect(isBotAskAlreadyClosedError(new ApiError(404, "not found"))).toBe(
      true,
    );
    expect(
      isBotAskAlreadyClosedError(
        new Error('409: {"error":"this ask was already closed (answered)"}'),
      ),
    ).toBe(true);
    expect(isBotAskAlreadyClosedError(new ApiError(500, "boom"))).toBe(false);
  });
});
