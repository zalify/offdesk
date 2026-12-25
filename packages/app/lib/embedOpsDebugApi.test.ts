import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./orchestrationApi", () => ({ orchRequest: vi.fn() }));

import { configure } from "./api";
import { orchRequest } from "./orchestrationApi";
import {
  buildDebugEventsUrl,
  buildDebugSavedPromptsStorageKey,
  createDebugSession,
  deleteDebugSavedPrompt,
  fetchDebugEvents,
  listDebugCustomers,
  loadDebugSavedPrompts,
  saveDebugPrompt,
  sendDebugCorrection,
  sendDebugMessage,
  streamDebugEvents,
} from "./embedOpsApi";

const request = vi.mocked(orchRequest);

function createMemoryStorage(): Pick<Storage, "getItem" | "setItem"> & {
  dump: () => Record<string, string>;
} {
  const data = new Map<string, string>();
  return {
    getItem(key: string) {
      return data.has(key) ? data.get(key)! : null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
    dump() {
      return Object.fromEntries(data.entries());
    },
  };
}

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue(undefined);
  configure("https://hub.example.test", "hub-bearer-secret");
});

afterEach(() => {
  vi.unstubAllGlobals();
  configure("", null);
});

describe("embedOpsDebugApi REST endpoints", () => {
  it("listDebugCustomers encodes spaceId, botId, q, and limit", async () => {
    const ac = new AbortController();
    request.mockResolvedValueOnce({ customers: [] });
    await listDebugCustomers(
      { spaceId: "sp-sales", botId: "bot-1", q: "alex", limit: 25 },
      ac.signal,
    );
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/embed-ops/debug/customers?spaceId=sp-sales&botId=bot-1&q=alex&limit=25",
      undefined,
      ac.signal,
    );

    await listDebugCustomers();
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/embed-ops/debug/customers",
      undefined,
      undefined,
    );
  });

  it("createDebugSession posts synthetic and customer payloads", async () => {
    const syntheticInput = {
      botId: "bot-reply",
      mode: "synthetic" as const,
      scenario: {
        brand: "Jiashun Clothing",
        country: "US",
        stage: "大货装箱后",
        notes: "客户询问海运散货报价",
      },
    };
    await createDebugSession(syntheticInput);
    expect(request).toHaveBeenLastCalledWith(
      "POST",
      "/api/embed-ops/debug/sessions",
      syntheticInput,
      undefined,
    );

    const customerInput = {
      botId: "bot-reply",
      mode: "customer" as const,
      customerId: "cust-88",
      customerName: "Alex",
      threadId: "thr-9",
      channel: "whatsapp",
    };
    await createDebugSession(customerInput);
    expect(request).toHaveBeenLastCalledWith(
      "POST",
      "/api/embed-ops/debug/sessions",
      customerInput,
      undefined,
    );
  });

  it("sendDebugMessage, fetchDebugEvents, and sendDebugCorrection call expected routes", async () => {
    await sendDebugMessage("dbg/sess-1", "请问大货运费怎么算？");
    expect(request).toHaveBeenLastCalledWith(
      "POST",
      "/api/embed-ops/debug/sessions/dbg%2Fsess-1/messages",
      { text: "请问大货运费怎么算？" },
      undefined,
    );

    await fetchDebugEvents("dbg/sess-1", 12);
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/embed-ops/debug/sessions/dbg%2Fsess-1/events?afterSeq=12&stream=0",
      undefined,
      undefined,
    );

    const correctionInput = {
      question: "请问大货运费怎么算？",
      assistantReply: "大约 200 美元。",
      toolSummary: "[completed] read_file: freight.md",
      correction: "大货运费不要提前估，要说装箱完称重核算。",
    };
    await sendDebugCorrection("dbg/sess-1", correctionInput);
    expect(request).toHaveBeenLastCalledWith(
      "POST",
      "/api/embed-ops/debug/sessions/dbg%2Fsess-1/correct",
      correctionInput,
      undefined,
    );
  });

  it("buildDebugEventsUrl constructs query parameters cleanly", () => {
    expect(
      buildDebugEventsUrl("sess-42", { afterSeq: 5, stream: true }),
    ).toBe(
      "https://hub.example.test/api/embed-ops/debug/sessions/sess-42/events?afterSeq=5&stream=1",
    );
    expect(
      buildDebugEventsUrl("sess-42", { afterSeq: -3, stream: false }),
    ).toBe(
      "https://hub.example.test/api/embed-ops/debug/sessions/sess-42/events?afterSeq=0&stream=0",
    );
  });
});

