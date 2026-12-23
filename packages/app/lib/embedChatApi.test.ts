import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EmbedApiError,
  addEmbedMemory,
  clearEmbedToken,
  createEmbedConsult,
  createSseParser,
  fetchEmbedOutputBlob,
  fileToBase64,
  forgetEmbedMemory,
  getEmbedConsult,
  getEmbedToken,
  listEmbedConsultTargets,
  listEmbedConsults,
  listEmbedMemories,
  onEmbedAuthExpired,
  redeemEmbedSsoCode,
  resetEmbedAuthStateForTests,
  resolveEmbedSession,
  searchEmbedMemories,
  setEmbedToken,
  subscribeEmbedEvents,
  triggerBlobDownload,
} from "./embedChatApi";
import { buildEmbedChatItems, splitMarkdownCodeBlocks } from "./embedTranscript";

describe("embedChatApi memory-first JWT store", () => {
  const originalSessionStorage = Object.getOwnPropertyDescriptor(
    globalThis,
    "sessionStorage",
  );
  const originalLocalStorage = Object.getOwnPropertyDescriptor(
    globalThis,
    "localStorage",
  );

  beforeEach(() => {
    resetEmbedAuthStateForTests();
  });

  afterEach(() => {
    resetEmbedAuthStateForTests();
    if (originalSessionStorage) {
      Object.defineProperty(globalThis, "sessionStorage", originalSessionStorage);
    } else {
      delete (globalThis as Record<string, unknown>).sessionStorage;
    }
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, "localStorage", originalLocalStorage);
    } else {
      delete (globalThis as Record<string, unknown>).localStorage;
    }
    vi.restoreAllMocks();
  });

  it("stores JWT in memory even when sessionStorage throws SecurityError and never touches localStorage", () => {
    const localStorageGet = vi.fn(() => {
      throw new Error("localStorage must never be accessed");
    });
    const localStorageSet = vi.fn(() => {
      throw new Error("localStorage must never be accessed");
    });
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: localStorageGet,
        setItem: localStorageSet,
        removeItem: localStorageSet,
      },
    });
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      get() {
        throw new DOMException("Storage blocked in third-party iframe", "SecurityError");
      },
    });

    expect(() => setEmbedToken("jwt-memory-123")).not.toThrow();
    expect(getEmbedToken()).toBe("jwt-memory-123");
    expect(() => clearEmbedToken()).not.toThrow();
    expect(getEmbedToken()).toBeNull();
    expect(localStorageGet).not.toHaveBeenCalled();
    expect(localStorageSet).not.toHaveBeenCalled();
  });
});

describe("embedChatApi HTTP & 401 auth expiration", () => {
  beforeEach(() => {
    resetEmbedAuthStateForTests();
  });

  afterEach(() => {
    resetEmbedAuthStateForTests();
    vi.restoreAllMocks();
  });

  it("redeems SSO code and invokes onAuthExpired once per token epoch on 401", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            token: "jwt-epoch-1",
            expiresIn: 3600,
            user: {
              id: "u1",
              displayName: "Agent",
              externalUserId: "ext1",
              tenantId: "t1",
            },
            botHandle: "sales",
            allowedOrigins: ["https://kitik.yunzhua.cc"],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "expired" }), { status: 401 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "expired again" }), { status: 401 }),
      );

    vi.stubGlobal("fetch", fetchMock);

    const expiredHandler = vi.fn();
    onEmbedAuthExpired(expiredHandler);

    const redeemed = await redeemEmbedSsoCode("one-time-code");
    expect(redeemed.token).toBe("jwt-epoch-1");
    expect(getEmbedToken()).toBe("jwt-epoch-1");

    await expect(resolveEmbedSession({ customerId: "c1" })).rejects.toBeInstanceOf(
      EmbedApiError,
    );
    await expect(resolveEmbedSession({ customerId: "c1" })).rejects.toBeInstanceOf(
      EmbedApiError,
    );

    // Invoked only once per token epoch
    expect(expiredHandler).toHaveBeenCalledTimes(1);

    // New token resets epoch -> next 401 notifies again
    setEmbedToken("jwt-epoch-2");
    fetchMock.mockResolvedValueOnce(new Response("unauthorized", { status: 401 }));
    await expect(resolveEmbedSession({ customerId: "c1" })).rejects.toThrow();
    expect(expiredHandler).toHaveBeenCalledTimes(2);
  });
});

