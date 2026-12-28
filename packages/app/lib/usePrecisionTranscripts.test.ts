import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { ApiError } from "@/lib/api";
import {
  FAST_INITIAL_TRANSCRIPT_LIMIT,
  FULL_TRANSCRIPT_LIMIT,
  STALE_SWARM_MEMBER_MS,
  appendOptimisticUserMessage,
  applyAgentSessionRewound,
  applyStructuredSessionEvent,
  classifySteerError,
  computeBotEventsTailFromSeq,
  computeThreadAgentActivity,
  computeWsReconnectReset,
  extractPendingStructuredQuestionsFromEvents,
  extractPendingStructuredQuestionsFromTranscript,
  fetchTailBotSessionEvents,
  formatRecallErrorMessage,
  formatSendErrorMessage,
  hasConfirmedRecentUserPrompt,
  isStructuredSessionThread,
  mergeTranscriptDelta,
  readCachedTranscriptTails,
  reconcileStructuredStatusFromSessionView,
  reducePendingStructuredQuestions,
  reducePendingStructuredQuestionsForStatus,
  removeOptimisticUserMessage,
  resolveEffectiveStructuredStatus,
  resolveInitialTranscriptLimit,
  resolveThreadSleepState,
  runVouchesForSentMessage,
  shouldAutoDrainPromptQueue,
  sweepOrphanedLiveTools,
  writeCachedTranscriptTail,
} from "./usePrecisionTranscripts";
import {
  applyTranscriptTail,
  mergeTranscriptMessages,
  type TerminalTranscriptMessage,
} from "./terminalTranscriptApi";

const NOW = 1_700_000_000_000;

function makeThread(id = "term-1"): LocalAgentTaskRecord {
  return {
    id,
    ref: "ODK-1",
    title: "Wowei",
    cwd: "/work/site",
    machineId: "mac-1",
    agentKind: "antigravity",
    status: "in-progress",
    createdAt: NOW - 3_600_000,
    updatedAt: NOW - 300_000,
  };
}

describe("computeThreadAgentActivity", () => {
  it("preserves sendError and canRetrySend when the last transcript message is from the agent", () => {
    const thread = makeThread();
    const activity = computeThreadAgentActivity({
      thread,
      transcriptsByThread: {
        [thread.id]: [
          {
            id: "m-agent-1",
            role: "agent",
            text: "已派 Builder 修复上述 6 项。",
            at_ms: NOW - 10 * 60_000,
          },
        ],
      },
      backgroundTailByThread: {},
      pendingTurnSinceByThread: {},
      sendingByThread: {},
      sendErrorByThread: {
        [thread.id]: "Computer is offline — message not sent. Retry once it reconnects.",
      },
      unconfirmedTextByThread: {
        [thread.id]: "wowei 现在是什么情况了",
      },
      stoppingByThread: {},
      interruptedAtByThread: {},
      answeredQuestions: {},
      hubSnapshot: null,
      isZh: false,
      nowMs: NOW,
    });

    expect(activity.busy).toBe(false);
    expect(activity.sendError).toBe(
      "Computer is offline — message not sent. Retry once it reconnects.",
    );
    expect(activity.canRetrySend).toBe(true);
  });

  it("uses fast <=16KiB first-paint transcript limit before deep history backfill and caches recent tails safely", () => {
    expect(resolveInitialTranscriptLimit(false)).toBe(FAST_INITIAL_TRANSCRIPT_LIMIT);
    expect(resolveInitialTranscriptLimit(true)).toBe(FULL_TRANSCRIPT_LIMIT);

    const backing = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => backing.get(k) ?? null,
      setItem: (k: string, v: string) => {
        backing.set(k, v);
      },
    };
    writeCachedTranscriptTail(
      "term-1",
      [
        { id: "10:0", role: "user", text: "hi", at_ms: 1000 },
        { id: "optimistic-1", role: "user", text: "unconfirmed", at_ms: 1001 },
        { id: "20:0", role: "agent", text: "hello!", at_ms: 1002 },
      ],
      fakeStorage,
    );
    const cached = readCachedTranscriptTails(fakeStorage);
    expect(cached["term-1"]).toEqual([
      { id: "10:0", role: "user", text: "hi", at_ms: 1000 },
      { id: "20:0", role: "agent", text: "hello!", at_ms: 1002 },
    ]);
  });

  it("immediately exits busy and surfaces Retry when the 15s unconfirmed-send watchdog fires", () => {
    const thread = makeThread();
    const activity = computeThreadAgentActivity({
      thread,
      transcriptsByThread: {
        [thread.id]: [
          {
            id: "m-agent-1",
            role: "agent",
            text: "Previous reply",
            at_ms: NOW - 600_000,
          },
          {
            id: "optimistic-send-1",
            role: "user",
            text: "wowei 现在是什么情况了",
            at_ms: NOW - 15_500,
          },
        ],
      },
      backgroundTailByThread: {},
      // Watchdog cleared pendingTurnSinceByThread at 15s and populated error + unconfirmed text:
      pendingTurnSinceByThread: {},
      sendingByThread: {},
      sendErrorByThread: {
        [thread.id]: "Message may not have reached the terminal.",
      },
      unconfirmedTextByThread: {
        [thread.id]: "wowei 现在是什么情况了",
      },
      stoppingByThread: {},
      interruptedAtByThread: {},
      answeredQuestions: {},
      hubSnapshot: null,
      isZh: false,
      nowMs: NOW,
    });

    expect(activity.busy).toBe(false);
    expect(activity.sendError).toBe("Message may not have reached the terminal.");
    expect(activity.canRetrySend).toBe(true);
  });

  it("preserves sendError during recent tool and user turns", () => {
    const thread = makeThread();
    const withTool = computeThreadAgentActivity({
      thread,
      transcriptsByThread: {
        [thread.id]: [
          {
            id: "m-tool-1",
            role: "tool",
            tool_name: "run_command",
            text: "cargo test",
            at_ms: NOW - 5_000,
          },
        ],
      },
      backgroundTailByThread: {},
      pendingTurnSinceByThread: {},
      sendingByThread: {},
      sendErrorByThread: { [thread.id]: "Send failed" },
      unconfirmedTextByThread: { [thread.id]: "retry me" },
      stoppingByThread: {},
      interruptedAtByThread: {},
      answeredQuestions: {},
      hubSnapshot: null,
      isZh: false,
      nowMs: NOW,
    });
    expect(withTool.sendError).toBe("Send failed");
    expect(withTool.canRetrySend).toBe(true);
  });

  it("reports waking state while a hibernated Bot is booting up", () => {
    const thread = makeThread();
    const activity = computeThreadAgentActivity({
      thread,
      transcriptsByThread: {
        [thread.id]: [
          {
            id: "m-agent-1",
            role: "agent",
            text: "Earlier reply",
            at_ms: NOW - 3_600_000,
          },
        ],
      },
      backgroundTailByThread: {},
      pendingTurnSinceByThread: {},
      sendingByThread: {},
      sendErrorByThread: {},
      unconfirmedTextByThread: {},
      stoppingByThread: {},
      interruptedAtByThread: {},
      answeredQuestions: {},
      hubSnapshot: null,
      botSleepState: "waking",
      isZh: false,
      nowMs: NOW,
    });

    expect(activity.busy).toBe(true);
    expect(activity.waking).toBe(true);
    expect(activity.detail).toBe("Waking agent…");
  });
});

