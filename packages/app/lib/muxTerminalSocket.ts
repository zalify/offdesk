import { DEFLATE_RAW_V1_ALGO } from "./attachCompression";
import { isSecureConnection, openSocket } from "./secureTransport";

const CONNECT_TIMEOUT_MS = 10_000;
const IDLE_TEARDOWN_MS = 5_000;
const WAKE_PONG_TIMEOUT_MS = 2_000;
const MAX_CHANNEL_ID = 65_535;

interface ParsedTerminalUrl {
  originKey: string;
  muxUrl: string;
  machineId: string;
  terminalId: string;
  compress?: string;
}

function parseTerminalWsUrl(rawUrl: string): ParsedTerminalUrl | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  const match = /^\/ws\/terminal\/([^/]+)\/([^/]+)$/.exec(parsed.pathname);
  if (!match) return null;

  let machineId: string;
  let terminalId: string;
  try {
    machineId = decodeURIComponent(match[1]);
    terminalId = decodeURIComponent(match[2]);
  } catch {
    return null;
  }

  const originKey = `${parsed.protocol}//${parsed.host}`;
  const muxParams = new URLSearchParams();
  const token = parsed.searchParams.get("token");
  const deviceId = parsed.searchParams.get("device_id");
  const compress = parsed.searchParams.get("compress") ?? undefined;
  if (token) muxParams.set("token", token);
  if (deviceId) muxParams.set("device_id", deviceId);
  const qs = muxParams.toString();
  const muxUrl = `${originKey}/ws/terminals-mux${qs ? `?${qs}` : ""}`;

  return {
    originKey,
    muxUrl,
    machineId,
    terminalId,
    compress: compress || undefined,
  };
}

function createCloseEvent(code: number, reason = "", wasClean = code === 1000): CloseEvent {
  if (typeof CloseEvent !== "undefined") {
    return new CloseEvent("close", { code, reason, wasClean });
  }
  const event = new Event("close") as CloseEvent;
  Object.defineProperties(event, {
    code: { value: code },
    reason: { value: reason },
    wasClean: { value: wasClean },
  });
  return event;
}

type ServerMuxMessage =
  | { type: "opened"; channel: number; compression?: string }
  | { type: "closed"; channel: number; reason?: string }
  | { type: "msg"; channel: number; payload: unknown }
  | { type: "pong"; id?: string };

class MuxConnection {
  readonly muxUrl: string;
  readonly originKey: string;
  private ws: WebSocket;
  private hasOpened = false;
  private intentionalClose = false;
  private disposed = false;
  private nextChannelId = 1;
  private readonly channels = new Map<number, MuxTerminalSocket>();
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private pongTimer: ReturnType<typeof setTimeout> | null = null;
  private pingSeq = 0;
  private binaryQueue: Promise<void> = Promise.resolve();
  private readonly onVisibilityChange = () => {
    if (typeof document !== "undefined" && document.visibilityState === "visible") {
      this.probeLiveness();
    }
  };
  private readonly onOnline = () => {
    this.probeLiveness();
  };

