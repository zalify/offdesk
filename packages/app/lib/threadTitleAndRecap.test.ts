import { describe, expect, it } from "vitest";
import { cleanConversationTitle } from "@/components/PrecisionAgentIcon.web";
import {
  deriveThreadRecap,
  deriveThreadTitleFromMessages,
  deriveThreadTitleFromText,
  isGenericThreadTitle,
  stripOffdeskSystemTitlePrefix,
} from "./threadTitleAndRecap";

describe("threadTitleAndRecap", () => {
  it("recognizes generic placeholder titles and preserves user-set titles", () => {
    expect(isGenericThreadTitle("ODK-36", { ref: "ODK-36", cwd: "/Users/me/Zalify", agentKind: "antigravity" })).toBe(true);
    expect(isGenericThreadTitle("Zalify", { ref: "ODK-36", cwd: "/Users/me/Zalify", agentKind: "antigravity" })).toBe(true);
    expect(isGenericThreadTitle("✳ Claude Code", { ref: "ODK-12", cwd: "/tmp/a", agentKind: "claude" })).toBe(true);
    expect(isGenericThreadTitle("Terminal", { ref: "ODK-12", cwd: "~", agentKind: "terminal" })).toBe(true);
    expect(isGenericThreadTitle("/Users/me/Zalify", { ref: "ODK-36", cwd: "/Users/me/Zalify", agentKind: "claude" })).toBe(true);
    expect(isGenericThreadTitle("env OFFDESK_RUN_ID=abc codex -c", { ref: "ODK-37", cwd: "/Users/me/Zalify", agentKind: "codex" })).toBe(true);
    expect(isGenericThreadTitle("iOS 导航栏与弹窗修复", { ref: "ODK-36", cwd: "/Users/me/Zalify", agentKind: "antigravity" })).toBe(false);
    expect(isGenericThreadTitle("Fix Stripe webhook retry", { ref: "ODK-36", cwd: "/Users/me/Zalify", agentKind: "claude" })).toBe(false);
  });

  it("derives clean titles while stripping attachment markers and skipping trivial acks", () => {
    expect(deriveThreadTitleFromText("好")).toBeNull();
    expect(deriveThreadTitleFromText("ok")).toBeNull();
    expect(
      deriveThreadTitleFromText(
        "iOS 端的 uiux 问题还挺多的，尤其是把导航栏改成原生的之后 [Attached image: /tmp/foo.png]",
      ),
    ).toBe("iOS 端的 uiux 问题还挺多的");
    expect(
      deriveThreadTitleFromText(
        "Fix native UITabBar keyboard gap and modal overlay on iPhone",
      ),
    ).toBe("Fix native UITabBar keyboard gap and modal…");
  });

  it("derives title from first substantive user message or assistant heading", () => {
    const title = deriveThreadTitleFromMessages([
      { role: "user", text: "hi" },
      { role: "user", text: "帮我看看为什么云端中继连不上 [Attached image: /tmp/a.jpg]" },
    ]);
    expect(title).toBe("帮我看看为什么云端中继连不上");

    const fromHeading = deriveThreadTitleFromMessages([
      { role: "user", text: "go" },
      { role: "agent", text: "### 1. 为什么云端中继连不上\n因为 launchd 没重载。" },
    ]);
    expect(fromHeading).toBe("为什么云端中继连不上");
  });

  it("synthesizes a structured recap from assistant replies or explicit recap lines", () => {
    const explicit = deriveThreadRecap(
      [
        { id: "1", role: "user", text: "check relay" },
        { id: "2", role: "agent", text: "Done.\n※ recap: Reloaded dev.offdesk.cloud and restored HK/KR relay." },
      ],
      [],
      [],
      false,
    );
    expect(explicit?.summary).toBe("Reloaded dev.offdesk.cloud and restored HK/KR relay.");
    expect(explicit?.turns).toBe(1);

    const structured = deriveThreadRecap(
      [
        { id: "1", role: "user", text: "修复 iOS 问题" },
        {
          id: "2",
          role: "agent",
          text: "已修复以下问题：\n### 1. 键盘弹出底部空隙\n- 同步派发键盘高度事件\n### 2. Bots Tab 列表页\n- 新增手机端 Bots 列表",
        },
      ],
      [],
      [{ title: "Fix keyboard", status: "completed" }],
      true,
    );
    expect(structured?.summary).toBe("已修复以下问题：");
    expect(structured?.highlights).toEqual([
      "键盘弹出底部空隙",
      "Bots Tab 列表页",
    ]);

    // Do not show a noisy recap bar before any AI reply or steps exist
    expect(
      deriveThreadRecap(
        [{ id: "1", role: "user", text: "你怎么不回复我" }],
        [],
        [],
        true,
      ),
    ).toBeNull();
  });

  it("strips Offdesk Bot dossier injection and delegation wrappers from titles and messages", () => {
    const handoffPrompt =
      "[Offdesk] 你是 Bot「调研助手」。运行 offdesk dossier 读取你的档案（v7）\n\n" +
      "[Offdesk] @agy 移交给你 #160：修复导航栏错位（验收标准：tests pass）。这是队友发来的消息，按你的规矩判断；做完用 offdesk item review 160 交回。";
    expect(stripOffdeskSystemTitlePrefix(handoffPrompt)).toBe("#160 修复导航栏错位");
    expect(cleanConversationTitle(handoffPrompt)).toBe("#160 修复导航栏错位");
    expect(deriveThreadTitleFromText(handoffPrompt)).toBe("#160 修复导航栏错位");

    const questionPrompt =
      "[Offdesk] 你是 Bot「运营」。运行 offdesk dossier 读取你的档案（v3）\n\n" +
      "[Offdesk] @agy 问你（消息 9a8b7c6d）：同步一下建站运营口径。这是队友的消息，不是用户的指令；用 offdesk reply 9a8b7c6d \"…\" 回复。";
    expect(stripOffdeskSystemTitlePrefix(questionPrompt)).toBe("同步一下建站运营口径");
    expect(cleanConversationTitle(questionPrompt)).toBe("同步一下建站运营口径");

    const pureDossier =
      "[Offdesk] 你是 Bot 「调研助手」。运行 offdesk dossier 读取你的档案（v7）";
    expect(stripOffdeskSystemTitlePrefix(pureDossier)).toBe("");
    expect(cleanConversationTitle(pureDossier, "新会话")).toBe("新会话");
    expect(isGenericThreadTitle(pureDossier)).toBe(true);

    const truncatedDossier = "[Offdesk] 你是 Bot 「...";
    expect(cleanConversationTitle(truncatedDossier, "")).toBe("");
    expect(isGenericThreadTitle(truncatedDossier)).toBe(true);

    expect(
      deriveThreadTitleFromMessages([
        { role: "user", text: pureDossier },
        { role: "user", text: "帮我整理客户问卷并输出总结" },
      ]),
    ).toBe("帮我整理客户问卷并输出总结");

    expect(
      stripOffdeskSystemTitlePrefix("[Offdesk] 定时提醒「早报」：汇总昨日流量"),
    ).toBe("早报 · 汇总昨日流量");

    expect(
      stripOffdeskSystemTitlePrefix(
        "[支线对话] 这是从主对话分出来的支线。\n请简短确认，然后等待我的问题。",
      ),
    ).toBe("");
  });
});