describe("classifySteerError", () => {
  it("classifies 409 Take control conflicts as control_conflict (never busy)", () => {
    expect(
      classifySteerError(new ApiError(409, "Take control of the machine first")),
    ).toBe("control_conflict");
    expect(classifySteerError(new Error("409: Take control of the machine first"))).toBe(
      "control_conflict",
    );
    expect(classifySteerError(new ApiError(409, "Conflict"))).toBe("control_conflict");
  });

  it("classifies 429 or explicit busy errors as busy and 404/503 as fatal", () => {
    expect(classifySteerError(new ApiError(429, "Too many requests"))).toBe("busy");
    expect(classifySteerError(new ApiError(409, "Terminal is busy"))).toBe("busy");
    expect(classifySteerError(new ApiError(404, "Terminal or queue item not found"))).toBe(
      "fatal",
    );
    expect(classifySteerError(new ApiError(503, "The machine is offline"))).toBe("fatal");
    expect(classifySteerError(new TypeError("Failed to fetch"))).toBe("fatal");
  });
});

describe("runVouchesForSentMessage", () => {
  const run = (over: object = {}) => ({
    id: "run-1",
    terminal_id: "term-1",
    status: "working" as const,
    updated_at_ms: 1_000,
    ...over,
  });
  const vouches = (runsAtSend: object[], runsNow: object[], busyAtSend = false) =>
    runVouchesForSentMessage({
      terminalId: "term-1",
      busyAtSend,
      runsAtSend: runsAtSend.map((r) => run(r)),
      runsNow: runsNow.map((r) => run(r)),
    });

  it("doesn't trust a run that said working before the message and hasn't moved", () => {
    expect(vouches([{}], [{}])).toBe(false);
  });

  it("trusts a run that started or moved since", () => {
    expect(vouches([{}], [{ updated_at_ms: 2_000 }])).toBe(true);
    expect(vouches([{ status: "idle" }], [{}])).toBe(true);
    expect(vouches([], [{}])).toBe(true);
  });

  it("trusts the turn in progress when the message was sent into it", () => {
    expect(vouches([{}], [{}], true)).toBe(true);
  });

  it("ignores idle runs and other terminals", () => {
    expect(vouches([], [{ status: "idle" }], true)).toBe(false);
    expect(vouches([], [{ terminal_id: "term-2" }], true)).toBe(false);
  });
});

describe("shouldAutoDrainPromptQueue", () => {
  it("blocks client auto-drain when paused or when the Bot is hibernated/waking/hibernating/wake_failed", () => {
    expect(
      shouldAutoDrainPromptQueue({
        hasActiveThread: true,
        busy: false,
        queuedCount: 1,
        paused: false,
        botSleepState: "active",
      }),
    ).toBe(true);
    expect(
      shouldAutoDrainPromptQueue({
        hasActiveThread: true,
        busy: false,
        queuedCount: 1,
        paused: true,
        botSleepState: "active",
      }),
    ).toBe(false);
    for (const sleepState of [
      "hibernated",
      "hibernating",
      "waking",
      "wake_failed",
    ] as const) {
      expect(
        shouldAutoDrainPromptQueue({
          hasActiveThread: true,
          busy: false,
          queuedCount: 1,
          paused: false,
          botSleepState: sleepState,
        }),
      ).toBe(false);
    }
    // Hub owns flushing prompts queued via wake-on-send (`TerminalPromptReady`);
    // client auto-drain must never cancel them even if `botSleepState` looks active.
    expect(
      shouldAutoDrainPromptQueue({
        hasActiveThread: true,
        busy: false,
        queuedCount: 1,
        paused: false,
        botSleepState: "active",
        headIsWakeQueued: true,
      }),
    ).toBe(false);
    // Hub owns draining queues for structured `agent_sessions` authoritatively;
    // client auto-drain must NEVER pop/re-steer structured session queues.
    expect(
      shouldAutoDrainPromptQueue({
        hasActiveThread: true,
        busy: false,
        queuedCount: 2,
        paused: false,
        botSleepState: "active",
        isStructuredSession: true,
      }),
    ).toBe(false);
  });
});

describe("resolveThreadSleepState", () => {
  it("prefers sub-session live sleep_state over cleared hibernated_at while waking", () => {
    const bots = [
      {
        terminal_id: "t-primary",
        archived_at: null,
        sleep_state: "active" as const,
        sessions: [
          {
            terminal_id: "t-sub-waking",
            created_at: NOW - 10_000,
            hibernated_at: null,
            sleep_state: "waking" as const,
          },
          {
            terminal_id: "t-sub-hib",
            created_at: NOW - 20_000,
            hibernated_at: NOW - 5_000,
          },
          {
            terminal_id: "t-sub-active",
            created_at: NOW - 30_000,
            hibernated_at: null,
          },
        ],
      },
    ];
    expect(resolveThreadSleepState(bots, "t-sub-waking")).toBe("waking");
    expect(resolveThreadSleepState(bots, "t-sub-hib")).toBe("hibernated");
    expect(resolveThreadSleepState(bots, "t-sub-active")).toBe("active");
  });
});

