// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import fs from "node:fs";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import path from "node:path";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { buildEmbedChatItems } from "@/lib/embedTranscript";
import {
  resolveEmbedOutputName,
  type EmbedOutputsImageResolver,
} from "@/lib/embedOutputImages";
import type { MemoryRow } from "@/lib/botDossierApi";
import * as embedChatApi from "@/lib/embedChatApi";
import type {
  EmbedOutputFile,
  EmbedSequencedEvent,
  PeerSessionSummary,
} from "@/lib/embedChatApi";
import {
  AssistantMarkdownContent,
  buildEmbedScrollConversationKey,
  CollapsibleToolStepsCard,
  computeHighestLoadedSeq,
  computeOwnTurnCount,
  ContinueContextChip,
  createInitialEmbedScrollState,
  detectInterruptedTurn,
  EMBED_ASSISTANT_MESSAGE_CLASS,
  EMBED_NEAR_BOTTOM_THRESHOLD_PX,
  EMBED_TOPBAR_ACTION_BTN_CLASS,
  EmbedFilesButton,
  EmbedFilesDrawerContent,
  EmbedMemoryList,
  EmbedTopBar,
  extractEmbedOutputClickFromElement,
  extractKitikNavigateFromElement,
  isEmbedScrollNearBottom,
  isGlobalEmbedMemory,
  isPeerSessionNewer,
  isPeerSessionWorking,
  markEmbedUserSentMessage,
  OffdeskCardsBlockView,
  PeerReadOnlyBanner,
  PeerReadOnlyFooter,
  PeerSessionSwitcherBar,
  performEmbedStreamScrollToBottom,
  resolveDefaultActiveView,
  resolveEmbedCustomerLabel,
  resolveEmbedScrollTransition,
  resolveStatusIndicator,
  shouldAutoTriggerMorningBriefing,
  updateEmbedScrollNearBottom,
  WorkspaceHistoryPanel,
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
    expect(resolveStatusIndicator("disconnected", false, false, true)).toEqual({
      tone: "err",
      label: "生成中断",
    });
    expect(resolveStatusIndicator("idle", false, false, true)).toEqual({
      tone: "err",
      label: "生成中断",
    });
  });
});

