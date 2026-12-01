import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDeflateRawV1Session } from "./attachCompression";

const secureMock = vi.hoisted(() => ({
  enabled: false,
  openSocket: vi.fn<(url: string) => WebSocket>(),
}));

vi.mock("./secureTransport", () => ({
  isSecureConnection: () => secureMock.enabled,
  openSocket: (url: string) => secureMock.openSocket(url),
}));

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readonly url: string;
  readonly protocol = "";
  readonly extensions = "";

  readyState = 0;
  binaryType: BinaryType = "blob";
  bufferedAmount = 0;

  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;

  sent: Array<string | ArrayBufferLike | Blob | ArrayBufferView> = [];
  closeCalls: Array<{ code?: number; reason?: string }> = [];

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(data: string | ArrayBufferLike | Blob | ArrayBufferView) {
    if (this.readyState !== 1) {
      throw new DOMException("FakeWebSocket is not open", "InvalidStateError");
    }
    this.sent.push(data);
  }

  close(code?: number, reason?: string) {
    this.closeCalls.push({ code, reason });
    if (this.readyState === 3) return;
    this.readyState = 3;
    const ev = new Event("close") as CloseEvent;
    Object.defineProperties(ev, {
      code: { value: code ?? 1000 },
      reason: { value: reason ?? "" },
      wasClean: { value: (code ?? 1000) === 1000 },
    });
    this.onclose?.(ev);
  }

  emitOpen() {
    this.readyState = 1;
    this.onopen?.(new Event("open"));
  }

  emitText(text: string) {
    this.onmessage?.(new MessageEvent("message", { data: text }));
  }

  emitBinary(buf: ArrayBuffer) {
    this.onmessage?.(new MessageEvent("message", { data: buf }));
  }

  emitErrorAndClose(code = 1006) {
    this.onerror?.(new Event("error"));
    if (this.readyState === 3) return;
    this.readyState = 3;
    const ev = new Event("close") as CloseEvent;
    Object.defineProperties(ev, {
      code: { value: code },
      reason: { value: "" },
      wasClean: { value: false },
    });
    this.onclose?.(ev);
  }
}

function makeMuxBinaryFrame(channel: number, payload: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(2 + payload.byteLength);
  const view = new DataView(buf);
  view.setUint16(0, channel, false); // big-endian u16
  new Uint8Array(buf, 2).set(payload);
  return buf;
}

