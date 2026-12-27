import { describe, expect, it, vi } from "vitest";
import {
  linkifyTaskRefsInMarkdown,
  parseOpenArtifactHref,
} from "./precisionChatMarkdown";
import {
  getOpenArtifactTypeMeta,
  OPEN_ARTIFACT_TYPES,
  type OpenArtifactInfo,
} from "./openArtifactsApi";
import * as secureTransport from "./secureTransport";
import {
  attachOpenArtifactBroker,
  buildOpenArtifactsEnvelope,
  normalizePublishBatch,
  readOpenArtifactsMessageKind,
} from "./openArtifactsBroker";

describe("Open Artifacts deep links & type catalog", () => {
  it("parses explicit odk://open-artifact/<id> hrefs and rejects invalid values", () => {
    expect(parseOpenArtifactHref("odk://open-artifact/oa_abc12345")).toBe(
      "oa_abc12345",
    );
    expect(parseOpenArtifactHref("odk://item/12")).toBeNull();
    expect(parseOpenArtifactHref("https://example.com/oa_abc12345")).toBeNull();
    expect(parseOpenArtifactHref("odk://open-artifact/../bad")).toBeNull();
  });

  it("linkifies bare odk://open-artifact/<id> URIs while skipping code spans", () => {
    const input =
      "已生成 PPT：odk://open-artifact/oa_9876543210，命令 `odk://open-artifact/oa_ignore123` 保留。";
    const out = linkifyTaskRefsInMarkdown(input);
    expect(out).toContain(
      "[Open Artifact · oa_98765432](odk://open-artifact/oa_9876543210)",
    );
    expect(out).toContain("`odk://open-artifact/oa_ignore123`");
  });

  it("includes all 9 Open Artifacts types with bilingual labels", () => {
    expect(OPEN_ARTIFACT_TYPES).toHaveLength(9);
    for (const id of [
      "slides",
      "design",
      "design-system",
      "whiteboard",
      "sheets",
      "data",
      "docs",
      "motion",
      "page",
    ] as const) {
      const meta = getOpenArtifactTypeMeta(id);
      expect(meta.id).toBe(id);
      expect(meta.labelEn.length).toBeGreaterThan(0);
      expect(meta.labelZh.length).toBeGreaterThan(0);
    }
  });
});

