import { describe, expect, it } from "vitest";
import {
  buildTerminalTranscriptPath,
  mergeTranscriptMessages,
  typedPromptShape,
  type TerminalTranscriptMessage,
} from "./terminalTranscriptApi";

describe("terminalTranscriptApi", () => {
  it("builds transcript URL with encoded ids and optional query params", () => {
    expect(buildTerminalTranscriptPath("m/1", "t 2")).toBe(
      "/api/machines/m%2F1/terminals/t%202/transcript",
    );
    expect(
      buildTerminalTranscriptPath("m1", "t1", { after: "128:0", limit: 50 }),
    ).toBe("/api/machines/m1/terminals/t1/transcript?after=128%3A0&limit=50");
  });

  it("merges and deduplicates incremental messages by offset id", () => {
    const initial: TerminalTranscriptMessage[] = [
      { id: "0:0", role: "user", text: "Fix bug" },
      { id: "64:0", role: "tool", text: "Bash: git status", tool_name: "Bash" },
    ];
    const next: TerminalTranscriptMessage[] = [
      { id: "64:0", role: "tool", text: "Bash: git status", tool_name: "Bash" },
      { id: "128:0", role: "agent", text: "Fixed it." },
    ];
    const merged = mergeTranscriptMessages(initial, next);
    expect(merged.map((m) => m.id)).toEqual(["0:0", "64:0", "128:0"]);
  });

  it("resets transcript when session file rolls over to smaller byte offsets", () => {
    const previous: TerminalTranscriptMessage[] = [
      { id: "4096:0", role: "user", text: "Old session" },
      { id: "8192:0", role: "agent", text: "Old reply" },
    ];
    const fresh: TerminalTranscriptMessage[] = [
      { id: "0:0", role: "user", text: "Fresh session after /clear" },
    ];
    const merged = mergeTranscriptMessages(previous, fresh);
    expect(merged).toEqual(fresh);
  });

  it("prunes optimistic user message when confirmed transcript message ends with or contains it", () => {
    const existing: TerminalTranscriptMessage[] = [
      { id: "100:0", role: "user", text: "[Offdesk] partial mogiu" },
      {
        id: "optimistic-send-1700000000000",
        role: "user",
        text: "[Offdesk] full answer mogiu plan",
      },
    ];
    const incoming: TerminalTranscriptMessage[] = [
      {
        id: "200:0",
        role: "user",
        text: "[Offdesk] partial mogiu[Offdesk] full answer mogiu plan",
      },
    ];
    const merged = mergeTranscriptMessages(existing, incoming);
    expect(merged.map((m) => m.id)).toEqual(["100:0", "200:0"]);
  });

  it("retires a multi-line message once its one-line typed copy arrives", () => {
    const sent = "弹窗设计打分第二轮（28/28）\nq01 9 有logo\nq02 8\n\tq03 9";
    const existing: TerminalTranscriptMessage[] = [
      { id: "100:0", role: "agent", text: "打分页做好了" },
      { id: "optimistic-send-1700000000000", role: "user", text: sent },
    ];
    const incoming: TerminalTranscriptMessage[] = [
      { id: "200:0", role: "user", text: "弹窗设计打分第二轮（28/28） q01 9 有logo q02 8 q03 9" },
    ];
    expect(mergeTranscriptMessages(existing, incoming).map((m) => m.id)).toEqual([
      "100:0",
      "200:0",
    ]);
  });

  it("retires a long message the Hub cut at 2000 characters", () => {
    const sent = "长".repeat(1500) + "\n" + "文".repeat(1500);
    const existing: TerminalTranscriptMessage[] = [
      { id: "optimistic-send-1700000000000", role: "user", text: sent },
    ];
    const incoming: TerminalTranscriptMessage[] = [
      { id: "200:0", role: "user", text: typedPromptShape(sent) },
    ];
    expect(typedPromptShape(sent)).toHaveLength(2000);
    expect(mergeTranscriptMessages(existing, incoming).map((m) => m.id)).toEqual(["200:0"]);
  });

  it("preserves accumulated earlier history when an overlapping tail window arrives on chat switch", () => {
    const existing: TerminalTranscriptMessage[] = [
      { id: "100:0", role: "user", text: "Earlier turn 1" },
      { id: "200:0", role: "agent", text: "Earlier reply 1" },
      { id: "300:0", role: "user", text: "Turn 2" },
      { id: "400:0", role: "agent", text: "Reply 2" },
    ];
    // Simulates switching back to a thread and receiving a smaller overlapping tail window
    const overlappingTail: TerminalTranscriptMessage[] = [
      { id: "300:0", role: "user", text: "Turn 2" },
      { id: "400:0", role: "agent", text: "Reply 2" },
      { id: "500:0", role: "agent", text: "Reply 3" },
    ];
    const merged = mergeTranscriptMessages(existing, overlappingTail);
    expect(merged.map((m) => m.id)).toEqual([
      "100:0",
      "200:0",
      "300:0",
      "400:0",
      "500:0",
    ]);
  });

  it("merges full history in chronological order when HTTP history finishes after a late WS delta", () => {
    const lateWsDelta: TerminalTranscriptMessage[] = [
      { id: "400:0", role: "tool", text: "Bash: pnpm test", tool_name: "Bash" },
      { id: "500:0", role: "agent", text: "Done." },
    ];
    const fullHistory: TerminalTranscriptMessage[] = [
      { id: "100:0", role: "user", text: "Start task" },
      { id: "200:0", role: "agent", text: "Working on it" },
      { id: "400:0", role: "tool", text: "Bash: pnpm test", tool_name: "Bash" },
      { id: "500:0", role: "agent", text: "Done." },
    ];
    const merged = mergeTranscriptMessages(lateWsDelta, fullHistory);
    expect(merged.map((m) => m.id)).toEqual(["100:0", "200:0", "400:0", "500:0"]);
  });
});