describe("EmbedChatShell ODK-402 interrupted-turn detection & customerName header", () => {
  it("detects an interrupted turn when tool steps ran and session disconnected without turn_ended or reply", () => {
    const events: EmbedSequencedEvent[] = [
      { seq: 1, event: { type: "user_message", text: "这个客户是什么情况" } },
      {
        seq: 2,
        event: {
          type: "tool_call",
          tool_call_id: "tc-1",
          title: "run_command",
          status: "completed",
        },
      },
      {
        seq: 3,
        event: {
          type: "tool_call_update",
          tool_call_id: "tc-1",
          status: "completed",
        },
      },
    ];

    expect(detectInterruptedTurn(events, "disconnected")).toEqual({
      lastUserText: "这个客户是什么情况",
      reason: null,
      hasToolSteps: true,
    });
    // Still active: NOT interrupted
    expect(detectInterruptedTurn(events, "working")).toBeNull();
    expect(detectInterruptedTurn(events, "starting")).toBeNull();
  });

  it("captures backend error reason and does not flag completed turns or empty sessions", () => {
    expect(detectInterruptedTurn([], "disconnected")).toBeNull();

    const completed: EmbedSequencedEvent[] = [
      { seq: 1, event: { type: "user_message", text: "hi" } },
      { seq: 2, event: { type: "agent_message_chunk", text: "hello" } },
      { seq: 3, event: { type: "turn_ended", stop_reason: "end_turn" } },
    ];
    expect(detectInterruptedTurn(completed, "disconnected")).toBeNull();
    expect(detectInterruptedTurn(completed, "idle")).toBeNull();

    const errored: EmbedSequencedEvent[] = [
      { seq: 1, event: { type: "user_message", text: "查一下订单" } },
      { seq: 2, event: { type: "error", message: "本轮生成被中断（服务重启或连接断开）" } },
    ];
    expect(detectInterruptedTurn(errored, "disconnected")).toEqual({
      lastUserText: "查一下订单",
      reason: "本轮生成被中断（服务重启或连接断开）",
      hasToolSteps: false,
    });
  });

  it("prefers context customerName, then DB-resolved customerName, before raw customerId", () => {
    expect(
      resolveEmbedCustomerLabel("Shaw", "Shaw DB", "01M7HMW1SD7R00E7NXZ8J2F141"),
    ).toBe("Shaw");
    expect(
      resolveEmbedCustomerLabel("", "Shaw", "01M7HMW1SD7R00E7NXZ8J2F141"),
    ).toBe("Shaw");
    expect(
      resolveEmbedCustomerLabel(undefined, null, "01M7HMW1SD7R00E7NXZ8J2F141"),
    ).toBe("01M7HMW1SD7R00E7NXZ8J2F141");
    expect(resolveEmbedCustomerLabel(undefined, undefined, undefined)).toBe(
      "未选择客户",
    );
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

describe("EmbedChatShell >500 chunk replay integrity (ODK-322)", () => {
  it("computes highest loaded seq strictly from received events without jumping ahead", () => {
    expect(computeHighestLoadedSeq([])).toBe(0);

    const truncatedFirstPage: EmbedSequencedEvent[] = Array.from(
      { length: 500 },
      (_, idx) => ({
        seq: idx + 1,
        event:
          idx === 0
            ? { type: "user_message", text: "draft reply" }
            : { type: "agent_message_chunk", text: `chunk-${idx + 1} ` },
      }),
    );

    // Even if server reported lastSeq=540, SSE subscription must resume from 500
    // so seq 501..=540 are replayed instead of permanently dropped.
    const resumeFrom = computeHighestLoadedSeq(truncatedFirstPage);
    expect(resumeFrom).toBe(500);

    // Replayed tail events 501..=540 merge seamlessly with the first 500 events.
    const replayedTail: EmbedSequencedEvent[] = [];
    for (let seq = 501; seq <= 539; seq += 1) {
      replayedTail.push({
        seq,
        event: {
          type: "agent_message_chunk",
          text: seq === 539 ? "END_539" : `chunk-${seq} `,
        },
      });
    }
    replayedTail.push({
      seq: 540,
      event: { type: "turn_ended", stop_reason: "end_turn" },
    });

    const merged = [...truncatedFirstPage, ...replayedTail];
    expect(computeHighestLoadedSeq(merged)).toBe(540);

    const items = buildEmbedChatItems(merged);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ kind: "user", text: "draft reply" });
    expect(items[1].kind).toBe("assistant");
    if (items[1].kind === "assistant") {
      expect(items[1].text.startsWith("chunk-2 ")).toBe(true);
      expect(items[1].text.includes("chunk-500 ")).toBe(true);
      expect(items[1].text.includes("chunk-501 ")).toBe(true);
      expect(items[1].text.endsWith("END_539")).toBe(true);
    }
  });

  it("tracks final seq cleanly when backend returns coalesced chunks", () => {
    const coalesced: EmbedSequencedEvent[] = [
      { seq: 1, event: { type: "user_message", text: "hi" } },
      { seq: 539, event: { type: "agent_message_chunk", text: "full reply" } },
      { seq: 540, event: { type: "turn_ended", stop_reason: "end_turn" } },
    ];
    expect(computeHighestLoadedSeq(coalesced)).toBe(540);
  });
});

describe("EmbedChatShell ODK-366 colleague peer sessions", () => {
  const peerMia: PeerSessionSummary = {
    sessionId: "sess_mia",
    externalUserId: "ext_mia",
    displayName: "Mia",
    status: "working",
    turnCount: 3,
    lastTurnAt: 2000,
    lastUserPreview: "发一份色卡",
  };

  const peerLeo: PeerSessionSummary = {
    sessionId: "sess_leo",
    externalUserId: "ext_leo",
    displayName: "Leo",
    status: "idle",
    turnCount: 2,
    lastTurnAt: 1500,
    lastUserPreview: "确认交期",
  };

  const ownEvent: EmbedSequencedEvent = {
    seq: 1,
    event: { type: "user_message", text: "查一下历史报价" },
  };

  it("auto-opens most recently active peer session when own session is empty", () => {
    expect(resolveDefaultActiveView([], [peerMia, peerLeo])).toEqual({
      mode: "peer",
      peerSessionId: "sess_mia",
    });
  });

  it("stays on own chat when own session already has messages, when forceNew is set, or with zero peers", () => {
    expect(resolveDefaultActiveView([ownEvent], [peerMia, peerLeo])).toEqual({
      mode: "own",
    });
    expect(
      resolveDefaultActiveView([], [peerMia, peerLeo], { forceNew: true }),
    ).toEqual({
      mode: "own",
    });
    expect(resolveDefaultActiveView([], [])).toEqual({
      mode: "own",
    });
  });

  it("computes own turn count, working status, and newer-activity dot accurately", () => {
    expect(
      computeOwnTurnCount([
        ownEvent,
        { seq: 2, event: { type: "agent_message_chunk", text: "reply" } },
        { seq: 3, event: { type: "user_message", text: "follow up" } },
      ]),
    ).toBe(2);

    expect(isPeerSessionWorking(peerMia)).toBe(true);
    expect(isPeerSessionWorking(peerLeo)).toBe(false);

    expect(isPeerSessionNewer(peerLeo, 1000)).toBe(true);
    expect(isPeerSessionNewer(peerLeo, 1500)).toBe(false);
    expect(isPeerSessionNewer(peerLeo, 1000, 1600)).toBe(false);
    expect(isPeerSessionNewer({ lastTurnAt: null }, 1000)).toBe(false);
  });

  it("renders nothing for PeerSessionSwitcherBar when peerSessions is empty (backward compatibility)", () => {
    const html = renderToStaticMarkup(
      createElement(PeerSessionSwitcherBar, {
        peerSessions: [],
        activePeerSessionId: null,
        ownTurnCount: 0,
        ownLastActivityAt: null,
        onSelectOwn: () => {},
        onSelectPeer: () => {},
      }),
    );
    expect(html).toBe("");
  });

  it("renders 320px-safe horizontal switcher capsules with working and newer indicators", () => {
    const html = renderToStaticMarkup(
      createElement(PeerSessionSwitcherBar, {
        peerSessions: [peerMia, peerLeo],
        activePeerSessionId: null,
        ownTurnCount: 1,
        ownLastActivityAt: 1000,
        onSelectOwn: () => {},
        onSelectPeer: () => {},
      }),
    );
    expect(html).toContain('data-testid="embed-peer-switcher"');
    expect(html).toContain("overflow-x-auto");
    expect(html).toContain("scrollbar-hidden");
    expect(html).toContain("我的对话");
    expect(html).toContain("Mia");
    expect(html).toContain("3轮");
    expect(html).toContain("Leo");
    expect(html).toContain("2轮");
    expect(html).toContain('data-testid="embed-peer-working-dot-sess_mia"');
    expect(html).toContain('data-testid="embed-peer-newer-dot-sess_leo"');
  });

  it("renders read-only peer banner, read-only footer without textarea, and dismissible continue chip", () => {
    const bannerHtml = renderToStaticMarkup(
      createElement(PeerReadOnlyBanner, {
        peer: peerMia,
        accessExpired: false,
        onContinue: () => {},
      }),
    );
    expect(bannerHtml).toContain('data-testid="embed-peer-readonly-banner"');
    expect(bannerHtml).toContain("正在查看 Mia 的对话（只读）");
    expect(bannerHtml).toContain("基于此对话继续");

    const expiredBannerHtml = renderToStaticMarkup(
      createElement(PeerReadOnlyBanner, {
        peer: peerMia,
        accessExpired: true,
        onContinue: () => {},
      }),
    );
    expect(expiredBannerHtml).toContain("凭证已过期");

    const footerHtml = renderToStaticMarkup(
      createElement(PeerReadOnlyFooter, {
        onSwitchToOwn: () => {},
        onContinue: () => {},
      }),
    );
    expect(footerHtml).toContain('data-testid="embed-peer-readonly-footer"');
    expect(footerHtml).toContain("切回我的对话");
    expect(footerHtml).toContain("基于此对话继续");
    expect(footerHtml).not.toContain("<textarea");

    const chipHtml = renderToStaticMarkup(
      createElement(ContinueContextChip, {
        pending: { sessionId: "sess_mia", displayName: "Mia" },
        onDismiss: () => {},
      }),
    );
    expect(chipHtml).toContain('data-testid="embed-continue-context-chip"');
    expect(chipHtml).toContain("将附带 Mia 的最近 3 轮对话作为参考");
  });
});

describe("EmbedChatShell ODK-457 inline output images & top-bar Files drawer", () => {
  const sampleFiles: EmbedOutputFile[] = [
    {
      name: "quote-sheet.png",
      size: 51_200,
      modifiedAt: 1000,
      mime: "image/png",
    },
    {
      name: "spec.pdf",
      size: 120_000,
      modifiedAt: 2000,
      mime: "application/pdf",
    },
  ];

  const makeResolver = (
    states: Record<
      string,
      { status: "loading" | "ready" | "error"; url?: string; error?: string }
    >,
  ): EmbedOutputsImageResolver => ({
    matchOutputName: (src) =>
      resolveEmbedOutputName(src, sampleFiles, { sessionId: "sess_1" }),
    getState: (outputName) => ({
      outputName,
      ...(states[outputName] ?? { status: "loading" as const }),
    }),
    ensureLoaded: () => {},
    onPreview: () => {},
    onDownload: () => {},
  });

  it("keeps AssistantMarkdownContent backward-compatible when embedOutputsResolver is omitted", () => {
    const html = renderToStaticMarkup(
      createElement(AssistantMarkdownContent, {
        text: "普通回复\n\n![Logo](https://example.com/logo.png)\n\n```ts\nconst x = 1;\n```",
      }),
    );
    expect(html).toContain("普通回复");
    expect(html).toContain('src="https://example.com/logo.png"');
    expect(html).toContain("const x = 1;");
    expect(html).not.toContain('data-testid="embed-inline-output-image"');
  });

  it("renders inline authenticated blob image card with preview and download actions, eliminating broken image src", () => {
    const md = [
      "报价图已生成：",
      "",
      "![报价单预览](/home/node/.offdesk/embed/t1/u1/customers/c1/outputs/quote-sheet.png)",
      "",
      "![加载中图片](outputs/pending.png)",
      "",
      "![失败图片](file:///home/node/outputs/broken.png)",
      "",
      "```md",
      "![代码块里的图片](outputs/quote-sheet.png)",
      "```",
    ].join("\n");

    const resolver = makeResolver({
      "quote-sheet.png": { status: "ready", url: "blob:auth-quote-sheet" },
      "pending.png": { status: "loading" },
      "broken.png": { status: "error", error: "404 Not Found" },
    });

    const html = renderToStaticMarkup(
      createElement(AssistantMarkdownContent, {
        text: md,
        embedOutputsResolver: resolver,
      }),
    );

    // Ready image renders authenticated blob: URL + preview & download buttons
    expect(html).toContain('data-testid="embed-inline-output-image"');
    expect(html).toContain('src="blob:auth-quote-sheet"');
    expect(html).toContain('data-testid="embed-inline-output-preview-btn"');
    expect(html).toContain('data-testid="embed-inline-output-download-btn"');
    // Raw local path must NOT appear as an <img src>
    expect(html).not.toContain(
      'src="/home/node/.offdesk/embed/t1/u1/customers/c1/outputs/quote-sheet.png"',
    );
    expect(html).not.toContain('src="outputs/pending.png"');
    expect(html).not.toContain('src="file:///home/node/outputs/broken.png"');
    // Loading & error states render cleanly with Retry button
    expect(html).toContain('data-testid="embed-inline-output-loading"');
    expect(html).toContain("正在加载图片…");
    expect(html).toContain('data-testid="embed-inline-output-error"');
    expect(html).toContain('data-testid="embed-inline-output-retry-btn"');
    // Fenced code block stays raw code
    expect(html).toContain("![代码块里的图片](outputs/quote-sheet.png)");
  });

  it("renders inline table output images via authenticated blob URL without breaking table layout", () => {
    const md = [
      "| 名称 | 预览 |",
      "| --- | --- |",
      "| 报价单 | ![报价单](quote-sheet.png) |",
    ].join("\n");

    const html = renderToStaticMarkup(
      createElement(AssistantMarkdownContent, {
        text: md,
        embedOutputsResolver: makeResolver({
          "quote-sheet.png": { status: "ready", url: "blob:table-img" },
        }),
      }),
    );
    expect(html).toContain("<table");
    expect(html).toContain('src="blob:table-img"');
    expect(html).toContain('data-embed-output="quote-sheet.png"');
    expect(html).not.toContain('src="quote-sheet.png"');
  });

  it("renders compact top-bar Files button matching Memory style with optional count", () => {
    const emptyBtn = renderToStaticMarkup(
      createElement(EmbedFilesButton, {
        count: 0,
        open: false,
        onToggle: () => {},
      }),
    );
    expect(emptyBtn).toContain('data-testid="embed-files-btn"');
    expect(emptyBtn).toContain('aria-expanded="false"');
    expect(emptyBtn).toContain("文件");
    expect(emptyBtn).not.toContain('data-testid="embed-files-count"');

    const countedBtn = renderToStaticMarkup(
      createElement(EmbedFilesButton, {
        count: 3,
        open: true,
        onToggle: () => {},
      }),
    );
    expect(countedBtn).toContain('aria-expanded="true"');
    expect(countedBtn).toContain('data-testid="embed-files-count"');
    expect(countedBtn).toContain("(3)");
  });

  it("renders Files drawer content for both own session and peer read-only session with preview, download, and refresh", () => {
    const ownHtml = renderToStaticMarkup(
      createElement(EmbedFilesDrawerContent, {
        files: sampleFiles,
        refreshing: false,
        downloadingName: null,
        peerDisplayName: null,
        getImageState: (name) =>
          name === "quote-sheet.png"
            ? { outputName: name, status: "ready", url: "blob:drawer-quote" }
            : { outputName: name, status: "loading" },
        onRefresh: () => {},
        onRetryImage: () => {},
        onPreviewImage: () => {},
        onDownload: () => {},
      }),
    );
    expect(ownHtml).toContain("当前会话输出文件（outputs · 2）");
    expect(ownHtml).toContain('data-testid="embed-files-refresh-btn"');
    expect(ownHtml).toContain('src="blob:drawer-quote"');
    expect(ownHtml).toContain('data-testid="embed-files-preview-quote-sheet.png"');
    expect(ownHtml).toContain('data-testid="embed-files-download-quote-sheet.png"');
    expect(ownHtml).toContain('data-testid="embed-files-download-spec.pdf"');

    const peerHtml = renderToStaticMarkup(
      createElement(EmbedFilesDrawerContent, {
        files: sampleFiles,
        refreshing: false,
        downloadingName: null,
        peerDisplayName: "Mia",
        getImageState: (name) => ({ outputName: name, status: "loading" }),
        onRefresh: () => {},
        onRetryImage: () => {},
        onPreviewImage: () => {},
        onDownload: () => {},
      }),
    );
    expect(peerHtml).toContain("Mia 的输出文件（outputs · 2）");

    const emptyHtml = renderToStaticMarkup(
      createElement(EmbedFilesDrawerContent, {
        files: [],
        refreshing: false,
        downloadingName: null,
        peerDisplayName: null,
        getImageState: (name) => ({ outputName: name, status: "loading" }),
        onRefresh: () => {},
        onRetryImage: () => {},
        onPreviewImage: () => {},
        onDownload: () => {},
      }),
    );
    expect(emptyHtml).toContain('data-testid="embed-files-empty"');
    expect(emptyHtml).toContain("当前会话暂无生成的文件。");
  });

  it("removes the persistent bottom outputs card from the chat stream in favor of the top-bar Files drawer", () => {
    const shellPath = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "EmbedChatShell.web.tsx",
    );
    const src: string = fs.readFileSync(shellPath, "utf8");
    expect(src).not.toContain("生成的文件（outputs ·");
    expect(src).toContain('data-testid="embed-files-btn"');
    expect(src).toContain('data-testid="embed-files-dialog"');
    expect(src).toContain("embedOutputsResolver={embedOutputsResolver}");
  });
});

describe("EmbedChatShell ODK-461 collapsed business tool progress & narrow top bar", () => {
  const runningSteps = [
    {
      toolCallId: "tc-1",
      title:
        "run_command: /home/chareice/.local/bin/offdesk memory search --query acme",
      kind: "command",
      status: "completed",
      content: "RAW_STDOUT_MEMORY_SECRET /home/chareice/.offdesk/memory.db",
    },
    {
      toolCallId: "tc-2",
      title:
        "read_file: /home/chareice/.offdesk/embed/t1/u1/customers/c1/uploads/acme-spec.pdf",
      kind: "tool",
      status: "completed",
      content: "RAW_PDF_EXTRACTED_BYTES",
    },
    {
      toolCallId: "tc-3",
      title: "Bash: curl -s https://api.apify.com/v2/acts/douyin/runs",
      kind: "command",
      status: "running",
      content: "RAW_CURL_TRACE_LINE",
    },
  ];

  const completedSteps = [
    {
      toolCallId: "tc-1",
      title:
        "run_command: /home/chareice/.local/bin/offdesk memory search --query acme",
      kind: "command",
      status: "completed",
      content: "RAW_STDOUT_MEMORY_SECRET /home/chareice/.offdesk/memory.db",
    },
    {
      toolCallId: "tc-2",
      title:
        "read_file: /home/chareice/.offdesk/embed/t1/u1/customers/c1/uploads/acme-spec.pdf",
      kind: "tool",
      status: "completed",
      content: "RAW_PDF_EXTRACTED_BYTES",
    },
    {
      toolCallId: "tc-3",
      title: "search_web: cotton 380gsm wholesale",
      kind: "tool",
      status: "completed",
      content: "RAW_WEB_RESULT_JSON",
    },
    {
      toolCallId: "tc-4",
      title:
        "write_file: /home/chareice/.offdesk/embed/t1/u1/customers/c1/outputs/acme-quote.png",
      kind: "tool",
      status: "completed",
      content: "RAW_WRITE_OK /home/chareice/outputs/acme-quote.png",
    },
  ];

  it("defaults BOTH running and completed tool groups to a collapsed 1-line Chinese business progress bar without leaking raw logs or paths", () => {
    const runningHtml = renderToStaticMarkup(
      createElement(CollapsibleToolStepsCard, { steps: runningSteps }),
    );
    expect(runningHtml).toContain('data-testid="embed-tool-progress"');
    expect(runningHtml).toContain('data-state="running"');
    expect(runningHtml).toContain('aria-expanded="false"');
    expect(runningHtml).toContain('data-testid="embed-tool-progress-spinner"');
    expect(runningHtml).toContain("正在检索外部资料与行情（第 3 步）");
    expect(runningHtml).not.toContain('data-testid="embed-tool-progress-steps"');
    expect(runningHtml).not.toContain('data-testid="embed-tool-tech-details"');
    expect(runningHtml).not.toContain("run_command");
    expect(runningHtml).not.toContain("/home/chareice");
    expect(runningHtml).not.toContain("RAW_STDOUT_MEMORY_SECRET");
    expect(runningHtml).not.toContain("RAW_CURL_TRACE_LINE");

    const completedHtml = renderToStaticMarkup(
      createElement(CollapsibleToolStepsCard, { steps: completedSteps }),
    );
    expect(completedHtml).toContain('data-state="completed"');
    expect(completedHtml).toContain('aria-expanded="false"');
    expect(completedHtml).toContain('data-testid="embed-tool-progress-check-icon"');
    expect(completedHtml).toContain("已完成 4 个处理步骤");
    expect(completedHtml).not.toContain('data-testid="embed-tool-progress-steps"');
    expect(completedHtml).not.toContain("run_command");
    expect(completedHtml).not.toContain("/home/chareice");
    expect(completedHtml).not.toContain("RAW_STDOUT_MEMORY_SECRET");
    expect(completedHtml).not.toContain("RAW_WRITE_OK");

    const singleCompletedHtml = renderToStaticMarkup(
      createElement(CollapsibleToolStepsCard, { steps: [completedSteps[0]] }),
    );
    expect(singleCompletedHtml).toContain("已查阅客户档案与历史记录");
    expect(singleCompletedHtml).not.toContain("/home/chareice");
  });

  it("renders Level-1 semantic Chinese step list without raw logs, and Level-2 reveals raw technical logs on demand", () => {
    const level1Html = renderToStaticMarkup(
      createElement(CollapsibleToolStepsCard, {
        steps: completedSteps,
        defaultOpen: true,
        defaultShowTechnicalDetails: false,
      }),
    );
    expect(level1Html).toContain('aria-expanded="true"');
    expect(level1Html).toContain('data-testid="embed-tool-progress-steps"');
    expect(level1Html).toContain("已查阅客户档案与历史记录");
    expect(level1Html).toContain("已查阅相关资料");
    expect(level1Html).toContain("acme-spec.pdf");
    expect(level1Html).toContain("已完成外部资料检索");
    expect(level1Html).toContain("已生成文件产出");
    expect(level1Html).toContain("acme-quote.png");
    expect(level1Html).toContain('data-testid="embed-tool-tech-toggle"');
    expect(level1Html).toContain("查看技术详情");
    // Level 1 must NEVER leak raw tool names, local paths, or raw stdout
    expect(level1Html).not.toContain('data-testid="embed-tool-tech-details"');
    expect(level1Html).not.toContain("run_command");
    expect(level1Html).not.toContain("/home/chareice");
    expect(level1Html).not.toContain("RAW_STDOUT_MEMORY_SECRET");
    expect(level1Html).not.toContain("RAW_PDF_EXTRACTED_BYTES");
    expect(level1Html).not.toContain("RAW_WRITE_OK");

    const level2Html = renderToStaticMarkup(
      createElement(CollapsibleToolStepsCard, {
        steps: completedSteps,
        defaultOpen: true,
        defaultShowTechnicalDetails: true,
      }),
    );
    expect(level2Html).toContain("收起技术详情");
    expect(level2Html).toContain('data-testid="embed-tool-tech-details"');
    expect(level2Html).toContain("run_command:");
    expect(level2Html).toContain("RAW_STDOUT_MEMORY_SECRET");
    expect(level2Html).toContain("RAW_WRITE_OK");
  });

  it("removes @botHandle placeholder and Memory UI from top bar, keeping ONLY 协查 / 文件 / 新对话", () => {
    const html = renderToStaticMarkup(
      createElement(EmbedTopBar, {
        statusIndicator: { tone: "ok", label: "就绪" },
        customerLabel: "Acme Apparel",
        channel: "WhatsApp",
        showConsult: true,
        showFiles: true,
        filesCount: 3,
        filesOpen: false,
        newChatDisabled: false,
        onOpenConsult: () => {},
        onToggleFiles: () => {},
        onNewChat: () => {},
      }),
    );

    // Compact left status pill (shrink-0 + whitespace-nowrap)
    expect(html).toContain('data-testid="embed-top-bar"');
    expect(html).toContain('data-testid="embed-header-status-pill"');
    expect(html).toContain("就绪");
    expect(html).toContain("shrink-0");
    expect(html).toContain("whitespace-nowrap");

    // Top bar right action cluster keeps ONLY 协查 / 文件 (N) / 新对话
    expect(html).toContain('data-testid="embed-consult-btn"');
    expect(html).toContain("协查");
    expect(html).toContain('data-testid="embed-files-btn"');
    expect(html).toContain("文件");
    expect(html).toContain("(3)");
    expect(html).toContain('data-testid="embed-new-chat-btn"');
    expect(html).toContain("新对话");

    // NO Memory button in top bar
    expect(html).not.toContain('data-testid="embed-memory-btn"');
    expect(html).not.toContain("记忆");

    expect(EMBED_TOPBAR_ACTION_BTN_CLASS).toContain("shrink-0");
    expect(EMBED_TOPBAR_ACTION_BTN_CLASS).toContain("whitespace-nowrap");
    expect(EMBED_TOPBAR_ACTION_BTN_CLASS).toContain("px-1.5");
    expect(EMBED_TOPBAR_ACTION_BTN_CLASS).toContain("text-[11px]");

    // No @bot handle badge or Memory drawer dialog in EmbedChatShell source
    expect(html).not.toContain("@bot");
    const shellPath = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "EmbedChatShell.web.tsx",
    );
    const src: string = fs.readFileSync(shellPath, "utf8");
    expect(src).not.toContain("@{botHandle}");
    expect(src).not.toContain('data-testid="embed-memory-btn"');
    expect(src).not.toContain('data-testid="embed-memory-dialog"');
    expect(src).not.toContain("客户专属记忆");

    // Backend/client memory APIs remain intact for silent background memory
    expect(typeof embedChatApi.listEmbedMemories).toBe("function");
    expect(typeof embedChatApi.addEmbedMemory).toBe("function");
    expect(typeof embedChatApi.forgetEmbedMemory).toBe("function");
    expect(typeof embedChatApi.searchEmbedMemories).toBe("function");
  });
});

