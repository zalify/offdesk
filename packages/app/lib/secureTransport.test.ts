import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ invoke: vi.fn(), channels: [] as { onmessage: (message: unknown) => void }[], tauri: true, mobile: false, events: new Map<string, (event: { payload: unknown }) => void>() }));
vi.mock("./platform", () => ({ isTauri: () => mock.tauri, isBundledOrigin: () => true, isTauriMobile: () => mock.mobile }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async (name: string, handler: (event: { payload: unknown }) => void) => { mock.events.set(name, handler); return () => {}; } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mock.invoke, Channel: class { onmessage = (_message: unknown) => {}; constructor() { mock.channels.push(this); } } }));
const paired = { endpoint: { hub_url: "https://paired.example", public_key: "pinned" }, device_id: "phone" };
const tick = () => new Promise(resolve => setTimeout(resolve,0));
beforeEach(() => {
  vi.resetModules(); mock.invoke.mockReset(); mock.channels.length = 0; mock.events.clear(); mock.tauri = true; mock.mobile = false;
  vi.stubGlobal("navigator", { userAgent: "iPhone" });
  vi.stubGlobal("localStorage", { removeItem: vi.fn() });
  vi.stubGlobal("CloseEvent", class extends Event { code: number; constructor(type: string, init: { code: number }) { super(type); this.code = init.code; } });
  vi.stubGlobal("WebSocket", vi.fn());
});
afterEach(() => vi.unstubAllGlobals());

