import { describe, expect, it } from "vitest";
import {
  OPTIMISTIC_CLOCK_SKEW_MS,
  applyTranscriptTail,
  buildTerminalTranscriptPath,
  lastTranscriptCursor,
  liveMessagesBase,
  matchesOptimisticUserPrompt,
  mergeTranscriptMessages,
  shouldPruneOptimisticMessage,
  typedPromptShape,
  withoutMissedCopies,
  type TerminalTranscriptMessage,
} from "./terminalTranscriptApi";
import { mergeTranscriptDelta } from "./usePrecisionTranscripts";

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

describe("a conversation never shows with a piece missing", () => {
  const msg = (n: number, role: TerminalTranscriptMessage["role"] = "agent"): TerminalTranscriptMessage => ({
    id: `${n * 100}:0`,
    role,
    text: `m${n}`,
    at_ms: n * 1000,
  });
  const run = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => msg(from + i));
  const names = (list: TerminalTranscriptMessage[]) => list.map((m) => m.text);

  it("drops the copy on this device when the new messages don't reach back to it", () => {
    expect(names(applyTranscriptTail(run(1, 5), run(40, 43)))).toEqual(["m40", "m41", "m42", "m43"]);
    expect(names(applyTranscriptTail(run(1, 5), run(40, 43), { keepOverlapping: true }))).toEqual(names(run(40, 43)));
  });

  it("drops it too when live messages were added after the hole", () => {
    // 1-5 kept from before, 40-43 came in live, and the read starts at 42
    const holed = [...run(1, 5), ...run(40, 43)];
    expect(names(applyTranscriptTail(holed, run(42, 45)))).toEqual(names(run(42, 45)));
    expect(names(applyTranscriptTail(holed, run(42, 45), { readTo: "500:0" }))).toEqual(names(run(42, 45)));
    expect(names(applyTranscriptTail(holed, run(30, 45)))).toEqual(names(run(30, 45)));
  });

  it("keeps older messages that were read up to the new ones", () => {
    expect(names(applyTranscriptTail(run(1, 10), run(8, 12), { readTo: "1000:0" }))).toEqual(names(run(1, 12)));
    // First, short read of an opened conversation: the copy stays until the longer one
    expect(names(applyTranscriptTail(run(1, 10), run(8, 12), { keepOverlapping: true }))).toEqual(names(run(1, 12)));
    expect(names(applyTranscriptTail(run(8, 12), run(3, 12)))).toEqual(names(run(3, 12)));
  });

  it("keeps live messages past the read, but not those of an earlier session's longer file", () => {
    expect(names(applyTranscriptTail(run(9, 14), run(8, 12)))).toEqual(names(run(8, 14)));
    expect(names(applyTranscriptTail([msg(13)], run(8, 12)))).toEqual(names(run(8, 13)));
    const earlier = run(50, 52).map((m) => ({ ...m, at_ms: 10 }));
    expect(names(applyTranscriptTail(earlier, run(8, 12)))).toEqual(names(run(8, 12)));
  });

  it("keeps an unsent message last until the file has it", () => {
    const unsent: TerminalTranscriptMessage = { id: "optimistic-1", role: "user", text: "next step please", at_ms: 1 };
    expect(names(applyTranscriptTail([...run(1, 3), unsent], run(1, 4)))).toEqual(["m1", "m2", "m3", "m4", "next step please"]);
    const sent = { ...msg(5, "user"), text: "next step please" };
    expect(applyTranscriptTail([...run(1, 3), unsent], [...run(1, 4), sent]).map((m) => m.id)).not.toContain("optimistic-1");
  });

  it("returns the same list when nothing changed", () => {
    const list = run(1, 5);
    expect(applyTranscriptTail(list, run(3, 5), { readTo: "500:0" })).toBe(list);
  });

  it("fills a hole left by live messages when reading on from the last read", () => {
    const after = "500:0";
    const holed = [...run(1, 5), ...run(40, 41)];
    const read = [msg(5), ...run(6, 41)];
    expect(names(mergeTranscriptMessages(holed, read, 1200))).toEqual(names(run(1, 41)));
    expect(lastTranscriptCursor([...run(1, 5), { id: "optimistic-1", role: "user", text: "x" }])).toBe(after);
  });

  it("keeps loaded older messages through a reset of the same file only", () => {
    const list = run(1, 20);
    expect(names(applyTranscriptTail(list, run(15, 30), { readTo: "1800:0", reset: true }))).toEqual(names(run(1, 30)));
    // Recalled messages are gone from the file, so they go from the screen
    expect(names(applyTranscriptTail(list, run(10, 12), { readTo: "2000:0", reset: true }))).toEqual(names(run(1, 12)));
    const other = run(15, 30).map((m) => ({ ...m, text: `other ${m.text}` }));
    expect(applyTranscriptTail(list, other, { readTo: "1800:0", reset: true })).toEqual(other);
    expect(applyTranscriptTail(list, [], { reset: true })).toEqual([]);
  });

  it("adds live messages to the copy only when they carry on from it", () => {
    const kept = run(1, 5);
    expect(liveMessagesBase(kept, run(5, 6))).toBe(kept);
    expect(liveMessagesBase(kept, [msg(40)])).toEqual([]);
    expect(liveMessagesBase([], [msg(40)])).toEqual([]);
  });

  it("matches optimistic user prompts even when PTY/IME strips spaces", () => {
    const optimistic =
      "感觉有问题 Mark Averin 这个是因为退多收的运费 你乱搞的 客诉也要分情况 要深入看会话";
    const confirmed =
      "感觉有问题MarkAverin这个是因为退多收的运费你乱搞的客诉也要分情况要深入看会话";
    expect(matchesOptimisticUserPrompt(confirmed, optimistic)).toBe(true);

    const existing: TerminalTranscriptMessage[] = [
      { id: "100:0", role: "agent", text: "ok", at_ms: 1_000_000 },
      { id: "optimistic-send-1", role: "user", text: optimistic, at_ms: 1_001_000 },
    ];
    const merged = mergeTranscriptMessages(existing, [
      { id: "200:0", role: "user", text: confirmed, at_ms: 1_002_000 },
    ]);
    expect(merged.map((m) => m.id)).toEqual(["100:0", "200:0"]);
  });

  it("prunes stale optimistic bubbles once newer confirmed turns or activity arrive", () => {
    const t2242 = 1_798_123_320_000;
    const t0036 = t2242 + 114 * 60_000;
    const t0037 = t2242 + 115 * 60_000;
    const staleOpt: TerminalTranscriptMessage = {
      id: "optimistic-send-stale",
      role: "user",
      text: "never echoed verbatim",
      at_ms: t2242,
    };
    const tail: TerminalTranscriptMessage[] = [
      { id: "1417885:0", role: "agent", text: "reply at 00:36", at_ms: t0036 },
      { id: "1420833:0", role: "user", text: "你思考怎么做", at_ms: t0037 },
    ];
    expect(
      applyTranscriptTail([staleOpt], tail).map((m) => m.id),
    ).toEqual(["1417885:0", "1420833:0"]);
    expect(
      mergeTranscriptMessages([staleOpt], tail).map((m) => m.id),
    ).toEqual(["1417885:0", "1420833:0"]);
  });

  it("preserves in-flight live-* streaming placeholders before disk flushes, keeps canonical user ordered before streaming reply, and replaces all live-* on canonical finish", () => {
    const t0 = 1_700_000_000_000;
    const streaming: TerminalTranscriptMessage[] = [
      { id: "100:0", role: "user", text: "hi", at_ms: t0 - 60_000 },
      { id: "200:0", role: "agent", text: "hello", at_ms: t0 - 55_000 },
      { id: "live-seq-5", role: "user", text: "hi", at_ms: t0 },
      { id: "live-agent-turn-6", role: "agent", text: "Streaming reply...", at_ms: t0 + 200 },
    ];

    // 1. Stale poll returning only already-known history must NOT drop in-flight live-* bubbles
    const staleTail = applyTranscriptTail(
      streaming,
      [
        { id: "100:0", role: "user", text: "hi", at_ms: t0 - 60_000 },
        { id: "200:0", role: "agent", text: "hello", at_ms: t0 - 55_000 },
      ],
      { readTo: "200:0" },
    );
    expect(staleTail.map((m) => m.id)).toEqual([
      "100:0",
      "200:0",
      "live-seq-5",
      "live-agent-turn-6",
    ]);

    // 2. Partial flush (canonical user landed, assistant still streaming): replaces live-seq-5
    //    and keeps canonical user ordered BEFORE live-agent-turn-6
    const partial = mergeTranscriptMessages(streaming, [
      { id: "200:0", role: "agent", text: "hello", at_ms: t0 - 55_000 },
      { id: "300:0", role: "user", text: "hi", at_ms: t0 + 10 },
    ]);
    expect(partial.map((m) => m.id)).toEqual([
      "100:0",
      "200:0",
      "300:0",
      "live-agent-turn-6",
    ]);

    // 3. Full flush (canonical assistant landed): cleanly replaces live-agent-turn-6 with ZERO duplicates
    const done = mergeTranscriptMessages(partial, [
      { id: "300:0", role: "user", text: "hi", at_ms: t0 + 10 },
      { id: "400:0", role: "agent", text: "Streaming reply complete.", at_ms: t0 + 500 },
    ]);
    expect(done.map((m) => m.id)).toEqual(["100:0", "200:0", "300:0", "400:0"]);

    // 4. Hub `seq-*` fallback canonical messages also replace `live-*` cleanly
    const seqFallback = mergeTranscriptMessages(
      [
        { id: "live-seq-1", role: "user", text: "ping", at_ms: t0 },
        { id: "live-agent-turn-2", role: "agent", text: "pong", at_ms: t0 + 100 },
      ],
      [
        { id: "seq-1", role: "user", text: "ping" },
        { id: "seq-2", role: "agent", text: "pong" },
      ],
    );
    expect(seqFallback.map((m) => m.id)).toEqual(["seq-1", "seq-2"]);
  });
});

