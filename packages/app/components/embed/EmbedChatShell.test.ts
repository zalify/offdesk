import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buildEmbedChatItems } from "@/lib/embedTranscript";
import type {
  EmbedSequencedEvent,
  PeerSessionSummary,
} from "@/lib/embedChatApi";
import {
  computeHighestLoadedSeq,
  computeOwnTurnCount,
  ContinueContextChip,
  detectInterruptedTurn,
  EMBED_ASSISTANT_MESSAGE_CLASS,
  isPeerSessionNewer,
  isPeerSessionWorking,
  PeerReadOnlyBanner,
  PeerReadOnlyFooter,
  PeerSessionSwitcherBar,
  resolveDefaultActiveView,
  resolveEmbedCustomerLabel,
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