describe("hasConfirmedRecentUserPrompt", () => {
  it("ignores local optimistic-send bubbles so auto-drain never self-cancels a queued wake prompt", () => {
    expect(
      hasConfirmedRecentUserPrompt(
        [
          {
            id: "optimistic-send-1700000000000",
            role: "user",
            text: "什么是硫化染 什么是活性染 请工艺师去研究下",
            at_ms: NOW - 200,
          },
        ],
        "什么是硫化染 什么是活性染 请工艺师去研究下",
        NOW,
      ),
    ).toBe(false);
    expect(
      hasConfirmedRecentUserPrompt(
        [
          {
            id: "agy-user-42",
            role: "user",
            text: "什么是硫化染 什么是活性染 请工艺师去研究下",
            at_ms: NOW - 5_000,
          },
        ],
        "什么是硫化染 什么是活性染 请工艺师去研究下",
        NOW,
      ),
    ).toBe(true);
  });
});

describe("formatRecallErrorMessage", () => {
  it("passes the node's own words through and words the Hub's English ones", () => {
    expect(
      formatRecallErrorMessage(
        new ApiError(422, "会话里找不到这条消息，没有撤回"),
        true,
      ),
    ).toBe("会话里找不到这条消息，没有撤回");
    expect(
      formatRecallErrorMessage(
        new ApiError(409, "这台电脑的 Offdesk 版本太旧，更新后才能撤回"),
        true,
      ),
    ).toBe("这台电脑的 Offdesk 版本太旧，更新后才能撤回");
    expect(
      formatRecallErrorMessage(new ApiError(409, "Take control of the machine first"), true),
    ).toContain("控制权");
    expect(
      formatRecallErrorMessage(new ApiError(503, "The machine is offline"), true),
    ).toContain("离线");
    expect(
      formatRecallErrorMessage(new ApiError(404, "Terminal not found"), false),
    ).toContain("closed");
  });
});

describe("formatSendErrorMessage", () => {
  it("formats 404, 503, 409, 413, and network errors cleanly in English and Chinese", () => {
    expect(
      formatSendErrorMessage(new ApiError(404, "Terminal or queue item not found"), false),
    ).toContain("no longer running");
    expect(
      formatSendErrorMessage(new ApiError(404, "Terminal or queue item not found"), true),
    ).toContain("已关闭");
    expect(
      formatSendErrorMessage(new ApiError(503, "The machine is offline"), false),
    ).toContain("offline");
    expect(
      formatSendErrorMessage(new ApiError(409, "Take control of the machine first"), true),
    ).toContain("控制权");
    expect(formatSendErrorMessage(new TypeError("Failed to fetch"), false)).toContain(
      "Network connection interrupted",
    );
  });
});

describe("mergeTranscriptDelta", () => {
  it("ignores ancient out-of-order replay deltas older than the active window when reset is false", () => {
    const live = [
      { id: "25437631:0", role: "user" as const, text: "什么情况了现在", at_ms: NOW - 60_000 },
      { id: "25447464:0", role: "agent" as const, text: "全部上线完毕", at_ms: NOW - 30_000 },
    ];
    // Simulates a watcher replaying historical bytes from Yesterday 14:32 without reset
    const ancientReplay = [
      { id: "21316032:0", role: "agent" as const, text: "Yesterday 14:32 old msg", at_ms: NOW - 10 * 3_600_000 },
    ];
    expect(mergeTranscriptDelta(live, ancientReplay, false)).toBe(live);
  });

  it("sorts within-window out-of-order deltas by offset instead of appending old ids to the end", () => {
    const existing = [
      { id: "1000:0", role: "user" as const, text: "first", at_ms: NOW - 10_000 },
      { id: "3000:0", role: "agent" as const, text: "third", at_ms: NOW - 2_000 },
    ];
    const outOfOrder = [
      { id: "2000:0", role: "tool" as const, text: "second", at_ms: NOW - 5_000 },
    ];
    expect(mergeTranscriptDelta(existing, outOfOrder, false).map((m) => m.id)).toEqual([
      "1000:0",
      "2000:0",
      "3000:0",
    ]);
  });

  it("prunes stale optimistic bubbles when newer confirmed turns arrive via WS delta", () => {
    const existing = [
      { id: "1400000:0", role: "agent" as const, text: "reply", at_ms: NOW - 120_000 },
      { id: "optimistic-send-old", role: "user" as const, text: "感觉有问题 Mark Averin", at_ms: NOW - 2 * 3_600_000 },
    ];
    const incoming = [
      { id: "1420833:0", role: "user" as const, text: "你思考怎么做", at_ms: NOW - 5_000 },
    ];
    expect(mergeTranscriptDelta(existing, incoming, false).map((m) => m.id)).toEqual([
      "1400000:0",
      "1420833:0",
    ]);
  });
});

describe("computeThreadAgentActivity with stale optimistic tail", () => {
  it("does not stay stuck in Sending when a newer confirmed user turn landed before a stale optimistic entry", () => {
    const thread = makeThread();
    const activity = computeThreadAgentActivity({
      thread,
      transcriptsByThread: {
        [thread.id]: [
          { id: "1420833:0", role: "user", text: "你思考怎么做", at_ms: NOW - 2_000 },
          { id: "optimistic-send-old", role: "user", text: "stale", at_ms: NOW - 2 * 3_600_000 },
        ],
      },
      backgroundTailByThread: {},
      pendingTurnSinceByThread: { [thread.id]: NOW - 2_500 },
      sendingByThread: {},
      sendErrorByThread: {},
      unconfirmedTextByThread: {},
      stoppingByThread: {},
      interruptedAtByThread: {},
      answeredQuestions: {},
      hubSnapshot: null,
      isZh: false,
      nowMs: NOW,
    });
    expect(activity.busy).toBe(true);
    expect(activity.sending).toBeFalsy();
  });
});