describe("muxTerminalSocket", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeWebSocket.instances = [];
    secureMock.enabled = false;
    secureMock.openSocket.mockReset();
    secureMock.openSocket.mockImplementation(
      (url: string) => new FakeWebSocket(url) as unknown as WebSocket,
    );
    vi.stubGlobal("WebSocket", FakeWebSocket);
  });

  afterEach(async () => {
    const mod = await import("./muxTerminalSocket");
    mod.__resetTerminalMuxForTest();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("multiplexes multiple terminals over one /ws/terminals-mux socket with binary demux and text forwarding", async () => {
    const { openTerminalSocket } = await import("./muxTerminalSocket");

    const ws1 = openTerminalSocket(
      "wss://hub.example/ws/terminal/m1/t1?token=tok&device_id=dev1&compress=deflate-raw-v1",
    );
    ws1.binaryType = "arraybuffer";
    const ws2 = openTerminalSocket(
      "wss://hub.example/ws/terminal/m1/t2?token=tok&device_id=dev1",
    );
    ws2.binaryType = "blob";

    // Only ONE underlying mux WS created, with token + device_id (and without compress).
    expect(FakeWebSocket.instances).toHaveLength(1);
    const mux = FakeWebSocket.instances[0];
    expect(mux.url).toBe("wss://hub.example/ws/terminals-mux?token=tok&device_id=dev1");
    expect(mux.binaryType).toBe("arraybuffer");

    const onOpen1 = vi.fn();
    const onMsg1 = vi.fn();
    ws1.onopen = onOpen1;
    ws1.onmessage = onMsg1;

    const onOpen2 = vi.fn();
    const onMsg2 = vi.fn();
    ws2.onopen = onOpen2;
    ws2.onmessage = onMsg2;

    // Underlying mux WS opens → client sends open frames for both channels.
    mux.emitOpen();
    expect(mux.sent.map((s) => JSON.parse(s as string))).toEqual([
      {
        type: "open",
        channel: 1,
        machine_id: "m1",
        terminal_id: "t1",
        compress: "deflate-raw-v1",
      },
      {
        type: "open",
        channel: 2,
        machine_id: "m1",
        terminal_id: "t2",
      },
    ]);

    // Logical sockets stay CONNECTING until server sends "opened".
    expect(ws1.readyState).toBe(0);
    expect(ws2.readyState).toBe(0);

    // Hub opens channel 1 with deflate-raw-v1 → fires onopen + synthetic compression_enabled ack.
    const compressionSession = createDeflateRawV1Session({});
    ws1.onmessage = (ev) => {
      onMsg1(ev);
      if (typeof ev.data === "string") {
        compressionSession.handleText(ev.data);
      }
    };

    mux.emitText(JSON.stringify({ type: "opened", channel: 1, compression: "deflate-raw-v1" }));
    expect(ws1.readyState).toBe(1);
    expect(onOpen1).toHaveBeenCalledOnce();
    expect(onMsg1).toHaveBeenCalledOnce();
    expect(JSON.parse(onMsg1.mock.calls[0][0].data as string)).toEqual({
      type: "compression_enabled",
      algo: "deflate-raw-v1",
    });
    expect(compressionSession.active).toBe(true);

    // Hub opens channel 2 without compression → fires onopen, NO synthetic ack.
    mux.emitText(JSON.stringify({ type: "opened", channel: 2 }));
    expect(ws2.readyState).toBe(1);
    expect(onOpen2).toHaveBeenCalledOnce();
    expect(onMsg2).not.toHaveBeenCalled();

    // Client → Hub text forwarding wraps parsed JSON in {type:"msg", channel, payload}.
    ws1.send(JSON.stringify({ type: "input", data: "ls\r" }));
    ws2.send(JSON.stringify({ type: "resize", cols: 120, rows: 40 }));
    expect(mux.sent.slice(2).map((s) => JSON.parse(s as string))).toEqual([
      { type: "msg", channel: 1, payload: { type: "input", data: "ls\r" } },
      { type: "msg", channel: 2, payload: { type: "resize", cols: 120, rows: 40 } },
    ]);

    // Hub → Client text forwarding delivers JSON.stringify(payload) to the right channel.
    mux.emitText(
      JSON.stringify({
        type: "msg",
        channel: 2,
        payload: { type: "title", title: "vim" },
      }),
    );
    expect(onMsg2).toHaveBeenCalledTimes(1);
    expect(JSON.parse(onMsg2.mock.calls[0][0].data as string)).toEqual({
      type: "title",
      title: "vim",
    });

    // Hub → Client binary demux: [u16 BE channel_id][PTY bytes]
    const bytes1 = new Uint8Array([0x1b, 0x5b, 0x33, 0x31, 0x6d]);
    mux.emitBinary(makeMuxBinaryFrame(1, bytes1));
    expect(onMsg1).toHaveBeenCalledTimes(2);
    const recv1 = onMsg1.mock.calls[1][0].data;
    expect(recv1).toBeInstanceOf(ArrayBuffer);
    expect(new Uint8Array(recv1 as ArrayBuffer)).toEqual(bytes1);

    const bytes2 = new Uint8Array([72, 105]);
    mux.emitBinary(makeMuxBinaryFrame(2, bytes2));
    expect(onMsg2).toHaveBeenCalledTimes(2);
    const recv2 = onMsg2.mock.calls[1][0].data;
    expect(recv2).toBeInstanceOf(Blob);
    expect(new Uint8Array(await (recv2 as Blob).arrayBuffer())).toEqual(bytes2);
  });

  it("separates mux pools by origin, token, and device_id", async () => {
    const { openTerminalSocket } = await import("./muxTerminalSocket");

    openTerminalSocket("wss://hub-a.example/ws/terminal/m1/t1?token=a&device_id=d1");
    openTerminalSocket("wss://hub-a.example/ws/terminal/m1/t2?token=b&device_id=d1");
    openTerminalSocket("wss://hub-b.example/ws/terminal/m1/t3?token=a&device_id=d1");

    expect(FakeWebSocket.instances).toHaveLength(3);
    expect(FakeWebSocket.instances.map((w) => w.url)).toEqual([
      "wss://hub-a.example/ws/terminals-mux?token=a&device_id=d1",
      "wss://hub-a.example/ws/terminals-mux?token=b&device_id=d1",
      "wss://hub-b.example/ws/terminals-mux?token=a&device_id=d1",
    ]);
  });

  it("falls back seamlessly to direct WebSockets when /ws/terminals-mux fails before opening", async () => {
    const { openTerminalSocket } = await import("./muxTerminalSocket");

    const url1 = "wss://old-hub.example/ws/terminal/m1/t1?token=tok";
    const url2 = "wss://old-hub.example/ws/terminal/m1/t2?token=tok";

    const ws1 = openTerminalSocket(url1);
    ws1.binaryType = "arraybuffer";
    const onOpen1 = vi.fn();
    const onMsg1 = vi.fn();
    ws1.onopen = onOpen1;
    ws1.onmessage = onMsg1;

    // First socket is the mux attempt.
    expect(FakeWebSocket.instances).toHaveLength(1);
    const mux = FakeWebSocket.instances[0];
    expect(mux.url).toBe("wss://old-hub.example/ws/terminals-mux?token=tok");

    // Simulate 404 / handshake failure before mux ever opens.
    mux.emitErrorAndClose(1006);

    // Pending logical socket seamlessly falls back to direct openSocket(url1).
    expect(secureMock.openSocket).toHaveBeenCalledTimes(1);
    expect(secureMock.openSocket).toHaveBeenCalledWith(url1);
    const direct1 = FakeWebSocket.instances[1];
    expect(direct1.url).toBe(url1);
    expect(direct1.binaryType).toBe("arraybuffer");

    direct1.emitOpen();
    expect(ws1.readyState).toBe(1);
    expect(onOpen1).toHaveBeenCalledOnce();

    ws1.send(JSON.stringify({ type: "input", data: "hi" }));
    expect(direct1.sent).toEqual([JSON.stringify({ type: "input", data: "hi" })]);

    const payload = new Uint8Array([65, 66]).buffer;
    direct1.emitBinary(payload);
    expect(onMsg1).toHaveBeenCalledOnce();
    expect(new Uint8Array(onMsg1.mock.calls[0][0].data as ArrayBuffer)).toEqual(
      new Uint8Array([65, 66]),
    );

    // Future sockets on the same origin skip /ws/terminals-mux and go straight to direct.
    const ws2 = openTerminalSocket(url2);
    expect(secureMock.openSocket).toHaveBeenCalledTimes(2);
    expect(secureMock.openSocket).toHaveBeenLastCalledWith(url2);
    const direct2 = FakeWebSocket.instances[2];
    expect(direct2.url).toBe(url2);
    direct2.emitOpen();
    expect(ws2.readyState).toBe(1);
  });

  it("closes all active logical sockets on underlying mux drop and reconnects on a fresh mux WS", async () => {
    const { openTerminalSocket } = await import("./muxTerminalSocket");

    const ws1 = openTerminalSocket("wss://hub.example/ws/terminal/m1/t1?token=tok");
    const ws2 = openTerminalSocket("wss://hub.example/ws/terminal/m1/t2?token=tok");
    const onClose1 = vi.fn();
    const onClose2 = vi.fn();
    ws1.onclose = onClose1;
    ws2.onclose = onClose2;

    const mux1 = FakeWebSocket.instances[0];
    mux1.emitOpen();
    mux1.emitText(JSON.stringify({ type: "opened", channel: 1 }));
    mux1.emitText(JSON.stringify({ type: "opened", channel: 2 }));
    expect(ws1.readyState).toBe(1);
    expect(ws2.readyState).toBe(1);

    // Underlying mux WS drops unexpectedly.
    mux1.emitErrorAndClose(1006);
    expect(ws1.readyState).toBe(3);
    expect(ws2.readyState).toBe(3);
    expect(onClose1).toHaveBeenCalledOnce();
    expect(onClose2).toHaveBeenCalledOnce();

    // Reconnecting opens a brand-new /ws/terminals-mux WS (origin is NOT marked unsupported).
    const ws3 = openTerminalSocket("wss://hub.example/ws/terminal/m1/t1?token=tok");
    expect(FakeWebSocket.instances).toHaveLength(2);
    const mux2 = FakeWebSocket.instances[1];
    expect(mux2.url).toBe("wss://hub.example/ws/terminals-mux?token=tok");
    mux2.emitOpen();
    mux2.emitText(JSON.stringify({ type: "opened", channel: 1 }));
    expect(ws3.readyState).toBe(1);
  });

  it("enforces 10s CONNECTING watchdog for both muxed and direct fallback sockets", async () => {
    const { openTerminalSocket } = await import("./muxTerminalSocket");

    // 1) Muxed logical socket whose server never replies "opened".
    const wsMux = openTerminalSocket("wss://hub.example/ws/terminal/m1/t1");
    const onCloseMux = vi.fn();
    wsMux.onclose = onCloseMux;

    const mux = FakeWebSocket.instances[0];
    mux.emitOpen();

    vi.advanceTimersByTime(9_999);
    expect(wsMux.readyState).toBe(0);
    expect(onCloseMux).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(wsMux.readyState).toBe(3);
    expect(onCloseMux).toHaveBeenCalledOnce();
    expect(JSON.parse(mux.sent[mux.sent.length - 1] as string)).toEqual({
      type: "close",
      channel: 1,
    });

    // 2) Direct fallback socket stuck in CONNECTING for 10s.
    const wsDirect = openTerminalSocket("wss://fallback.example/ws/terminal/m1/t2");
    const onCloseDirect = vi.fn();
    wsDirect.onclose = onCloseDirect;

    const failedMux = FakeWebSocket.instances[1];
    failedMux.emitErrorAndClose(1006); // switches wsDirect to direct mode
    const direct = FakeWebSocket.instances[2];
    expect(direct.readyState).toBe(0);

    vi.advanceTimersByTime(10_000);
    expect(wsDirect.readyState).toBe(3);
    expect(onCloseDirect).toHaveBeenCalledOnce();
    expect(direct.closeCalls).toHaveLength(1);
  });

  it("tears down idle mux WS after 5s grace period and cancels teardown if a new channel opens", async () => {
    const { openTerminalSocket } = await import("./muxTerminalSocket");

    const ws1 = openTerminalSocket("wss://hub.example/ws/terminal/m1/t1");
    const mux = FakeWebSocket.instances[0];
    mux.emitOpen();
    mux.emitText(JSON.stringify({ type: "opened", channel: 1 }));

    ws1.close();
    expect(ws1.readyState).toBe(3);
    expect(JSON.parse(mux.sent[mux.sent.length - 1] as string)).toEqual({
      type: "close",
      channel: 1,
    });

    // Still open after 4s; attaching a new channel cancels idle teardown.
    vi.advanceTimersByTime(4_000);
    expect(mux.readyState).toBe(1);

    const ws2 = openTerminalSocket("wss://hub.example/ws/terminal/m1/t2");
    expect(FakeWebSocket.instances).toHaveLength(1); // reused!
    mux.emitText(JSON.stringify({ type: "opened", channel: 2 }));
    expect(ws2.readyState).toBe(1);

    vi.advanceTimersByTime(5_000);
    expect(mux.readyState).toBe(1); // not closed because ws2 is active

    // Server closes channel 2 → 5s later mux WS closes cleanly.
    const onClose2 = vi.fn();
    ws2.onclose = onClose2;
    mux.emitText(JSON.stringify({ type: "closed", channel: 2, reason: "pty_exited" }));
    expect(ws2.readyState).toBe(3);
    expect(onClose2).toHaveBeenCalledOnce();

    vi.advanceTimersByTime(4_999);
    expect(mux.readyState).toBe(1);
    vi.advanceTimersByTime(1);
    expect(mux.readyState).toBe(3);
    expect(mux.closeCalls).toEqual([{ code: 1000, reason: undefined }]);
  });

  it("passes straight through to openSocket when SecureSocket transport is active", async () => {
    const { openTerminalSocket } = await import("./muxTerminalSocket");
    secureMock.enabled = true;

    const fakeSecure = { readyState: 0, close: vi.fn() } as unknown as WebSocket;
    secureMock.openSocket.mockReturnValue(fakeSecure);

    const url = "wss://paired.example/ws/terminal/m1/t1?device_id=phone";
    const result = openTerminalSocket(url);

    expect(result).toBe(fakeSecure);
    expect(secureMock.openSocket).toHaveBeenCalledWith(url);
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it("probes mux liveness on online wake and closes dead socket if no pong arrives within 2s", async () => {
    const onlineListeners: Array<() => void> = [];
    const origWindow = globalThis.window;
    Object.defineProperty(globalThis, "window", {
      value: {
        addEventListener: (type: string, fn: () => void) => {
          if (type === "online") onlineListeners.push(fn);
        },
        removeEventListener: (type: string, fn: () => void) => {
          if (type === "online") {
            const idx = onlineListeners.indexOf(fn);
            if (idx >= 0) onlineListeners.splice(idx, 1);
          }
        },
      },
      configurable: true,
      writable: true,
    });

    try {
      const { openTerminalSocket } = await import("./muxTerminalSocket");
      const ws = openTerminalSocket("wss://hub.example/ws/terminal/m1/t1");
      const mux = FakeWebSocket.instances[0];
      const onClose = vi.fn();
      ws.onclose = onClose;

      mux.emitOpen();
      mux.emitText(JSON.stringify({ type: "opened", channel: 1 }));
      expect(ws.readyState).toBe(1);

      // 1) Wake probe answered with pong → socket stays open.
      onlineListeners.forEach((fn) => fn());
      const ping1 = JSON.parse(mux.sent[mux.sent.length - 1] as string);
      expect(ping1).toEqual({ type: "ping", id: "1" });
      mux.emitText(JSON.stringify({ type: "pong", id: "1" }));
      vi.advanceTimersByTime(3_000);
      expect(mux.readyState).toBe(1);
      expect(onClose).not.toHaveBeenCalled();

      // 2) Wake probe with half-open dead TCP (no pong) → forced close after 2s.
      onlineListeners.forEach((fn) => fn());
      const ping2 = JSON.parse(mux.sent[mux.sent.length - 1] as string);
      expect(ping2).toEqual({ type: "ping", id: "2" });
      vi.advanceTimersByTime(2_000);
      expect(mux.readyState).toBe(3);
      expect(ws.readyState).toBe(3);
      expect(onClose).toHaveBeenCalledOnce();
    } finally {
      Object.defineProperty(globalThis, "window", {
        value: origWindow,
        configurable: true,
        writable: true,
      });
    }
  });
});
