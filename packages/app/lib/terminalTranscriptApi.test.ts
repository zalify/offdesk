import { describe, expect, it } from "vitest";
import {
  buildTerminalTranscriptPath,
  mergeTranscriptMessages,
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
});