describe("encrypted native transport", () => {
  it("a phone tells native when it comes to the front or goes to the background, and shows where it landed", async () => {
    mock.mobile = true;
    const lan = { ...paired, endpoint: { ...paired.endpoint, hub_url: "http://192.168.1.2:4317" } };
    const page = { visibilityState: "hidden", shown: () => {}, addEventListener: (_type: string, listener: () => void) => { page.shown = listener; } };
    vi.stubGlobal("document", page);
    let landed: unknown = paired;
    mock.invoke.mockImplementation(command => Promise.resolve(command === "secure_status" ? paired : command === "secure_auto_route" ? landed : undefined));
    const transport = await import("./secureTransport");
    let notified = 0;
    transport.subscribeConnectionRoutes(() => { notified++; });
    await transport.restoreSecureConnection();
    await tick();
    const told = () => mock.invoke.mock.calls.map(([command]) => command).filter(command => command === "secure_auto_route" || command === "secure_background");
    expect(told()).toEqual(["secure_auto_route"]);
    expect(transport.secureConnectionStatus()?.endpoint.hub_url).toBe("https://paired.example");
    expect(notified).toBe(0);
    // Going to the background only says so; coming back finds the hub's Wi-Fi.
    page.shown();
    await tick();
    expect(told()).toEqual(["secure_auto_route", "secure_background"]);
    landed = lan; page.visibilityState = "visible"; page.shown();
    await tick();
    expect(told()).toEqual(["secure_auto_route", "secure_background", "secure_auto_route"]);
    expect(transport.secureConnectionStatus()?.endpoint.hub_url).toBe("http://192.168.1.2:4317");
    expect(notified).toBe(1);
    // A failed call changes nothing and is not an error to show.
    mock.invoke.mockImplementation(command => command === "secure_auto_route" ? Promise.reject(new Error("busy")) : Promise.resolve());
    page.shown();
    await tick();
    expect(transport.secureConnectionStatus()?.endpoint.hub_url).toBe("http://192.168.1.2:4317");
    expect(transport.secureConnectionError()).toBeNull();
  });
  it("shows a move native made on its own, for this Hub only", async () => {
    mock.mobile = true;
    vi.stubGlobal("document", { visibilityState: "visible", addEventListener: () => {} });
    mock.invoke.mockImplementation(command => Promise.resolve(command === "secure_status" || command === "secure_auto_route" ? paired : undefined));
    const transport = await import("./secureTransport");
    await transport.restoreSecureConnection();
    await tick(); await tick();
    const moved = mock.events.get("secure-route")!;
    const relay = { ...paired, endpoint: { ...paired.endpoint, hub_url: "https://ryanz.hk.relay.offdesk.cloud" } };
    moved({ payload: relay });
    expect(transport.secureConnectionStatus()?.endpoint.hub_url).toBe("https://ryanz.hk.relay.offdesk.cloud");
    moved({ payload: { ...relay, endpoint: { public_key: "another-hub", hub_url: "http://10.0.0.9:4317" } } });
    expect(transport.secureConnectionStatus()?.endpoint.hub_url).toBe("https://ryanz.hk.relay.offdesk.cloud");
  });
  it("an older shell without the native router does nothing else and shows no error", async () => {
    mock.mobile = true;
    const page = { visibilityState: "visible", shown: () => {}, addEventListener: (_type: string, listener: () => void) => { page.shown = listener; } };
    vi.stubGlobal("document", page);
    mock.invoke.mockImplementation(command => command === "secure_status" ? Promise.resolve(paired) : Promise.reject(new Error(`command ${command} not found`)));
    const transport = await import("./secureTransport");
    await transport.restoreSecureConnection();
    page.visibilityState = "hidden"; page.shown();
    page.visibilityState = "visible"; page.shown();
    await tick(); await tick();
    const commands = mock.invoke.mock.calls.map(([command]) => command);
    expect(commands).toEqual(["secure_status", "secure_auto_route", "secure_background", "secure_auto_route"]);
    expect(transport.secureConnectionStatus()).toEqual(paired);
    expect(transport.secureConnectionError()).toBeNull();
  });
  it("a desktop keeps the address it was given", async () => {
    mock.invoke.mockImplementation(command => Promise.resolve(command === "secure_status" ? paired : undefined));
    const transport = await import("./secureTransport");
    await transport.restoreSecureConnection();
    await tick();
    expect(mock.invoke.mock.calls.map(([command]) => command)).toEqual(["secure_status"]);
  });
  it("does not restore a forgotten Hub from a delayed address choice", async () => {
    mock.mobile = true;
    vi.stubGlobal("document", { visibilityState: "visible", addEventListener: () => {} });
    let choose: (value: unknown) => void = () => {};
    mock.invoke.mockImplementation(command => command === "secure_status" ? Promise.resolve(paired) : command === "secure_auto_route" ? new Promise(resolve => { choose = resolve; }) : Promise.resolve());
    const transport = await import("./secureTransport");
    await transport.restoreSecureConnection();
    await tick();
    await transport.forgetSecureConnection();
    choose({ ...paired, endpoint: { ...paired.endpoint, hub_url: "http://192.168.1.2:4317" } });
    await tick();
    expect(transport.secureConnectionStatus()).toBeNull();
    expect(transport.isSecureConnection()).toBe(false);
  });
  it("does not restore a forgotten Hub from a delayed discovery response", async () => {
    let resolveDiscovery: (value: unknown) => void = () => {};
    mock.invoke.mockImplementation(command => command === "secure_status" ? Promise.resolve(paired) : command === "secure_routes" ? new Promise(resolve => { resolveDiscovery = resolve; }) : Promise.resolve());
    const transport = await import("./secureTransport");
    await transport.restoreSecureConnection();
    const pending = transport.refreshConnectionRoutes();
    await tick();
    await transport.forgetSecureConnection();
    resolveDiscovery({ status: paired, routes: [], discovery_available: true });
    await expect(pending).rejects.toThrow("paired Hub changed");
    expect(transport.secureConnectionStatus()).toBeNull();
    expect(transport.isSecureConnection()).toBe(false);
  });
  it("does not restore a forgotten Hub from a delayed route-switch acknowledgement", async () => {
    let acknowledge: (value: unknown) => void = () => {};
    mock.invoke.mockImplementation(command => command === "secure_status" ? Promise.resolve(paired) : command === "secure_switch_route" ? new Promise(resolve => { acknowledge = resolve; }) : Promise.resolve());
    const transport = await import("./secureTransport");
    await transport.restoreSecureConnection();
    const pending = transport.switchConnectionRoute("http://192.168.1.2:4317");
    await tick();
    await transport.forgetSecureConnection();
    acknowledge({ ...paired, endpoint: { ...paired.endpoint, hub_url: "http://192.168.1.2:4317" } });
    await expect(pending).rejects.toThrow("paired Hub changed");
    expect(await transport.restoreSecureConnection()).toBeNull();
    expect(transport.isSecureConnection()).toBe(false);
  });
  it("switches routes without re-pairing and accepts reconnect callbacks with the original URL", async () => {
    const remote = { ...paired, endpoint: { ...paired.endpoint, hub_url: "http://192.168.1.2:4317" } };
    mock.invoke.mockImplementation(async command => command === "secure_status" ? paired : command === "secure_switch_route" ? remote : undefined);
    const transport = await import("./secureTransport");
    await transport.restoreSecureConnection();
    await transport.switchConnectionRoute(remote.endpoint.hub_url);
    expect(transport.secureConnectionStatus()?.device_id).toBe("phone");
    transport.openSocket("wss://paired.example/ws/events");
    await tick();
    expect(mock.invoke.mock.calls.some(([c]) => c === "secure_socket_open")).toBe(true);
    expect(mock.invoke.mock.calls.some(([c]) => c === "secure_pair" || c === "secure_forget")).toBe(false);
    expect(WebSocket).not.toHaveBeenCalled();
    mock.invoke.mockRejectedValue(new Error("Hub identity changed"));
    await expect(transport.switchConnectionRoute("https://wrong.example")).rejects.toThrow("identity changed");
    expect(transport.secureConnectionStatus()).toEqual(remote);
  });

  it("blocks a switch while a paste is waiting to cross native IPC", async () => {
    let release: () => void = () => {};
    mock.invoke.mockImplementation(command => command === "secure_status" ? Promise.resolve(paired) : command === "secure_socket_send" ? new Promise<void>(resolve => { release = resolve; }) : Promise.resolve());
    const transport = await import("./secureTransport");
    await transport.restoreSecureConnection();
    const socket = transport.openSocket("wss://paired.example/ws/events");
    await tick();
    const id = mock.invoke.mock.calls.find(([c]) => c === "secure_socket_open")![1].id;
    mock.channels[0].onmessage({ type: "opened", id });
    socket.send("a long paste");
    await tick();
    await expect(transport.switchConnectionRoute("http://192.168.1.2:4317")).rejects.toThrow("Finish sending");
    expect(mock.invoke.mock.calls.some(([c]) => c === "secure_switch_route")).toBe(false);
    release(); await tick();
    expect(socket.bufferedAmount).toBe(0);
  });
  it("sends API bodies only through native IPC and never downgrades on failure", async () => {
    mock.invoke.mockImplementation(async (command) => command === "secure_status" ? paired : { type: "http", id: "request", status: 200, body: '{"ok":true}' });
    const transport = await import("./secureTransport");
    await transport.restoreSecureConnection();
    const result = await transport.secureFetch("POST", "/api/terminals", '{"private":"text"}');
    expect(await result.json()).toEqual({ ok: true });
    expect(mock.invoke).toHaveBeenLastCalledWith("secure_request", { method: "POST", path: "/api/terminals", body: '{"private":"text"}' });
    mock.invoke.mockRejectedValue(new Error("Pinned Hub identity changed"));
    await expect(transport.secureFetch("GET", "/api/auth/me")).rejects.toThrow("identity changed");
    expect(transport.isSecureConnection()).toBe(true);
    expect(WebSocket).not.toHaveBeenCalled();
  });
  it("a damaged saved connection stays encrypted and requires explicit recovery", async () => {
    mock.invoke.mockRejectedValue(new Error("Damaged connection"));
    const transport = await import("./secureTransport");
    await expect(transport.restoreSecureConnection()).rejects.toThrow("Damaged");
    expect(transport.isSecureConnection()).toBe(true);
    const socket = transport.openSocket("wss://paired.example/ws/events");
    const closed = vi.fn(); socket.onclose = closed;
    await tick();
    expect(closed).toHaveBeenCalledOnce();
    expect(WebSocket).not.toHaveBeenCalled();
  });
  it("preserves paste/Enter ordering and binary bytes on private IPC channels", async () => {
    mock.invoke.mockImplementation(async (command) => command === "secure_status" ? paired : undefined);
    const transport = await import("./secureTransport");
    await transport.restoreSecureConnection();
    const socket = transport.openSocket("wss://paired.example/ws/events?token=unused&device_id=phone");
    socket.binaryType = "arraybuffer";
    await tick();
    const opening = mock.invoke.mock.calls.find(([command]) => command === "secure_socket_open")![1];
    expect(opening.path).toBe("/ws/events?device_id=phone");
    const id = opening.id;
    mock.channels[0].onmessage({ type: "opened", id });
    socket.send(new Blob([new Uint8Array([0, 255, 13])]));
    socket.send("\r");
    await tick(); await tick();
    const sent = mock.invoke.mock.calls.filter(([command]) => command === "secure_socket_send");
    expect(sent.map(([, args]) => [args.binary, args.data])).toEqual([[true, "AP8N"], [false, "\r"]]);
    expect(socket.bufferedAmount).toBe(0);
    const messages = vi.fn(); socket.onmessage = messages;
    mock.channels[0].onmessage({ type: "binary", id, data: "AP8N" });
    expect(new Uint8Array(messages.mock.calls[0][0].data)).toEqual(new Uint8Array([0,255,13]));
    mock.channels[0].onmessage({ type: "closed", id });
    expect(socket.readyState).toBe(3);
    expect(() => socket.send("repeat")).toThrow();
  });
  it("rejects a different socket origin instead of sending plaintext there", async () => {
    mock.invoke.mockResolvedValue(paired);
    const transport = await import("./secureTransport");
    await transport.restoreSecureConnection();
    transport.openSocket("wss://other.example/ws/events");
    await tick();
    expect(mock.invoke.mock.calls.some(([command]) => command === "secure_socket_open")).toBe(false);
    expect(WebSocket).not.toHaveBeenCalled();
  });
  it("ordinary browser connections keep their existing transport", async () => {
    mock.tauri = false;
    const transport = await import("./secureTransport");
    expect(await transport.restoreSecureConnection()).toBeNull();
    transport.openSocket("ws://localhost/ws/events");
    expect(WebSocket).toHaveBeenCalledWith("ws://localhost/ws/events");
    expect(mock.invoke).not.toHaveBeenCalled();
  });
  it("cancels an HTTP wait without resending a potentially executed mutation", async () => {
    mock.invoke.mockImplementation((command) => command === "secure_status" ? Promise.resolve(paired) : new Promise(() => {}));
    const transport = await import("./secureTransport"); await transport.restoreSecureConnection();
    const controller = new AbortController();
    const pending = transport.secureFetch("POST", "/api/terminals", "{}", controller.signal);
    await tick(); controller.abort();
    await expect(pending).rejects.toThrow("Aborted");
    expect(mock.invoke.mock.calls.filter(([c]) => c === "secure_request")).toHaveLength(1);
  });
  it("keeps within what the Hub takes at a time, and lets a message go ahead of waiting reads", async () => {
    const asked: { path: string; answer: () => void }[] = [];
    mock.invoke.mockImplementation((command, args) => command === "secure_status" ? Promise.resolve(paired) : new Promise(resolve => { asked.push({ path: args.path, answer: () => resolve({ type: "http", status: 200, body: "{}" }) }); }));
    const transport = await import("./secureTransport"); await transport.restoreSecureConnection();
    const all = Array.from({ length: 40 }, (_, i) => transport.secureFetch("GET", `/api/file/${i}`));
    all.push(transport.secureFetch("POST", "/api/send", "{}"));
    await tick();
    expect(asked).toHaveLength(12);
    asked[0].answer(); await tick();
    expect(asked[12].path).toBe("/api/send");
    for (let i = 1; i < 41; i++) { asked[i].answer(); await tick(); }
    expect((await Promise.all(all)).every(response => response.ok)).toBe(true);
  });
  it("asks again when the Hub had too many requests, and only then", async () => {
    let refusals = 2;
    mock.invoke.mockImplementation(async command => {
      if (command === "secure_status") return paired;
      if (refusals-- > 0) throw "Too many pending requests";
      return { type: "http", status: 200, body: "{}" };
    });
    const transport = await import("./secureTransport"); await transport.restoreSecureConnection();
    expect((await transport.secureFetch("GET", "/api/machines")).status).toBe(200);
    expect(mock.invoke.mock.calls.filter(([c]) => c === "secure_request")).toHaveLength(3);
    mock.invoke.mockClear(); mock.invoke.mockRejectedValue("Encrypted request timed out or was interrupted");
    await expect(transport.secureFetch("POST", "/api/terminals", "{}")).rejects.toThrow("timed out");
    expect(mock.invoke.mock.calls).toHaveLength(1);
  });
  it("decodes http_binary responses with exact bytes and forwarded headers", async () => {
    const expected = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00]);
    const base64 = btoa(String.fromCharCode(...expected));
    mock.invoke.mockImplementation(async (command, args) => {
      if (command === "secure_status") return paired;
      if (args?.path === "/api/artifacts/logo.png") {
        return {
          type: "http_binary",
          id: "bin-1",
          status: 200,
          content_type: "image/png",
          headers: [
            ["content-type", "image/png"],
            ["etag", '"v1"'],
            ["x-oa-hash", "sha256-deadbeef"],
            ["cache-control", "public, max-age=3600"],
          ],
          data: base64,
        };
      }
      if (args?.path === "/api/artifacts/raw") {
        return {
          type: "http_binary",
          id: "bin-2",
          status: 200,
          content_type: "application/octet-stream",
          data: base64,
        };
      }
      return {
        type: "http_binary",
        id: "bin-3",
        status: 304,
        content_type: "image/png",
        headers: [["etag", '"v1"']],
        data: "",
      };
    });
    const transport = await import("./secureTransport");
    await transport.restoreSecureConnection();

    const response = await transport.secureFetch("GET", "/api/artifacts/logo.png");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("etag")).toBe('"v1"');
    expect(response.headers.get("x-oa-hash")).toBe("sha256-deadbeef");
    expect(response.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(expected);

    // Backfills content-type from top-level content_type when headers is omitted.
    const raw = await transport.secureFetch("GET", "/api/artifacts/raw");
    expect(raw.status).toBe(200);
    expect(raw.headers.get("content-type")).toBe("application/octet-stream");
    expect(new Uint8Array(await raw.arrayBuffer())).toEqual(expected);

    // Null-body statuses (e.g. 304) preserve headers without throwing.
    const notModified = await transport.secureFetch("GET", "/api/artifacts/cached");
    expect(notModified.status).toBe(304);
    expect(notModified.headers.get("etag")).toBe('"v1"');
  });
});