  constructor(muxUrl: string, originKey: string) {
    this.muxUrl = muxUrl;
    this.originKey = originKey;
    const ws = new WebSocket(muxUrl);
    ws.binaryType = "arraybuffer";
    this.ws = ws;

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.onVisibilityChange);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("online", this.onOnline);
    }

    ws.onopen = () => {
      if (this.disposed) return;
      this.hasOpened = true;
      for (const logical of this.channels.values()) {
        this.sendOpenFrame(logical);
      }
    };

    ws.onmessage = (event) => {
      if (this.disposed) return;
      // Any inbound traffic proves the underlying TCP connection is alive.
      this.clearPongTimer();
      if (typeof event.data === "string") {
        this.handleTextFrame(event.data);
        return;
      }
      if (event.data instanceof ArrayBuffer) {
        this.handleBinaryFrame(event.data);
        return;
      }
      if (typeof Blob !== "undefined" && event.data instanceof Blob) {
        const blob = event.data;
        this.binaryQueue = this.binaryQueue
          .then(() => blob.arrayBuffer())
          .then((buf) => {
            if (!this.disposed) this.handleBinaryFrame(buf);
          })
          .catch(() => {});
      }
    };

    ws.onerror = () => {
      // onclose always follows onerror for WebSocket; state transitions happen there.
    };

    ws.onclose = () => {
      if (this.disposed) return;
      this.disposed = true;
      this.clearIdleTimer();
      this.clearPongTimer();
      this.removeWakeListeners();
      if (pools.get(this.muxUrl) === this) {
        pools.delete(this.muxUrl);
      }

      const active = Array.from(this.channels.values());
      this.channels.clear();

      if (!this.hasOpened && !this.intentionalClose) {
        // Older Hub without /ws/terminals-mux (e.g. 404): remember per origin
        // and seamlessly switch all pending sockets to direct WebSockets.
        unsupportedOrigins.add(this.originKey);
        for (const logical of active) {
          logical.fallbackToDirect();
        }
        return;
      }

      for (const logical of active) {
        logical.handleMuxDisconnect();
      }
    };
  }

  get bufferedAmount(): number {
    return this.disposed ? 0 : this.ws.bufferedAmount;
  }

  allocateChannel(logical: MuxTerminalSocket): number | null {
    if (this.disposed || this.channels.size >= MAX_CHANNEL_ID) return null;
    this.clearIdleTimer();

    let id = this.nextChannelId;
    for (let i = 0; i < MAX_CHANNEL_ID; i++) {
      if (!this.channels.has(id)) {
        this.nextChannelId = id >= MAX_CHANNEL_ID ? 1 : id + 1;
        this.channels.set(id, logical);
        return id;
      }
      id = id >= MAX_CHANNEL_ID ? 1 : id + 1;
    }
    return null;
  }

  attachChannel(logical: MuxTerminalSocket) {
    if (this.hasOpened && this.ws.readyState === 1) {
      this.sendOpenFrame(logical);
    }
  }

  private sendOpenFrame(logical: MuxTerminalSocket) {
    if (logical.channelId === null || logical.openSent || logical.readyState >= 2) return;
    const target = logical.parsedTarget;
    if (!target) return;
    logical.openSent = true;
    const msg: Record<string, unknown> = {
      type: "open",
      channel: logical.channelId,
      machine_id: target.machineId,
      terminal_id: target.terminalId,
    };
    if (target.compress) {
      msg.compress = target.compress;
    }
    try {
      this.ws.send(JSON.stringify(msg));
    } catch {
      // Underlying ws closed between readyState check and send; onclose will clean up.
    }
  }

  sendChannelMessage(channelId: number, rawText: string) {
    if (this.disposed || this.ws.readyState !== 1) {
      throw new DOMException("WebSocket is not open", "InvalidStateError");
    }
    let payload: unknown;
    try {
      payload = JSON.parse(rawText);
    } catch {
      payload = rawText;
    }
    this.ws.send(JSON.stringify({ type: "msg", channel: channelId, payload }));
  }

  releaseChannel(channelId: number, sendCloseFrame: boolean) {
    const existing = this.channels.get(channelId);
    if (!existing) return;
    this.channels.delete(channelId);

    if (sendCloseFrame && !this.disposed && this.hasOpened && this.ws.readyState === 1) {
      try {
        this.ws.send(JSON.stringify({ type: "close", channel: channelId }));
      } catch {
        // Ignore send errors on teardown.
      }
    }

    if (this.channels.size === 0 && !this.disposed) {
      if (!this.hasOpened) {
        // No point keeping a still-connecting mux WS alive with zero subscribers;
        // tear it down immediately so the next attach gets a fresh socket.
        this.teardownNow();
      } else {
        this.scheduleIdleTeardown();
      }
    }
  }

  private scheduleIdleTeardown() {
    this.clearIdleTimer();
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.channels.size === 0 && !this.disposed) {
        this.teardownNow();
      }
    }, IDLE_TEARDOWN_MS);
  }

  private teardownNow() {
    this.clearIdleTimer();
    this.clearPongTimer();
    this.removeWakeListeners();
    this.intentionalClose = true;
    this.disposed = true;
    if (pools.get(this.muxUrl) === this) {
      pools.delete(this.muxUrl);
    }
    try {
      this.ws.close(1000);
    } catch {
      // Ignore close errors.
    }
  }

  private removeWakeListeners() {
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.onVisibilityChange);
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.onOnline);
    }
  }

  private clearPongTimer() {
    if (this.pongTimer !== null) {
      clearTimeout(this.pongTimer);
      this.pongTimer = null;
    }
  }

  /**
   * Actively probe a potentially half-open mux TCP connection after laptop
   * sleep or network roam. If no pong/traffic arrives within 2s, force-close
   * so all logical channels reconnect immediately instead of waiting 25-60s.
   */
  private probeLiveness() {
    if (
      this.disposed ||
      !this.hasOpened ||
      this.ws.readyState !== 1 ||
      this.channels.size === 0 ||
      this.pongTimer !== null
    ) {
      return;
    }
    const id = String(++this.pingSeq);
    try {
      this.ws.send(JSON.stringify({ type: "ping", id }));
    } catch {
      return;
    }
    this.pongTimer = setTimeout(() => {
      this.pongTimer = null;
      if (this.disposed || this.ws.readyState !== 1) return;
      try {
        this.ws.close(4000, "Mux wake ping timed out");
      } catch {
        // Ignore close errors.
      }
    }, WAKE_PONG_TIMEOUT_MS);
  }

  private clearIdleTimer() {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private handleTextFrame(text: string) {
    let msg: ServerMuxMessage;
    try {
      msg = JSON.parse(text) as ServerMuxMessage;
    } catch {
      return;
    }
    if (!msg) return;
    if (msg.type === "pong") {
      this.clearPongTimer();
      return;
    }
    if (typeof msg.channel !== "number") return;

    const logical = this.channels.get(msg.channel);
    if (!logical) return;

    if (msg.type === "opened") {
      logical.handleMuxOpened(msg.compression);
    } else if (msg.type === "closed") {
      this.channels.delete(msg.channel);
      logical.handleMuxClosed(msg.reason);
      if (this.channels.size === 0 && !this.disposed) {
        this.scheduleIdleTeardown();
      }
    } else if (msg.type === "msg") {
      logical.handleMuxText(JSON.stringify(msg.payload));
    }
  }

  private handleBinaryFrame(buffer: ArrayBuffer) {
    if (buffer.byteLength < 2) return;
    const view = new DataView(buffer);
    const channelId = view.getUint16(0, false); // big-endian u16
    const logical = this.channels.get(channelId);
    if (!logical) return;
    logical.handleMuxBinary(buffer.slice(2));
  }
}

