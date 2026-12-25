import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, configure } from "./api";
import {
  DEFAULT_SECOND_BRAIN_CONFIG,
  formatConsultDuration,
  formatConsultEffortLabel,
  formatConsultEngineLabel,
  formatPreferredSpec,
  getConsultConfig,
  isConsultNotSupportedError,
  listConsultLogs,
  parsePreferredSpec,
  updateConsultConfig,
  type ConsultConfigResponse,
  type ConsultLogsResponse,
} from "./consultApi";
import {
  dismissConsultProgress,
  dispatchConsultProgressFrame,
  parseConsultProgressEvent,
  resetConsultProgressStore,
  selectConsultProgressForThread,
  useConsultProgressStore,
} from "./consultProgressStore";

describe("consultApi formatting & parsing helpers", () => {
  it("formats engine labels with optional model names", () => {
    expect(formatConsultEngineLabel("claude")).toBe("Claude");
    expect(formatConsultEngineLabel("codex")).toBe("Codex");
    expect(formatConsultEngineLabel("antigravity")).toBe("Antigravity");
    expect(formatConsultEngineLabel("agy")).toBe("Antigravity");
    expect(formatConsultEngineLabel("other")).toBe("Other");
    expect(formatConsultEngineLabel(null)).toBe("Second Brain");
    expect(formatConsultEngineLabel("codex", "gpt-6.3-astra")).toBe(
      "Codex (gpt-6.3-astra)",
    );
  });

  it("formats effort labels", () => {
    expect(formatConsultEffortLabel("medium")).toBe("Medium");
    expect(formatConsultEffortLabel("high")).toBe("High");
    expect(formatConsultEffortLabel("xhigh")).toBe("XHigh");
    expect(formatConsultEffortLabel(null)).toBe("");
  });

  it("formats durations cleanly", () => {
    expect(formatConsultDuration(0)).toBe("0s");
    expect(formatConsultDuration(-5)).toBe("0s");
    expect(formatConsultDuration(420)).toBe("420ms");
    expect(formatConsultDuration(38_000)).toBe("38s");
    expect(formatConsultDuration(60_000)).toBe("1m");
    expect(formatConsultDuration(95_000)).toBe("1m 35s");
  });

  it("parses and round-trips preferred model specs", () => {
    const parsed = parsePreferredSpec(
      "codex:gpt-6.3-astra, claude，agy:gemini-2.5-pro\ncodex:gpt-6.3-astra",
    );
    expect(parsed).toEqual([
      { engine: "codex", model: "gpt-6.3-astra" },
      { engine: "claude" },
      { engine: "antigravity", model: "gemini-2.5-pro" },
    ]);
    expect(formatPreferredSpec(parsed)).toBe(
      "codex:gpt-6.3-astra, claude, antigravity:gemini-2.5-pro",
    );
    expect(parsePreferredSpec("   ")).toEqual([]);
    expect(formatPreferredSpec([])).toBe("");
  });

  it("handles unknown custom providers as engine=other", () => {
    expect(parsePreferredSpec("deepseek-r1, other:local-qwen")).toEqual([
      { engine: "other", model: "deepseek-r1" },
      { engine: "other", model: "local-qwen" },
    ]);
  });

  it("detects HTTP 404 consult-not-supported errors", () => {
    expect(isConsultNotSupportedError(new ApiError(404, "Not Found"))).toBe(
      true,
    );
    expect(isConsultNotSupportedError(new ApiError(500, "Server Error"))).toBe(
      false,
    );
    expect(isConsultNotSupportedError(new Error("404: not found"))).toBe(true);
    expect(isConsultNotSupportedError(new Error("network offline"))).toBe(
      false,
    );
  });
});

