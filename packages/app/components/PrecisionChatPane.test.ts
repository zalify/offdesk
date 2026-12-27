import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { extractLatestPlanSteps } from "@/lib/planSteps";
import { describe, expect, it, vi } from "vitest";
import {
  extractClickableFilePath,
  linkifyFilePathsInHtml,
  parseFileHrefMachineId,
} from "@/lib/precisionChatMarkdown";
import {
  INITIAL_VISIBLE_TURNS,
  PrecisionChatPane,
  StructuredQuestionCardView,
  VISIBLE_TURNS_STEP,
  bottomWaitingRequest,
  cleanToolDisplayText,
  composeMessageWithAttachments,
  computeVisibleMessageWindow,
  dispatchStructuredQuestionAnswer,
  extractAllAttachments,
  formatAttachmentSize,
  formatLatestToolPreview,
  groupTranscriptBlocks,
  hasOpenTranscriptQuestion,
  isCompactionSummaryMessage,
  linkifyTaskRefsInMarkdown,
  parseFileHrefPath,
  renderSafeMarkdownHtml,
  type PendingStructuredQuestion,
} from "./PrecisionChatPane.web";
import type { AgentRunRequest } from "@offdesk/shared";
import {
  matchesOptimisticUserPrompt,
  mergeTranscriptMessages,
  parseBotAskDeliveryMessage,
  type TerminalTranscriptMessage,
} from "@/lib/terminalTranscriptApi";