describe("0ms optimistic send helpers & structured session detection", () => {
  it("detects structured agent_sessions via hubSnapshot.agent_sessions or active Bot structured_session_id", () => {
    expect(
      isStructuredSessionThread({
        threadId: "sess-geo",
        agentSessions: [{ id: "sess-geo" }],
        hubBots: [],
      }),
    ).toBe(true);
    expect(
      isStructuredSessionThread({
        threadId: "sess-bot",
        agentSessions: [],
        hubBots: [
          {
            archived_at: null,
            runtime_mode: "structured",
            structured_session_id: "sess-bot",
          },
        ],
      }),
    ).toBe(true);
    expect(
      isStructuredSessionThread({
        threadId: "sess-archived",
        agentSessions: [],
        hubBots: [
          {
            archived_at: NOW - 1000,
            runtime_mode: "structured",
            structured_session_id: "sess-archived",
          },
        ],
      }),
    ).toBe(false);
    expect(
      isStructuredSessionThread({
        threadId: "term-pty-1",
        agentSessions: [{ id: "sess-other" }],
        hubBots: [
          {
            archived_at: null,
            runtime_mode: "pty",
            structured_session_id: null,
          },
        ],
      }),
    ).toBe(false);
  });

  it("appends optimistic user bubble at 0ms without duplicating and rolls back exact id cleanly on busy/error", () => {
    const base: TerminalTranscriptMessage[] = [
      { id: "10:0", role: "user", text: "Earlier prompt", at_ms: NOW - 60_000 },
      { id: "20:0", role: "agent", text: "Earlier reply", at_ms: NOW - 55_000 },
    ];
    const opt: TerminalTranscriptMessage = {
      id: `optimistic-send-${NOW}`,
      role: "user",
      text: "Check status now",
      at_ms: NOW,
    };

    const first = appendOptimisticUserMessage(base, opt);
    expect(first.appended).toBe(true);
    expect(first.messages.map((m) => m.id)).toEqual([
      "10:0",
      "20:0",
      `optimistic-send-${NOW}`,
    ]);

    // Attempting to append the same prompt again (e.g. post-await) does not duplicate
    const dup = appendOptimisticUserMessage(first.messages, {
      ...opt,
      id: `optimistic-send-${NOW + 10}`,
    });
    expect(dup.appended).toBe(false);
    expect(dup.messages).toBe(first.messages);

    // Rollback on busy-queue fallback or network error removes ONLY that exact optimistic id
    const rolledBack = removeOptimisticUserMessage(first.messages, opt.id);
    expect(rolledBack.map((m) => m.id)).toEqual(["10:0", "20:0"]);
  });

  it("shows instant Thinking state at 0ms when optimistic user bubble landed while send is in flight", () => {
    const thread = makeThread("sess-live");
    const activity = computeThreadAgentActivity({
      thread,
      transcriptsByThread: {
        [thread.id]: [
          { id: "20:0", role: "agent", text: "Previous reply", at_ms: NOW - 30_000 },
          { id: `optimistic-send-${NOW}`, role: "user", text: "New question", at_ms: NOW },
        ],
      },
      backgroundTailByThread: {},
      pendingTurnSinceByThread: { [thread.id]: NOW },
      sendingByThread: { [thread.id]: true },
      sendErrorByThread: {},
      unconfirmedTextByThread: {},
      stoppingByThread: {},
      interruptedAtByThread: {},
      answeredQuestions: {},
      hubSnapshot: null,
      isZh: true,
      nowMs: NOW + 5,
    });
    expect(activity.busy).toBe(true);
    expect(activity.phase).toBe("thinking");
    expect(activity.sending).toBeFalsy();
    expect(activity.startedAtMs).toBe(NOW);
  });
});

