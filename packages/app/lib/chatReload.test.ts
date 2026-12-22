import { describe, expect, it } from "vitest";
import { ApiError } from "./api";
import {
  chatReloadActionKey,
  chatReloadAvailability,
  chatReloadErrorText,
} from "./chatReload";

describe("重载对话 (OFF-197)", () => {
  it("is offered for Claude and Codex, disabled while the agent answers", () => {
    expect(chatReloadAvailability("claude", false, true)).toEqual({
      shown: true,
      disabledReason: null,
    });
    expect(chatReloadAvailability("codex", true, true)).toEqual({
      shown: true,
      disabledReason: "等这轮结束再重载",
    });
  });

  it("isn't offered for Antigravity or a bare shell", () => {
    expect(chatReloadAvailability("antigravity", false, true).shown).toBe(false);
    expect(chatReloadAvailability("terminal", false, true).shown).toBe(false);
    expect(chatReloadAvailability(null, false, true).shown).toBe(false);
  });

  it("tells the person to update a Hub without the route", () => {
    expect(chatReloadErrorText(new ApiError(404, ""), true)).toBe("先更新 Hub 才能重载对话");
  });

  it("passes on the Hub's own words", () => {
    const err = new ApiError(
      409,
      JSON.stringify({ error: "找不到这个对话的会话记录，重载会丢掉历史，所以没有重载" }),
    );
    expect(chatReloadErrorText(err, true)).toBe(
      "找不到这个对话的会话记录，重载会丢掉历史，所以没有重载",
    );
    expect(chatReloadErrorText(new ApiError(404, '{"error":"Terminal not found"}'), true)).toBe(
      "Terminal not found",
    );
  });

  it("keys the tracked action by conversation", () => {
    expect(chatReloadActionKey("term-1")).toBe("chat-reload:term-1");
  });
});
