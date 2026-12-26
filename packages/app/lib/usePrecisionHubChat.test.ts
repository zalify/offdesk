import { describe, expect, it, vi } from "vitest";
import { createLocalTaskRefStore, createMemoryStorage } from "./localTaskRefs";
import {
  absoluteWsUrl,
  assignLocalTaskRefOnHub,
  dispatchHubChatMessage,
  isHubStateSyncEvent,
  parseHubWsEvent,
  probeHubMachines,
  startHubAgentInFolder,
  syncLocalTaskRefsFromHub,
  type HubFetchLike,
} from "./usePrecisionHubChat";

function jsonResponse(body: unknown, status = 200): Response {
  const payload = body === undefined ? "" : JSON.stringify(body);
  return new Response(payload, {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("probeHubMachines", () => {
  it("measures RTT latency and returns connected machines when Hub is online", async () => {
    let clock = 1000;
    const now = () => {
      const value = clock;
      clock += 24;
      return value;
    };

    const fetchImpl = vi.fn<HubFetchLike>().mockResolvedValueOnce(
      jsonResponse([
        { id: "m-mac", name: "Mac Studio M3", os: "macos", home_dir: "/Users/dev" },
        { id: "m-linux", name: "Build Box", os: "linux", home_dir: "/home/dev", online: false },
      ]),
    );

    const result = await probeHubMachines({
      fetchImpl,
      baseUrl: "http://127.0.0.1:9090/",
      token: "tok-123",
      now,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith(
      "http://127.0.0.1:9090/api/machines",
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({ Authorization: "Bearer tok-123" }),
      }),
    );
    expect(result).toEqual({
      connected: true,
      latencyMs: 24,
      error: null,
      machines: [
        { id: "m-mac", name: "Mac Studio M3", online: true },
        { id: "m-linux", name: "Build Box", online: false },
      ],
    });
  });

  it("returns offline status on HTTP error", async () => {
    const fetchImpl = vi.fn<HubFetchLike>().mockResolvedValueOnce(
      jsonResponse({ error: "Unauthorized" }, 401),
    );

    const result = await probeHubMachines({
      fetchImpl,
      baseUrl: "http://127.0.0.1:9090",
    });

    expect(result).toEqual({
      connected: false,
      machines: [],
      latencyMs: null,
      error: "Unauthorized",
    });
  });

  it("returns offline status when fetch rejects (Hub unreachable)", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));

    const result = await probeHubMachines({
      fetchImpl,
      baseUrl: "http://127.0.0.1:9090",
    });

    expect(result).toEqual({
      connected: false,
      machines: [],
      latencyMs: null,
      error: "Failed to fetch",
    });
  });
});