describe("the Hub's event log standing in for the agent's file", () => {
  const t0 = 1_800_000_000_000;
  const prompt = "Please review these requests [Attached image: /tmp/requests.jpg]";
  const fromLog: TerminalTranscriptMessage = { id: "seq-1", role: "user", text: prompt, at_ms: t0 };
  const fromFile: TerminalTranscriptMessage = { id: "3284:0", role: "user", text: prompt, at_ms: t0 + 1_000 };
  const ids = (messages: readonly TerminalTranscriptMessage[]) => messages.map((m) => m.id);

  it("shows the first message once when the file appears", () => {
    expect(ids(mergeTranscriptMessages([fromLog], [fromFile]))).toEqual(["3284:0"]);
    expect(ids(mergeTranscriptDelta([fromLog], [fromFile]))).toEqual(["3284:0"]);
    expect(ids(applyTranscriptTail([fromLog], [fromFile]))).toEqual(["3284:0"]);
  });

  it("shows it once when the Hub's clock is ahead of the machine's", () => {
    const ahead = { ...fromLog, at_ms: t0 + 5_000 };
    expect(ids(mergeTranscriptMessages([ahead], [fromFile]))).toEqual(["3284:0"]);
  });

  it("repairs a copy kept on the device with both", () => {
    expect(ids(applyTranscriptTail([fromLog, fromFile], [fromFile]))).toEqual(["3284:0"]);
    expect(ids(mergeTranscriptMessages([fromLog, fromFile], [fromFile]))).toEqual(["3284:0"]);
  });

  it("doesn't add the log to a conversation read from the file", () => {
    const read: TerminalTranscriptMessage[] = [
      fromFile,
      { id: "9000:0", role: "agent", text: "Done.", at_ms: t0 + 9_000 },
      { id: "live-tool-1", role: "tool", text: "Read", at_ms: t0 + 9_500 },
    ];
    const log: TerminalTranscriptMessage[] = [
      fromLog,
      { id: "seq-8", role: "agent", text: "Done.", at_ms: t0 + 8_900 },
    ];
    expect(mergeTranscriptMessages(read, log)).toBe(read);
  });

  it("keeps a message the file doesn't have yet, until it does", () => {
    const second: TerminalTranscriptMessage = { id: "seq-9", role: "user", text: "And this one", at_ms: t0 + 20_000 };
    const waiting = mergeTranscriptMessages([fromLog, second], [fromFile]);
    expect(ids(waiting)).toEqual(["3284:0", "seq-9"]);
    expect(
      ids(mergeTranscriptMessages(waiting, [{ ...second, id: "12000:0", at_ms: t0 + 21_000 }])),
    ).toEqual(["3284:0", "12000:0"]);
  });
});