describe("applyStructuredSessionEvent real-time WS streaming & canonical replacement", () => {
  it("streams user_message, tool_call/update, agent_message_chunk, and turn_ended cleanly without duplicates", () => {
    const base: TerminalTranscriptMessage[] = [
      { id: "10:0", role: "user", text: "Hi", at_ms: NOW - 60_000 },
      { id: "20:0", role: "agent", text: "Hello!", at_ms: NOW - 55_000 },
      {
        id: `optimistic-send-${NOW}`,
        role: "user",
        text: "Summarize Wave 3",
        at_ms: NOW,
      },
    ];

    // 1. user_message confirms/replaces the optimistic bubble with live-seq-10
    const r1 = applyStructuredSessionEvent({
      existing: base,
      seq: 10,
      event: { type: "user_message", text: "Summarize Wave 3" },
      nowMs: NOW + 20,
    });
    expect(r1.changed).toBe(true);
    expect(r1.confirmedOptimistic).toBe(true);
    expect(r1.impliedStatus).toBe("working");
    expect(r1.messages.map((m) => m.id)).toEqual(["10:0", "20:0", "live-seq-10"]);

    // 2. tool_call appends a live tool step
    const r2 = applyStructuredSessionEvent({
      existing: r1.messages,
      seq: 11,
      event: {
        type: "tool_call",
        tool_call_id: "tc-1",
        title: "Read packages/app/lib/botEvents.ts",
        kind: "read",
        status: "in_progress",
      },
      nowMs: NOW + 100,
    });
    expect(r2.changed).toBe(true);
    expect(r2.messages[r2.messages.length - 1]).toMatchObject({
      id: "live-tool-tc-1",
      role: "tool",
      tool_name: "read",
      text: "Read packages/app/lib/botEvents.ts",
    });

    // 3. tool_call_update updates existing tool step in-place without duplicating
    const r3 = applyStructuredSessionEvent({
      existing: r2.messages,
      seq: 12,
      event: {
        type: "tool_call_update",
        tool_call_id: "tc-1",
        status: "completed",
        content: "61 lines",
      },
      nowMs: NOW + 180,
    });
    expect(r3.messages.filter((m) => m.id === "live-tool-tc-1")).toHaveLength(1);

    // 4. agent_message_chunk creates trailing live-agent-turn-* and appends chunks live
    const r4 = applyStructuredSessionEvent({
      existing: r3.messages,
      seq: 13,
      event: { type: "agent_message_chunk", text: "Wave 3 delivers " },
      nowMs: NOW + 250,
    });
    const r5 = applyStructuredSessionEvent({
      existing: r4.messages,
      seq: 14,
      event: { type: "agent_message_chunk", text: "0ms live streaming." },
      nowMs: NOW + 300,
    });
    expect(r5.changed).toBe(true);
    expect(r5.messages.map((m) => m.id)).toEqual([
      "10:0",
      "20:0",
      "live-seq-10",
      "live-tool-tc-1",
      "live-agent-turn-13",
    ]);
    expect(r5.messages[4].text).toBe("Wave 3 delivers 0ms live streaming.");

    // 5. turn_ended flags immediate canonical poll & idle impliedStatus
    const r6 = applyStructuredSessionEvent({
      existing: r5.messages,
      seq: 15,
      event: { type: "turn_ended", stop_reason: "end_turn" },
      nowMs: NOW + 400,
    });
    expect(r6.shouldPollCanonical).toBe(true);
    expect(r6.impliedStatus).toBe("idle");

    // 6. Canonical on-disk transcript replaces all temporary `live-*` messages cleanly
    const canonicalIncoming: TerminalTranscriptMessage[] = [
      { id: "20:0", role: "agent", text: "Hello!", at_ms: NOW - 55_000 },
      { id: "30:0", role: "user", text: "Summarize Wave 3", at_ms: NOW + 15 },
      {
        id: "35:0",
        role: "tool",
        tool_name: "read",
        text: "Read packages/app/lib/botEvents.ts",
        at_ms: NOW + 110,
      },
      {
        id: "40:0",
        role: "agent",
        text: "Wave 3 delivers 0ms live streaming.",
        at_ms: NOW + 390,
      },
    ];
    const mergedIncremental = mergeTranscriptMessages(r5.messages, canonicalIncoming);
    expect(mergedIncremental.map((m) => m.id)).toEqual([
      "10:0",
      "20:0",
      "30:0",
      "35:0",
      "40:0",
    ]);

    const mergedTail = applyTranscriptTail(
      r5.messages,
      [
        { id: "10:0", role: "user", text: "Hi", at_ms: NOW - 60_000 },
        ...canonicalIncoming,
      ],
      { readTo: "20:0" },
    );
    expect(mergedTail.map((m) => m.id)).toEqual([
      "10:0",
      "20:0",
      "30:0",
      "35:0",
      "40:0",
    ]);
  });

  it("updates activity state immediately on structured agent_session_updated status transitions", () => {
    const thread = makeThread("sess-structured-1");
    const streamingMsgs: TerminalTranscriptMessage[] = [
      { id: "live-seq-1", role: "user", text: "Hello", at_ms: NOW - 500 },
      { id: "live-agent-turn-2", role: "agent", text: "Streaming...", at_ms: NOW - 200 },
    ];

    // While session status is "working", Thinking stays ON even as live assistant chunks stream
    const workingActivity = computeThreadAgentActivity({
      thread,
      transcriptsByThread: { [thread.id]: streamingMsgs },
      backgroundTailByThread: {},
      pendingTurnSinceByThread: {},
      sendingByThread: {},
      sendErrorByThread: {},
      unconfirmedTextByThread: {},
      stoppingByThread: {},
      interruptedAtByThread: {},
      answeredQuestions: {},
      hubSnapshot: null,
      structuredStatusByThread: {
        [thread.id]: { status: "working", updatedAtMs: NOW - 500 },
      },
      isZh: true,
      nowMs: NOW,
    });
    expect(workingActivity.busy).toBe(true);
    expect(workingActivity.phase).toBe("thinking");

    // The instant status switches to "idle", Thinking turns OFF at 0ms
    const idleActivity = computeThreadAgentActivity({
      thread,
      transcriptsByThread: { [thread.id]: streamingMsgs },
      backgroundTailByThread: {},
      pendingTurnSinceByThread: {},
      sendingByThread: {},
      sendErrorByThread: {},
      unconfirmedTextByThread: {},
      stoppingByThread: {},
      interruptedAtByThread: {},
      answeredQuestions: {},
      hubSnapshot: null,
      structuredStatusByThread: {
        [thread.id]: { status: "idle", updatedAtMs: NOW },
      },
      isZh: true,
      nowMs: NOW,
    });
    expect(idleActivity.busy).toBe(false);
    expect(idleActivity.phase).toBe("idle");

    // When status is "asked", Thinking turns OFF so user can respond
    const askedActivity = computeThreadAgentActivity({
      thread,
      transcriptsByThread: { [thread.id]: streamingMsgs },
      backgroundTailByThread: {},
      pendingTurnSinceByThread: {},
      sendingByThread: {},
      sendErrorByThread: {},
      unconfirmedTextByThread: {},
      stoppingByThread: {},
      interruptedAtByThread: {},
      answeredQuestions: {},
      hubSnapshot: null,
      structuredStatusByThread: {
        [thread.id]: { status: "asked", updatedAtMs: NOW },
      },
      isZh: true,
      nowMs: NOW,
    });
    expect(askedActivity.busy).toBe(false);
    expect(askedActivity.phase).toBe("idle");
  });

  it("never persists temporary live-* streaming placeholders to cached transcript tails", () => {
    const backing = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => backing.get(k) ?? null,
      setItem: (k: string, v: string) => {
        backing.set(k, v);
      },
    };
    writeCachedTranscriptTail(
      "sess-1",
      [
        { id: "10:0", role: "user", text: "saved", at_ms: 1000 },
        { id: "live-seq-2", role: "user", text: "streaming user", at_ms: 1001 },
        { id: "live-agent-turn-3", role: "agent", text: "streaming reply", at_ms: 1002 },
      ],
      fakeStorage,
    );
    expect(readCachedTranscriptTails(fakeStorage)["sess-1"]).toEqual([
      { id: "10:0", role: "user", text: "saved", at_ms: 1000 },
    ]);
  });
});