describe("assignLocalTaskRefOnHub & syncLocalTaskRefsFromHub", () => {
  it("posts session_id and title to /api/local-task-refs/assign and parses LocalTaskRefRecord", async () => {
    const fetchImpl = vi.fn<HubFetchLike>().mockResolvedValueOnce(
      jsonResponse({
        local_ref: "ODK-7",
        seq: 7,
        session_id: "sess-abc",
        title: "Refactor Relay QoS",
        created_at: 1700000000000,
        updated_at: 1700000000000,
      }),
    );

    const record = await assignLocalTaskRefOnHub("sess-abc", "Refactor Relay QoS", {
      fetchImpl,
      baseUrl: "http://127.0.0.1:9090",
      token: "secret-jwt",
    });

    expect(fetchImpl).toHaveBeenCalledWith(
      "http://127.0.0.1:9090/api/local-task-refs/assign",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          "Content-Type": "application/json",
          Authorization: "Bearer secret-jwt",
        }),
        body: JSON.stringify({
          session_id: "sess-abc",
          title: "Refactor Relay QoS",
        }),
      }),
    );
    expect(record?.local_ref).toBe("ODK-7");
    expect(record?.seq).toBe(7);
    expect(record?.session_id).toBe("sess-abc");
  });

  it("returns null without throwing when Hub is older (404) or offline", async () => {
    const fetch404 = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("Not Found", { status: 404 }));
    expect(
      await assignLocalTaskRefOnHub("sess-1", "Test", {
        fetchImpl: fetch404,
        baseUrl: "http://127.0.0.1:9090",
      }),
    ).toBeNull();

    const fetchOffline = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error("ECONNREFUSED"));
    expect(
      await assignLocalTaskRefOnHub("sess-1", "Test", {
        fetchImpl: fetchOffline,
        baseUrl: "http://127.0.0.1:9090",
      }),
    ).toBeNull();
  });

  it("puts the Hub's Cloud bindings on known conversations, and adds none", async () => {
    let clock = 1_000;
    const store = createLocalTaskRefStore({
      storage: createMemoryStorage(),
      now: () => (clock += 1_000),
    });
    store.allocate({
      sessionId: "sess-1",
      title: "",
      cwd: "/Users/dev/shop",
      machineId: "m1",
      agentKind: "codex",
    });
    const named = store.allocate({
      sessionId: "sess-3",
      title: "Coupon plan",
      cwd: "/Users/dev/shop",
      machineId: "m1",
      agentKind: "claude",
    });
    const fetchImpl = vi.fn<HubFetchLike>().mockResolvedValueOnce(
      jsonResponse([
        {
          local_ref: "ODK-1",
          seq: 1,
          session_id: "sess-1",
          title: "Fix WebSocket reconnect",
          promoted_cloud_ref: "OFF-162",
          promoted_list_id: "off",
          created_at: 100,
          updated_at: 200,
        },
        // The title is from when the number was given out
        {
          local_ref: "ODK-3",
          seq: 3,
          session_id: "sess-3",
          title: "✳ Claude Code",
          promoted_cloud_ref: "OFF-163",
          promoted_list_id: "off",
          created_at: 100,
          updated_at: 200,
        },
        // A session that ended long ago: the Hub keeps its number
        {
          local_ref: "ODK-2",
          seq: 2,
          session_id: "sess-gone",
          title: "Last month's report",
          promoted_cloud_ref: null,
          promoted_list_id: null,
          created_at: 100,
          updated_at: 200,
        },
      ]),
    );

    const res = await syncLocalTaskRefsFromHub(store, {
      fetchImpl,
      baseUrl: "http://127.0.0.1:9090",
    });

    expect(res.synced).toBe(1);
    expect(res.records).toHaveLength(3);
    expect(store.list().map((r) => r.id)).toEqual(["sess-1", "sess-3"]);
    // Neither its name nor the time of its last message
    expect(store.getBySessionId("sess-3")).toMatchObject({
      title: "Coupon plan",
      updatedAt: named.updatedAt,
      cloudBinding: { cloudRef: "OFF-163" },
    });
    const local = store.getBySessionId("sess-1");
    expect(local).toBeDefined();
    expect(local?.title).toBe("Fix WebSocket reconnect");
    expect(local?.cloudBinding).toEqual({
      listKey: "off",
      cloudRef: "OFF-162",
      taskId: "OFF-162",
    });
  });
});