describe("EmbedChatShell ODK-467 Kitik message jump pills", () => {
  it("renders valid kitik://message/<id> Markdown links as inline pill buttons without raw kitik:// anchors", () => {
    const md = [
      "根据客户历史消息 [2026-12-02 20:43 Mia 发送](kitik://message/01J9Z123456789?channel=whatsapp&thread=01M7HMW1SD7R) 确认：",
      "",
      "- 仅带 ID：[补充说明](kitik://message/msg_12345678)",
      "- 客户链接：[打开 Acme](kitik://customer/01J9Z123456789?channel=whatsapp)",
      "- 无效短 ID：[忽略短链接](kitik://message/short)",
      "- 未知目标：[忽略未知目标](kitik://thread/01J9Z123456789)",
    ].join("\n");

    const html = renderToStaticMarkup(
      createElement(AssistantMarkdownContent, { text: md }),
    );

    expect(html).toContain('data-testid="embed-kitik-jump-link"');
    expect(html).toContain('data-message-id="01J9Z123456789"');
    expect(html).toContain('data-channel="whatsapp"');
    expect(html).toContain('data-thread-id="01M7HMW1SD7R"');
    expect(html).toContain("2026-12-02 20:43 Mia 发送");
    expect(html).toContain("inline-flex");
    expect(html).toContain("rounded-full");
    expect(html).toContain("<svg");

    expect(html).toContain('data-message-id="msg_12345678"');
    expect(html).toContain("补充说明");

    // Valid kitik://customer/<id> renders as clickable customer chip
    expect(html).toContain('data-testid="embed-kitik-customer-link"');
    expect(html).toContain('data-customer-id="01J9Z123456789"');
    expect(html).toContain("打开 Acme");

    // Invalid IDs / unknown targets stay plain text, never jump buttons or raw anchors
    expect(html).toContain("忽略短链接");
    expect(html).toContain("忽略未知目标");
    expect(html).not.toContain('data-message-id="short"');
    expect(html).not.toContain('href="kitik://');
    expect(html).not.toMatch(/<a\b[^>]*kitik:/i);
  });

  it("extracts validated Kitik navigation payload from clicked pill elements and rejects invalid ones", () => {
    const attrs: Record<string, string> = {
      "data-message-id": "01J9Z123456789",
      "data-channel": "whatsapp",
      "data-thread-id": "01M7HMW1SD7R",
    };
    const fakeButton = {
      getAttribute: (name: string) => attrs[name] ?? null,
    };
    const fakeChildSpan = {
      closest: vi.fn((selector: string) =>
        selector === '[data-testid="embed-kitik-jump-link"]'
          ? fakeButton
          : null,
      ),
    } as unknown as EventTarget;

    expect(extractKitikNavigateFromElement(fakeChildSpan)).toEqual({
      target: "message",
      messageId: "01J9Z123456789",
      channel: "whatsapp",
      threadId: "01M7HMW1SD7R",
    });

    // Rejects invalid messageId attribute even if button exists
    const badButton = {
      getAttribute: (name: string) =>
        name === "data-message-id" ? "bad" : null,
    };
    const badTarget = {
      closest: () => badButton,
    } as unknown as EventTarget;
    expect(extractKitikNavigateFromElement(badTarget)).toBeNull();

    // Unrelated element
    const plainTarget = {
      closest: () => null,
    } as unknown as EventTarget;
    expect(extractKitikNavigateFromElement(plainTarget)).toBeNull();
  });
});