it("keeps the current Hub on a failed switch and resumes input without forgetting its key", async () => {
  vi.stubGlobal("window", { location: { replace: vi.fn() } });
  mock.invoke.mockImplementation(async command => {
    if (command === "secure_status") return paired;
    if (command === "secure_switch_hub") throw new Error("Target is unreachable");
    return { type: "http", status: 200, body: "{}" };
  });
  const transport = await import("./secureTransport");
  await transport.restoreSecureConnection();
  await expect(transport.openSavedHub("other-key", "https://other.example")).rejects.toThrow("unreachable");
  expect(transport.secureConnectionStatus()).toEqual(paired);
  expect((await transport.secureFetch("GET", "/api/machines")).status).toBe(200);
  expect(window.location.replace).not.toHaveBeenCalled();
  expect(mock.invoke.mock.calls.some(([command]) => command === "secure_forget" || command === "clear_mobile_hub_url")).toBe(false);
});

it("blocks old UI writes during and after a successful Hub switch until a fresh bootstrap", async () => {
  vi.stubGlobal("window", { location: { replace: vi.fn() } });
  let acknowledge: (value: unknown) => void = () => {};
  mock.invoke.mockImplementation(command => command === "secure_status" ? Promise.resolve(paired) : new Promise(resolve => { acknowledge = resolve; }));
  const transport = await import("./secureTransport");
  await transport.restoreSecureConnection();
  const pending = transport.openSavedHub("other-key", "https://other.example");
  await tick();
  await expect(transport.secureFetch("POST", "/api/terminals", "{}")).rejects.toThrow("Switching Hubs");
  await expect(transport.openSavedHub("third-key", "https://third.example")).rejects.toThrow("already in progress");
  acknowledge({ ...paired, endpoint: { public_key: "other-key", hub_url: "https://other.example" } });
  await pending;
  expect(window.location.replace).toHaveBeenCalledWith("/");
  await expect(transport.secureFetch("POST", "/api/terminals", "{}")).rejects.toThrow("Switching Hubs");
  expect(mock.invoke.mock.calls.some(([command]) => command === "secure_request" || command === "secure_forget")).toBe(false);
});