describe("dispatchHubChatMessage", () => {
  it("dispatches to /api/machines/{machineId}/agent-sessions/{sessionId}/prompt when machineId is provided", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("", { status: 200 }));

    const result = await dispatchHubChatMessage(
      {
        sessionId: "sess-42",
        machineId: "mac-studio",
        cwd: "/Users/dev/offdesk",
        text: "Run cargo test",
        deviceId: "dev-1",
      },
      {
        fetchImpl,
        baseUrl: "http://127.0.0.1:9090",
        token: "tok-xyz",
      },
    );

    expect(fetchImpl).toHaveBeenCalledWith(
      "http://127.0.0.1:9090/api/machines/mac-studio/agent-sessions/sess-42/prompt",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          "Content-Type": "application/json",
          Authorization: "Bearer tok-xyz",
        }),
        body: JSON.stringify({
          text: "Run cargo test",
          device_id: "dev-1",
        }),
      }),
    );
    expect(result).toEqual({
      delivered: true,
      route: "/api/machines/mac-studio/agent-sessions/sess-42/prompt",
    });
  });

  it("falls back to /api/bot-messages when machineId is absent", async () => {
    const fetchImpl = vi.fn<HubFetchLike>().mockResolvedValueOnce(
      jsonResponse(
        {
          id: "msg-1",
          kind: "question",
          to_bot_id: "@architect",
          text: "Review this PR",
          status: "delivered",
        },
        201,
      ),
    );

    const result = await dispatchHubChatMessage(
      {
        sessionId: "@architect",
        text: "Review this PR",
      },
      {
        fetchImpl,
        baseUrl: "http://127.0.0.1:9090",
      },
    );

    expect(fetchImpl).toHaveBeenCalledWith(
      "http://127.0.0.1:9090/api/bot-messages",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          kind: "question",
          to: "@architect",
          text: "Review this PR",
        }),
      }),
    );
    expect(result.delivered).toBe(true);
    expect(result.route).toBe("/api/bot-messages");
  });

  it("returns delivered:false with error message on HTTP error or offline network failure", async () => {
    const fetchConflict = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response("Agent session is not running; resume it first", {
          status: 409,
        }),
      );

    const conflictRes = await dispatchHubChatMessage(
      { sessionId: "sess-1", machineId: "m-1", text: "Hello" },
      { fetchImpl: fetchConflict, baseUrl: "http://127.0.0.1:9090" },
    );
    expect(conflictRes.delivered).toBe(false);
    expect(conflictRes.error).toContain("Agent session is not running");

    const fetchOffline = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error("Network offline"));

    const offlineRes = await dispatchHubChatMessage(
      { sessionId: "sess-1", machineId: "m-1", text: "Hello" },
      { fetchImpl: fetchOffline, baseUrl: "http://127.0.0.1:9090" },
    );
    expect(offlineRes.delivered).toBe(false);
    expect(offlineRes.error).toBe("Network offline");
  });

  it("acquires machine control and retries once when /agent-sessions/{id}/prompt returns 403 or 409", async () => {
    const fetchImpl = vi
      .fn<HubFetchLike>()
      .mockResolvedValueOnce(
        new Response("Take control of the machine first", { status: 403 }),
      )
      .mockResolvedValueOnce(jsonResponse({ ok: true }, 200))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    const result = await dispatchHubChatMessage(
      {
        sessionId: "sess-structured",
        machineId: "mac-studio",
        text: "ping",
        deviceId: "dev-99",
      },
      {
        fetchImpl,
        baseUrl: "http://127.0.0.1:9090",
        token: "tok-xyz",
      },
    );

    expect(result.delivered).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(fetchImpl).toHaveBeenNthCalledWith(
      2,
      "http://127.0.0.1:9090/api/mode/control",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          machine_id: "mac-studio",
          device_id: "dev-99",
        }),
      }),
    );
  });
});