describe("EmbedChatShell ODK-462 customer-scoped memory drawer defensive guard", () => {
  const baseMem = {
    bot_id: "bot-mother",
    created_at: 1000,
    updated_at: 1000,
    forgotten_at: null,
  };

  it("classifies null, empty, undefined, and 'global' scope_key memories as global", () => {
    expect(isGlobalEmbedMemory({ scope_key: null })).toBe(true);
    expect(isGlobalEmbedMemory({ scope_key: undefined })).toBe(true);
    expect(isGlobalEmbedMemory({ scope_key: "" })).toBe(true);
    expect(isGlobalEmbedMemory({ scope_key: "   " })).toBe(true);
    expect(isGlobalEmbedMemory({ scope_key: "global" })).toBe(true);
    expect(isGlobalEmbedMemory({ scope_key: "GLOBAL" })).toBe(true);
    expect(isGlobalEmbedMemory({ scope_key: "customer:cust-123" })).toBe(false);
  });

  it("renders forget button ONLY for customer-scoped memories and NEVER for global memories", () => {
    const memories: MemoryRow[] = [
      {
        ...baseMem,
        id: "mem-customer",
        topic: "包装偏好",
        text: "独立磨砂袋",
        scope_key: "customer:cust-123",
        kind: "preference",
      },
      {
        ...baseMem,
        id: "mem-global-null",
        topic: "母体全局内部规则",
        text: "毛利底线 28%",
        scope_key: null,
      },
      {
        ...baseMem,
        id: "mem-global-str",
        topic: "全局备注",
        text: "公司内部SOP",
        scope_key: "global",
      },
      {
        ...baseMem,
        id: "mem-global-missing",
        topic: "无作用域记忆",
        text: "遗留全局记录",
      },
    ];

    const html = renderToStaticMarkup(
      createElement(EmbedMemoryList, {
        memories,
        loading: false,
        searchQuery: "",
        onForget: () => {},
      }),
    );

    expect(html).toContain('data-testid="embed-memory-item-mem-customer"');
    expect(html).toContain('data-testid="embed-memory-forget-mem-customer"');
    expect(html).toContain('aria-label="忘记 包装偏好"');

    // Global memories must NEVER render a delete/forget button
    expect(html).toContain('data-testid="embed-memory-item-mem-global-null"');
    expect(html).not.toContain('data-testid="embed-memory-forget-mem-global-null"');
    expect(html).not.toContain('aria-label="忘记 母体全局内部规则"');

    expect(html).toContain('data-testid="embed-memory-item-mem-global-str"');
    expect(html).not.toContain('data-testid="embed-memory-forget-mem-global-str"');
    expect(html).not.toContain('aria-label="忘记 全局备注"');

    expect(html).toContain('data-testid="embed-memory-item-mem-global-missing"');
    expect(html).not.toContain('data-testid="embed-memory-forget-mem-global-missing"');
    expect(html).not.toContain('aria-label="忘记 无作用域记忆"');
  });
});