describe("route checks", () => {
  it("show each route as its check lands, then the whole report", async () => {
    let resolveRoutes: (value: unknown) => void = () => {};
    mock.invoke.mockImplementation(command => command === "secure_status" ? Promise.resolve(paired) : command === "secure_routes" ? new Promise(resolve => { resolveRoutes = resolve; }) : Promise.resolve());
    const transport = await import("./secureTransport");
    await transport.restoreSecureConnection();
    const pending = transport.refreshConnectionRoutes();
    await tick();
    const remote = { kind: "remote", hub_url: "https://paired.example", available: true, latency_ms: 40 };
    mock.channels.at(-1)!.onmessage(remote);
    expect(transport.connectionRoutesSnapshot()).toMatchObject({ partial: true, routes: [remote] });
    const local = { kind: "local", hub_url: "http://192.168.1.2:4317", available: false };
    resolveRoutes({ status: paired, routes: [local, remote], discovery_available: true });
    await pending;
    expect(transport.connectionRoutesSnapshot()).toEqual({ status: paired, routes: [local, remote], discovery_available: true });
  });

  it("delivers raw ArrayBuffer binary frames from native IPC without Base64 decoding", async () => {
    mock.invoke.mockImplementation(async command => command === "secure_status" ? paired : undefined);
    const transport = await import("./secureTransport");
    await transport.restoreSecureConnection();
    const socket = transport.openSocket("wss://paired.example/ws/terminal/m1/t1");
    socket.binaryType = "arraybuffer";
    const received: unknown[] = [];
    socket.onmessage = (event) => received.push(event.data);
    await tick();
    const raw = new Uint8Array([0x1b, 0x5b, 0x48]).buffer;
    mock.channels.at(-1)!.onmessage(raw);
    expect(received).toHaveLength(1);
    expect(received[0]).toBe(raw);
  });
});

describe("routeLatencyLabel", () => {
  it("shows each reachable route's round trip and marks the fastest of its kind", async () => {
    const { routeLatencyLabel } = await import("./secureTransport");
    const routes = [
      { kind: "local" as const, hub_url: "http://192.168.1.2:4317", available: true, latency_ms: 4 },
      { kind: "remote" as const, hub_url: "https://us.example", available: true, latency_ms: 180 },
      { kind: "remote" as const, hub_url: "https://hk.example", available: true, latency_ms: 42 },
      { kind: "remote" as const, hub_url: "https://kr.example", available: false },
    ];
    expect(routes.map(route => routeLatencyLabel(route, routes))).toEqual(["4 ms", "180 ms", "42 ms · fastest", null]);
  });
});
