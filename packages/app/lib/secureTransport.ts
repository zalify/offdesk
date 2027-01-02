import { useSyncExternalStore } from "react";
import { createSlots } from "./requestSlots";
import { isBundledOrigin, isTauri, isTauriMobile } from "./platform";

export interface SecureStatus {
  endpoint: { hub_url: string; public_key: string };
  device_id: string | null;
  routes?: ConnectionRoute[];
}
export interface ConnectionRoute { kind: "local" | "remote"; hub_url: string }
/** latency_ms: encrypted round trip to the Hub through this route (relay hop included). */
export type CheckedRoute = ConnectionRoute & { available: boolean; latency_ms?: number };
/** partial: a check still running; routes holds the ones it has answered so far. */
export interface RouteReport { machines?: { name: string; os: string }[]; discovery_available: boolean; status: SecureStatus; routes: CheckedRoute[]; partial?: true }
/** "38 ms", plus "fastest" for the quickest reachable route of its kind when there is a choice. */
export function routeLatencyLabel(route: CheckedRoute, routes: CheckedRoute[]): string | null {
  if (!route.available || route.latency_ms === undefined) return null;
  const measured = routes.filter(other => other.kind === route.kind && other.available && other.latency_ms !== undefined);
  const fastest = measured.length > 1 && measured.every(other => other.latency_ms! >= route.latency_ms!);
  return `${route.latency_ms} ms${fastest ? " · fastest" : ""}`;
}
let routeReport: RouteReport | null = null;
let routeRefresh: Promise<RouteReport> | null = null;
const routeListeners = new Set<() => void>();
export const subscribeConnectionRoutes = (listener: () => void) => { routeListeners.add(listener); return () => { routeListeners.delete(listener); }; };
export const connectionRoutesSnapshot = () => routeReport;
const notifyRoutes = () => routeListeners.forEach(listener => listener());
// Existing reconnect callbacks may retain a socket URL from before a switch.
// This logical origin remains scoped to this paired Hub for the life of the UI.
let socketOrigin: string | null = null;
/** Each route is passed to onRoute as soon as its check lands (an unreachable one
 * only after its timeout), so a fast route never waits on a dead one. */
async function checkRoutes(publicKey: string | null, onRoute: (route: CheckedRoute) => void): Promise<RouteReport> {
  const { Channel } = await import("@tauri-apps/api/core");
  const channel = new Channel<CheckedRoute>();
  channel.onmessage = onRoute;
  return invoke<RouteReport>("secure_routes", publicKey ? { publicKey, onRoute: channel } : { onRoute: channel });
}
/** A partial report with route added (or replacing the one at its address). */
export function withCheckedRoute(report: RouteReport, route: CheckedRoute): RouteReport {
  return { ...report, partial: true, routes: [...report.routes.filter(other => other.hub_url !== route.hub_url), route] };
}
export function refreshConnectionRoutes(): Promise<RouteReport> {
  if (!enabled) return Promise.reject(new Error("Pair this device first"));
  const checked = status?.endpoint.public_key;
  // The last report stays up until this check's first route lands.
  let partial: RouteReport | null = null;
  return routeRefresh ??= checkRoutes(null, route => {
    if (!enabled || !status || status.endpoint.public_key !== checked) return;
    partial = withCheckedRoute(partial ?? { status, discovery_available: routeReport?.discovery_available ?? false, routes: [] }, route);
    routeReport = partial; notifyRoutes();
  }).then(report => {
    if (!enabled || status?.device_id !== report.status.device_id || status?.endpoint.public_key !== report.status.endpoint.public_key) throw new Error("The paired Hub changed. Check connections again.");
    status = report.status; routeReport = report; notifyRoutes(); return report;
  }).finally(() => { routeRefresh = null; });
}
export async function switchConnectionRoute(url: string): Promise<void> {
  if (routeRefresh) await routeRefresh;
  if ([...sockets].some(socket => socket.bufferedAmount > 0)) throw new Error("Finish sending the current input or file, then try again");
  const updated = await invoke<SecureStatus>("secure_switch_route", { url });
  if (!enabled || status?.device_id !== updated.device_id || status?.endpoint.public_key !== updated.endpoint.public_key) throw new Error("The paired Hub changed. Check connections again.");
  status = updated;
  initialization = Promise.resolve(updated);
  lastError = restoreError = null;
  if (routeReport) routeReport = { ...routeReport, status: updated };
  notifyRoutes();
}

/** Phone apps: native alone chooses the route (on the Hub's network its LAN, else the fastest relay)
 * and watches the network while the app is in front. The UI only says when the app comes to the front
 * (secure_auto_route, which also lets native act at once) or goes to the background (secure_background),
 * and shows where the session is: the answer to the first, and each "secure-route" event native sends
 * after a move. Sockets on a replaced session close and reconnect by themselves. On a shell without
 * these commands or events a call fails, and nothing else happens. */