describe("shouldPruneOptimisticMessage timestamp skew guard", () => {
  const now = 1_800_000_000_000;

  it("does NOT prune a new optimistic send against an hours-old transcript entry with identical text", () => {
    const oldConfirmed: TerminalTranscriptMessage = {
      id: "100:0",
      role: "user",
      text: "continue",
      at_ms: now - 2 * 3_600_000,
    };
    const justOutsideSkew: TerminalTranscriptMessage = {
      id: "200:0",
      role: "user",
      text: "continue",
      at_ms: now - OPTIMISTIC_CLOCK_SKEW_MS - 1,
    };
    const newOptimistic: TerminalTranscriptMessage = {
      id: `optimistic-send-${now}`,
      role: "user",
      text: "continue",
      at_ms: now,
    };

    expect(shouldPruneOptimisticMessage(newOptimistic, [oldConfirmed])).toBe(false);
    expect(shouldPruneOptimisticMessage(newOptimistic, [justOutsideSkew])).toBe(false);

    const merged = mergeTranscriptMessages(
      [oldConfirmed, { id: "150:0", role: "agent", text: "Done earlier", at_ms: now - 3_600_000 }, newOptimistic],
      [oldConfirmed, { id: "150:0", role: "agent", text: "Done earlier", at_ms: now - 3_600_000 }],
    );
    expect(merged.map((m) => m.id)).toContain(newOptimistic.id);
  });

  it("prunes an optimistic send when a matching confirmed user message is within OPTIMISTIC_CLOCK_SKEW_MS or newer", () => {
    const newOptimistic: TerminalTranscriptMessage = {
      id: `optimistic-send-${now}`,
      role: "user",
      text: "continue",
      at_ms: now,
    };
    const withinSkew: TerminalTranscriptMessage = {
      id: "300:0",
      role: "user",
      text: "continue",
      at_ms: now - OPTIMISTIC_CLOCK_SKEW_MS,
    };
    const slightlyNewer: TerminalTranscriptMessage = {
      id: "310:0",
      role: "user",
      text: "continue",
      at_ms: now + 500,
    };

    expect(shouldPruneOptimisticMessage(newOptimistic, [withinSkew])).toBe(true);
    expect(shouldPruneOptimisticMessage(newOptimistic, [slightlyNewer])).toBe(true);
  });

  it("keeps a trailing hub-error notice when no newer turn exists, and prunes it once a newer message arrives", () => {
    const errAt = now - 3_600_000;
    const prevUser: TerminalTranscriptMessage = {
      id: "100:0",
      role: "user",
      text: "切",
      at_ms: errAt - 5_000,
    };
    const hubErr: TerminalTranscriptMessage = {
      id: "hub-error-558",
      role: "agent",
      text: "⚠️ 本轮生成被中断（服务重启或连接断开），未完整输出回复，请点击继续或重试。",
      at_ms: errAt,
    };

    // Still the latest event -> preserved at the tail
    const stillInterrupted = mergeTranscriptMessages([prevUser], [hubErr]);
    expect(stillInterrupted.map((m) => m.id)).toEqual(["100:0", "hub-error-558"]);

    // Newer user message arrives later -> stale hub-error is pruned instead of pinned after it
    const nextUser: TerminalTranscriptMessage = {
      id: "200:0",
      role: "user",
      text: "这是什么情况",
      at_ms: now,
    };
    const afterNextTurn = mergeTranscriptMessages(stillInterrupted, [nextUser]);
    expect(afterNextTurn.map((m) => m.id)).toEqual(["100:0", "200:0"]);

    // Even if a stale hub-error arrives alongside newer messages on initial load, prune it
    const freshLoadWithStaleErr = mergeTranscriptMessages([], [prevUser, nextUser, hubErr]);
    expect(freshLoadWithStaleErr.map((m) => m.id)).toEqual(["100:0", "200:0"]);
  });
});