describe("consultApi HTTP calls", () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    configure("https://hub.example.test", "secret-token");
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("calls GET /api/consult/config with optional bot_id", async () => {
    const payload: ConsultConfigResponse = {
      config: DEFAULT_SECOND_BRAIN_CONFIG,
      is_override: false,
      today_used: 3,
      daily_limit: 20,
    };
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(payload), { status: 200 }),
    );

    const res = await getConsultConfig("bot-42");
    expect(res).toEqual(payload);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://hub.example.test/api/consult/config?bot_id=bot-42",
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({
          Authorization: "Bearer secret-token",
        }),
      }),
    );
  });

  it("calls PUT /api/consult/config with { config } body", async () => {
    const updated = { ...DEFAULT_SECOND_BRAIN_CONFIG, effort: "xhigh" as const };
    const payload: ConsultConfigResponse = {
      config: updated,
      is_override: true,
      today_used: 4,
      daily_limit: 20,
    };
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(payload), { status: 200 }),
    );

    const res = await updateConsultConfig(updated);
    expect(res).toEqual(payload);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://hub.example.test/api/consult/config",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ config: updated }),
      }),
    );
  });

  it("calls GET /api/consult/logs with bounded limit", async () => {
    const payload: ConsultLogsResponse = { logs: [], today_used: 2 };
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(payload), { status: 200 }),
    );

    const res = await listConsultLogs(30);
    expect(res).toEqual(payload);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://hub.example.test/api/consult/logs?limit=30",
      expect.objectContaining({ method: "GET" }),
    );
  });
});

describe("consultProgressStore", () => {
  beforeEach(() => {
    resetConsultProgressStore();
  });

  it("dispatches direct and sequenced consult_progress frames", () => {
    expect(dispatchConsultProgressFrame({ type: "ping" })).toBe(false);

    const directOk = dispatchConsultProgressFrame({
      type: "consult_progress",
      request_id: "req-1",
      terminal_id: "term-1",
      bot_id: "bot-1",
      phase: "started",
      engine: "codex",
      effort: "high",
      duration_ms: 0,
      blind_spots_count: 0,
    });
    expect(directOk).toBe(true);
    expect(
      selectConsultProgressForThread(
        useConsultProgressStore.getState(),
        "term-1",
        "bot-1",
      ),
    ).toMatchObject({
      request_id: "req-1",
      phase: "started",
      engine: "codex",
      effort: "high",
    });

    const envelopedOk = dispatchConsultProgressFrame({
      seq: 99,
      event: {
        type: "consult_progress",
        request_id: "req-1",
        terminal_id: "term-1",
        bot_id: "bot-1",
        phase: "completed",
        engine: "codex",
        model: "gpt-6.3-astra",
        effort: "high",
        duration_ms: 38_000,
        recommendation: "Add transactional lock around config write.",
        blind_spots_count: 2,
      },
    });
    expect(envelopedOk).toBe(true);
    expect(
      selectConsultProgressForThread(
        useConsultProgressStore.getState(),
        "term-1",
        "bot-1",
      ),
    ).toMatchObject({
      request_id: "req-1",
      phase: "completed",
      duration_ms: 38_000,
      blind_spots_count: 2,
    });
  });

  it("isolates sibling threads of the same bot and honors dismissals", () => {
    dispatchConsultProgressFrame({
      type: "consult_progress",
      request_id: "req-a",
      terminal_id: "term-a",
      bot_id: "bot-shared",
      phase: "completed",
      engine: "claude",
      duration_ms: 12_000,
      blind_spots_count: 1,
    });

    // Sibling thread term-b of the same bot must not display term-a's event
    expect(
      selectConsultProgressForThread(
        useConsultProgressStore.getState(),
        "term-b",
        "bot-shared",
      ),
    ).toBeNull();

    // Dismissing req-a hides it for term-a
    dismissConsultProgress("req-a");
    expect(
      selectConsultProgressForThread(
        useConsultProgressStore.getState(),
        "term-a",
        "bot-shared",
      ),
    ).toBeNull();
  });

  it("rejects malformed consult_progress payloads", () => {
    expect(parseConsultProgressEvent({ type: "consult_progress" })).toBeNull();
    expect(
      parseConsultProgressEvent({
        type: "consult_progress",
        request_id: "r1",
        phase: "unknown_phase",
      }),
    ).toBeNull();
  });
});