let foregroundAsks = 0;
function showRoute(updated: SecureStatus | null | undefined, checked: string): void {
  if (!updated || !enabled || changingHub || !status || status.endpoint.public_key !== checked) return;
  if (updated.endpoint.public_key !== checked || updated.device_id !== status.device_id) return;
  if (updated.endpoint.hub_url === status.endpoint.hub_url) return;
  status = updated;
  initialization = Promise.resolve(updated);
  if (routeReport) routeReport = { ...routeReport, status: updated };
  notifyRoutes();
}
function tellNative(foreground: boolean): void {
  if (!enabled || changingHub || !status) return;
  const checked = status.endpoint.public_key;
  const ask = ++foregroundAsks;
  // Not through invoke(): a failed call here is not an error to show anyone.
  void import("@tauri-apps/api/core")
    .then(({ invoke }) => invoke<SecureStatus | null>(foreground ? "secure_auto_route" : "secure_background"))
    .then(updated => { if (foreground && ask === foregroundAsks) showRoute(updated, checked); })
    .catch(() => {});
}
let followingNative = false;
function followNativeRoute(): void {
  if (!isTauriMobile() || !enabled) return;
  tellNative(true);
  if (followingNative || typeof document === "undefined") return;
  followingNative = true;
  document.addEventListener("visibilitychange", () => tellNative(document.visibilityState === "visible"));
  void import("@tauri-apps/api/event")
    .then(({ listen }) => listen<SecureStatus>("secure-route", event => { if (status) showRoute(event.payload, status.endpoint.public_key); }))
    .catch(() => {});
}

type WireResponse = {
  type: string;
  id: string;
  data?: string;
  status?: number;
  body?: string;
  content_type?: string;
  headers?: [string, string][];
  message?: string;
};
let changingHub = false;
let enabled = false;
let status: SecureStatus | null = null;
let initialization: Promise<SecureStatus | null> | null = null;
let lastError: string | null = null;
// Why the saved identity could not be opened. Kept apart from lastError, which
// any later failed call (e.g. the route check) overwrites.
let restoreError: string | null = null;
const detail = (error: unknown) => error instanceof Error ? error.message : String(error);
export const isSecureConnection = () => enabled;
export const secureConnectionStatus = () => status;
export const useSecureConnectionStatus = () => useSyncExternalStore(subscribeConnectionRoutes, secureConnectionStatus, () => null);
export const secureConnectionError = () => restoreError ?? lastError;
export const isPairingUri = (uri: string) => /^offdesk:\/\/pair(?:\?|\/)/i.test(uri.trim());

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  try { return await invoke<T>(command, args); }
  catch (error) { lastError = detail(error); throw new Error(lastError); }
}
export function restoreSecureConnection(): Promise<SecureStatus | null> {
  if (!isTauri() || !isBundledOrigin()) return Promise.resolve(null);
  return initialization ??= invoke<SecureStatus | null>("secure_status").then((saved) => {
    status = saved;
    socketOrigin = saved?.endpoint.hub_url ?? null;
    enabled = saved !== null;
    followNativeRoute();
    return saved;
  }).catch((error) => {
    // A damaged marker or locked credential store must never select ordinary
    // fetch/WebSocket as a fallback. Recovery stays on the bundled screen.
    enabled = true;
    restoreError = lastError;
    throw error;
  });
}
export async function pairSecureConnection(uri: string): Promise<SecureStatus> {
  if (!isTauri() || !isBundledOrigin()) throw new Error("Pair from the App's own setup screen");
  const paired = await invoke<SecureStatus>("secure_pair", { uri, deviceName: /iPhone|iPad/i.test(navigator.userAgent) ? "iPhone / iPad" : /Android/i.test(navigator.userAgent) ? "Android" : "Desktop" }).catch(async (error: unknown) => {
    initialization = null;
    try { await restoreSecureConnection(); } catch { /* keep recovery closed */ }
    throw error;
  });
  enabled = true;
  status = paired;
  socketOrigin = paired.endpoint.hub_url;
  routeReport = null;
  lastError = restoreError = null;
  initialization = Promise.resolve(paired);
  followNativeRoute();
  return paired;
}
export async function forgetSecureConnection(): Promise<void> {
  await invoke("secure_forget");
  localStorage.removeItem("offdesk:token");
  localStorage.removeItem("offdesk:server_url");
  enabled = false;
  status = null;
  socketOrigin = null;
  routeReport = null;
  notifyRoutes();
  lastError = restoreError = null;
  initialization = Promise.resolve(null);
}
export interface SavedHub { name: string; status: SecureStatus }
export const savedHubs = () => invoke<SavedHub[]>("secure_hubs");
export const checkSavedHub = (publicKey: string, onRoute: (route: CheckedRoute) => void) => checkRoutes(publicKey, onRoute);
export const renameSavedHub = (publicKey: string, name: string) => invoke<void>("secure_rename_hub", { publicKey, name });
export const removeSavedHub = (publicKey: string) => invoke<void>("secure_remove_hub", { publicKey });
export const pairingIdentity = (uri: string) => invoke<SecureStatus["endpoint"]>("secure_pairing_identity", { uri });
/** Freeze the old UI while native verifies/commits. A new Hub needs a fresh
 * bootstrap: old machine IDs, sockets and pending callbacks must not cross it. */