describe("Wave 3 state-machine resilience", () => {
  it("clears structuredStatusByThread and lastBotEventSeqByThread on WS reconnect and triggers Hub resync", () => {
    // No-op when wsOpenGen did not change
    expect(
      computeWsReconnectReset({
        prevWsOpenGen: 1,
        nextWsOpenGen: 1,
        visibleThreadIds: ["sess-1"],
      }),
    ).toBeNull();

    // Initial WS open (0 -> 1): clears maps without triggering redundant reconnect resync
    expect(
      computeWsReconnectReset({
        prevWsOpenGen: 0,
        nextWsOpenGen: 1,
        visibleThreadIds: ["sess-1"],
      }),
    ).toEqual({
      structuredStatusByThread: {},
      lastBotEventSeqByThread: {},
      reconcilingThreadIds: [],
      shouldResyncHub: false,
    });

    // True WS reconnect (1 -> 2): clears maps, marks visible threads reconciling, and triggers Hub resync
    expect(
      computeWsReconnectReset({
        prevWsOpenGen: 1,
        nextWsOpenGen: 2,
        visibleThreadIds: ["sess-1", "sess-2"],
      }),
    ).toEqual({
      structuredStatusByThread: {},
      lastBotEventSeqByThread: {},
      reconcilingThreadIds: ["sess-1", "sess-2"],
      shouldResyncHub: true,
    });
  });

  it("fences structuredStatusByThread against hubSnapshotFetchedAtMs and sessionView requestStartedAtMs", () => {
    const thread = makeThread("sess-fence");
    const idleSnap = {
      snapshot_seq: 10,
      machines: [],
      terminals: [],
      machine_stats: [],
      control_leases: [],
      agent_runs: [],
      agent_sessions: [
        {
          id: thread.id,
          machine_id: "mac-1",
          agent_kind: "claude" as const,
          cwd: "/work/site",
          title: "Fence",
          status: "idle" as const,
          auto_run: true,
          last_event_seq: 12,
          created_at_ms: NOW - 60_000,
        },
      ],
    };

    // Stale local `working` (updatedAtMs < hubSnapshotFetchedAtMs) MUST NOT shadow fresher `idle` snapshot
    const staleLocalActivity = computeThreadAgentActivity({
      thread,
      transcriptsByThread: {},
      backgroundTailByThread: {},
      pendingTurnSinceByThread: {},
      sendingByThread: {},
      sendErrorByThread: {},
      unconfirmedTextByThread: {},
      stoppingByThread: {},
      interruptedAtByThread: {},
      answeredQuestions: {},
      hubSnapshot: idleSnap,
      hubSnapshotFetchedAtMs: NOW - 1_000,
      structuredStatusByThread: {
        [thread.id]: { status: "working", updatedAtMs: NOW - 8_000 },
      },
      isZh: false,
      nowMs: NOW,
    });
    expect(staleLocalActivity.busy).toBe(false);
    expect(staleLocalActivity.phase).toBe("idle");

    // Newer live WS `working` (updatedAtMs >= hubSnapshotFetchedAtMs) wins over older snapshot
    const freshLocalActivity = computeThreadAgentActivity({
      thread,
      transcriptsByThread: {},
      backgroundTailByThread: {},
      pendingTurnSinceByThread: {},
      sendingByThread: {},
      sendErrorByThread: {},
      unconfirmedTextByThread: {},
      stoppingByThread: {},
      interruptedAtByThread: {},
      answeredQuestions: {},
      hubSnapshot: idleSnap,
      hubSnapshotFetchedAtMs: NOW - 1_000,
      structuredStatusByThread: {
        [thread.id]: { status: "working", updatedAtMs: NOW },
      },
      isZh: false,
      nowMs: NOW,
    });
    expect(freshLocalActivity.busy).toBe(true);
    expect(
      resolveEffectiveStructuredStatus({
        liveEntry: { status: "working", updatedAtMs: NOW },
        snapshotStatus: "idle",
        hubSnapshotFetchedAtMs: NOW,
      }),
    ).toBe("working");

    // Slow >1.5s RTT GET /session-view returning `idle` MUST NOT clobber a WS `working` event
    // that arrived AFTER `requestStartedAtMs`!
    const requestStartedAtMs = NOW - 2_500;
    const newerWsWorking = { status: "working" as const, updatedAtMs: NOW - 2_000 };
    expect(
      reconcileStructuredStatusFromSessionView({
        current: newerWsWorking,
        snapshotStatus: "idle",
        activity: "idle",
        requestStartedAtMs,
      }),
    ).toBe(newerWsWorking);

    // Reconciles ALL sessionView.activity values when no newer WS update arrived
    expect(
      reconcileStructuredStatusFromSessionView({
        current: { status: "idle", updatedAtMs: requestStartedAtMs - 1_000 },
        snapshotStatus: "idle",
        activity: "thinking",
        requestStartedAtMs,
      }),
    ).toEqual({ status: "working", updatedAtMs: requestStartedAtMs });
    expect(
      reconcileStructuredStatusFromSessionView({
        current: { status: "idle", updatedAtMs: requestStartedAtMs - 1_000 },
        snapshotStatus: "idle",
        activity: "tooling",
        requestStartedAtMs,
      }),
    ).toEqual({ status: "working", updatedAtMs: requestStartedAtMs });
    expect(
      reconcileStructuredStatusFromSessionView({
        current: { status: "working", updatedAtMs: requestStartedAtMs - 1_000 },
        snapshotStatus: "working",
        activity: "waiting_user",
        requestStartedAtMs,
      }),
    ).toEqual({ status: "asked", updatedAtMs: requestStartedAtMs });
    expect(
      reconcileStructuredStatusFromSessionView({
        current: { status: "working", updatedAtMs: requestStartedAtMs - 1_000 },
        snapshotStatus: "working",
        activity: "idle",
        requestStartedAtMs,
      }),
    ).toEqual({ status: "idle", updatedAtMs: requestStartedAtMs });

    // Does NOT overwrite terminal `disconnected` / `error` status with `idle`
    const discEntry = { status: "disconnected" as const, updatedAtMs: requestStartedAtMs - 1_000 };
    expect(
      reconcileStructuredStatusFromSessionView({
        current: discEntry,
        snapshotStatus: "disconnected",
        activity: "idle",
        requestStartedAtMs,
      }),
    ).toBe(discEntry);
  });

  it("sweeps orphaned live-tool-* placeholders on turn_ended and error while preserving live assistant text", () => {
    const msgs: TerminalTranscriptMessage[] = [
      { id: "10:0", role: "user", text: "Run checks", at_ms: NOW - 5_000 },
      { id: "live-tool-tc-1", role: "tool", tool_name: "bash", text: "vitest", at_ms: NOW - 3_000 },
      { id: "live-agent-turn-5", role: "agent", text: "All checks passed.", at_ms: NOW - 1_000 },
    ];

    const onTurnEnded = applyStructuredSessionEvent({
      existing: msgs,
      seq: 6,
      event: { type: "turn_ended", stop_reason: "end_turn" },
      nowMs: NOW,
    });
    expect(onTurnEnded.changed).toBe(true);
    expect(onTurnEnded.impliedStatus).toBe("idle");
    expect(onTurnEnded.messages.map((m) => m.id)).toEqual([
      "10:0",
      "live-agent-turn-5",
    ]);

    const onError = applyStructuredSessionEvent({
      existing: msgs,
      seq: 7,
      event: { type: "error", message: "Provider crashed" },
      nowMs: NOW,
    });
    expect(onError.changed).toBe(true);
    expect(onError.impliedStatus).toBe("error");
    expect(onError.errorMessage).toBe("Provider crashed");
    expect(onError.messages.map((m) => m.id)).toEqual([
      "10:0",
      "live-agent-turn-5",
    ]);

    const clean = [msgs[0], msgs[2]];
    expect(sweepOrphanedLiveTools(clean)).toBe(clean);
  });

  it("manages pendingStructuredQuestions lifecycle across question, question_resolved, turn_ended, error, disconnected, and transcript/event seeding", () => {
    // 1. Add on `question`
    const q1 = reducePendingStructuredQuestions(
      [],
      {
        type: "question",
        request_id: "req-1",
        prompt: "Approve deployment?",
        options: [
          { id: "approve", label: "Approve", detail: "Deploy to staging" },
          { id: "deny", label: "Deny" },
        ],
      },
      NOW,
    );
    expect(q1).toEqual([
      {
        requestId: "req-1",
        prompt: "Approve deployment?",
        options: [
          { id: "approve", label: "Approve", detail: "Deploy to staging" },
          { id: "deny", label: "Deny" },
        ],
        receivedAtMs: NOW,
      },
    ]);

    // 2. Second concurrent question appends cleanly
    const q2 = reducePendingStructuredQuestions(
      q1,
      {
        type: "question",
        request_id: "req-2",
        prompt: "Enter release tag",
        options: [],
      },
      NOW + 100,
    );
    expect(q2.map((q) => q.requestId)).toEqual(["req-1", "req-2"]);

    // 3. Remove specific question on `question_resolved`
    const afterResolve = reducePendingStructuredQuestions(
      q2,
      { type: "question_resolved", request_id: "req-1" },
      NOW + 200,
    );
    expect(afterResolve.map((q) => q.requestId)).toEqual(["req-2"]);

    // 4. Clear remaining questions on `turn_ended` / `error` / terminal status
    expect(
      reducePendingStructuredQuestions(
        afterResolve,
        { type: "turn_ended", stop_reason: "end_turn" },
        NOW + 300,
      ),
    ).toEqual([]);
    expect(
      reducePendingStructuredQuestions(
        q2,
        { type: "error", message: "boom" },
        NOW + 300,
      ),
    ).toEqual([]);
    expect(reducePendingStructuredQuestionsForStatus(q2, "disconnected")).toEqual([]);
    expect(reducePendingStructuredQuestionsForStatus(q2, "error")).toEqual([]);
    expect(reducePendingStructuredQuestionsForStatus(q2, "asked")).toBe(q2);

    // 5. Seed unresolved questions from durable event history
    const seededFromEvents = extractPendingStructuredQuestionsFromEvents(
      [
        {
          seq: 1,
          event: { type: "question", request_id: "r-old", prompt: "Old?", options: [] },
        },
        { seq: 2, event: { type: "question_resolved", request_id: "r-old" } },
        {
          seq: 3,
          event: {
            type: "question",
            request_id: "r-open",
            prompt: "Proceed with migration?",
            options: [{ id: "yes", label: "Yes" }],
          },
        },
      ],
      NOW,
    );
    expect(seededFromEvents).toEqual([
      {
        requestId: "r-open",
        prompt: "Proceed with migration?",
        options: [{ id: "yes", label: "Yes" }],
        receivedAtMs: NOW,
      },
    ]);

    // 6. Seed unresolved structured question from fetched transcript (and ignore once agent replies)
    const transcriptWithOpenQ: TerminalTranscriptMessage[] = [
      { id: "10:0", role: "user", text: "Deploy", at_ms: NOW - 5_000 },
      {
        id: "20:0",
        role: "tool",
        tool_name: "question",
        text: "Approve?",
        at_ms: NOW - 1_000,
        questions: [
          {
            request_id: "req-t1",
            question: "Approve?",
            options: [{ id: "ok", label: "OK", description: "Run now" }],
          },
        ],
      },
    ];
    expect(
      extractPendingStructuredQuestionsFromTranscript(transcriptWithOpenQ, NOW),
    ).toEqual([
      {
        requestId: "req-t1",
        prompt: "Approve?",
        options: [{ id: "ok", label: "OK", detail: "Run now" }],
        receivedAtMs: NOW - 1_000,
      },
    ]);
    expect(
      extractPendingStructuredQuestionsFromTranscript(
        [
          ...transcriptWithOpenQ,
          { id: "30:0", role: "agent", text: "Deployed.", at_ms: NOW },
        ],
        NOW,
      ),
    ).toEqual([]);

    // 7. Pending structured question forces non-busy idle so the composer/question card isn't blocked
    const thread = makeThread("sess-q");
    const activityWithQuestion = computeThreadAgentActivity({
      thread,
      transcriptsByThread: {},
      backgroundTailByThread: {},
      pendingTurnSinceByThread: { [thread.id]: NOW - 2_000 },
      sendingByThread: {},
      sendErrorByThread: {},
      unconfirmedTextByThread: {},
      stoppingByThread: {},
      interruptedAtByThread: {},
      answeredQuestions: {},
      hubSnapshot: null,
      structuredStatusByThread: {
        [thread.id]: { status: "working", updatedAtMs: NOW - 500 },
      },
      pendingStructuredQuestionsByThread: {
        [thread.id]: q1,
      },
      isZh: false,
      nowMs: NOW,
    });
    expect(activityWithQuestion.busy).toBe(false);
    expect(activityWithQuestion.phase).toBe("idle");
  });

  it("integrates active working swarmMembers into computeThreadAgentActivity and stops spinning after deadline expiry", () => {
    const thread = makeThread("sess-swarm");
    const activeSwarm = [
      {
        name: "verifier",
        conversation_id: "conv-v",
        state: "working" as const,
        activity: "Running vitest",
        activity_at_ms: NOW - 5_000,
      },
    ];
    const expiredSwarm = [
      {
        name: "verifier",
        conversation_id: "conv-v",
        state: "working" as const,
        activity: "Running vitest",
        activity_at_ms: NOW - STALE_SWARM_MEMBER_MS - 1_000,
      },
    ];

    const busyFromSwarm = computeThreadAgentActivity({
      thread,
      transcriptsByThread: {},
      backgroundTailByThread: {},
      pendingTurnSinceByThread: {},
      sendingByThread: {},
      sendErrorByThread: {},
      unconfirmedTextByThread: {},
      stoppingByThread: {},
      interruptedAtByThread: {},
      answeredQuestions: {},
      hubSnapshot: null,
      structuredStatusByThread: {
        [thread.id]: { status: "idle", updatedAtMs: NOW - 10_000 },
      },
      swarmMembersByThread: { [thread.id]: activeSwarm },
      isZh: false,
      nowMs: NOW,
    });
    expect(busyFromSwarm.busy).toBe(true);
    expect(busyFromSwarm.detail).toBe("verifier: Running vitest");

    const idleAfterExpiry = computeThreadAgentActivity({
      thread,
      transcriptsByThread: {},
      backgroundTailByThread: {},
      pendingTurnSinceByThread: {},
      sendingByThread: {},
      sendErrorByThread: {},
      unconfirmedTextByThread: {},
      stoppingByThread: {},
      interruptedAtByThread: {},
      answeredQuestions: {},
      hubSnapshot: null,
      structuredStatusByThread: {
        [thread.id]: { status: "idle", updatedAtMs: NOW - 10_000 },
      },
      swarmMembersByThread: { [thread.id]: expiredSwarm },
      isZh: false,
      nowMs: NOW,
    });
    expect(idleAfterExpiry.busy).toBe(false);

    // Terminal disconnected ignores swarm members
    const disconnectedIgnoresSwarm = computeThreadAgentActivity({
      thread,
      transcriptsByThread: {},
      backgroundTailByThread: {},
      pendingTurnSinceByThread: {},
      sendingByThread: {},
      sendErrorByThread: {},
      unconfirmedTextByThread: {},
      stoppingByThread: {},
      interruptedAtByThread: {},
      answeredQuestions: {},
      hubSnapshot: null,
      structuredStatusByThread: {
        [thread.id]: { status: "disconnected", updatedAtMs: NOW },
      },
      swarmMembersByThread: { [thread.id]: activeSwarm },
      isZh: false,
      nowMs: NOW,
    });
    expect(disconnectedIgnoresSwarm.busy).toBe(false);
  });

  it("fetches tail window in fetchTailBotSessionEvents for sessions with >200 events", async () => {
    expect(computeBotEventsTailFromSeq(0, 200)).toBe(0);
    expect(computeBotEventsTailFromSeq(150, 200)).toBe(0);
    expect(computeBotEventsTailFromSeq(520, 200)).toBe(320);

    // Case 1: knownLastSeq is already known (>200) -> single tail fetch starting at 320
    const calls1: Array<[number, number]> = [];
    const events1 = await fetchTailBotSessionEvents(
      async (fromSeq, limit) => {
        calls1.push([fromSeq, limit]);
        return {
          last_seq: 520,
          events: [
            {
              seq: 520,
              event: {
                type: "question",
                request_id: "q-tail",
                prompt: "Approve tail action?",
                options: [],
              },
            },
          ],
        };
      },
      520,
      200,
    );
    expect(calls1).toEqual([[320, 200]]);
    expect(extractPendingStructuredQuestionsFromEvents(events1, NOW)).toMatchObject([
      { requestId: "q-tail", prompt: "Approve tail action?" },
    ]);

    // Case 2: knownLastSeq was 0/stale -> first page returns seq 1..200 with last_seq=650 -> catches up from 450
    const calls2: Array<[number, number]> = [];
    const events2 = await fetchTailBotSessionEvents<{
      seq: number;
      event: Record<string, unknown>;
    }>(
      async (fromSeq, limit) => {
        calls2.push([fromSeq, limit]);
        if (fromSeq === 0) {
          return {
            last_seq: 650,
            events: [{ seq: 200, event: { type: "agent_message_chunk", text: "old" } }],
          };
        }
        return {
          last_seq: 650,
          events: [
            {
              seq: 650,
              event: {
                type: "question",
                request_id: "q-catchup",
                prompt: "Catchup question?",
                options: [],
              },
            },
          ],
        };
      },
      0,
      200,
    );
    expect(calls2).toEqual([
      [0, 200],
      [450, 200],
    ]);
    expect(extractPendingStructuredQuestionsFromEvents(events2, NOW)).toMatchObject([
      { requestId: "q-catchup", prompt: "Catchup question?" },
    ]);
  });

  it("drops messages at/after cutBeforeSeq and trailing live placeholders in applyAgentSessionRewound", () => {
    const msgs: TerminalTranscriptMessage[] = [
      { id: "seq-1", role: "user", text: "turn 1", at_ms: NOW - 5_000 },
      { id: "seq-2", role: "agent", text: "reply 1", at_ms: NOW - 4_000 },
      { id: "seq-5", role: "user", text: "turn 2", at_ms: NOW - 3_000 },
      { id: "live-tool-tc-1", role: "tool", tool_name: "bash", text: "ls", at_ms: NOW - 2_000 },
      { id: "live-agent-turn-6", role: "agent", text: "reply 2", at_ms: NOW - 1_000 },
      { id: "optimistic-99", role: "user", text: "queued", at_ms: NOW },
    ];

    expect(applyAgentSessionRewound(msgs, 5).map((m) => m.id)).toEqual([
      "seq-1",
      "seq-2",
    ]);

    // Preserves live-seq-* and live-agent-turn-* messages strictly before cutBeforeSeq
    const liveOnly: TerminalTranscriptMessage[] = [
      { id: "live-seq-1", role: "user", text: "first", at_ms: NOW - 4_000 },
      { id: "live-agent-turn-2", role: "agent", text: "ok", at_ms: NOW - 3_000 },
      { id: "live-seq-4", role: "user", text: "second", at_ms: NOW - 2_000 },
      { id: "live-tool-seq-5", role: "tool", tool_name: "edit", text: "edit", at_ms: NOW - 1_000 },
      { id: "live-tool-opaque", role: "tool", tool_name: "bash", text: "run", at_ms: NOW },
    ];
    expect(applyAgentSessionRewound(liveOnly, 4).map((m) => m.id)).toEqual([
      "live-seq-1",
      "live-agent-turn-2",
    ]);

    // Drops trailing un-sequenced live-* / optimistic-* placeholders even when cutBeforeSeq is past the last kept seq
    const withTrailingLive: TerminalTranscriptMessage[] = [
      { id: "seq-1", role: "user", text: "first", at_ms: NOW - 3_000 },
      { id: "seq-2", role: "agent", text: "reply", at_ms: NOW - 2_000 },
      { id: "live-tool-after", role: "tool", tool_name: "bash", text: "stale", at_ms: NOW - 1_000 },
    ];
    expect(applyAgentSessionRewound(withTrailingLive, 3).map((m) => m.id)).toEqual([
      "seq-1",
      "seq-2",
    ]);

    // Rewinding to seq 1 empties the transcript cleanly
    expect(applyAgentSessionRewound(msgs, 1)).toEqual([]);

    // No-op when all messages are strictly before cutBeforeSeq with no trailing placeholders
    const keptOnly: TerminalTranscriptMessage[] = [
      { id: "seq-1", role: "user", text: "first", at_ms: NOW - 2_000 },
      { id: "seq-2", role: "agent", text: "reply", at_ms: NOW - 1_000 },
    ];
    expect(applyAgentSessionRewound(keptOnly, 10)).toBe(keptOnly);
  });
});
