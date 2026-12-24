import { describe, expect, it } from "vitest";
import { buildEmbedChatItems } from "@/lib/embedTranscript";
import type { EmbedSequencedEvent } from "@/lib/embedChatApi";
import {
  computeHighestLoadedSeq,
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