async function changeHub(action: () => Promise<SecureStatus>): Promise<void> {
  if (changingHub) throw new Error("A Hub switch is already in progress");
  if ([...sockets].some(socket => socket.bufferedAmount > 0)) throw new Error("Finish sending the current input or file, then try again");
  changingHub = true;
  try {
    if (routeRefresh) await routeRefresh;
    await action();
  } catch (error) { changingHub = false; throw error; }
  window.location.replace("/");
}
export const openSavedHub = (publicKey: string, url: string) => changeHub(() => invoke<SecureStatus>("secure_switch_hub", { publicKey, url }));
export const pairAndOpenHub = (uri: string) => changeHub(() => pairSecureConnection(uri));

/** The Hub answers 16 requests of a device at a time and, before it learned to let the others wait,
 * refused them. So they wait here; the rest is for what native reads by itself (an editor's files). */
const requestSlots = createSlots(12);
const BUSY_RETRY_MS = [200, 400, 800, 1_600];
/** One request, sent again only when the Hub refused it for having too many: it never ran. */
async function request(method: string, path: string, body: string | undefined, signal?: AbortSignal): Promise<WireResponse> {
  for (let attempt = 0; ; attempt++) {
    if (changingHub) throw new Error("Switching Hubs. Wait for the new connection to open.");
    signal?.throwIfAborted();
    try { return await invoke<WireResponse>("secure_request", { method, path, body: body ?? null }); }
    catch (error) {
      if (attempt >= BUSY_RETRY_MS.length || detail(error) !== "Too many pending requests") throw error;
      await new Promise(resolve => setTimeout(resolve, BUSY_RETRY_MS[attempt]));
    }
  }
}
export async function secureFetch(method: string, path: string, body?: string, signal?: AbortSignal): Promise<Response> {
  if (changingHub) throw new Error("Switching Hubs. Wait for the new connection to open.");
  if (!enabled) throw new Error("No encrypted connection is configured");
  signal?.throwIfAborted();
  // Aborting the UI wait never implies the Hub did not execute a mutation.
  // Request/receipt IDs remain responsible for safe composer retries.
  const pending = requestSlots(() => request(method, path, body, signal), { urgent: method !== "GET", signal });
  let removeAbort = () => {};
  const abort = new Promise<never>((_, reject) => {
    const handler = () => reject(new DOMException("Aborted", "AbortError"));
    signal?.addEventListener("abort", handler, { once: true });
    removeAbort = () => signal?.removeEventListener("abort", handler);
  });
  try {
    const result = await Promise.race([pending, abort]);
    signal?.throwIfAborted();
    if (result.type === "http_binary" && result.status) {
      const headers = new Headers();
      if (result.headers) {
        for (const [name, value] of result.headers) {
          headers.append(name, value);
        }
      }
      if (result.content_type && !headers.has("content-type")) {
        headers.set("content-type", result.content_type);
      }
      if (result.status === 204 || result.status === 304) {
        return new Response(null, { status: result.status, headers });
      }
      const binary = result.data ? atob(result.data) : "";
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new Response(bytes, { status: result.status, headers });
    }
    if (result.type !== "http" || !result.status) throw new Error(result.message ?? "Invalid encrypted response");
    return new Response(result.status === 204 || result.status === 304 ? null : result.body ?? "", { status: result.status });
  } finally { removeAbort(); }
}

/** The existing terminal code keeps its WebSocket interface. Encryption and
 * credentials stay in native Rust; IPC channels are private to this caller. */