class MuxTerminalSocket extends EventTarget {
  readonly url: string;
  readonly protocol = "";
  readonly extensions = "";
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;

  readyState = 0;
  private _binaryType: BinaryType = "blob";

  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;

  readonly parsedTarget: ParsedTerminalUrl | null;
  channelId: number | null = null;
  openSent = false;

  private mux: MuxConnection | null = null;
  private directWs: WebSocket | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(url: string, parsedTarget: ParsedTerminalUrl | null, mux: MuxConnection | null) {
    super();
    this.url = url;
    this.parsedTarget = parsedTarget;
    this.startConnectWatchdog();

    if (mux && parsedTarget) {
      const channelId = mux.allocateChannel(this);
      if (channelId !== null) {
        this.mux = mux;
        this.channelId = channelId;
        mux.attachChannel(this);
        return;
      }
    }

    this.attachDirectSocket();
  }

  get binaryType(): BinaryType {
    return this._binaryType;
  }

  set binaryType(value: BinaryType) {
    this._binaryType = value;
    if (this.directWs) {
      this.directWs.binaryType = value;
    }
  }

  get bufferedAmount(): number {
    if (this.readyState === 3) return 0;
    if (this.directWs) return this.directWs.bufferedAmount;
    if (this.mux) return this.mux.bufferedAmount;
    return 0;
  }

  private startConnectWatchdog() {
    this.clearConnectWatchdog();
    this.connectTimer = setTimeout(() => {
      this.connectTimer = null;
      if (this.readyState !== 0) return;
      if (this.directWs) {
        const ws = this.directWs;
        this.directWs = null;
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        try {
          ws.close();
        } catch {
          // Ignore close errors.
        }
      } else if (this.mux && this.channelId !== null) {
        const mux = this.mux;
        const ch = this.channelId;
        this.mux = null;
        this.channelId = null;
        mux.releaseChannel(ch, this.openSent);
      }
      this.finish(1006, "Connection timed out", false);
    }, CONNECT_TIMEOUT_MS);
  }

  private clearConnectWatchdog() {
    if (this.connectTimer !== null) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
  }

  private attachDirectSocket() {
    const ws = openSocket(this.url);
    ws.binaryType = this._binaryType;
    this.directWs = ws;

    ws.onopen = () => {
      if (this.directWs !== ws || this.readyState !== 0) return;
      this.clearConnectWatchdog();
      this.readyState = 1;
      const event = new Event("open");
      this.dispatchEvent(event);
      this.onopen?.(event);
    };

    ws.onmessage = (event) => {
      if (this.directWs !== ws || this.readyState >= 2) return;
      const msgEvent = new MessageEvent("message", { data: event.data });
      this.dispatchEvent(msgEvent);
      this.onmessage?.(msgEvent);
    };

    ws.onerror = () => {
      if (this.directWs !== ws || this.readyState >= 2) return;
      const errEvent = new Event("error");
      this.dispatchEvent(errEvent);
      this.onerror?.(errEvent);
    };

    ws.onclose = (event) => {
      if (this.directWs !== ws) return;
      this.directWs = null;
      this.finish(event.code || 1006, event.reason || "", event.wasClean ?? false);
    };
  }