describe("withoutMissedCopies: events the Hub sends again after a lost connection", () => {
  const LOST = 1_000_000;
  const BACK = LOST + 240_000;
  const read: TerminalTranscriptMessage[] = [
    { id: "10:0", role: "user", text: "Is this right?", at_ms: LOST - 1_000 },
    { id: "20:0", role: "agent", text: "Right. I'll check first.", at_ms: LOST + 30_000 },
    { id: "30:0", role: "tool", text: "grep", tool_name: "Bash", at_ms: LOST + 31_000 },
    { id: "40:0", role: "agent", text: "Checked:\n\n1. One\n2. Two", at_ms: LOST + 70_000 },
  ];
  const again = (
    id: string,
    role: TerminalTranscriptMessage["role"],
    text: string,
  ): TerminalTranscriptMessage => ({ id, role, text, at_ms: BACK, missed_since_ms: LOST });

  it("leaves out a turn the transcript already has", () => {
    const stored = [
      ...read,
      again("live-agent-turn-2", "agent", "Right. I'll check first."),
      again("live-tool-a", "tool", "grep"),
      again("live-agent-turn-4", "agent", "Checked:\n\n1. One\n2. Two"),
    ];
    // Reading the transcript once more brings nothing new, so the copies would stay
    expect(mergeTranscriptMessages(stored, read)).toHaveLength(7);
    expect(withoutMissedCopies(stored)).toEqual(read);
  });

  it("leaves out an answer while it comes in again, and what is left of one", () => {
    expect(withoutMissedCopies([...read, again("live-agent-turn-4", "agent", "Checked:\n")])).toEqual(read);
    expect(withoutMissedCopies([...read, again("live-agent-turn-5", "agent", "One\n2. Tw")])).toEqual(read);
  });

  it("keeps what the transcript doesn't have yet", () => {
    const next = again("live-agent-turn-6", "agent", "One more thing");
    expect(withoutMissedCopies([...read, next])).toEqual([...read, next]);
    const nothingRead = [again("live-agent-turn-2", "agent", "Right.")];
    expect(withoutMissedCopies(nothingRead)).toBe(nothingRead);
  });

  it("keeps words that were also said before the connection was lost", () => {
    const before: TerminalTranscriptMessage[] = [
      { id: "1:0", role: "user", text: "Go on", at_ms: LOST - 90_000 },
      { id: "2:0", role: "agent", text: "Done.", at_ms: LOST - 60_000 },
    ];
    const stored = [
      ...before,
      again("live-seq-7", "user", "Go on"),
      again("live-agent-turn-8", "agent", "Done."),
    ];
    expect(withoutMissedCopies(stored)).toEqual(stored);
  });

  it("leaves messages that came in on time alone", () => {
    const stored: TerminalTranscriptMessage[] = [
      ...read,
      { id: "live-agent-turn-9", role: "agent", text: "Checked:", at_ms: BACK },
    ];
    expect(withoutMissedCopies(stored)).toBe(stored);
  });
});