const sockets = new Set<SecureSocket>();
class SecureSocket extends EventTarget {
  readonly url: string;
  readonly protocol = "";
  readonly extensions = "";
  readonly CONNECTING = 0; readonly OPEN = 1; readonly CLOSING = 2; readonly CLOSED = 3;
  readyState = 0;
  binaryType: BinaryType = "blob";
  bufferedAmount = 0;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  private readonly id = crypto.randomUUID();
  private opened: Promise<void>;
  private sends = Promise.resolve();
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  constructor(url: string) {
    super(); this.url = url; sockets.add(this);
    // Bound CONNECTING state so a dropped handshake or zombie tunnel never
    // leaves a terminal socket stuck loading forever.
    this.connectTimer = setTimeout(() => {
      this.connectTimer = null;
      if (this.readyState === 0) this.fail("Encrypted socket handshake timed out");
    }, 10_000);
    this.opened = this.open(url).catch((error: unknown) => { this.fail(error); });
  }
  private clearConnectTimer() {
    if (this.connectTimer !== null) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
  }
  private async open(raw: string) {
    if (changingHub) throw new Error("Switching Hubs");
    const target = new URL(raw);
    const allowed = [socketOrigin, status?.endpoint.hub_url].filter(Boolean).some(rawOrigin => {
      const origin = new URL(rawOrigin!);
      return target.host === origin.host && target.protocol === (origin.protocol === "https:" ? "wss:" : "ws:");
    });
    if (!enabled || !status || !allowed) throw new Error("Socket origin does not match the paired Hub");
    target.searchParams.delete("token");
    const { Channel } = await import("@tauri-apps/api/core");
    const events = new Channel<WireResponse | ArrayBuffer>();
    events.onmessage = (message) => {
      if (message instanceof ArrayBuffer) {
        this.receiveBinary(message);
      } else {
        this.receive(message);
      }
    };
    await invoke("secure_socket_open", { id: this.id, path: target.pathname + target.search, events });
    if (this.readyState >= 2) await invoke("secure_socket_close", { id: this.id });
  }
  private receiveBinary(buffer: ArrayBuffer) {
    if (this.readyState >= 2) return;
    const data = this.binaryType === "arraybuffer" ? buffer : new Blob([buffer]);
    const event = new MessageEvent("message", { data });
    this.dispatchEvent(event);
    this.onmessage?.(event);
  }
  private receive(message: WireResponse) {
    if (message.id !== this.id || this.readyState >= 2) return;
    if (message.type === "opened") {
      this.clearConnectTimer();
      this.readyState = 1;
      const event = new Event("open"); this.dispatchEvent(event); this.onopen?.(event);
    } else if (message.type === "text" || message.type === "binary") {
      let data: string | ArrayBuffer | Blob = message.data ?? "";
      if (message.type === "binary") {
        const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
        data = this.binaryType === "arraybuffer" ? bytes.buffer : new Blob([bytes]);
      }
      const event = new MessageEvent("message", { data }); this.dispatchEvent(event); this.onmessage?.(event);
    } else if (message.type === "error") { this.fail(message.message ?? "Encrypted socket failed"); }
    else if (message.type === "closed") { this.finish(1006); }
  }
  private fail(error: unknown) {
    if (this.readyState >= 2) return;
    lastError = detail(error);
    const event = new Event("error"); this.dispatchEvent(event); this.onerror?.(event);
    this.finish(1006);
    void invoke("secure_socket_close", { id: this.id }).catch(() => {});
  }
  private finish(code: number) {
    this.clearConnectTimer();
    if (this.readyState === 3) return;
    this.readyState = 3; sockets.delete(this);
    const event = new CloseEvent("close", { code, wasClean: code === 1000 }); this.dispatchEvent(event); this.onclose?.(event);
  }
  send(data: string | ArrayBufferLike | Blob | ArrayBufferView) {
    if (changingHub) throw new Error("Switching Hubs");
    if (this.readyState !== 1) throw new DOMException("Encrypted socket is not open", "InvalidStateError");
    const size = typeof data === "string" ? new TextEncoder().encode(data).byteLength : data instanceof Blob ? data.size : data.byteLength;
    if (this.bufferedAmount + size > 32 * 1024 * 1024) { this.fail("Encrypted input queue is full"); return; }
    this.bufferedAmount += size;
    // Preserve order across asynchronous Blob conversion / IPC. In particular
    // bracketed paste must reach the Hub before its following Enter frame.
    this.sends = this.sends.then(async () => {
      try {
        if (this.readyState !== 1) return;
        let payload: string;
        if (typeof data === "string") payload = data;
        else {
          const bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
          let chars = "";
          for (let i = 0; i < bytes.length; i += 8192) chars += String.fromCharCode(...bytes.subarray(i, i + 8192));
          payload = btoa(chars);
        }
        await invoke("secure_socket_send", { id: this.id, data: payload, binary: typeof data !== "string" });
      } finally { this.bufferedAmount -= size; }
    }).catch((error: unknown) => this.fail(error));
  }
  close() {
    if (this.readyState >= 2) return;
    this.readyState = 2;
    void this.opened.then(() => invoke("secure_socket_close", { id: this.id })).catch(() => {}).finally(() => this.finish(1000));
  }
}
export function openSocket(url: string): WebSocket {
  return enabled ? new SecureSocket(url) as unknown as WebSocket : new WebSocket(url);
}
