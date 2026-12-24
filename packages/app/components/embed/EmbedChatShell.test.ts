import { describe, expect, it } from "vitest";
import {
  EMBED_ASSISTANT_MESSAGE_CLASS,
  resolveStatusIndicator,
} from "./EmbedChatShell.web";

describe("EmbedChatShell resolveStatusIndicator", () => {
  it("maps idle disconnected (no error, not authExpired) to green Ready", () => {
    expect(resolveStatusIndicator("disconnected", false, false)).toEqual({
      tone: "ok",
      label: "就绪",
    });
  });

  it("maps errored disconnected to red Disconnected", () => {
    expect(resolveStatusIndicator("disconnected", false, true)).toEqual({
      tone: "err",
      label: "已断开",
    });
  });

  it("prioritizes authExpired and maps working/loading/error accurately", () => {
    expect(resolveStatusIndicator("disconnected", true, false)).toEqual({
      tone: "err",
      label: "会话已过期",
    });
    expect(resolveStatusIndicator("working", false, false)).toEqual({
      tone: "run",
      label: "思考中",
    });
    expect(resolveStatusIndicator("loading", false, false)).toEqual({
      tone: "wa",
      label: "连接中",
    });
    expect(resolveStatusIndicator("error", false, true)).toEqual({
      tone: "err",
      label: "异常",
    });
  });
});

describe("EmbedChatShell frameless assistant layout", () => {
  it("renders assistant replies without outer card border, surface fill, or horizontal card padding", () => {
    const tokens = EMBED_ASSISTANT_MESSAGE_CLASS.split(/\s+/);
    expect(tokens).not.toContain("border");
    expect(tokens.some((t) => t.startsWith("border-"))).toBe(false);
    expect(tokens.some((t) => t.startsWith("bg-"))).toBe(false);
    expect(tokens.some((t) => t.startsWith("shadow"))).toBe(false);
    expect(tokens.some((t) => t.startsWith("rounded"))).toBe(false);
    expect(tokens.some((t) => t.startsWith("px-"))).toBe(false);
    expect(tokens).toContain("min-w-0");
  });
});