describe("embedChatApi SSE streaming parser & subscription", () => {
  beforeEach(() => {
    resetEmbedAuthStateForTests();
    setEmbedToken("jwt-sse");
  });

  afterEach(() => {
    resetEmbedAuthStateForTests();
    vi.restoreAllMocks();
  });

  it("parses split SSE chunks across lines and ignores comment heartbeats", () => {
    const parser = createSseParser();
    const frames1 = parser.push(": keepalive\n\nevent: agent_event\nid: 5\ndata: {\"type\":");
    expect(frames1).toEqual([]);

    const frames2 = parser.push(
      "\"agent_message_chunk\",\"text\":\"hello\"}\n\nevent: session_status\r\ndata: {\"status\":\"idle\"}\r\n\r\n",
    );
    expect(frames2).toEqual([
      {
        event: "agent_event",
        id: "5",
        data: '{"type":"agent_message_chunk","text":"hello"}',
      },
      {
        event: "session_status",
        data: '{"status":"idle"}',
      },
    ]);
  });

  it("streams agent_event and session_status over fetch with Bearer header", async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'event: agent_event\nid: 10\ndata: {"type":"agent_message_chunk","text":"Hi"}\n\n',
          ),
        );
        controller.enqueue(
          encoder.encode('event: session_status\ndata: {"status":"working"}\n\n'),
        );
        controller.close();
      },
    });

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const receivedEvents: unknown[] = [];
    const receivedStatuses: string[] = [];

    const unsub = subscribeEmbedEvents(
      "sess_1",
      9,
      {
        onEvent: (item) => receivedEvents.push(item),
        onStatus: (status) => receivedStatuses.push(status),
      },
      { reconnect: false },
    );

    await vi.waitFor(() => {
      expect(receivedEvents).toHaveLength(1);
      expect(receivedStatuses).toEqual(["working"]);
    });

    expect(receivedEvents[0]).toEqual({
      seq: 10,
      event: { type: "agent_message_chunk", text: "Hi" },
    });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/embed/sessions/sess_1/events?from_seq=9&stream=1");
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      "Bearer jwt-sse",
    );
    unsub();
  });

  it("calls onAuthExpired and does not reconnect when SSE returns 401", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("Unauthorized", { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);

    const onAuthExpired = vi.fn();
    const globalExpired = vi.fn();
    onEmbedAuthExpired(globalExpired);

    const unsub = subscribeEmbedEvents("sess_2", 0, { onAuthExpired });
    await vi.waitFor(() => {
      expect(onAuthExpired).toHaveBeenCalledTimes(1);
    });
    expect(globalExpired).toHaveBeenCalledTimes(1);
    unsub();
  });
});

describe("embedChatApi Blob download & base64 upload helpers", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("fetches output blob with Bearer auth and triggers <a download> without navigating", async () => {
    setEmbedToken("jwt-dl");
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { "Content-Type": "application/pdf" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:fake-url");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    const res = await fetchEmbedOutputBlob("sess_9", "quote.pdf");
    expect(res.mime).toBe("application/pdf");
    expect(res.url).toBe("blob:fake-url");
    expect(createObjectURL).toHaveBeenCalledTimes(1);

    const click = vi.fn();
    const remove = vi.fn();
    const fakeAnchor = {
      href: "",
      download: "",
      rel: "",
      style: { display: "" },
      click,
      remove,
    };
    const appendChild = vi.fn();
    vi.stubGlobal("document", {
      createElement: vi.fn(() => fakeAnchor),
      body: { appendChild },
    });

    vi.useFakeTimers();
    triggerBlobDownload(res.blob, "quote.pdf");
    expect(fakeAnchor.download).toBe("quote.pdf");
    expect(fakeAnchor.href).toBe("blob:fake-url");
    expect(appendChild).toHaveBeenCalledWith(fakeAnchor);
    expect(click).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1100);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:fake-url");
    vi.useRealTimers();
  });

  it("encodes binary Blobs to pure base64", async () => {
    const blob = new Blob(["Hello Offdesk!"], { type: "text/plain" });
    const b64 = await fileToBase64(blob);
    expect(b64).toBe(btoa("Hello Offdesk!"));
  });
});

describe("embedTranscript reducers & fenced code splitter", () => {
  it("groups thoughts, tool updates, and assistant chunks cleanly", () => {
    const items = buildEmbedChatItems([
      { seq: 1, event: { type: "user_message", text: "Check invoice" } },
      { seq: 2, event: { type: "thought_chunk", text: "Step 1. " } },
      { seq: 3, event: { type: "thought_chunk", text: "Step 2." } },
      {
        seq: 4,
        event: {
          type: "tool_call",
          tool_call_id: "tc_1",
          title: "kitik_read",
          status: "running",
        },
      },
      {
        seq: 5,
        event: {
          type: "tool_call_update",
          tool_call_id: "tc_1",
          status: "completed",
          content: "OK",
        },
      },
      { seq: 6, event: { type: "agent_message_chunk", text: "Done: " } },
      { seq: 7, event: { type: "agent_message_chunk", text: "`paid`" } },
    ]);

    expect(items).toEqual([
      { kind: "user", id: "user-1", text: "Check invoice" },
      { kind: "thought", id: "thought-2", text: "Step 1. Step 2." },
      {
        kind: "tools",
        id: "tools-4",
        steps: [
          {
            toolCallId: "tc_1",
            title: "kitik_read",
            kind: undefined,
            status: "completed",
            content: "OK",
          },
        ],
      },
      { kind: "assistant", id: "assistant-6", text: "Done: `paid`" },
    ]);
  });

  it("splits markdown into prose and fenced code blocks including streaming unclosed fences", () => {
    const segments = splitMarkdownCodeBlocks(
      "Intro text\n```ts\nconst x = 1;\n```\nOutro\n```bash\necho hi",
    );
    expect(segments).toEqual([
      { kind: "prose", content: "Intro text" },
      { kind: "code", lang: "ts", code: "const x = 1;", closed: true },
      { kind: "prose", content: "Outro" },
      { kind: "code", lang: "bash", code: "echo hi", closed: false },
    ]);
  });
});