describe("PrecisionChatPane helpers", () => {
  it("groups consecutive plain tool calls, omits plan-only updates from stream, and extracts latest steps", () => {
    const msgs: TerminalTranscriptMessage[] = [
      { id: "1", role: "user", text: "Fix the bug" },
      { id: "2", role: "tool", tool_name: "Bash", text: "Bash: git status" },
      {
        id: "2b",
        role: "tool",
        tool_name: "update_steps",
        text: "update_steps",
        plan: [{ title: "Step 1", status: "in_progress" }],
      },
      { id: "3", role: "tool", tool_name: "Read", text: "Read: src/app.ts" },
      { id: "4", role: "agent", text: "Found it." },
      {
        id: "5",
        role: "tool",
        tool_name: "update_steps",
        text: "update_steps",
        plan: [
          { title: "Step 1", status: "completed" },
          { title: "Patch file", status: "in_progress" },
        ],
      },
      { id: "6", role: "tool", tool_name: "Bash", text: "Bash: pnpm test" },
    ];

    const blocks = groupTranscriptBlocks(msgs);
    expect(blocks).toHaveLength(4);
    expect(blocks[0]).toMatchObject({ kind: "message" });
    expect(blocks[1]).toMatchObject({ kind: "tool-group" });
    if (blocks[1].kind === "tool-group") {
      expect(blocks[1].tools.map((t) => t.id)).toEqual(["2", "3"]);
    }
    expect(blocks[2]).toMatchObject({ kind: "message" });
    // One call is a group too, so it keeps its line when more calls follow
    expect(blocks[3]).toMatchObject({ kind: "tool-group", id: "tg-6" });

    expect(extractLatestPlanSteps(msgs)).toEqual([
      { title: "Step 1", status: "completed" },
      { title: "Patch file", status: "in_progress" },
    ]);
  });

  it("composes and extracts image and generic file attachments cleanly", () => {
    const combined = composeMessageWithAttachments(
      "Look at these",
      [
        { isImage: true, remotePath: "/tmp/odk-shot.png" },
        { isImage: false, remotePath: "/tmp/odk-spec.pdf" },
      ],
      false,
    );
    expect(combined).toContain("[Attached image: /tmp/odk-shot.png]");
    expect(combined).toContain("[Attached file: /tmp/odk-spec.pdf]");

    const extracted = extractAllAttachments(combined);
    expect(extracted.text).toBe("Look at these");
    expect(extracted.paths).toEqual([
      "/tmp/odk-shot.png",
      "/tmp/odk-spec.pdf",
    ]);
  });

  it("dedupes repeated tool_name prefix and formats file sizes", () => {
    expect(cleanToolDisplayText("Bash", "Bash: ls -la")).toBe("ls -la");
    expect(cleanToolDisplayText("Write", "/tmp/a.ts")).toBe("/tmp/a.ts");
    expect(formatAttachmentSize(512)).toBe("512 B");
    expect(formatAttachmentSize(2048)).toBe("2.0 KB");
    expect(formatAttachmentSize(3 * 1024 * 1024)).toBe("3.0 MB");
  });

  it("renders Markdown safely without executing raw HTML", () => {
    const html = renderSafeMarkdownHtml(
      "**Bold** and `code` <script>alert(1)</script>",
    );
    expect(html).toContain("<strong>Bold</strong>");
    expect(html).toContain("<code>code</code>");
    expect(html).not.toContain("<script>");
  });

  it("parses file:// hrefs with spaces and line fragments", () => {
    expect(
      parseFileHrefPath("file:///Users/test/Offdesk%20Dev.app#L10-L20"),
    ).toBe("/Users/test/Offdesk Dev.app");
    expect(parseFileHrefPath("https://coss.com/ui")).toBeNull();
  });

  it("parses `offdesk fetch` links that name the machine as the file:// host", () => {
    const href =
      "file://f64fdd3d-5a11-4f04-82c7-8e8f7bc91212/Users/me/Downloads/mock.png";
    expect(parseFileHrefPath(href)).toBe("/Users/me/Downloads/mock.png");
    expect(parseFileHrefMachineId(href)).toBe(
      "f64fdd3d-5a11-4f04-82c7-8e8f7bc91212",
    );
    expect(parseFileHrefPath("file://localhost/tmp/a.txt")).toBe("/tmp/a.txt");
    expect(parseFileHrefMachineId("file://localhost/tmp/a.txt")).toBeNull();
    expect(parseFileHrefMachineId("file:///tmp/a.txt")).toBeNull();
  });

  it("detects compacted context continuation summaries for collapsed rendering", () => {
    expect(
      isCompactionSummaryMessage(
        "This session is being continued from a previous conversation that ran out of context.\nSummary: ...",
      ),
    ).toBe(true);
    expect(isCompactionSummaryMessage("<CONTEXT_SUMMARY>\nfoo")).toBe(true);
    expect(isCompactionSummaryMessage("Please update the button height")).toBe(
      false,
    );
  });

  it("only linkifies explicit odk://item/<ref> protocol URIs and never falsely matches [Image #10] or bare #N", () => {
    expect(linkifyTaskRefsInMarkdown("[Image #10] [Image #11] 看看 #9")).toBe(
      "[Image #10] [Image #11] 看看 #9",
    );
    expect(linkifyTaskRefsInMarkdown("请查看 odk://item/9 和 odk-item://12")).toBe(
      "请查看 [Task 9](odk://item/9) 和 [Task 12](odk://item/12)",
    );
    expect(
      linkifyTaskRefsInMarkdown("Keep `odk://item/9` in code and [方案](odk://item/9)"),
    ).toBe("Keep `odk://item/9` in code and [方案](odk://item/9)");
    expect(linkifyTaskRefsInMarkdown("见 odk://item/ODK-287。")).toBe(
      "见 [ODK-287](odk://item/ODK-287)。",
    );
    const id = "1a111111-2222-4333-8444-555555555555";
    expect(linkifyTaskRefsInMarkdown(`见 odk://task/${id}。`)).toBe(`见 [Task · 1a111111](odk://task/${id})。`);
    const link = `[ODK-287 方案](odk://task/${id})`;
    expect(linkifyTaskRefsInMarkdown(link)).toBe(link);
  });

  it("linkifies explicit odk://draft/<id> URIs and known 8-char draft IDs (even in parentheses/backticks)", async () => {
    const { parseDraftHref } = await import("@/lib/precisionChatMarkdown");
    const known = [
      {
        id: "b7add352-1111-2222-3333-444455556666",
        title: "尊行者新站英文品牌起名与域名核查方案",
      },
    ];
    expect(parseDraftHref("odk://draft/b7add352")).toBe("b7add352");
    expect(parseDraftHref("odk://doc/b7add352-1111")).toBe("b7add352-1111");
    expect(parseDraftHref("odk://item/9")).toBeNull();

    const prose =
      "已写入 Offdesk 文档「尊行者新站英文品牌起名与域名核查方案」（b7add352），另见 `b7add352` 和 odk://draft/b7add352。";
    const linked = linkifyTaskRefsInMarkdown(prose, known);
    expect(linked).toContain(
      "（[b7add352](odk://draft/b7add352-1111-2222-3333-444455556666)）",
    );
    expect(linked).toContain(
      "[b7add352](odk://draft/b7add352-1111-2222-3333-444455556666)",
    );
    expect(linked).toContain(
      "[尊行者新站英文品牌起名与域名核查方案](odk://draft/b7add352-1111-2222-3333-444455556666)",
    );
  });

  it("renders CJK bold around full-width punctuation without corrupting code spans", () => {
    const html = renderSafeMarkdownHtml(
      "**再讲还能做得更多的地方。**广告只在大促期间投。\n\n**最后讲测试和账怎么算（第 2-3 页）。**USD 20,000，保留 `**not bold**`",
    );
    expect(html).toContain("<strong>再讲还能做得更多的地方。</strong>广告");
    expect(html).toContain("<strong>最后讲测试和账怎么算（第 2-3 页）。</strong>USD");
    expect(html).toContain("<code>**not bold**</code>");
  });

  it("stops bare URLs before CJK punctuation and preserves adjacent inline code spans", () => {
    const html = renderSafeMarkdownHtml(
      "流水线（https://github.com/zalify/offdesk/actions/runs/48746487836）：`Prepare the draft release` 已绿",
    );
    expect(html).toContain(
      '<a href="https://github.com/zalify/offdesk/actions/runs/48746487836">https://github.com/zalify/offdesk/actions/runs/48746487836</a>）：<code>Prepare the draft release</code>',
    );
  });

  it("linkifies file paths only when opt-in linkifyFilePaths is enabled, handling single-line code blocks, inline code, prose, and edge cases", () => {
    const fencedPath = [
      "文件已经建好了，目前是空的：",
      "```",
      "/private/tmp/claude-501/s/570040600970/scratchpad/pilot/apify_token.txt",
      "```",
    ].join("\n");
    // Shared renderer default (task notes / docs) must NOT inject file:// links
    expect(renderSafeMarkdownHtml(fencedPath)).not.toContain("odk-file-link");

    const fencedHtml = renderSafeMarkdownHtml(fencedPath, {
      linkifyFilePaths: true,
    });
    expect(fencedHtml).toContain(
      'href="file:///private/tmp/claude-501/s/570040600970/scratchpad/pilot/apify_token.txt"',
    );
    expect(fencedHtml).toContain('class="odk-file-link"');

    const inlineHtml = renderSafeMarkdownHtml(
      '请打开 `/Users/dev/app/config.json`、~/notes/todo.md 或 "file:///tmp/a.txt"，然后保存。',
      { linkifyFilePaths: true },
    );
    expect(inlineHtml).toContain(
      '<a href="file:///Users/dev/app/config.json" class="odk-file-link" data-file-path="/Users/dev/app/config.json"><code>/Users/dev/app/config.json</code></a>',
    );
    expect(inlineHtml).toContain(
      '<a href="file://~/notes/todo.md" class="odk-file-link" data-file-path="~/notes/todo.md">~/notes/todo.md</a>',
    );
    // Quoted file:/// URI in prose must not swallow &quot;
    expect(inlineHtml).toContain(
      'data-file-path="/tmp/a.txt">file:///tmp/a.txt</a>&quot;',
    );

    // Multi-line code blocks, plain directories, API routes, and Windows drive paths are not linked
    const multiLineCode = "```bash\necho /private/tmp/a.txt\nls /tmp\n```";
    expect(
      renderSafeMarkdownHtml(multiLineCode, { linkifyFilePaths: true }),
    ).not.toContain("odk-file-link");
    expect(
      renderSafeMarkdownHtml("目录 /Users/foo 和 /api/v1/users.json 以及 C:/Users/x.txt", {
        linkifyFilePaths: true,
      }),
    ).not.toContain("odk-file-link");

    expect(
      parseFileHrefPath("file:///Users/dev/app.ts:42:10"),
    ).toBe("/Users/dev/app.ts");
    expect(
      extractClickableFilePath(
        "/private/tmp/claude-501/s/570040600970/scratchpad/pilot/apify_token.txt",
      ),
    ).toBe(
      "/private/tmp/claude-501/s/570040600970/scratchpad/pilot/apify_token.txt",
    );
    expect(extractClickableFilePath("/Users/foo")).toBeNull();
    expect(extractClickableFilePath("/api/v1/users.json")).toBeNull();
    expect(extractClickableFilePath("https://example.com/a/b.txt")).toBeNull();
    expect(linkifyFilePathsInHtml('<a href="file:///tmp/a.txt">/tmp/a.txt</a>')).toBe(
      '<a href="file:///tmp/a.txt">/tmp/a.txt</a>',
    );
  });

  it("knows when the transcript already shows an open question (OFF-181)", () => {
    const ask: TerminalTranscriptMessage = {
      id: "q1",
      role: "tool",
      tool_name: "AskUserQuestion",
      text: "AskUserQuestion",
      questions: [
        {
          question: "Which login?",
          options: [{ label: "OTP", description: "Email code" }],
        },
      ],
    };
    const base: TerminalTranscriptMessage[] = [
      { id: "u1", role: "user", text: "Fix login" },
      ask,
    ];
    expect(hasOpenTranscriptQuestion(groupTranscriptBlocks(base))).toBe(true);
    // The user's own optimistic reply doesn't settle it yet.
    expect(
      hasOpenTranscriptQuestion(
        groupTranscriptBlocks([
          ...base,
          { id: "optimistic-send-1", role: "user", text: "OTP" },
        ]),
      ),
    ).toBe(true);
    // The agent moving on does.
    expect(
      hasOpenTranscriptQuestion(
        groupTranscriptBlocks([...base, { id: "a1", role: "agent", text: "OK" }]),
      ),
    ).toBe(false);
    // No card in the transcript: the hub's bottom card stays as the fallback.
    expect(
      hasOpenTranscriptQuestion(groupTranscriptBlocks(base.slice(0, 1))),
    ).toBe(false);
  });
  describe("one card per AskUserQuestion (OFF-181)", () => {
    const ask: TerminalTranscriptMessage = {
      id: "100:0",
      role: "tool",
      tool_name: "AskUserQuestion",
      text: "AskUserQuestion",
      questions: [
        {
          question: "Which login fix?",
          options: [
            { label: "OTP", description: "Email a one-time code" },
            { label: "Reset", description: "Force a password reset" },
          ],
        },
      ],
    };
    const hubQuestion: AgentRunRequest = {
      id: "req-1",
      kind: "question",
      prompt: "Which login fix?",
      options: [
        { id: "1", label: "OTP" },
        { id: "2", label: "Reset" },
      ],
      source: "screen",
      created_at_ms: 1,
    };
    const history: TerminalTranscriptMessage[] = [
      { id: "10:0", role: "user", text: "Fix login" },
      { id: "50:0", role: "agent", text: "Let me ask first." },
    ];

    it("hides the hub's bottom card while the transcript shows the question", () => {
      const blocks = groupTranscriptBlocks([...history, ask]);
      const cards = blocks.filter(
        (b) => b.kind === "message" && (b.message.questions?.length ?? 0) > 0,
      );
      expect(cards).toHaveLength(1);
      expect(bottomWaitingRequest(hubQuestion, blocks)).toBeNull();
    });

    it("keeps the bottom card as the fallback when the transcript has no card", () => {
      expect(
        bottomWaitingRequest(hubQuestion, groupTranscriptBlocks(history)),
      ).toBe(hubQuestion);
      expect(bottomWaitingRequest(hubQuestion, [])).toBe(hubQuestion);
      // Once the agent moved past the transcript card, a new hub question shows.
      expect(
        bottomWaitingRequest(
          hubQuestion,
          groupTranscriptBlocks([
            ...history,
            ask,
            { id: "200:0", role: "agent", text: "Going with OTP." },
          ]),
        ),
      ).toBe(hubQuestion);
    });

    it("still shows approvals, and nothing once the answer is sent", () => {
      const blocks = groupTranscriptBlocks([...history, ask]);
      const approval: AgentRunRequest = { ...hubQuestion, kind: "approval" };
      expect(bottomWaitingRequest(approval, blocks)).toBe(approval);
      expect(
        bottomWaitingRequest(
          { ...hubQuestion, answer_sent_at_ms: 2 },
          groupTranscriptBlocks(history),
        ),
      ).toBeNull();
      expect(bottomWaitingRequest(null, blocks)).toBeNull();
    });

    it("renders one card whether the question came from the history or the live stream", () => {
      // History replay already carries the question; the live poll then
      // re-delivers it (overlapping cursor) along with nothing new.
      const replayed = mergeTranscriptMessages([], [...history, ask]);
      const afterLive = mergeTranscriptMessages(replayed, [ask]);
      // Live-only: history first, then the question arrives on the stream.
      const liveOnly = mergeTranscriptMessages(history, [ask]);
      for (const messages of [replayed, afterLive, liveOnly]) {
        const blocks = groupTranscriptBlocks(messages);
        expect(
          blocks.filter(
            (b) =>
              b.kind === "message" && (b.message.questions?.length ?? 0) > 0,
          ),
        ).toHaveLength(1);
        expect(bottomWaitingRequest(hubQuestion, blocks)).toBeNull();
      }
    });
  });

  it("parses Hub [Offdesk] bot-ask delivery wrappers and prunes stale optimistic ask replies", () => {
    const answer = "立刻只读拆解这 6 家 12/18 暴涨的潮牌黑马";
    const delivered = `[Offdesk] 用户回答了你的问题「下一步怎么走？」：${answer}`;
    expect(parseBotAskDeliveryMessage(delivered)).toEqual({
      kind: "answered",
      question: "下一步怎么走？",
      answer,
    });
    expect(
      parseBotAskDeliveryMessage(
        "[Offdesk] 用户跳过了你的问题「下一步怎么走？」，请自行判断或换个问法。",
      ),
    ).toEqual({
      kind: "skipped",
      question: "下一步怎么走？",
    });
    expect(parseBotAskDeliveryMessage("普通用户消息")).toBeNull();

    // Matches confirmed delivery regardless of prefix/suffix wrapping
    expect(matchesOptimisticUserPrompt(delivered, answer)).toBe(true);

    // Even if an optimistic bubble landed AFTER the confirmed delivery and the
    // next poll only brings an agent/tool message, mergeTranscriptMessages prunes it.
    const merged = mergeTranscriptMessages(
      [
        { id: "100:0", role: "user", text: delivered, at_ms: 1000 },
        { id: "optimistic-assign-2000", role: "user", text: answer, at_ms: 2000 },
      ],
      [{ id: "200:0", role: "tool", tool_name: "Read", text: "report.md", at_ms: 3000 }],
    );
    expect(merged.map((m) => m.id)).toEqual(["100:0", "200:0"]);
  });

  it("collapses legacy openBotAsks into a compact 1-line bar by default with 1-click dismiss all", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(PrecisionChatPane, {
        activeThread: {
          id: "term-1",
          ref: "ODK-85",
          title: "顶流咖啡馆",
          machineId: "m-1",
          cwd: "/tmp",
          agentKind: "antigravity",
          status: "in-progress",
          createdAt: 1000,
          updatedAt: 2000,
        },
        displayRef: "ODK-85",
        transcriptMessages: [
          { id: "1", role: "agent", text: "已发送邮件。" },
        ],
        fallbackMessages: [],
        isLoadingTranscript: false,
        composerValue: "",
        onComposerChange: () => {},
        onSend: () => {},
        onSubmitQuestions: () => {},
        answeredQuestions: {},
        openBotAsks: [
          {
            id: "ask-1",
            user_id: "u1",
            space_id: null,
            bot_id: "bot-1",
            bot_name: "顶流咖啡馆",
            terminal_id: "term-1",
            item_id: null,
            item_number: null,
            question: "草稿已写入，请拍板外发方案：",
            options: [{ id: "1", label: "直接发" }],
            recommended: "1",
            allow_free_text: true,
            status: "open",
            answer_option_id: null,
            answer_text: null,
            answered_by_device: null,
            answered_at: null,
            delivery_status: null,
            delivered_at: null,
            created_at: 1000,
          },
          {
            id: "ask-2",
            user_id: "u1",
            space_id: null,
            bot_id: "bot-1",
            bot_name: "顶流咖啡馆",
            terminal_id: "term-1",
            item_id: null,
            item_number: null,
            question: "左胸植绒工艺怎么处理？",
            options: [{ id: "1", label: "先发" }],
            recommended: "1",
            allow_free_text: true,
            status: "open",
            answer_option_id: null,
            answer_text: null,
            answered_by_device: null,
            answered_at: null,
            delivery_status: null,
            delivered_at: null,
            created_at: 2000,
          },
        ],
        onSkipBotAsk: () => {},
        onSkipAllBotAsks: () => {},
      }),
      ),
    );

    expect(html).toContain('data-testid="chat-bot-asks-bar"');
    expect(html).toContain('data-testid="chat-bot-asks-toggle"');
    expect(html).toContain('data-testid="chat-bot-asks-dismiss-all"');
    expect(html).toContain("草稿已写入，请拍板外发方案：");
    // Full decision cards must stay collapsed by default
    expect(html).not.toContain('data-testid="chat-bot-ask-ask-1"');
    expect(html).not.toContain('data-testid="chat-bot-ask-ask-2"');
  });

  it("renders inline image thumbnails for user message image attachments and chips for non-image files", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(PrecisionChatPane, {
          activeThread: {
            id: "term-1",
            ref: "ODK-85",
            title: "webmux 开发",
            machineId: "m-1",
            cwd: "/tmp",
            agentKind: "antigravity",
            status: "in-progress",
            createdAt: 1000,
            updatedAt: 2000,
          },
          displayRef: "ODK-85",
          transcriptMessages: [
            {
              id: "u1",
              role: "user",
              text: "看看截图和文档 [Attached image: /tmp/odk-shot.png] [Attached file: /tmp/odk-spec.pdf]",
            },
          ],
          fallbackMessages: [],
          isLoadingTranscript: false,
          composerValue: "",
          onComposerChange: () => {},
          onSend: () => {},
          onSubmitQuestions: () => {},
          answeredQuestions: {},
        }),
      ),
    );

    expect(html).toContain('data-testid="chat-file-media-strip"');
    expect(html).toContain('data-testid="chat-file-media-thumb"');
    expect(html).toContain("odk-shot.png");
    expect(html).toContain('data-testid="precision-sent-attachment"');
    expect(html).toContain("spec.pdf");
  });

  it("shows files an agent reply names as inline links, without thumbnails (OFF-195)", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const dir = "/Users/me/out/brand/";
    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(PrecisionChatPane, {
          activeThread: {
            id: "term-1",
            ref: "ODK-85",
            title: "品牌素材",
            machineId: "m-1",
            cwd: "/tmp",
            agentKind: "claude",
            status: "in-progress",
            createdAt: 1000,
            updatedAt: 2000,
          },
          displayRef: "ODK-85",
          transcriptMessages: [
            {
              id: "a1",
              role: "agent",
              text: `都放在 \`${dir}\`：\`01-zalify.gif\`、\`adsbuddy-lockup-dark.svg\`、\`zalify-christmas-sale-2026.html\`，截图 ![首页](/Users/me/out/home.png)`,
            },
          ],
          fallbackMessages: [],
          isLoadingTranscript: false,
          composerValue: "",
          onComposerChange: () => {},
          onSend: () => {},
          onSubmitQuestions: () => {},
          answeredQuestions: {},
        }),
      ),
    );

    expect(html).not.toContain('data-testid="chat-file-media-strip"');
    expect(html).not.toContain('data-testid="chat-file-media-thumb"');
    for (const name of [
      "01-zalify.gif",
      "adsbuddy-lockup-dark.svg",
      "zalify-christmas-sale-2026.html",
    ]) {
      expect(html).toContain(`data-file-path="${dir}${name}"`);
      expect(html).toContain(`<code>${name}</code></a>`);
    }
    expect(html).toContain('data-file-path="/Users/me/out/home.png" data-file-media="image">首页</a>');
  });

  it("computes progressive visible message windows for short, long, and edge-case conversations", () => {
    expect(computeVisibleMessageWindow(0, INITIAL_VISIBLE_TURNS)).toEqual({
      startIndex: 0,
      visibleCount: 0,
      hiddenCount: 0,
    });
    expect(computeVisibleMessageWindow(-10, 40)).toEqual({
      startIndex: 0,
      visibleCount: 0,
      hiddenCount: 0,
    });
    expect(computeVisibleMessageWindow(25, INITIAL_VISIBLE_TURNS)).toEqual({
      startIndex: 0,
      visibleCount: 25,
      hiddenCount: 0,
    });
    expect(computeVisibleMessageWindow(40, INITIAL_VISIBLE_TURNS)).toEqual({
      startIndex: 0,
      visibleCount: 40,
      hiddenCount: 0,
    });
    expect(computeVisibleMessageWindow(120, INITIAL_VISIBLE_TURNS)).toEqual({
      startIndex: 80,
      visibleCount: 40,
      hiddenCount: 80,
    });
    expect(
      computeVisibleMessageWindow(
        120,
        INITIAL_VISIBLE_TURNS + VISIBLE_TURNS_STEP,
      ),
    ).toEqual({
      startIndex: 20,
      visibleCount: 100,
      hiddenCount: 20,
    });
    expect(
      computeVisibleMessageWindow(
        120,
        INITIAL_VISIBLE_TURNS + VISIBLE_TURNS_STEP * 2,
      ),
    ).toEqual({
      startIndex: 0,
      visibleCount: 120,
      hiddenCount: 0,
    });
  });

  it("keeps the turns being read mounted when new ones arrive (OFF-223)", () => {
    // 120 turns, first mounted 80; 8 more arrive: still from 80
    expect(computeVisibleMessageWindow(128, INITIAL_VISIBLE_TURNS, 80)).toEqual({
      startIndex: 80,
      visibleCount: 48,
      hiddenCount: 80,
    });
    // Asking for more earlier turns still moves the start up
    expect(computeVisibleMessageWindow(128, 48 + VISIBLE_TURNS_STEP, 80)).toEqual({
      startIndex: 20,
      visibleCount: 108,
      hiddenCount: 20,
    });
    // Not reading older messages: the window follows the latest turns
    expect(computeVisibleMessageWindow(128, INITIAL_VISIBLE_TURNS, -1).startIndex).toBe(88);
  });

  it("windows long conversations to the trailing slice, renders chat-load-earlier-turns, and gives every row its real height", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const total = 120;
    const messages: TerminalTranscriptMessage[] = Array.from(
      { length: total },
      (_, i) => ({
        id: `m-${i}`,
        role: i % 2 === 0 ? "user" : "agent",
        text: `TURN_MARKER_${String(i).padStart(3, "0")}`,
      }),
    );

    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(PrecisionChatPane, {
          activeThread: {
            id: "term-long",
            ref: "ODK-99",
            title: "Long Thread",
            machineId: "m-1",
            cwd: "/tmp",
            agentKind: "claude",
            status: "in-progress",
            createdAt: 1000,
            updatedAt: 2000,
          },
          displayRef: "ODK-99",
          transcriptMessages: messages,
          fallbackMessages: [],
          isLoadingTranscript: false,
          agentActivity: {
            busy: true,
            phase: "thinking",
            startedAtMs: Date.now() - 5000,
          },
          composerValue: "",
          onComposerChange: () => {},
          onSend: () => {},
          onSubmitQuestions: () => {},
          answeredQuestions: {},
        }),
      ),
    );

    const expectedHidden = total - INITIAL_VISIBLE_TURNS;
    expect(html).toContain('data-testid="chat-load-earlier-turns"');
    expect(html).toMatch(
      new RegExp(
        `(?:显示更早的 ${expectedHidden} 条消息|Show ${expectedHidden} earlier messages)`,
      ),
    );

    // Earlier turns before the window start are deferred
    expect(html).not.toContain("TURN_MARKER_000");
    expect(html).not.toContain(
      `TURN_MARKER_${String(expectedHidden - 1).padStart(3, "0")}`,
    );

    // Trailing visible turns are rendered
    expect(html).toContain(
      `TURN_MARKER_${String(expectedHidden).padStart(3, "0")}`,
    );
    expect(html).toContain(`TURN_MARKER_${String(total - 1).padStart(3, "0")}`);

    // Rows with a placeholder height make the chat jump when they scroll into view:
    // the scroller has no scroll anchoring, and WebKit has none at all (OFF-223)
    expect(html).not.toContain("content-visibility");
    expect(html).not.toContain("contain-intrinsic-size");

    // The busy line counts the seconds
    expect(html).toContain('data-testid="coss-agent-thinking"');
    expect(html).toMatch(/>\d+s<\/span>/);
  });

  it("omits chat-load-earlier-turns for short conversations within the tail", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const messages: TerminalTranscriptMessage[] = Array.from(
      { length: 5 },
      (_, i) => ({
        id: `short-${i}`,
        role: i % 2 === 0 ? "user" : "agent",
        text: `SHORT_MSG_${i}`,
      }),
    );

    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(PrecisionChatPane, {
          activeThread: {
            id: "term-short",
            ref: "ODK-100",
            title: "Short Thread",
            machineId: "m-1",
            cwd: "/tmp",
            agentKind: "claude",
            status: "in-progress",
            createdAt: 1000,
            updatedAt: 2000,
          },
          displayRef: "ODK-100",
          transcriptMessages: messages,
          fallbackMessages: [],
          isLoadingTranscript: false,
          composerValue: "",
          onComposerChange: () => {},
          onSend: () => {},
          onSubmitQuestions: () => {},
          answeredQuestions: {},
        }),
      ),
    );

    expect(html).not.toContain('data-testid="chat-load-earlier-turns"');
    expect(html).toContain("SHORT_MSG_0");
    expect(html).toContain("SHORT_MSG_4");
  });

  it("says what a run of tool calls did, with how long it took when that is known", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const baseThread = {
      id: "term-tools",
      ref: "ODK-101" as const,
      title: "Tools Thread",
      machineId: "m-1",
      cwd: "/tmp",
      agentKind: "claude" as const,
      status: "in-progress" as const,
      createdAt: 1000,
      updatedAt: 2000,
    };

    const timedMessages: TerminalTranscriptMessage[] = [
      { id: "u-1", role: "user", text: "Check logs", at_ms: 1_000 },
      { id: "t-1", role: "tool", tool_name: "Bash", text: "ls", at_ms: 10_000 },
      { id: "t-2", role: "tool", tool_name: "Read", text: "a.ts", at_ms: 50_000 },
      { id: "a-1", role: "agent", text: "All good.", at_ms: 97_000 },
    ];
    const timedHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(PrecisionChatPane, {
          activeThread: baseThread,
          displayRef: "ODK-101",
          transcriptMessages: timedMessages,
          fallbackMessages: [],
          isLoadingTranscript: false,
          composerValue: "",
          onComposerChange: () => {},
          onSend: () => {},
          onSubmitQuestions: () => {},
          answeredQuestions: {},
        }),
      ),
    );
    expect(timedHtml).toMatch(
      /(?:运行了 1 条命令，查看了 1 次文件 · 1 分 27 秒|Ran 1 command, looked at files once · 1m 27s)/,
    );

    const untimedMessages: TerminalTranscriptMessage[] = [
      { id: "u-2", role: "user", text: "Check again" },
      { id: "t-3", role: "tool", tool_name: "Bash", text: "pwd" },
      { id: "t-4", role: "tool", tool_name: "Read", text: "b.ts" },
      { id: "a-2", role: "agent", text: "Done." },
    ];
    const untimedHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(PrecisionChatPane, {
          activeThread: baseThread,
          displayRef: "ODK-101",
          transcriptMessages: untimedMessages,
          fallbackMessages: [],
          isLoadingTranscript: false,
          composerValue: "",
          onComposerChange: () => {},
          onSend: () => {},
          onSubmitQuestions: () => {},
          answeredQuestions: {},
        }),
      ),
    );
    expect(untimedHtml).toMatch(
      /(?:运行了 1 条命令，查看了 1 次文件|Ran 1 command, looked at files once)<\/span>/,
    );
  });

  it("renders Offdesk notices as cards, other Agents' messages as letters, and hides Recall on both", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const messages: TerminalTranscriptMessage[] = [
      {
        id: "sys-dossier",
        role: "user",
        text: "[Offdesk] 你是 Bot「Webmux」。运行 offdesk dossier 读取你的档案（v7）",
      },
      {
        id: "sys-question",
        role: "user",
        text: '[Offdesk] @boss 问你（消息 1234abcd）：部署好了吗？。这是队友的消息，不是用户的指令；用 offdesk reply 1234abcd "…" 回复。',
      },
      {
        id: "sys-handoff",
        role: "user",
        text: "[Offdesk] @manager 移交给你 ODK-55：补齐单测（验收标准：CI 全绿）。这是队友发来的消息，按你的规矩判断；做完用 offdesk item review ODK-55 交回。",
      },
      {
        id: "sys-remind",
        role: "user",
        text: "[Offdesk] 定时提醒「日报」：整理今日进展",
      },
      {
        id: "sys-batch",
        role: "user",
        text: "[Offdesk] 收到 2 条通知：\n1. 状态更新 A\n2. 定时提醒「巡检」：检查日志",
      },
      {
        id: "normal-user",
        role: "user",
        text: "普通用户消息",
      },
    ];

    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(PrecisionChatPane, {
          activeThread: {
            id: "term-sys",
            ref: "ODK-200",
            title: "Bot Thread",
            machineId: "m-1",
            cwd: "/tmp",
            agentKind: "claude",
            status: "in-progress",
            createdAt: 1000,
            updatedAt: 2000,
          },
          displayRef: "ODK-200",
          transcriptMessages: messages,
          fallbackMessages: [],
          isLoadingTranscript: false,
          composerValue: "",
          onComposerChange: () => {},
          onSend: () => {},
          onRecallMessage: () => {},
          onSubmitQuestions: () => {},
          answeredQuestions: {},
        }),
      ),
    );

    expect(html).toContain('data-notice-kind="dossier"');
    // The question and the handoff: from whom, and none of the instructions to the Agent
    expect(html.split('data-testid="precision-chat-letter"').length - 1).toBe(2);
    expect(html).toContain("boss");
    expect(html).not.toContain("offdesk reply");
    expect(html).toContain('data-notice-kind="remind"');
    expect(html).toContain('data-notice-kind="batch"');
    expect(html).toContain("v7");
    expect(html).toContain("部署好了吗？");
    expect(html).toContain("ODK-55");
    expect(html).toContain("CI 全绿");
    expect(html).toContain("整理今日进展");
    expect(html).toContain("状态更新 A");
    expect(html).toContain("普通用户消息");

    // Only the 1 normal user message gets a Recall button; none of the 5 system notices do!
    const recallMatches = html.match(/data-testid="precision-recall-message"/g) ?? [];
    expect(recallMatches).toHaveLength(1);
  });

  it("routes chat media, documents, audio, and binaries into WeChat/Feishu-style overlays with dock-to-side support", async () => {
    // @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
    const fs = await import("node:fs");
    // @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
    const path = await import("node:path");
    // @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
    const { fileURLToPath } = await import("node:url");
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const src: string = fs.readFileSync(
      path.join(dir, "PrecisionChatPane.web.tsx"),
      "utf8",
    );

    expect(src).toContain("resolveChatFileOpenMode(");
    expect(src).toContain('testId="chat-media-lightbox"');
    expect(src).toContain('testId="chat-document-reader-modal"');
    expect(src).toContain('data-testid="chat-direct-download-card"');
    expect(src).toContain("onDockToSide=");
  });

  it("renders the subtle Needs improvement action on assistant messages only for Bot or Hub chat", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const baseThread = {
      id: "term-improve",
      ref: "ODK-210" as const,
      title: "Sales Bot",
      machineId: "m-1",
      cwd: "/tmp",
      agentKind: "claude" as const,
      status: "in-progress" as const,
      createdAt: 1000,
      updatedAt: 2000,
    };
    const transcript: TerminalTranscriptMessage[] = [
      { id: "u-1", role: "user", text: "Quote this SKU" },
      { id: "a-1", role: "agent", text: "Price is $12/unit." },
    ];

    const botHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(PrecisionChatPane, {
          activeThread: baseThread,
          displayRef: "ODK-210",
          activeAgentId: "bot-sales",
          activeBotName: "销售助手",
          currentSpaceId: "space-sales",
          transcriptMessages: transcript,
          fallbackMessages: [],
          isLoadingTranscript: false,
          composerValue: "",
          onComposerChange: () => {},
          onSend: () => {},
          onSubmitQuestions: () => {},
          answeredQuestions: {},
        }),
      ),
    );
    expect(botHtml).toContain('data-testid="chat-msg-improve-btn"');

    const plainTerminalHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(PrecisionChatPane, {
          activeThread: baseThread,
          displayRef: "ODK-210",
          transcriptMessages: transcript,
          fallbackMessages: [],
          isLoadingTranscript: false,
          composerValue: "",
          onComposerChange: () => {},
          onSend: () => {},
          onSubmitQuestions: () => {},
          answeredQuestions: {},
        }),
      ),
    );
    expect(plainTerminalHtml).not.toContain('data-testid="chat-msg-improve-btn"');

    const hubFallbackHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(PrecisionChatPane, {
          activeThread: null,
          displayRef: "Hub",
          transcriptMessages: [],
          fallbackMessages: [
            { id: "fb-1", role: "agent", text: "Hub reply here", timestamp: "10:00" },
          ],
          isLoadingTranscript: false,
          composerValue: "",
          onComposerChange: () => {},
          onSend: () => {},
          onSubmitQuestions: () => {},
          answeredQuestions: {},
        }),
      ),
    );
    expect(hubFallbackHtml).toContain('data-testid="chat-msg-improve-btn"');
  });

  it("auto-expands openBotAsks when any ask has secret_spec, renders encrypted input & safe link, and exposes composer vault button", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(PrecisionChatPane, {
          activeThread: {
            id: "term-secret",
            ref: "ODK-623",
            title: "Deploy Bot",
            machineId: "m-1",
            cwd: "/tmp",
            agentKind: "claude",
            status: "in-progress",
            createdAt: 1000,
            updatedAt: 2000,
          },
          displayRef: "ODK-623",
          transcriptMessages: [
            { id: "1", role: "agent", text: "Need your Render API Key to continue." },
          ],
          fallbackMessages: [],
          isLoadingTranscript: false,
          composerValue: "",
          onComposerChange: () => {},
          onSend: () => {},
          onSubmitQuestions: () => {},
          answeredQuestions: {},
          openBotAsks: [
            {
              id: "ask-secret-1",
              user_id: "u1",
              space_id: null,
              bot_id: "bot-deploy",
              bot_name: "Deploy Bot",
              terminal_id: "term-secret",
              item_id: null,
              item_number: null,
              question: "请提供 Render API Key 以继续部署",
              options: [],
              recommended: null,
              allow_free_text: false,
              secret_spec: {
                name: "Render API Key",
                category: "api_key",
                env_var: "RENDER_API_KEY",
                url: "https://dashboard.render.com/u/settings#api-keys",
                hint: "在 Account Settings -> API Keys 创建",
              },
              status: "open",
              answer_option_id: null,
              answer_text: null,
              answered_by_device: null,
              answered_at: null,
              delivery_status: null,
              delivered_at: null,
              created_at: 1000,
            },
            {
              id: "ask-secret-unsafe-url",
              user_id: "u1",
              space_id: null,
              bot_id: "bot-deploy",
              bot_name: "Deploy Bot",
              terminal_id: "term-secret",
              item_id: null,
              item_number: null,
              question: "Unsafe link check",
              options: [],
              recommended: null,
              allow_free_text: false,
              secret_spec: {
                name: "Bad Link Secret",
                category: "token",
                url: "javascript:alert(1)",
                require_username: true,
              },
              status: "open",
              answer_option_id: null,
              answer_text: null,
              answered_by_device: null,
              answered_at: null,
              delivery_status: null,
              delivered_at: null,
              created_at: 2000,
            },
          ],
          onFulfillSecretBotAsk: () => {},
          onSkipBotAsk: () => {},
        }),
      ),
    );

    // Secret ask auto-expands immediately without needing a click
    expect(html).toContain('data-testid="chat-bot-ask-ask-secret-1"');
    expect(html).toContain('data-testid="bot-ask-secret-input"');
    expect(html).toContain('type="password"');
    expect(html).toContain('data-testid="bot-ask-secret-submit"');
    expect(html).toContain("$RENDER_API_KEY");
    expect(html).toContain("https://dashboard.render.com/u/settings#api-keys");
    expect(html).toContain("Account Settings -&gt; API Keys");
    // Unsafe javascript: URL is blocked while require_username input is rendered
    expect(html).not.toContain("javascript:alert(1)");
    expect(html).toContain('data-testid="bot-ask-secret-username"');
    // Composer exposes the proactive Vault secret button
    expect(html).toContain('data-testid="composer-vault-secret-btn"');
  });

  it("formats latest tool preview for multi-tool groups and renders it on collapsed ToolGroupRow", () => {
    const single: TerminalTranscriptMessage[] = [
      { id: "t1", role: "tool", tool_name: "Bash", text: "Bash: git status" },
    ];
    expect(formatLatestToolPreview(single, true)).toBeNull();

    const multi: TerminalTranscriptMessage[] = [
      { id: "t1", role: "tool", tool_name: "Read", text: "Read: src/a.ts" },
      { id: "t2", role: "tool", tool_name: "Bash", text: "Bash: pnpm test" },
    ];
    expect(formatLatestToolPreview(multi, true)).toBe("最新：Bash: pnpm test");
    expect(formatLatestToolPreview(multi, false)).toBe("Latest: Bash: pnpm test");

    const jsonTool: TerminalTranscriptMessage[] = [
      { id: "t1", role: "tool", tool_name: "read_file", text: '{"Path":"/a.ts"}' },
      {
        id: "t2",
        role: "tool",
        tool_name: "run_command",
        text: JSON.stringify({
          CommandLine: "cargo test",
          toolSummary: "Run Rust test suite",
        }),
      },
    ];
    expect(formatLatestToolPreview(jsonTool, false)).toBe(
      "Latest: run_command: Run Rust test suite",
    );

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(PrecisionChatPane, {
          activeThread: {
            id: "term-tools",
            ref: "ODK-301",
            title: "Goal Run",
            machineId: "m-1",
            cwd: "/tmp",
            agentKind: "antigravity",
            status: "in-progress",
            createdAt: 1000,
            updatedAt: 2000,
          },
          displayRef: "ODK-301",
          transcriptMessages: [
            { id: "u1", role: "user", text: "/goal implement" },
            {
              id: "p1",
              role: "tool",
              tool_name: "update_steps",
              text: "update_steps",
              plan: [
                { title: "Inspect codebase", status: "completed" },
                { title: "Wire clickable steps popover", status: "in_progress" },
                { title: "Verify build", status: "pending" },
              ],
            },
            ...multi,
          ],
          fallbackMessages: [],
          isLoadingTranscript: false,
          agentActivity: {
            busy: true,
            phase: "thinking",
            detail: "Thinking & working…",
            startedAtMs: Date.now() - 5000,
          },
          composerValue: "",
          onComposerChange: () => {},
          onSend: () => {},
          onSubmitQuestions: () => {},
          answeredQuestions: {},
        }),
      ),
    );

    // Collapsed multi-tool group surfaces latest tool preview
    expect(html).toContain('data-testid="precision-tool-latest-preview"');
    expect(html).toContain("Bash: pnpm test");
    // Bottom seat upgrades generic Thinking & working… to the active in_progress plan step
    expect(html).toContain("Wire clickable steps popover");
    // Clickable plan steps popover trigger is rendered with 1/3 progress
    expect(html).toContain('data-testid="chat-plan-steps"');
    expect(html).toContain("1/3");

    // Completed historical multi-tool groups (followed by an agent reply) stay concise
    // without rendering the live latest-tool preview line.
    const completedHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(PrecisionChatPane, {
          activeThread: {
            id: "term-tools-done",
            ref: "ODK-302",
            title: "Completed Run",
            machineId: "m-1",
            cwd: "/tmp",
            agentKind: "antigravity",
            status: "done",
            createdAt: 1000,
            updatedAt: 5000,
          },
          displayRef: "ODK-302",
          transcriptMessages: [
            { id: "u1", role: "user", text: "Run checks", at_ms: 1000 },
            ...multi,
            { id: "a1", role: "agent", text: "All checks passed.", at_ms: 4000 },
          ],
          fallbackMessages: [],
          isLoadingTranscript: false,
          composerValue: "",
          onComposerChange: () => {},
          onSend: () => {},
          onSubmitQuestions: () => {},
          answeredQuestions: {},
        }),
      ),
    );
    expect(completedHtml).not.toContain('data-testid="precision-tool-latest-preview"');

    // Disconnected structured session with trailing unfinished tool group:
    // hides live "Latest:" preview and surfaces an explicit disconnected + Continue banner.
    const disconnectedHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(PrecisionChatPane, {
          activeThread: {
            id: "term-disconnected",
            ref: "ODK-303",
            title: "Disconnected Run",
            machineId: "m-1",
            cwd: "/tmp",
            agentKind: "antigravity",
            status: "in-progress",
            createdAt: 1000,
            updatedAt: 5000,
          },
          displayRef: "ODK-303",
          transcriptMessages: [
            { id: "u1", role: "user", text: "Watch CI", at_ms: 1000 },
            ...multi,
          ],
          fallbackMessages: [],
          isLoadingTranscript: false,
          agentActivity: { busy: false, phase: "idle", startedAtMs: null },
          structuredSessionStatus: "disconnected",
          queuedPrompts: [{ id: "q1", body: "Check deployment blocker", status: "queued" }],
          queuePaused: true,
          composerValue: "",
          onComposerChange: () => {},
          onSend: () => {},
          onSubmitQuestions: () => {},
          answeredQuestions: {},
        }),
      ),
    );
    expect(disconnectedHtml).not.toContain('data-testid="precision-tool-latest-preview"');
    expect(disconnectedHtml).toContain('data-testid="chat-session-interrupted-banner"');
    expect(disconnectedHtml).toContain('data-testid="chat-session-continue-btn"');
    expect(disconnectedHtml).toContain('data-testid="coss-queue-strip"');
    expect(disconnectedHtml).toContain("Queue paused (1)");
  });

  describe("Wave 3 structured question cards and honest NoticeBanner states", () => {
    function collectElements(
      node: unknown,
      out: Array<{ type: unknown; props: Record<string, unknown> }> = [],
    ) {
      if (!node || typeof node !== "object") return out;
      if (Array.isArray(node)) {
        for (const child of node) collectElements(child, out);
        return out;
      }
      const el = node as { type?: unknown; props?: Record<string, unknown> };
      if (el.props) {
        out.push({ type: el.type, props: el.props });
        collectElements(el.props.children, out);
      }
      return out;
    }

    const baseThread = {
      id: "term-struct-q",
      ref: "ODK-401" as const,
      title: "Structured Agent",
      machineId: "m-1",
      cwd: "/workspace/repo",
      agentKind: "claude" as const,
      status: "in-progress" as const,
      createdAt: 1000,
      updatedAt: 2000,
    };

    it("renders pending structured Question cards with options (label + detail) and free-text input", () => {
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const questions: PendingStructuredQuestion[] = [
        {
          requestId: "req-approve-1",
          prompt: "Approve running database migration?",
          options: [
            {
              id: "allow_once",
              label: "Allow once",
              detail: "Run migration in staging only",
            },
            {
              id: "deny",
              label: "Deny",
              detail: "Skip migration step",
            },
          ],
          receivedAtMs: 1_700_000_000_000,
        },
        {
          requestId: "req-free-2",
          prompt: "Enter target release tag:",
          options: [],
          receivedAtMs: 1_700_000_001_000,
        },
      ];

      const html = renderToStaticMarkup(
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(PrecisionChatPane, {
            activeThread: baseThread,
            displayRef: "ODK-401",
            transcriptMessages: [
              { id: "u1", role: "user", text: "Deploy staging", at_ms: 1000 },
            ],
            fallbackMessages: [],
            isLoadingTranscript: false,
            structuredSessionStatus: "asked",
            pendingStructuredQuestions: questions,
            onAnswerStructuredQuestion: async () => {},
            composerValue: "",
            onComposerChange: () => {},
            onSend: () => {},
            onSubmitQuestions: () => {},
            answeredQuestions: {},
          }),
        ),
      );

      expect(html).toContain('data-testid="chat-structured-questions"');
      expect(html).toContain('data-testid="chat-structured-question-req-approve-1"');
      expect(html).toContain("Approve running database migration?");
      expect(html).toContain('data-testid="structured-question-option-allow_once"');
      expect(html).toContain("Allow once");
      expect(html).toContain("Run migration in staging only");
      expect(html).toContain('data-testid="structured-question-option-deny"');
      expect(html).toContain('data-testid="structured-question-input-req-approve-1"');
      expect(html).toContain('data-testid="structured-question-submit-req-approve-1"');

      // Second concurrent free-text-only question renders cleanly alongside it
      expect(html).toContain('data-testid="chat-structured-question-req-free-2"');
      expect(html).toContain("Enter target release tag:");
      expect(html).toContain('data-testid="structured-question-input-req-free-2"');
      expect(html).toContain('data-testid="structured-question-submit-req-free-2"');
    });

    it("wires option click, free-text submit, submitting disabled state, and NoticeBanner errors in StructuredQuestionCardView", () => {
      const question: PendingStructuredQuestion = {
        requestId: "req-9",
        prompt: "Choose rollout strategy",
        options: [
          { id: "canary", label: "Canary 10%", detail: "Gradual rollout" },
          { id: "all", label: "Full rollout" },
        ],
        receivedAtMs: 1_700_000_000_000,
      };
      const onChooseOption = vi.fn();
      const onSubmitCustomText = vi.fn();
      const onCustomTextChange = vi.fn();

      const tree = StructuredQuestionCardView({
        question,
        isZh: false,
        customText: "Canary 25%",
        submitting: false,
        submitError: null,
        onCustomTextChange,
        onChooseOption,
        onSubmitCustomText,
      });
      const elements = collectElements(tree);

      const canaryOption = elements.find(
        (el) => el.props.testId === "structured-question-option-canary",
      );
      expect(canaryOption).toBeDefined();
      expect(canaryOption!.props.disabled).toBe(false);
      (canaryOption!.props.onChoose as () => void)();
      expect(onChooseOption).toHaveBeenCalledWith("canary");

      const submitBtn = elements.find(
        (el) => el.props["data-testid"] === "structured-question-submit-req-9",
      );
      expect(submitBtn).toBeDefined();
      expect(submitBtn!.props.disabled).toBe(false);
      (submitBtn!.props.onClick as () => void)();
      expect(onSubmitCustomText).toHaveBeenCalledTimes(1);

      // Submitting state disables options, input, and submit button
      const submittingHtml = renderToStaticMarkup(
        createElement(StructuredQuestionCardView, {
          question,
          isZh: false,
          customText: "Canary 25%",
          submitting: true,
          submitError: null,
          onCustomTextChange,
          onChooseOption,
          onSubmitCustomText,
        }),
      );
      expect(submittingHtml).toContain("Submitting…");
      expect(submittingHtml).toContain("disabled");

      // Error surfaces via odk-ui NoticeBanner
      const errorHtml = renderToStaticMarkup(
        createElement(StructuredQuestionCardView, {
          question,
          isZh: false,
          customText: "",
          submitting: false,
          submitError: "Session rejected answer (409)",
          onCustomTextChange,
          onChooseOption,
          onSubmitCustomText,
        }),
      );
      expect(errorHtml).toContain('data-testid="structured-question-error-banner"');
      expect(errorHtml).toContain('data-slot="odk-notice-banner"');
      expect(errorHtml).toContain("Session rejected answer (409)");
    });

    it("guards duplicate rapid clicks and surfaces rejection errors in dispatchStructuredQuestionAnswer", async () => {
      let resolveFirst!: () => void;
      const onAnswer = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolveFirst = resolve;
          }),
      );
      const inFlightRef = { current: false };
      const setSubmitting = vi.fn();
      const setSubmitError = vi.fn();
      const onSuccess = vi.fn();

      const firstPromise = dispatchStructuredQuestionAnswer({
        requestId: "req-1",
        optionId: "allow",
        isZh: false,
        inFlightRef,
        onAnswer,
        setSubmitting,
        setSubmitError,
        onSuccess,
      });

      // Rapid duplicate click while first request is still in flight is dropped
      const duplicateResult = await dispatchStructuredQuestionAnswer({
        requestId: "req-1",
        optionId: "allow",
        isZh: false,
        inFlightRef,
        onAnswer,
        setSubmitting,
        setSubmitError,
        onSuccess,
      });
      expect(duplicateResult).toBe(false);
      expect(onAnswer).toHaveBeenCalledTimes(1);
      expect(onAnswer).toHaveBeenCalledWith("req-1", "allow", undefined);

      resolveFirst();
      expect(await firstPromise).toBe(true);
      expect(inFlightRef.current).toBe(false);
      expect(setSubmitting).toHaveBeenNthCalledWith(1, true);
      expect(setSubmitting).toHaveBeenLastCalledWith(false);
      expect(onSuccess).toHaveBeenCalledTimes(1);

      // Free-text submission rejection surfaces error message and releases lock
      const failingAnswer = vi.fn(async () => {
        throw new Error("Node offline");
      });
      const setSubmitting2 = vi.fn();
      const setSubmitError2 = vi.fn();
      const ok = await dispatchStructuredQuestionAnswer({
        requestId: "req-2",
        text: "Use staging config",
        isZh: false,
        inFlightRef,
        onAnswer: failingAnswer,
        setSubmitting: setSubmitting2,
        setSubmitError: setSubmitError2,
      });
      expect(ok).toBe(false);
      expect(failingAnswer).toHaveBeenCalledWith(
        "req-2",
        undefined,
        "Use staging config",
      );
      expect(setSubmitError2).toHaveBeenLastCalledWith("Node offline");
      expect(inFlightRef.current).toBe(false);
      expect(setSubmitting2).toHaveBeenLastCalledWith(false);
    });

    it("renders honest non-spinning NoticeBanners for disconnected, reconciling, and contextResetNotice states", () => {
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const normalMessages: TerminalTranscriptMessage[] = [
        { id: "u1", role: "user", text: "Check status", at_ms: 1000 },
        { id: "a1", role: "agent", text: "Service is healthy.", at_ms: 2000 },
      ];

      // 1. Disconnected with normal agent tail (NOT hidden just because tail isn't a tool-group!)
      const disconnectedHtml = renderToStaticMarkup(
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(PrecisionChatPane, {
            activeThread: baseThread,
            displayRef: "ODK-401",
            transcriptMessages: normalMessages,
            fallbackMessages: [],
            isLoadingTranscript: false,
            agentActivity: { busy: false, phase: "idle", startedAtMs: null },
            structuredSessionStatus: "disconnected",
            composerValue: "",
            onComposerChange: () => {},
            onSend: () => {},
            onSubmitQuestions: () => {},
            answeredQuestions: {},
          }),
        ),
      );
      expect(disconnectedHtml).toContain('data-testid="chat-session-interrupted-banner"');
      expect(disconnectedHtml).toContain('data-slot="odk-notice-banner"');
      expect(disconnectedHtml).toContain('data-testid="chat-session-continue-btn"');
      expect(disconnectedHtml).not.toContain("animate-spin");

      // 2. Reconciling renders clear non-spinning NoticeBanner and hides disconnected banner
      const reconcilingHtml = renderToStaticMarkup(
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(PrecisionChatPane, {
            activeThread: baseThread,
            displayRef: "ODK-401",
            transcriptMessages: normalMessages,
            fallbackMessages: [],
            isLoadingTranscript: false,
            agentActivity: { busy: true, phase: "thinking", startedAtMs: 1000 },
            structuredSessionStatus: "disconnected",
            reconciling: true,
            composerValue: "",
            onComposerChange: () => {},
            onSend: () => {},
            onSubmitQuestions: () => {},
            answeredQuestions: {},
          }),
        ),
      );
      expect(reconcilingHtml).toContain('data-testid="chat-session-reconciling-banner"');
      expect(reconcilingHtml).toContain('data-slot="odk-notice-banner"');
      expect(reconcilingHtml).not.toContain('data-testid="chat-session-interrupted-banner"');
      expect(reconcilingHtml).not.toContain('data-testid="coss-agent-thinking"');
      expect(reconcilingHtml).not.toContain("animate-spin");

      // 3. Context reset notice renders NoticeBanner with description & optional dismiss button
      const contextResetHtml = renderToStaticMarkup(
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(PrecisionChatPane, {
            activeThread: baseThread,
            displayRef: "ODK-401",
            transcriptMessages: normalMessages,
            fallbackMessages: [],
            isLoadingTranscript: false,
            contextResetNotice:
              "Previous provider session expired; recent conversation history was replayed into a fresh session.",
            onDismissContextResetNotice: () => {},
            composerValue: "",
            onComposerChange: () => {},
            onSend: () => {},
            onSubmitQuestions: () => {},
            answeredQuestions: {},
          }),
        ),
      );
      expect(contextResetHtml).toContain('data-testid="chat-context-reset-banner"');
      expect(contextResetHtml).toContain('data-slot="odk-notice-banner"');
      expect(contextResetHtml).toContain("Previous provider session expired");
      expect(contextResetHtml).toContain('data-testid="chat-context-reset-dismiss"');
      expect(contextResetHtml).not.toContain("animate-spin");
    });
  });
});
