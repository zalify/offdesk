import { describe, expect, test } from "vitest";
import {
  buildConversationHandoffPrompt,
  formatRuntimeDisplayName,
} from "./conversationRuntimeSwitch";

describe("conversationRuntimeSwitch", () => {
  test("formatRuntimeDisplayName normalizes common engine names", () => {
    expect(formatRuntimeDisplayName("claude")).toBe("Claude Code");
    expect(formatRuntimeDisplayName("codex")).toBe("Codex");
    expect(formatRuntimeDisplayName("antigravity")).toBe("Antigravity");
    expect(formatRuntimeDisplayName("agy")).toBe("Antigravity");
    expect(formatRuntimeDisplayName("gemini")).toBe("Antigravity");
  });

  test("buildConversationHandoffPrompt carries recent turns and notes temporary switch", () => {
    const res = buildConversationHandoffPrompt({
      fromAgent: "antigravity",
      toAgent: "claude",
      carryContext: true,
      isZh: true,
      messages: [
        { role: "user", text: "帮我看一下 OFF-179 的设计方案" },
        { role: "agent", text: "已经写好 OFF-180 文档并画了四张线框图" },
        { role: "system", text: "ignored system message" },
      ],
    });
    expect(res.carriedMessages).toBe(2);
    expect(res.prompt).toContain("Antigravity");
    expect(res.prompt).toContain("Claude Code");
    expect(res.prompt).toContain("未修改");
    expect(res.prompt).toContain("OFF-179");
    expect(res.prompt).not.toContain("ignored system message");
  });

  test("buildConversationHandoffPrompt skips transcript when carryContext is false", () => {
    const res = buildConversationHandoffPrompt({
      fromAgent: "antigravity",
      toAgent: "claude",
      carryContext: false,
      isZh: true,
      messages: [{ role: "user", text: "不应带入" }],
    });
    expect(res.carriedMessages).toBe(0);
    expect(res.prompt).not.toContain("不应带入");
  });
});