describe("embedChatApi consult & customer Memory v2 endpoints", () => {
  beforeEach(() => {
    resetEmbedAuthStateForTests();
    setEmbedToken("jwt-embed-v2");
  });

  afterEach(() => {
    resetEmbedAuthStateForTests();
    vi.restoreAllMocks();
  });

  it("calls consult targets, create, list, and detail endpoints with Bearer auth", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            targets: [
              {
                id: "bot-81b4",
                handle: "bot-81b4",
                name: "订单跟进助手",
                role: "只读核查",
                spaceId: "sp-sales",
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            consult: {
              id: "c1",
              sessionId: "sess/1",
              customerId: "cust_1",
              customerName: "Alex",
              targetBotId: "bot-81b4",
              targetBotHandle: "bot-81b4",
              questionText: "货期确认？",
              replyText: "预计下周三出货",
              status: "replied",
              createdAt: 1000,
              repliedAt: 1200,
            },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ consults: [] }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            consult: {
              id: "c1",
              sessionId: "sess/1",
              customerId: "cust_1",
              customerName: "Alex",
              targetBotId: "bot-81b4",
              targetBotHandle: "bot-81b4",
              questionText: "货期确认？",
              replyText: "预计下周三出货",
              status: "replied",
              createdAt: 1000,
              repliedAt: 1200,
            },
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const targets = await listEmbedConsultTargets("sess/1");
    expect(targets.targets).toHaveLength(1);
    expect(fetchMock.mock.calls[0][0]).toBe(
      "/api/embed/sessions/sess%2F1/consult/targets",
    );

    const created = await createEmbedConsult("sess/1", {
      targetHandle: "bot-81b4",
      question: "货期确认？",
      customerId: "cust_1",
      waitTimeoutMs: 15000,
    });
    expect(created.consult.replyText).toBe("预计下周三出货");
    expect(fetchMock.mock.calls[1][0]).toBe(
      "/api/embed/sessions/sess%2F1/consult",
    );

    await listEmbedConsults("sess/1");
    expect(fetchMock.mock.calls[2][0]).toBe(
      "/api/embed/sessions/sess%2F1/consults",
    );

    await getEmbedConsult("sess/1", "c1");
    expect(fetchMock.mock.calls[3][0]).toBe(
      "/api/embed/sessions/sess%2F1/consult/c1",
    );
  });

  it("calls customer-scoped Memory v2 list, search, add, and forget endpoints", async () => {
    const sampleMem = {
      id: "m1",
      bot_id: "bot-mother",
      topic: "报价",
      text: "SKU-88 报 $3.90 EXW",
      created_at: 1000,
      updated_at: 1000,
      forgotten_at: null,
      scope_key: "customer:cust_1",
    };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ scopeKey: "customer:cust_1", memories: [sampleMem] }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ scopeKey: "customer:cust_1", memories: [sampleMem] }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ scopeKey: "customer:cust_1", memory: sampleMem }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            scopeKey: "customer:cust_1",
            memory: { ...sampleMem, forgotten_at: 2000 },
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const listed = await listEmbedMemories("sess_1", {
      topic: "报价",
      includeGlobal: true,
    });
    expect(listed.scopeKey).toBe("customer:cust_1");
    expect(fetchMock.mock.calls[0][0]).toBe(
      "/api/embed/sessions/sess_1/memories?topic=%E6%8A%A5%E4%BB%B7&include_global=1",
    );

    const found = await searchEmbedMemories("sess_1", "SKU-88", {
      limit: 10,
      scope: "customer",
    });
    expect(found.memories).toHaveLength(1);
    expect(fetchMock.mock.calls[1][0]).toBe(
      "/api/embed/sessions/sess_1/memories/search?q=SKU-88&limit=10&scope=customer",
    );

    const added = await addEmbedMemory("sess_1", {
      topic: " 报价 ",
      text: " SKU-88 报 $3.90 EXW ",
      pinned: true,
    });
    expect(added.memory.id).toBe("m1");
    expect(fetchMock.mock.calls[2][0]).toBe(
      "/api/embed/sessions/sess_1/memories",
    );

    const forgotten = await forgetEmbedMemory("sess_1", "m1");
    expect(forgotten.memory.forgotten_at).toBe(2000);
    expect(fetchMock.mock.calls[3][0]).toBe(
      "/api/embed/sessions/sess_1/memories/m1/forget",
    );
  });
});
