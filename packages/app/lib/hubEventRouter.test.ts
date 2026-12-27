import { describe, expect, it } from "vitest";
import {
  FULL_HUB_SYNC_SCOPE,
  HubSeqTracker,
  hubSyncScopeForEvent,
  mergeHubSyncScope,
  routeHubWsEvent,
  unwrapHubWsFrame,
} from "./hubEventRouter";

describe("unwrapHubWsFrame & routeHubWsEvent", () => {
  it("unwraps both direct and enveloped sequenced frames", () => {
    expect(
      unwrapHubWsFrame({ type: "agent_run_updated", terminal_id: "t1" }),
    ).toEqual({
      seq: null,
      eventType: "agent_run_updated",
      payload: { type: "agent_run_updated", terminal_id: "t1" },
    });

    expect(
      unwrapHubWsFrame({
        seq: 42,
        event: { type: "bot_ask_created", terminal_id: "t2" },
      }),
    ).toEqual({
      seq: 42,
      eventType: "bot_ask_created",
      payload: { type: "bot_ask_created", terminal_id: "t2" },
    });

    // Direct agent_session_event has BOTH top-level `type` AND nested `event: { type }`
    // and must NOT be mis-unwrapped into the inner `agent_message_chunk`.
    expect(
      unwrapHubWsFrame({
        type: "agent_session_event",
        session_id: "sess-1",
        seq: 5,
        event: { type: "agent_message_chunk", text: "hi" },
      }),
    ).toEqual({
      seq: null,
      eventType: "agent_session_event",
      payload: {
        type: "agent_session_event",
        session_id: "sess-1",
        seq: 5,
        event: { type: "agent_message_chunk", text: "hi" },
      },
    });

    // Sequenced Hub envelope wrapping agent_session_event keeps envelope seq and outer payload.
    expect(
      unwrapHubWsFrame({
        seq: 99,
        event: {
          type: "agent_session_event",
          session_id: "sess-1",
          seq: 5,
          event: { type: "agent_message_chunk", text: "hi" },
        },
      }),
    ).toEqual({
      seq: 99,
      eventType: "agent_session_event",
      payload: {
        type: "agent_session_event",
        session_id: "sess-1",
        seq: 5,
        event: { type: "agent_message_chunk", text: "hi" },
      },
    });
  });

  it("ignores high-frequency streaming agent_session_event chunks while syncing questions and status updates", () => {
    expect(
      routeHubWsEvent({
        seq: 100,
        event: {
          type: "agent_session_event",
          session_id: "sess-1",
          seq: 5,
          event: { type: "agent_message_chunk", text: "hello" },
        },
      }),
    ).toEqual({
      kind: "ignore",
      seq: 100,
      eventType: "agent_session_event",
    });

    expect(
      routeHubWsEvent({
        seq: 101,
        event: {
          type: "agent_session_event",
          session_id: "sess-1",
          seq: 6,
          event: { type: "question", request_id: "q1", prompt: "Continue?", options: [] },
        },
      }).kind,
    ).toBe("state-sync");

    expect(
      routeHubWsEvent({
        seq: 102,
        event: {
          type: "agent_session_updated",
          session: { id: "sess-1", status: "working" },
        },
      }).kind,
    ).toBe("state-sync");
  });

  it("routes enveloped transcript_delta and flags interactive questions for hub sync", () => {
    const routed = routeHubWsEvent({
      seq: 10,
      event: {
        type: "transcript_delta",
        terminal_id: "term-1",
        messages: [
          {
            id: "100:0",
            role: "tool",
            text: "ask_question",
            questions: [{ question: "Proceed?", options: [] }],
          },
        ],
      },
    });

    expect(routed).toMatchObject({
      kind: "transcript-delta",
      seq: 10,
      terminalId: "term-1",
      syncHubState: true,
    });
  });

  it("routes by domain prefix without a hardcoded allowlist", () => {
    expect(
      routeHubWsEvent({ seq: 11, event: { type: "bot_future_event", terminal_id: "t9" } }),
    ).toEqual({
      kind: "state-sync",
      seq: 11,
      eventType: "bot_future_event",
      domains: ["hub", "transcript"],
      terminalId: "t9",
    });

    expect(
      routeHubWsEvent({ seq: 12, event: { type: "session_view_updated", terminal_id: "t3" } }),
    ).toEqual({
      kind: "state-sync",
      seq: 12,
      eventType: "session_view_updated",
      domains: ["hub", "transcript"],
      terminalId: "t3",
    });

    expect(
      routeHubWsEvent({ seq: 13, event: { type: "space_created" } }),
    ).toEqual({
      kind: "state-sync",
      seq: 13,
      eventType: "space_created",
      domains: ["hub"],
      terminalId: null,
    });
  });

  it("ignores high-frequency non-state frames", () => {
    expect(routeHubWsEvent({ type: "pong", t: 123 }).kind).toBe("ignore");
    expect(routeHubWsEvent({ type: "machine_stats" }).kind).toBe("ignore");
    expect(routeHubWsEvent({ type: "terminal_output" }).kind).toBe("ignore");
    expect(
      routeHubWsEvent({
        seq: 44,
        event: {
          type: "consult_progress",
          request_id: "r1",
          phase: "started",
          duration_ms: 0,
          blind_spots_count: 0,
        },
      }),
    ).toEqual({
      kind: "ignore",
      seq: 44,
      eventType: "consult_progress",
    });
  });

  it("routes terminal_queue_updated directly to queue-updated and requires_resync to state-sync", () => {
    const queueRouted = routeHubWsEvent({
      seq: 70,
      event: {
        type: "terminal_queue_updated",
        terminal_id: "sess-1",
        paused: true,
        pause_reason: "user_stopped",
        items: [
          {
            id: "q-1",
            terminal_id: "sess-1",
            machine_id: "mac-1",
            body: "next prompt",
            position: 0,
            status: "queued",
            created_at: 1000,
            updated_at: 1000,
          },
        ],
      },
    });

    expect(queueRouted).toEqual({
      kind: "queue-updated",
      seq: 70,
      terminalId: "sess-1",
      paused: true,
      pauseReason: "user_stopped",
      items: [
        {
          id: "q-1",
          terminal_id: "sess-1",
          machine_id: "mac-1",
          body: "next prompt",
          position: 0,
          status: "queued",
          created_at: 1000,
          updated_at: 1000,
        },
      ],
    });

    expect(
      routeHubWsEvent({
        seq: 71,
        event: { type: "requires_resync", terminal_id: "sess-1" },
      }),
    ).toEqual({
      kind: "state-sync",
      seq: 71,
      eventType: "requires_resync",
      domains: ["hub", "transcript"],
      terminalId: "sess-1",
    });
  });

  it("scopes Hub sync requests by event domain so heavy drafts never refetch on terminal/agent chatter", () => {
    expect(hubSyncScopeForEvent("terminal_updated")).toEqual({ core: true });
    expect(hubSyncScopeForEvent("agent_run_updated")).toEqual({
      core: true,
      botAsks: true,
    });
    expect(hubSyncScopeForEvent("bot_ask_created")).toEqual({
      core: true,
      botAsks: true,
    });
    expect(hubSyncScopeForEvent("draft_created")).toEqual({ drafts: true });
    expect(hubSyncScopeForEvent("todo_updated")).toEqual({ todos: true });
    expect(hubSyncScopeForEvent(null)).toEqual(FULL_HUB_SYNC_SCOPE);

    expect(
      mergeHubSyncScope(
        hubSyncScopeForEvent("terminal_updated"),
        hubSyncScopeForEvent("draft_updated"),
      ),
    ).toEqual({
      core: true,
      botAsks: false,
      todos: false,
      drafts: true,
    });
  });
});

describe("HubSeqTracker", () => {
  it("detects monotonic progression, dropped-frame gaps, and Hub seq resets", () => {
    const tracker = new HubSeqTracker();

    expect(tracker.observe(10)).toMatchObject({
      gapDetected: false,
      resetDetected: false,
      lastSeq: 10,
    });
    expect(tracker.observe(11)).toMatchObject({
      gapDetected: false,
      resetDetected: false,
      lastSeq: 11,
    });
    expect(tracker.observe(15)).toEqual({
      gapDetected: true,
      resetDetected: false,
      missedCount: 3,
      lastSeq: 15,
    });
    expect(tracker.observe(1)).toEqual({
      gapDetected: false,
      resetDetected: true,
      missedCount: 0,
      lastSeq: 1,
    });
  });
});