describe("EmbedChatShell ODK-485 outputs file:// & local path link interception", () => {
  const sampleFiles: EmbedOutputFile[] = [
    {
      name: "BRB2000-01-Matcha-Latte-Set-核价图.png",
      size: 184_320,
      modifiedAt: 1000,
      mime: "image/png",
    },
    {
      name: "报价明细.pdf",
      size: 64_000,
      modifiedAt: 2000,
      mime: "application/pdf",
    },
  ];

  const makeResolver = (): EmbedOutputsImageResolver => ({
    matchOutputName: (src) =>
      resolveEmbedOutputName(src, sampleFiles, { sessionId: "sess_485" }),
    getState: (outputName) => ({
      outputName,
      status: "loading",
    }),
    ensureLoaded: () => {},
    onPreview: () => {},
    onDownload: () => {},
  });

  it("rewrites outputs file:// and local path <a> links to safe #embed-output links without exposing host paths", () => {
    const md = [
      "已为你生成核价图与报价单：",
      "",
      "- 图片：[BRB2000-01-Matcha-Latte-Set-核价图.png](file:///home/chareice/Offdesk/shared/bot/customers/c1/outputs/BRB2000-01-Matcha-Latte-Set-核价图.png)",
      "- 文档：[报价明细.pdf](./outputs/报价明细.pdf)",
      "- 外链：[帮助文档](https://example.com/outputs/BRB2000-01-Matcha-Latte-Set-核价图.png)",
    ].join("\n");

    const html = renderToStaticMarkup(
      createElement(AssistantMarkdownContent, {
        text: md,
        embedOutputsResolver: makeResolver(),
      }),
    );

    expect(html).toContain('data-testid="embed-output-link"');
    expect(html).toContain('href="#embed-output"');
    expect(html).toContain(
      'data-embed-output="BRB2000-01-Matcha-Latte-Set-核价图.png"',
    );
    expect(html).toContain('data-embed-output-action="preview"');
    expect(html).toContain('data-embed-output="报价明细.pdf"');
    expect(html).toContain('data-embed-output-action="download"');

    // Host paths & file:// must never be exposed
    expect(html).not.toContain("file://");
    expect(html).not.toContain("/home/chareice");

    // External https:// link remains untouched
    expect(html).toContain(
      `href="${encodeURI("https://example.com/outputs/BRB2000-01-Matcha-Latte-Set-核价图.png")}"`,
    );
    expect(html).toContain(">帮助文档</a>");
  });

  it("extracts preview, download, and retry click targets from intercepted output elements", () => {
    const makeTarget = (attrs: Record<string, string>) =>
      ({
        closest: (selector: string) =>
          selector === "[data-embed-output]"
            ? { getAttribute: (name: string) => attrs[name] ?? null }
            : null,
      }) as unknown as EventTarget;

    expect(
      extractEmbedOutputClickFromElement(
        makeTarget({
          "data-embed-output": "BRB2000-01-Matcha-Latte-Set-核价图.png",
          "data-embed-output-action": "preview",
          "data-embed-label": "核价图",
        }),
      ),
    ).toEqual({
      action: "preview",
      outputName: "BRB2000-01-Matcha-Latte-Set-核价图.png",
      label: "核价图",
    });

    expect(
      extractEmbedOutputClickFromElement(
        makeTarget({
          "data-embed-output": "报价明细.pdf",
          "data-embed-output-action": "download",
          "data-embed-label": "报价明细.pdf",
        }),
      ),
    ).toEqual({
      action: "download",
      outputName: "报价明细.pdf",
      label: "报价明细.pdf",
    });

    expect(
      extractEmbedOutputClickFromElement(
        makeTarget({
          "data-embed-output": "broken.png",
          "data-embed-output-state": "error",
        }),
      ),
    ).toEqual({
      action: "retry",
      outputName: "broken.png",
      label: "broken.png",
    });

    expect(
      extractEmbedOutputClickFromElement({
        closest: () => null,
      } as unknown as EventTarget),
    ).toBeNull();
  });
});