describe("Open Artifacts broker wire protocol", () => {
  it("encodes and decodes @openartifactsai/protocol string envelopes and legacy envelopes", () => {
    const env = buildOpenArtifactsEnvelope("cap_grant", { cap: "sheet", ok: true, gen: 1 });
    expect(env).toEqual({
      openArtifacts: "cap_grant",
      openArtifact: "cap_grant",
      cap: "sheet",
      ok: true,
      gen: 1,
    });

    expect(readOpenArtifactsMessageKind({ openArtifacts: "cap_want", cap: "sheet" })).toBe("cap_want");
    expect(readOpenArtifactsMessageKind({ openArtifact: "cap", id: "1" })).toBe("cap");
    expect(readOpenArtifactsMessageKind({ openArtifacts: true, type: "chrome_report" })).toBe("chrome_report");
    expect(readOpenArtifactsMessageKind({ type: "unrelated" })).toBeNull();
  });

  it("normalizes both PublishBatch maps and legacy writes/deletes payloads", () => {
    const batch = normalizePublishBatch({
      "project/slide1.dc.html": { content: "<h1>Hello</h1>", ifMatch: "abc" },
      "project/old.html": null,
    });
    expect(batch).toEqual({
      writes: { "project/slide1.dc.html": "<h1>Hello</h1>" },
      deletes: ["project/old.html"],
    });

    const legacy = normalizePublishBatch({
      writes: { "a.txt": "ok" },
      deletes: ["b.txt"],
      note: "save",
    });
    expect(legacy).toEqual({
      writes: { "a.txt": "ok" },
      deletes: ["b.txt"],
      note: "save",
    });
  });

  it("grants capabilities with @openartifactsai/protocol envelopes and answers core calls", async () => {
    const posted: Array<{ data: Record<string, unknown>; targetOrigin: string }> = [];
    const mockContentWindow = {
      postMessage: (data: Record<string, unknown>, targetOrigin: string) => {
        posted.push({ data, targetOrigin });
      },
    } as unknown as Window;

    const listeners = new Map<string, Set<EventListener>>();
    const addListener = (type: string, fn: EventListener) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    };
    const removeListener = (type: string, fn: EventListener) => {
      listeners.get(type)?.delete(fn);
    };
    const origWindow = globalThis.window;
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockRejectedValue(new Error("offline")) as unknown as typeof fetch;
    globalThis.window = {
      addEventListener: addListener,
      removeEventListener: removeListener,
    } as unknown as Window & typeof globalThis;

    const mockIframe = {
      contentWindow: mockContentWindow,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLIFrameElement;

    const artifact: OpenArtifactInfo = {
      id: "oa_sheet_123",
      user_id: "u1",
      artifact_type: "sheets",
      title: "Q4 Budget",
      created_at: 1,
      updated_at: 1,
    };

    try {
      const dispose = attachOpenArtifactBroker({
        iframe: mockIframe,
        artifact,
        actor: { id: "u1", name: "Alice" },
        targetOrigin: "https://hub.example.com",
      });

      const sendFromIframe = (data: Record<string, unknown>) => {
        const evt = {
          source: mockContentWindow,
          origin: "https://hub.example.com",
          data,
        } as unknown as MessageEvent;
        for (const fn of listeners.get("message") ?? []) fn(evt);
      };

      sendFromIframe({ openArtifacts: "cap_want", openArtifact: "cap_want", cap: "sheet", protocol: 1 });
      sendFromIframe({ openArtifacts: "cap_want", openArtifact: "cap_want", cap: "artifact", protocol: 1 });
      sendFromIframe({ openArtifacts: "cap_want", openArtifact: "cap_want", cap: "user", protocol: 1 });

      expect(posted.some((p) => p.data.openArtifacts === "chrome_hello" && p.data.clipboard === false)).toBe(true);
      expect(
        posted.some(
          (p) =>
            p.data.openArtifacts === "cap_grant" &&
            p.data.cap === "sheet" &&
            p.data.ok === true &&
            p.data.gen === 1,
        ),
      ).toBe(true);
      expect(
        posted.some(
          (p) =>
            p.data.openArtifacts === "cap_grant" &&
            p.data.cap === "artifact" &&
            (p.data.config as { id?: string })?.id === "oa_sheet_123",
        ),
      ).toBe(true);
      expect(
        posted.some(
          (p) =>
            p.data.openArtifacts === "cap_grant" &&
            p.data.cap === "user" &&
            (p.data.config as { me?: { role?: string } })?.me?.role === "owner",
        ),
      ).toBe(true);

      // Verify core capability responses match @openartifactsai/runtime contracts
      sendFromIframe({ openArtifacts: "cap", id: "c1", cap: "artifact", method: "title", args: [], gen: 1 });
      sendFromIframe({ openArtifacts: "cap", id: "c2", cap: "room", method: "self", args: [], gen: 1 });
      sendFromIframe({ openArtifacts: "cap", id: "c3", cap: "room", method: "peers", args: [], gen: 1 });
      sendFromIframe({ openArtifacts: "cap", id: "c4", cap: "agent", method: "status", args: [], gen: 1 });

      await new Promise((r) => setTimeout(r, 10));

      const reply = (id: string) =>
        posted.find((p) => p.data.openArtifacts === "cap_r" && p.data.id === id)?.data;
      expect(reply("c1")?.result).toBe("Q4 Budget");
      expect(reply("c2")?.result).toBe("peer_u1");
      expect(Array.isArray(reply("c3")?.result)).toBe(true);
      expect(reply("c4")?.result).toEqual({ available: false, busy: false, name: "Agent" });

      dispose();
    } finally {
      globalThis.window = origWindow;
      globalThis.fetch = origFetch;
    }
  });

  it("gets live changes and sends uploads over the encrypted connection when the app serves the editor", async () => {
    const posted: Array<Record<string, unknown>> = [];
    const contentWindow = { postMessage: (data: Record<string, unknown>) => posted.push(data) };
    let onMessage: ((event: MessageEvent) => void) | undefined;
    const socket = { close: vi.fn() } as unknown as WebSocket;
    const openSocket = vi.spyOn(secureTransport, "openSocket").mockReturnValue(socket);
    const secureFetch = vi
      .spyOn(secureTransport, "secureFetch")
      .mockResolvedValue(
        new Response(JSON.stringify({ id: "b1", url: "./_blob/b1", size: 3, mime: "image/png" })),
      );
    const directFetch = vi.fn().mockRejectedValue(new Error("outside the encrypted connection"));
    vi.stubGlobal("fetch", directFetch);
    vi.stubGlobal("window", {
      addEventListener: (_: string, fn: (event: MessageEvent) => void) => (onMessage = fn),
      removeEventListener: vi.fn(),
    });
    const origin = "offdesk-oa://oa-1";
    const dispose = attachOpenArtifactBroker({
      iframe: {
        contentWindow,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      } as unknown as HTMLIFrameElement,
      artifact: { id: "oa_1", artifact_type: "slides", title: "Deck" } as OpenArtifactInfo,
      actor: { id: "u1", name: "Alice" },
      targetOrigin: origin,
      frameToken: "tok",
      encryptedOnly: true,
    });
    try {
      expect(openSocket.mock.calls[0]?.[0]).toMatch(/\/ws\/open-artifacts\/oa_1\/events$/);
      const change = { kind: "files", payload: { changed: ["project/s1.html"] } };
      socket.onmessage?.({ data: JSON.stringify(change) } as MessageEvent);
      expect(posted).toContainEqual(
        expect.objectContaining({
          openArtifacts: "cap_ev",
          cap: "artifact",
          event: "files",
          data: change.payload,
        }),
      );
      const send = (data: Record<string, unknown>) =>
        onMessage?.({ source: contentWindow, origin, data } as unknown as MessageEvent);
      send({ openArtifacts: "cap_want", cap: "assets", protocol: 1 });
      send({
        openArtifacts: "cap",
        id: "up",
        cap: "assets",
        method: "upload",
        args: [new Blob([new Uint8Array([1, 2, 255])], { type: "image/png" })],
        gen: 1,
      });
      await vi.waitFor(() =>
        expect(posted).toContainEqual(expect.objectContaining({ openArtifacts: "cap_r", id: "up" })),
      );
      expect(secureFetch).toHaveBeenCalledWith(
        "POST",
        "/api/open-artifacts/oa_1/blobs?base64_mime=image%2Fpng",
        "AQL/",
      );
      expect(directFetch).not.toHaveBeenCalled();
    } finally {
      dispose();
      expect(socket.close).toHaveBeenCalled();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });

  it("routes private OA page window.offdesk.sendPrompt and notify strictly from matching iframe", () => {
    let onMessage: ((event: MessageEvent) => void) | undefined;
    vi.stubGlobal("window", {
      addEventListener: (name: string, fn: (event: MessageEvent) => void) => {
        if (name === "message") onMessage = fn;
      },
      removeEventListener: vi.fn(),
    });
    const deliver = (event: { source: Window; origin: string; data: Record<string, unknown> }) => {
      onMessage?.(event as unknown as MessageEvent);
    };
    const contentWindow = { postMessage: vi.fn() } as unknown as Window;
    const otherWindow = { postMessage: vi.fn() } as unknown as Window;
    const onSendToAgent = vi.fn();
    const onNotify = vi.fn();
    const origin = "https://hub.example.com";
    const dispose = attachOpenArtifactBroker({
      iframe: {
        contentWindow,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      } as unknown as HTMLIFrameElement,
      artifact: { id: "oa_page_1", artifact_type: "page", title: "Pricing Board" } as OpenArtifactInfo,
      actor: { id: "u1", name: "Alice" },
      targetOrigin: origin,
      frameToken: "tok",
      onSendToAgent,
      onNotify,
    });
    try {
      // Untrusted source or origin is strictly ignored.
      deliver({
        source: otherWindow,
        origin,
        data: { __offdesk_oa_page_bridge: true, action: "sendPrompt", text: "Spoofed" },
      });
      deliver({
        source: contentWindow,
        origin: "https://evil.example.com",
        data: { __offdesk_oa_page_bridge: true, action: "sendPrompt", text: "Evil origin" },
      });
      expect(onSendToAgent).not.toHaveBeenCalled();

      // Matching authenticated frame routes sendPrompt and notify cleanly.
      deliver({
        source: contentWindow,
        origin,
        data: { __offdesk_oa_page_bridge: true, action: "sendPrompt", text: "Approve layout B" },
      });
      expect(onSendToAgent).toHaveBeenCalledWith(
        "[Artifact: Pricing Board (page) odk://open-artifact/oa_page_1] Approve layout B",
      );

      deliver({
        source: contentWindow,
        origin,
        data: { __offdesk_oa_page_bridge: true, action: "notify", text: "Copied spec" },
      });
      expect(onNotify).toHaveBeenCalledWith("Copied spec");
    } finally {
      dispose();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });
});