  fallbackToDirect() {
    if (this.readyState !== 0) return;
    this.mux = null;
    this.channelId = null;
    this.openSent = false;
    this.attachDirectSocket();
  }

  handleMuxOpened(compression?: string) {
    if (this.readyState !== 0) return;
    this.clearConnectWatchdog();
    this.readyState = 1;
    const openEvent = new Event("open");
    this.dispatchEvent(openEvent);
    this.onopen?.(openEvent);

    if (compression === DEFLATE_RAW_V1_ALGO && this.readyState === 1) {
      const ack = JSON.stringify({
        type: "compression_enabled",
        algo: DEFLATE_RAW_V1_ALGO,
      });
      this.handleMuxText(ack);
    }
  }

  handleMuxText(text: string) {
    if (this.readyState >= 2) return;
    const event = new MessageEvent("message", { data: text });
    this.dispatchEvent(event);
    this.onmessage?.(event);
  }

  handleMuxBinary(buffer: ArrayBuffer) {
    if (this.readyState >= 2) return;
    const data = this._binaryType === "arraybuffer" ? buffer : new Blob([buffer]);
    const event = new MessageEvent("message", { data });
    this.dispatchEvent(event);
    this.onmessage?.(event);
  }

  handleMuxClosed(reason?: string) {
    this.mux = null;
    this.channelId = null;
    this.finish(1000, reason ?? "", true);
  }

  handleMuxDisconnect() {
    this.mux = null;
    this.channelId = null;
    this.finish(1006, "Multiplexed connection closed", false);
  }

  send(data: string | ArrayBufferLike | Blob | ArrayBufferView) {
    if (this.readyState !== 1) {
      throw new DOMException("WebSocket is not open", "InvalidStateError");
    }
    if (this.directWs) {
      this.directWs.send(data);
      return;
    }
    if (!this.mux || this.channelId === null) {
      throw new DOMException("WebSocket is not open", "InvalidStateError");
    }
    if (typeof data !== "string") {
      throw new TypeError("Multiplexed terminal socket only supports JSON text frames");
    }
    this.mux.sendChannelMessage(this.channelId, data);
  }

  close(code?: number, reason?: string) {
    if (this.readyState >= 2) return;
    this.readyState = 2;
    this.clearConnectWatchdog();

    if (this.directWs) {
      const ws = this.directWs;
      try {
        ws.close(code, reason);
      } catch {
        this.directWs = null;
        this.finish(code ?? 1000, reason ?? "", true);
      }
      return;
    }

    if (this.mux && this.channelId !== null) {
      const mux = this.mux;
      const ch = this.channelId;
      this.mux = null;
      this.channelId = null;
      mux.releaseChannel(ch, this.openSent);
    }
    this.finish(code ?? 1000, reason ?? "", true);
  }

  private finish(code: number, reason: string, wasClean: boolean) {
    this.clearConnectWatchdog();
    if (this.readyState === 3) return;
    this.readyState = 3;
    const event = createCloseEvent(code, reason, wasClean);
    this.dispatchEvent(event);
    this.onclose?.(event);
  }
}

const pools = new Map<string, MuxConnection>();
const unsupportedOrigins = new Set<string>();

function getOrCreateMuxConnection(target: ParsedTerminalUrl): MuxConnection {
  let conn = pools.get(target.muxUrl);
  if (!conn) {
    conn = new MuxConnection(target.muxUrl, target.originKey);
    pools.set(target.muxUrl, conn);
  }
  return conn;
}

export function openTerminalSocket(url: string): WebSocket {
  // SecureSocket already multiplexes up to 128 channels over /ws/secure;
  // never double-mux when encrypted native transport is active.
  if (isSecureConnection()) {
    return openSocket(url);
  }

  const parsed = parseTerminalWsUrl(url);
  if (!parsed || unsupportedOrigins.has(parsed.originKey)) {
    return new MuxTerminalSocket(url, parsed, null) as unknown as WebSocket;
  }

  const mux = getOrCreateMuxConnection(parsed);
  return new MuxTerminalSocket(url, parsed, mux) as unknown as WebSocket;
}

export function __resetTerminalMuxForTest() {
  for (const conn of pools.values()) {
    // Force-close any leftover test connections silently.
    try {
      (conn as unknown as { teardownNow: () => void }).teardownNow();
    } catch {
      // Ignore.
    }
  }
  pools.clear();
  unsupportedOrigins.clear();
}