describe("EmbedChatShell ODK-538 instant bottom scroll & sticky-bottom auto-follow", () => {
  it("evaluates near-bottom threshold accurately including zero-overflow containers", () => {
    expect(EMBED_NEAR_BOTTOM_THRESHOLD_PX).toBe(96);
    // At exact bottom
    expect(
      isEmbedScrollNearBottom({
        scrollHeight: 1200,
        scrollTop: 700,
        clientHeight: 500,
      }),
    ).toBe(true);
    // Exactly at 96px threshold
    expect(
      isEmbedScrollNearBottom({
        scrollHeight: 1200,
        scrollTop: 604,
        clientHeight: 500,
      }),
    ).toBe(true);
    // Scrolled up past threshold (97px from bottom)
    expect(
      isEmbedScrollNearBottom({
        scrollHeight: 1200,
        scrollTop: 603,
        clientHeight: 500,
      }),
    ).toBe(false);
    // Zero overflow (content shorter than viewport)
    expect(
      isEmbedScrollNearBottom({
        scrollHeight: 320,
        scrollTop: 0,
        clientHeight: 500,
      }),
    ).toBe(true);
  });

  it("snaps instantly on customer, session, and peer session switches including async 0 -> N hydration", () => {
    let state = createInitialEmbedScrollState();

    // 1. Initial mount for customer A: starts empty while loading
    const custALoadingKey = buildEmbedScrollConversationKey({
      customerId: "cust-a",
      viewedSessionId: null,
      activePeerSessionId: null,
    });
    let res = resolveEmbedScrollTransition(state, {
      conversationKey: custALoadingKey,
      eventCount: 0,
      lastEventSeq: 0,
      isLoading: true,
    });
    state = res.nextState;
    expect(res.action).toBe("none");
    expect(state.pendingInstantBottom).toBe(true);

    // 2. Async hydration completes with 0 events briefly before replay -> stays armed
    const custAKey = buildEmbedScrollConversationKey({
      customerId: "cust-a",
      viewedSessionId: "sess-a",
      activePeerSessionId: null,
    });
    res = resolveEmbedScrollTransition(state, {
      conversationKey: custAKey,
      eventCount: 0,
      lastEventSeq: 0,
      isLoading: false,
    });
    state = res.nextState;
    expect(res.action).toBe("none");
    expect(state.pendingInstantBottom).toBe(true);

    // 3. Events hydrate 0 -> 25 -> snaps instantly and disarms pending flag
    res = resolveEmbedScrollTransition(state, {
      conversationKey: custAKey,
      eventCount: 25,
      lastEventSeq: 25,
      isLoading: false,
    });
    state = res.nextState;
    expect(res.action).toBe("instant");
    expect(state.pendingInstantBottom).toBe(false);
    expect(state.isNearBottom).toBe(true);

    // User scrolls up to read history in customer A
    state = updateEmbedScrollNearBottom(state, {
      scrollHeight: 2000,
      scrollTop: 400,
      clientHeight: 500,
    });
    expect(state.isNearBottom).toBe(false);

    // 4. Switch to colleague peer session (async 0 -> 40 hydration):
    //    must reset isNearBottom to true and snap instantly once events populate
    const peerKey = buildEmbedScrollConversationKey({
      customerId: "cust-a",
      viewedSessionId: "peer-1",
      activePeerSessionId: "peer-1",
    });
    res = resolveEmbedScrollTransition(state, {
      conversationKey: peerKey,
      eventCount: 0,
      lastEventSeq: 0,
      isLoading: true,
    });
    state = res.nextState;
    expect(res.action).toBe("none");
    expect(state.pendingInstantBottom).toBe(true);
    expect(state.isNearBottom).toBe(true);

    res = resolveEmbedScrollTransition(state, {
      conversationKey: peerKey,
      eventCount: 40,
      lastEventSeq: 40,
      isLoading: false,
    });
    state = res.nextState;
    expect(res.action).toBe("instant");
    expect(state.pendingInstantBottom).toBe(false);

    // 5. Switch back to own session (already cached in memory, synchronous non-empty render):
    //    must snap instantly on the very first render
    res = resolveEmbedScrollTransition(state, {
      conversationKey: custAKey,
      eventCount: 25,
      lastEventSeq: 25,
      isLoading: false,
    });
    state = res.nextState;
    expect(res.action).toBe("instant");
    expect(state.pendingInstantBottom).toBe(false);

    // 6. Switch to customer B (loading -> 12 events)
    const custBKey = buildEmbedScrollConversationKey({
      customerId: "cust-b",
      viewedSessionId: "sess-b",
      activePeerSessionId: null,
    });
    res = resolveEmbedScrollTransition(state, {
      conversationKey: custBKey,
      eventCount: 0,
      lastEventSeq: 0,
      isLoading: true,
    });
    state = res.nextState;
    expect(res.action).toBe("none");

    res = resolveEmbedScrollTransition(state, {
      conversationKey: custBKey,
      eventCount: 12,
      lastEventSeq: 12,
      isLoading: false,
    });
    state = res.nextState;
    expect(res.action).toBe("instant");
    expect(state.pendingInstantBottom).toBe(false);
  });

  it("auto-follows same-session incoming events when near bottom and ignores non-event rerenders", () => {
    const key = buildEmbedScrollConversationKey({
      customerId: "cust-1",
      viewedSessionId: "sess-1",
      activePeerSessionId: null,
    });
    let state = resolveEmbedScrollTransition(createInitialEmbedScrollState(), {
      conversationKey: key,
      eventCount: 10,
      lastEventSeq: 10,
      isLoading: false,
    }).nextState;

    // Unrelated rerender with same event count/seq -> no scroll
    let res = resolveEmbedScrollTransition(state, {
      conversationKey: key,
      eventCount: 10,
      lastEventSeq: 10,
      isLoading: false,
    });
    state = res.nextState;
    expect(res.action).toBe("none");

    // Incoming streaming chunk while near bottom -> follow
    res = resolveEmbedScrollTransition(state, {
      conversationKey: key,
      eventCount: 11,
      lastEventSeq: 11,
      isLoading: false,
    });
    state = res.nextState;
    expect(res.action).toBe("follow");

    // Another chunk -> follow
    res = resolveEmbedScrollTransition(state, {
      conversationKey: key,
      eventCount: 12,
      lastEventSeq: 12,
      isLoading: false,
    });
    state = res.nextState;
    expect(res.action).toBe("follow");
  });

  it("does NOT yank scroll when user scrolled up to read history, and resumes when scrolling back near bottom", () => {
    const key = buildEmbedScrollConversationKey({
      customerId: "cust-1",
      viewedSessionId: "sess-1",
      activePeerSessionId: null,
    });
    let state = resolveEmbedScrollTransition(createInitialEmbedScrollState(), {
      conversationKey: key,
      eventCount: 10,
      lastEventSeq: 10,
      isLoading: false,
    }).nextState;

    // User scrolls up 300px away from bottom
    state = updateEmbedScrollNearBottom(state, {
      scrollHeight: 2000,
      scrollTop: 1200,
      clientHeight: 500,
    });
    expect(state.isNearBottom).toBe(false);

    // Incoming streaming chunks must NOT yank scroll down
    for (let seq = 11; seq <= 14; seq += 1) {
      const res = resolveEmbedScrollTransition(state, {
        conversationKey: key,
        eventCount: seq,
        lastEventSeq: seq,
        isLoading: false,
      });
      state = res.nextState;
      expect(res.action).toBe("none");
      expect(state.isNearBottom).toBe(false);
    }

    // User scrolls back within 40px of bottom -> sticky bottom re-enabled
    state = updateEmbedScrollNearBottom(state, {
      scrollHeight: 2400,
      scrollTop: 1860,
      clientHeight: 500,
    });
    expect(state.isNearBottom).toBe(true);

    // Next incoming chunk follows bottom again
    const res = resolveEmbedScrollTransition(state, {
      conversationKey: key,
      eventCount: 15,
      lastEventSeq: 15,
      isLoading: false,
    });
    expect(res.action).toBe("follow");
  });

  it("re-arms sticky bottom follow when user sends a message while scrolled up", () => {
    const key = buildEmbedScrollConversationKey({
      customerId: "cust-1",
      viewedSessionId: "sess-1",
      activePeerSessionId: null,
    });
    let state = resolveEmbedScrollTransition(createInitialEmbedScrollState(), {
      conversationKey: key,
      eventCount: 10,
      lastEventSeq: 10,
      isLoading: false,
    }).nextState;

    // User scrolls up to read older history
    state = updateEmbedScrollNearBottom(state, {
      scrollHeight: 2000,
      scrollTop: 200,
      clientHeight: 500,
    });
    expect(state.isNearBottom).toBe(false);

    // User sends a new message -> re-arms forceScrollBottom & sticky nearBottom
    state = markEmbedUserSentMessage(state);
    expect(state.forceScrollBottom).toBe(true);
    expect(state.isNearBottom).toBe(true);

    // First render (e.g. working indicator appears before echoed event) forces scroll down
    let res = resolveEmbedScrollTransition(state, {
      conversationKey: key,
      eventCount: 10,
      lastEventSeq: 10,
      isLoading: false,
    });
    state = res.nextState;
    expect(res.action).toBe("follow");
    expect(state.forceScrollBottom).toBe(false);
    expect(state.isNearBottom).toBe(true);

    // Subsequent echoed user_message and assistant chunks continue following automatically
    res = resolveEmbedScrollTransition(state, {
      conversationKey: key,
      eventCount: 11,
      lastEventSeq: 11,
      isLoading: false,
    });
    state = res.nextState;
    expect(res.action).toBe("follow");

    res = resolveEmbedScrollTransition(state, {
      conversationKey: key,
      eventCount: 12,
      lastEventSeq: 12,
      isLoading: false,
    });
    expect(res.action).toBe("follow");
  });

  it("performs instantaneous container scrollTop assignment and overrides smooth scrollBehavior", () => {
    const observedBehaviorDuringWrite: string[] = [];
    let currentScrollTop = 0;
    const style = { scrollBehavior: "smooth" };
    const container = {
      scrollHeight: 3450,
      style,
      get scrollTop() {
        return currentScrollTop;
      },
      set scrollTop(value: number) {
        observedBehaviorDuringWrite.push(style.scrollBehavior);
        currentScrollTop = value;
      },
    };
    const scrollIntoView = vi.fn();

    performEmbedStreamScrollToBottom(container, { scrollIntoView });

    expect(observedBehaviorDuringWrite).toEqual(["auto"]);
    expect(currentScrollTop).toBe(3450);
    expect(style.scrollBehavior).toBe("smooth");
    expect(scrollIntoView).not.toHaveBeenCalled();

    // Fallback when container ref is null uses behavior: "instant" (never "smooth")
    performEmbedStreamScrollToBottom(null, { scrollIntoView });
    expect(scrollIntoView).toHaveBeenCalledWith({
      behavior: "instant",
      block: "end",
    });
  });

  it("removes smooth scrollIntoView from EmbedChatShell.web.tsx and wires scroll-auto + useLayoutEffect", () => {
    const shellPath = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "EmbedChatShell.web.tsx",
    );
    const src = fs.readFileSync(shellPath, "utf8");
    expect(src).not.toMatch(/scrollIntoView\(\s*\{\s*behavior:\s*["']smooth["']/);
    expect(src).toContain("React.useLayoutEffect");
    expect(src).toContain("ref={streamContainerRef}");
    expect(src).toContain("onScroll={handleStreamScroll}");
    expect(src).toContain("scroll-auto");
  });

  it("ODK-564: wires window.__kitikReceiveNativeMessage only under isReactNativeWebViewHost without weakening iframe origin validation", () => {
    const shellPath = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "EmbedChatShell.web.tsx",
    );
    const src = fs.readFileSync(shellPath, "utf8");
    expect(src).toContain("if (!isAllowedEmbedOrigin(event.origin, allowedOriginsRef.current))");
    expect(src).toContain("if (isReactNativeWebViewHost(window))");
    expect(src).toContain("window.__kitikReceiveNativeMessage = receiveNative;");
    expect(src).toContain("delete window.__kitikReceiveNativeMessage;");
    expect(src).toContain("parseNativeKitikContextMessage(raw)");
    expect(src).toContain("env(safe-area-inset-bottom)");
  });
});

describe("EmbedChatShell ODK-621 workspace mode & offdesk-cards UI", () => {
  const sampleCardsMarkdown = [
    "今日重点待处理：",
    "",
    "```offdesk-cards",
    JSON.stringify({
      version: 1,
      kind: "morning_briefing",
      snapshotAt: "2026-12-26T08:30:00+08:00",
      summary: { totalAuthorized: 4, omittedByPriority: { P3: 1 } },
      items: [
        {
          entityType: "customer",
          entityId: "cust_p0_open",
          priority: "P0",
          title: "Alpha Brand",
          subtitle: "WhatsApp",
          reason: "客户催促大货交期",
          nextStep: "核对产线后回复",
          actionLabel: "去回复 →",
        },
        {
          entityType: "customer",
          entityId: "cust_p1_done",
          priority: "P1",
          title: "Beta Studio",
          reason: "询问色卡",
        },
        {
          entityType: "customer",
          entityId: "cust_p2_reopened",
          priority: "P2",
          title: "Gamma Co",
          reason: "样品反馈",
        },
        {
          entityType: "customer",
          entityId: "cust_p0_secret",
          priority: "P0",
          title: "Restricted VIP",
          subtitle: "SENSITIVE_SUBTITLE_123",
          reason: "SENSITIVE_REASON_456",
          nextStep: "SENSITIVE_NEXTSTEP_789",
        },
      ],
    }),
    "```",
  ].join("\n");

  it("renders inline offdesk-cards with priority pills, live status overlays, and strict unavailable masking", () => {
    const html = renderToStaticMarkup(
      createElement(AssistantMarkdownContent, {
        text: sampleCardsMarkdown,
        hostStatusMap: {
          cust_p1_done: { state: "done" },
          "customer:cust_p2_reopened": { state: "reopened" },
          cust_p0_secret: { state: "unavailable" },
        },
      }),
    );

    expect(html).toContain('data-testid="embed-cards-block"');
    expect(html).toContain("今日晨报");
    expect(html).toContain("Alpha Brand");
    expect(html).toContain("去回复 →");
    expect(html).toContain("Beta Studio");
    expect(html).toContain('data-testid="embed-card-status-done"');
    expect(html).toContain("✅ 已处理");
    expect(html).toContain('data-testid="embed-card-status-reopened"');
    expect(html).toContain("有新消息");

    // Unavailable card MUST be masked: zero sensitive details, no navigate button
    expect(html).toContain('data-testid="embed-card-item-cust_p0_secret"');
    expect(html).toContain('data-card-masked="true"');
    expect(html).toContain('data-testid="embed-card-status-unavailable"');
    expect(html).toContain("无权查看或已变更");
    expect(html).not.toContain("Restricted VIP");
    expect(html).not.toContain("SENSITIVE_SUBTITLE_123");
    expect(html).not.toContain("SENSITIVE_REASON_456");
    expect(html).not.toContain("SENSITIVE_NEXTSTEP_789");
  });

  it("renders deterministic fallback briefing card when auto-briefing fails", () => {
    const html = renderToStaticMarkup(
      createElement(OffdeskCardsBlockView, {
        block: {
          version: 1,
          kind: "morning_briefing",
          items: [],
          isFallback: true,
          fallbackReason: "节点暂时离线，稍后可重试",
        },
        onRetry: () => {},
      }),
    );
    expect(html).toContain('data-testid="embed-cards-fallback"');
    expect(html).toContain("节点暂时离线，稍后可重试");
    expect(html).toContain('data-testid="embed-cards-fallback-retry"');
  });

  it("extracts customer navigation payload from embed-kitik-customer-link pills", () => {
    const attrs: Record<string, string> = {
      "data-customer-id": "01J9Z123456789",
      "data-channel": "whatsapp",
      "data-thread-id": "thr_88",
    };
    const fakeButton = {
      getAttribute: (name: string) => attrs[name] ?? null,
    };
    const fakeTarget = {
      closest: (selector: string) =>
        selector === '[data-testid="embed-kitik-customer-link"]'
          ? fakeButton
          : null,
    } as unknown as EventTarget;

    expect(extractKitikNavigateFromElement(fakeTarget)).toEqual({
      target: "customer",
      customerId: "01J9Z123456789",
      channel: "whatsapp",
      threadId: "thr_88",
    });
  });

  it("renders workspace top bar with read-only badge, history toggle, evening summary button, and desktop/mobile history panels", () => {
    const topBarHtml = renderToStaticMarkup(
      createElement(EmbedTopBar, {
        statusIndicator: { tone: "ok", label: "就绪" },
        customerLabel: "",
        showConsult: false,
        showFiles: true,
        filesCount: 0,
        filesOpen: false,
        newChatDisabled: false,
        onOpenConsult: () => {},
        onToggleFiles: () => {},
        onNewChat: () => {},
        isWorkspaceMode: true,
        readOnlyBadge: true,
        partitionKey: "2026-12-26",
        historyOpen: true,
        onToggleHistory: () => {},
        onTriggerEveningSummary: () => {},
      }),
    );

    expect(topBarHtml).toContain("工作区 · 2026-12-26");
    expect(topBarHtml).toContain('data-testid="embed-workspace-readonly-badge"');
    expect(topBarHtml).toContain('data-testid="embed-workspace-history-btn"');
    expect(topBarHtml).toContain('data-testid="embed-workspace-evening-btn"');
    expect(topBarHtml).toContain("日终总结");
    expect(topBarHtml).not.toContain('data-testid="embed-consult-btn"');
    expect(topBarHtml).not.toContain('data-testid="embed-new-chat-btn"');

    const historyItems = [
      {
        sessionId: "ws_today",
        partitionKey: "2026-12-26",
        hasMorningBriefing: true,
        hasEveningSummary: false,
        turnCount: 3,
        createdAt: 1000,
        updatedAt: 2000,
      },
      {
        sessionId: "ws_yesterday",
        partitionKey: "2026-12-25",
        hasMorningBriefing: true,
        hasEveningSummary: true,
        turnCount: 6,
        createdAt: 500,
        updatedAt: 900,
      },
    ];

    const desktopHtml = renderToStaticMarkup(
      createElement(WorkspaceHistoryPanel, {
        items: historyItems,
        activePartitionKey: "2026-12-26",
        todayPartitionKey: "2026-12-26",
        loading: false,
        variant: "desktop",
        onSelectPartition: () => {},
        onRefresh: () => {},
      }),
    );
    expect(desktopHtml).toContain('data-testid="embed-workspace-history-desktop"');
    expect(desktopHtml).toContain("2026-12-26");
    expect(desktopHtml).toContain("今日");
    expect(desktopHtml).toContain("2026-12-25");
    expect(desktopHtml).toContain("日终");

    const mobileHtml = renderToStaticMarkup(
      createElement(WorkspaceHistoryPanel, {
        items: historyItems,
        activePartitionKey: "2026-12-26",
        todayPartitionKey: "2026-12-26",
        loading: false,
        variant: "mobile",
        onSelectPartition: () => {},
        onRefresh: () => {},
      }),
    );
    expect(mobileHtml).toContain('data-testid="embed-workspace-history-mobile"');
    expect(mobileHtml).toContain("md:hidden");
  });

  it("evaluates on_first_open morning briefing idempotency guard accurately", () => {
    const attempted = new Set<string>();
    expect(
      shouldAutoTriggerMorningBriefing({
        scopeType: "workspace",
        sessionId: "ws_1",
        partitionKey: "2026-12-26",
        isViewingToday: true,
        runs: [],
        eventCount: 0,
        attemptedKeys: attempted,
      }),
    ).toBe(true);

    // Already attempted once for (sessionId, partitionKey)
    attempted.add("ws_1:2026-12-26");
    expect(
      shouldAutoTriggerMorningBriefing({
        scopeType: "workspace",
        sessionId: "ws_1",
        partitionKey: "2026-12-26",
        isViewingToday: true,
        runs: [],
        eventCount: 0,
        attemptedKeys: attempted,
      }),
    ).toBe(false);

    // Already has morning_briefing run or messages or viewing historical date
    expect(
      shouldAutoTriggerMorningBriefing({
        scopeType: "workspace",
        sessionId: "ws_2",
        partitionKey: "2026-12-26",
        isViewingToday: true,
        runs: [
          {
            id: "r1",
            sessionId: "ws_2",
            kind: "morning_briefing",
            businessDate: "2026-12-26",
            status: "completed",
            createdAt: 1,
            updatedAt: 1,
          },
        ],
        eventCount: 0,
        attemptedKeys: new Set(),
      }),
    ).toBe(false);

    expect(
      shouldAutoTriggerMorningBriefing({
        scopeType: "workspace",
        sessionId: "ws_3",
        partitionKey: "2026-12-25",
        isViewingToday: false,
        runs: [],
        eventCount: 0,
        attemptedKeys: new Set(),
      }),
    ).toBe(false);
  });

  it("wires __offdeskReceiveNativeMessage, visibilitychange re-query, and hint-only host:entity_updated in EmbedChatShell.web.tsx", () => {
    const shellPath = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "EmbedChatShell.web.tsx",
    );
    const src = fs.readFileSync(shellPath, "utf8");
    expect(src).toContain("window.__offdeskReceiveNativeMessage = receiveNative;");
    expect(src).toContain("delete window.__offdeskReceiveNativeMessage;");
    expect(src).toContain('parsed.type === "host:entity_updated"');
    expect(src).toContain('parsed.type === "host:status_result"');
    expect(src).toContain('document.addEventListener("visibilitychange"');
    expect(src).toContain("sendEmbedQueryStatus");
  });
});