describe("startHubAgentInFolder", () => {
  it("creates an agent session, assigns ODK-* on Hub and local store, and dispatches initial prompt", async () => {
    const store = createLocalTaskRefStore({ storage: createMemoryStorage() });

    const fetchImpl = vi
      .fn<typeof fetch>()
      // 1. POST /api/machines/m-1/agent-sessions
      .mockResolvedValueOnce(
        jsonResponse({
          id: "hub-sess-99",
          machine_id: "m-1",
          agent_kind: "claude",
          cwd: "/Users/dev/project-alpha",
          title: "project-alpha",
          status: "starting",
          auto_run: true,
          last_event_seq: 0,
          created_at_ms: 1700000000000,
        }),
      )
      // 2. POST /api/local-task-refs/assign
      .mockResolvedValueOnce(
        jsonResponse({
          local_ref: "ODK-12",
          seq: 12,
          session_id: "hub-sess-99",
          title: "project-alpha",
          created_at: 1700000000000,
          updated_at: 1700000000000,
        }),
      )
      // 3. POST /api/machines/m-1/agent-sessions/hub-sess-99/prompt
      .mockResolvedValueOnce(new Response("", { status: 200 }));

    const result = await startHubAgentInFolder(
      {
        machineId: "m-1",
        cwd: "/Users/dev/project-alpha",
        prompt: "Inspect failing tests",
        taskRefStore: store,
        deviceId: "dev-9",
      },
      {
        fetchImpl,
        baseUrl: "http://127.0.0.1:9090",
        token: "tok-1",
      },
    );

    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      "http://127.0.0.1:9090/api/machines/m-1/agent-sessions",
    );
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body))).toEqual({
      agent_kind: "claude",
      cwd: "/Users/dev/project-alpha",
      title: "project-alpha",
      device_id: "dev-9",
    });

    expect(fetchImpl.mock.calls[1]?.[0]).toBe(
      "http://127.0.0.1:9090/api/local-task-refs/assign",
    );
    expect(fetchImpl.mock.calls[2]?.[0]).toBe(
      "http://127.0.0.1:9090/api/machines/m-1/agent-sessions/hub-sess-99/prompt",
    );

    expect(result.started).toBe(true);
    expect(result.session?.id).toBe("hub-sess-99");
    expect(result.localRef).toBe("ODK-12");
    expect(result.promptDelivered).toBe(true);

    const bound = store.getBySessionId("hub-sess-99");
    expect(bound).toBeDefined();
    expect(bound?.cwd).toBe("/Users/dev/project-alpha");
    expect(bound?.machineId).toBe("m-1");
  });

  it("returns started:false cleanly when Hub returns an error", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("Machine offline", { status: 409 }));

    const result = await startHubAgentInFolder(
      { machineId: "m-offline", cwd: "/tmp/repo" },
      { fetchImpl, baseUrl: "http://127.0.0.1:9090" },
    );

    expect(result).toEqual({
      started: false,
      error: "Machine offline",
    });
  });
});

describe("parseHubWsEvent", () => {
  it("parses agent_session_event chunks, questions, errors, and turn_ended", () => {
    const chunk = parseHubWsEvent(
      JSON.stringify({
        type: "agent_session_event",
        session_id: "s-1",
        seq: 4,
        event: { type: "agent_message_chunk", text: "Hello " },
      }),
    );
    expect(chunk).toEqual({
      threadId: "s-1",
      role: "agent",
      text: "Hello ",
      appendChunk: true,
      rawEventType: "agent_message_chunk",
    });

    const err = parseHubWsEvent({
      type: "agent_session_event",
      session_id: "s-1",
      seq: 5,
      event: { type: "error", message: "Process crashed" },
    });
    expect(err).toEqual({
      threadId: "s-1",
      role: "system",
      text: "Process crashed",
      status: "error",
      rawEventType: "error",
    });

    const done = parseHubWsEvent({
      type: "agent_session_event",
      session_id: "s-1",
      seq: 6,
      event: { type: "turn_ended", stop_reason: "end_turn" },
    });
    expect(done?.turnEnded).toBe(true);
    expect(done?.threadId).toBe("s-1");
  });

  it("returns null for invalid JSON or unrelated events", () => {
    expect(parseHubWsEvent("{not-json")).toBeNull();
    expect(parseHubWsEvent({ type: "pong" })).toBeNull();
  });
});

describe("isHubStateSyncEvent", () => {
  it("matches direct and enveloped Hub state-sync events", () => {
    expect(isHubStateSyncEvent({ type: "terminal_bots_changed", bot_id: "b1", action: "created" })).toBe(true);
    expect(isHubStateSyncEvent({ type: "terminal_created", terminal: { id: "t1" } })).toBe(true);
    expect(isHubStateSyncEvent({ seq: 42, event: { type: "terminal_bots_changed", bot_id: "b1", action: "updated" } })).toBe(true);
    expect(isHubStateSyncEvent({ seq: 43, event: { type: "agent_run_updated" } })).toBe(true);
    expect(isHubStateSyncEvent({ seq: 44, event: { type: "bot_ask_created" } })).toBe(true);
    expect(isHubStateSyncEvent({ type: "agent_transcript_delta" })).toBe(true);
    expect(isHubStateSyncEvent({ type: "pong", t: 123 })).toBe(false);
    expect(isHubStateSyncEvent({ type: "machine_stats" })).toBe(false);
  });
});