describe("streamDebugEvents SSE client", () => {
  it("streams embed_event frames with Bearer auth and parses chunked JSON payloads", async () => {
    const encoder = new TextEncoder();
    const chunks = [
      'event: embed_event\ndata: {"seq":1,"event":{"type":"user_message","text":"你好"}}\n\n',
      'event: embed_event\ndata: {"seq":2,"event":{"type":"tool_call","tool_call_id":"tc-1","title":"Bash: jiashun check --sku A1","status":"running"}}\n\n',
      'event: embed_event\ndata: {"seq":3,"event":{"type":"agent_message_chunk","text":"装箱完称重核算。"}}\n\n',
      'event: session_status\ndata: {"status":"idle"}\n\n',
    ];

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(encoder.encode(chunk));
        }
        controller.close();
      },
    });

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const receivedEvents: unknown[] = [];
    const statuses: string[] = [];
    let doneCount = 0;

    await new Promise<void>((resolve) => {
      streamDebugEvents(
        "dbg-sess-9",
        {
          onEvent: (item) => receivedEvents.push(item),
          onStatus: (status) => statuses.push(status),
          onDone: () => {
            doneCount += 1;
            resolve();
          },
        },
        { afterSeq: 0, reconnect: false },
      );
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      "https://hub.example.test/api/embed-ops/debug/sessions/dbg-sess-9/events?afterSeq=0&stream=1",
    );
    expect(init.headers).toEqual({
      Accept: "text/event-stream",
      Authorization: "Bearer hub-bearer-secret",
    });

    expect(receivedEvents).toEqual([
      { seq: 1, event: { type: "user_message", text: "你好" } },
      {
        seq: 2,
        event: {
          type: "tool_call",
          tool_call_id: "tc-1",
          title: "Bash: jiashun check --sku A1",
          status: "running",
        },
      },
      {
        seq: 3,
        event: { type: "agent_message_chunk", text: "装箱完称重核算。" },
      },
    ]);
    expect(statuses).toEqual(["idle"]);
    expect(doneCount).toBe(1);
  });

  it("aborts the underlying fetch request when cleanup is called", () => {
    let capturedSignal: AbortSignal | undefined;
    const fetchMock = vi.fn().mockImplementation((_url, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined;
      return new Promise(() => {
        // Pending forever until aborted
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const stop = streamDebugEvents("dbg-abort-1", {}, { reconnect: false });
    expect(capturedSignal).toBeDefined();
    expect(capturedSignal?.aborted).toBe(false);

    stop();
    expect(capturedSignal?.aborted).toBe(true);
  });
});

describe("Debug saved prompts persisted store", () => {
  it("isolates saved prompts by spaceId and botId and persists synthetic & customer contexts", () => {
    const storage = createMemoryStorage();
    const scopeA = { spaceId: "space-sales", botId: "bot-reply" };
    const scopeB = { spaceId: "space-sales", botId: "bot-other" };

    expect(buildDebugSavedPromptsStorageKey(scopeA)).not.toBe(
      buildDebugSavedPromptsStorageKey(scopeB),
    );
    expect(loadDebugSavedPrompts(scopeA, storage)).toEqual([]);

    const saved1 = saveDebugPrompt(
      scopeA,
      {
        id: "p-1",
        question: "大货运费提前帮我估个大概价格吧？",
        mode: "synthetic",
        scenario: {
          brand: "Jiashun Clothing",
          country: "US",
          stage: "大货装箱后",
        },
        createdAt: 1000,
      },
      storage,
    );

    const saved2 = saveDebugPrompt(
      scopeA,
      {
        id: "p-2",
        question: "上次 Alex 订的瑜伽服加单交期多久？",
        mode: "customer",
        customerId: "cust-88",
        customerName: "Alex",
        threadId: "thr-12",
        channel: "whatsapp",
        createdAt: 2000,
      },
      storage,
    );

    expect(saved1.item.label).toBe("大货运费提前帮我估个大概价格吧？");
    expect(saved2.items).toHaveLength(2);
    // Newest first
    expect(saved2.items[0].id).toBe("p-2");
    expect(saved2.items[1].id).toBe("p-1");
    expect(loadDebugSavedPrompts(scopeB, storage)).toEqual([]);

    // Re-saving an identical question+context deduplicates instead of creating duplicate entries
    const deduped = saveDebugPrompt(
      scopeA,
      {
        question: "大货运费提前帮我估个大概价格吧？",
        mode: "synthetic",
        scenario: {
          brand: "Jiashun Clothing",
          country: "US",
          stage: "大货装箱后",
        },
        createdAt: 3000,
      },
      storage,
    );
    expect(deduped.items).toHaveLength(2);
    expect(deduped.items[0].id).toBe("p-1");
    expect(deduped.items[0].createdAt).toBe(3000);

    // Deleting removes only that prompt
    const afterDelete = deleteDebugSavedPrompt(scopeA, "p-2", storage);
    expect(afterDelete.map((p) => p.id)).toEqual(["p-1"]);
    expect(loadDebugSavedPrompts(scopeA, storage).map((p) => p.id)).toEqual([
      "p-1",
    ]);
  });

  it("handles corrupt storage gracefully", () => {
    const storage = createMemoryStorage();
    const scope = { spaceId: "sp-1", botId: "bot-1" };
    storage.setItem(buildDebugSavedPromptsStorageKey(scope), "{not-valid-json");
    expect(loadDebugSavedPrompts(scope, storage)).toEqual([]);
  });
});
