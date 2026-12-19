import { describe, expect, test } from "vitest";
import {
  buildConversationHandoffPrompt,
  buildSideChatIntro,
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
  test("a side chat's seed says it is a branch, not a switch", () => {
    const res = buildConversationHandoffPrompt({
      fromAgent: "antigravity",
      toAgent: "antigravity",
      carryContext: true,
      isZh: true,
      purpose: "branch",
      messages: [{ role: "user", text: "把 OFF-172 做了" }],
    });
    expect(res.carriedMessages).toBe(1);
    expect(res.prompt).toContain("[支线对话]");
    expect(res.prompt).toContain("OFF-172");
    expect(res.prompt).not.toContain("临时切换");
    expect(res.prompt).toContain("不要接着做主对话里的事");
  });
  test("a forked side chat is told to name itself and hand back, never to close", () => {
    const zh = buildSideChatIntro(true);
    expect(zh).toContain("[支线对话]");
    expect(zh).toContain("offdesk chat title");
    expect(zh).toContain("offdesk chat done");
    expect(zh).toContain("不要自己关闭");
    expect(buildSideChatIntro(false)).toContain("never close");
  });
});