describe("resolveTranscriptRefetchInterval", () => {
  it("keeps foreground chat threads live even when idle, and accelerates when in-flight or waiting", async () => {
    const { resolveTranscriptRefetchInterval } = await import(
      "./usePrecisionTranscripts"
    );
    expect(
      resolveTranscriptRefetchInterval({ active: false, inFlight: false }),
    ).toBe(false);
    expect(
      resolveTranscriptRefetchInterval({ active: true, inFlight: true }),
    ).toBe(2_000);
    expect(
      resolveTranscriptRefetchInterval({
        active: true,
        inFlight: false,
        hasWaitingRun: true,
      }),
    ).toBe(2_000);
    expect(
      resolveTranscriptRefetchInterval({
        active: true,
        inFlight: false,
        hasWaitingRun: false,
      }),
    ).toBe(4_000);
  });
});

describe("absoluteWsUrl", () => {
  it("puts a Hub-served page's relative socket path on the page's origin", () => {
    expect(absoluteWsUrl("/ws/events?token=t", "http://10.0.0.2:4317/chat")).toBe(
      "ws://10.0.0.2:4317/ws/events?token=t",
    );
    expect(absoluteWsUrl("/ws/events", "https://hub.example.com/")).toBe(
      "wss://hub.example.com/ws/events",
    );
  });

  it("keeps absolute sockets and refuses pages without a web origin", () => {
    expect(absoluteWsUrl("wss://hub.example.com/ws/events", null)).toBe(
      "wss://hub.example.com/ws/events",
    );
    expect(absoluteWsUrl("/ws/events", null)).toBeNull();
    expect(absoluteWsUrl("/ws/events", "tauri://localhost/")).toBeNull();
    expect(absoluteWsUrl("", "https://hub.example.com/")).toBeNull();
  });
});

describe("dispatchBotSyncEventFrame", () => {
  it("dispatches both enveloped and direct agent_session_event / agent_session_updated frames to botEvents subscribers", async () => {
    const { dispatchBotSyncEventFrame } = await import("./usePrecisionHubChat");
    const { subscribeBotSyncEvents } = await import("./botEvents");
    const received: Array<{ type: string; session_id?: string }> = [];
    const unsub = subscribeBotSyncEvents((ev) => {
      received.push({
        type: ev.type,
        session_id: "session_id" in ev ? ev.session_id : ev.session.id,
      });
    });
    try {
      expect(
        dispatchBotSyncEventFrame({
          seq: 50,
          event: {
            type: "agent_session_event",
            session_id: "sess-1",
            seq: 3,
            event: { type: "agent_message_chunk", text: "Hello" },
          },
        }),
      ).toBe(true);
      expect(
        dispatchBotSyncEventFrame({
          type: "agent_session_event",
          session_id: "sess-1",
          seq: 4,
          event: { type: "turn_ended", stop_reason: "end_turn" },
        }),
      ).toBe(true);
      expect(
        dispatchBotSyncEventFrame({
          seq: 51,
          event: {
            type: "agent_session_updated",
            session: { id: "sess-1", status: "idle" },
          },
        }),
      ).toBe(true);
      expect(dispatchBotSyncEventFrame({ type: "pong" })).toBe(false);

      expect(received).toEqual([
        { type: "agent_session_event", session_id: "sess-1" },
        { type: "agent_session_event", session_id: "sess-1" },
        { type: "agent_session_updated", session_id: "sess-1" },
      ]);
    } finally {
      unsub();
    }
  });
});
