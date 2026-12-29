import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AgentEvent,
  LocalAgentTaskRecord,
  MachineInfo,
} from "@offdesk/shared";
import {
  eventsWsUrl,
  getBaseUrl,
  getDeviceId,
  type BotAgentKind,
  type BotSessionInfo,
} from "./api";
import {
  localTaskRefStore,
  type LocalTaskRefStore,
} from "./localTaskRefs";
import { routeHubWsEvent, unwrapHubWsFrame } from "./hubEventRouter";
import { emitBotSyncEvent, isBotSyncEvent } from "./botEvents";
import { isSecureConnection, openSocket, secureFetch } from "./secureTransport";
import {
  emitMachineUpgradeProgress,
  type MachineUpgradeProgressEvent,
} from "./upgradeProgressEvents";
import { dispatchConsultProgressFrame } from "./consultProgressStore";

/**
 * Inspects a raw `/ws/events` JSON frame (direct or `{ seq, event }` envelope)
 * and dispatches `BotSyncEvent` frames (`agent_session_created`,
 * `agent_session_updated`, `agent_session_destroyed`, `agent_session_event`)
 * to `botEvents` subscribers. Returns `true` when dispatched.
 */
export function dispatchBotSyncEventFrame(
  raw: Record<string, unknown>,
  missedSinceMs?: number,
): boolean {
  const unwrapped = unwrapHubWsFrame(raw);
  const payload = unwrapped.payload;
  if (!isBotSyncEvent(payload)) return false;
  emitBotSyncEvent(
    missedSinceMs !== undefined && payload.type === "agent_session_event"
      ? { ...payload, missed_since_ms: missedSinceMs }
      : payload,
  );
  return true;
}

/**
 * How long after reconnecting events may still be ones that were missed. The Hub sends
 * those first and in one go, but doesn't say where they end.
 */
const MISSED_EVENTS_WINDOW_MS = 15_000;

/**
 * Returns true when a `/ws/events` frame represents a Hub roster/state change.
 * Uses domain-prefix routing via `routeHubWsEvent` instead of a hardcoded allowlist.
 */
export function isHubStateSyncEvent(raw: Record<string, unknown>): boolean {
  return routeHubWsEvent(raw).kind === "state-sync";
}

// ── Public Types ──────────────────────────────────────────────────────────────

export interface HubChatMessage {
  id: string;
  role: "user" | "agent" | "system";
  text: string;
  timestamp: string;
  status?: "sending" | "sent" | "error";
  rawEventType?: string;
}

export interface HubMachineSummary {
  id: string;
  name: string;
  online: boolean;
}

export interface PrecisionHubStatus {
  connected: boolean;
  machineId: string | null;
  machineName: string;
  latencyMs: number | null;
  machines: HubMachineSummary[];
  error: string | null;
}

/**
 * Mirrors `offdesk_protocol::LocalTaskRefRecord` returned by:
 * - `GET /api/local-task-refs`
 * - `POST /api/local-task-refs/assign`
 * - `POST /api/local-task-refs/{local_ref}/promote`
 */
export interface HubLocalTaskRefRecord {
  local_ref: string;
  seq: number;
  session_id: string;
  title: string;
  promoted_cloud_ref?: string | null;
  promoted_list_id?: string | null;
  created_at: number;
  updated_at: number;
}

export type HubFetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

export interface HubRequestOptions {
  /** Injectable fetch implementation for unit testing. Defaults to global `fetch`. */
  fetchImpl?: HubFetchLike;
  /** Hub base URL (e.g. `http://127.0.0.1:9090`). Defaults to `getBaseUrl()`. */
  baseUrl?: string;
  /** Optional bearer token override. Defaults to token parsed from `eventsWsUrl()`. */
  token?: string | null;
  /** Optional abort signal. */
  signal?: AbortSignal;
  /** Injectable clock in ms for deterministic latency measurement in tests. */
  now?: () => number;
}

export interface ProbeHubMachinesResult {
  connected: boolean;
  machines: HubMachineSummary[];
  latencyMs: number | null;
  error: string | null;
}

export interface SyncLocalTaskRefsResult {
  synced: number;
  records: HubLocalTaskRefRecord[];
  error?: string;
}

export interface DispatchHubChatMessageParams {
  sessionId: string;
  machineId?: string | null;
  cwd?: string;
  text: string;
  deviceId?: string;
}

export interface DispatchHubChatMessageResult {
  delivered: boolean;
  replyText?: string;
  error?: string;
  /** Hub route that handled the request (useful for diagnostics & tests). */
  route?: string;
}

export interface StartHubAgentInFolderParams {
  machineId: string;
  cwd: string;
  prompt?: string;
  agentKind?: BotAgentKind;
  title?: string;
  autoRun?: boolean;
  deviceId?: string;
  taskRefStore?: LocalTaskRefStore;
}

export interface StartHubAgentInFolderResult {
  started: boolean;
  session?: BotSessionInfo;
  localRef?: string;
  hubTaskRef?: HubLocalTaskRefRecord | null;
  promptDelivered?: boolean;
  error?: string;
}

export interface HubChatThreadTarget {
  id: string;
  sessionId?: string;
  machineId?: string | null;
  cwd?: string;
  title?: string;
}

export interface StartSessionInFolderResult {
  localRecord: LocalAgentTaskRecord;
  hubResult: StartHubAgentInFolderResult | null;
}

export interface ParsedHubWsChatEvent {
  threadId: string;
  role: "user" | "agent" | "system";
  text: string;
  appendChunk?: boolean;
  status?: "sending" | "sent" | "error";
  rawEventType: string;
  turnEnded?: boolean;
}

export interface UsePrecisionHubChatOptions {
  taskRefStore?: LocalTaskRefStore;
  enabled?: boolean;
  baseUrl?: string;
  token?: string | null;
  fetchImpl?: HubFetchLike;
  /** Injectable WebSocket constructor/factory for tests. */
  webSocketFactory?: (url: string) => WebSocket;
  /** Whether to open `/ws/events` automatically when Hub is connected. Default `true`. */
  autoConnectWs?: boolean;
  /** Optional listener invoked for every JSON frame received on `/ws/events`. */
  onHubEvent?: (rawEvent: Record<string, unknown>) => void;
}

export interface UsePrecisionHubChatResult {
  hubStatus: PrecisionHubStatus;
  messagesByThread: Record<string, HubChatMessage[]>;
  sendingThreadId: string | null;
  /** Incremented every time `/ws/events` connects/reconnects. */
  wsOpenGen: number;
  /** True while `/ws/events` WebSocket is currently open. */
  wsConnected: boolean;
  /** True after a previously open `/ws/events` socket dropped and is reconnecting. */
  wsReconnecting: boolean;
  /** Sends a JSON frame over the active `/ws/events` socket. */
  sendWsMessage: (payload: Record<string, unknown>) => boolean;
  refresh: () => Promise<ProbeHubMachinesResult>;
  sendMessage: (
    thread: string | HubChatThreadTarget,
    text: string,
  ) => Promise<DispatchHubChatMessageResult>;
  startSessionInFolder: (
    machineId: string,
    folderPath: string,
    prompt?: string,
  ) => Promise<StartSessionInFolderResult>;
}

// ── Internal Helpers ──────────────────────────────────────────────────────────

/**
 * The socket URL with its origin. A UI served by the Hub itself has no base URL,
 * so its socket path is relative and belongs to the page's origin. Null when
 * there is no http(s) origin to use.
 */
export function absoluteWsUrl(
  url: string,
  pageUrl: string | null = typeof window === "undefined"
    ? null
    : (window.location?.href ?? null),
): string | null {
  if (/^wss?:\/\//.test(url)) return url;
  if (!url.startsWith("/") || !pageUrl || !/^https?:\/\//.test(pageUrl)) return null;
  return new URL(url, pageUrl).href.replace(/^http/, "ws");
}

const DEFAULT_OFFLINE_STATUS: PrecisionHubStatus = {
  connected: false,
  machineId: null,
  machineName: "Offline",
  latencyMs: null,
  machines: [],
  error: null,
};

function currentNow(options?: HubRequestOptions): number {
  if (options?.now) return options.now();
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now();
  }
  return Date.now();
}

function resolveBaseUrl(options?: HubRequestOptions): string {
  const raw = options?.baseUrl !== undefined ? options.baseUrl : getBaseUrl();
  return raw.replace(/\/+$/, "");
}

function resolveAuthToken(options?: HubRequestOptions): string | null {
  if (options?.token !== undefined) return options.token;
  try {
    const wsUrl = eventsWsUrl();
    const parsed = new URL(wsUrl, "http://localhost");
    return parsed.searchParams.get("token");
  } catch {
    return null;
  }
}

function resolveFetch(options?: HubRequestOptions): HubFetchLike | null {
  if (options?.fetchImpl) return options.fetchImpl;
  // A paired phone reaches its Hub only through the encrypted channel; a plain
  // fetch would fail, and the live event socket would never be opened.
  if (options?.baseUrl === undefined && isSecureConnection()) {
    const base = resolveBaseUrl(options);
    return (input, init) =>
      secureFetch(
        init?.method ?? "GET",
        input.startsWith(base) ? input.slice(base.length) : input,
        typeof init?.body === "string" ? init.body : undefined,
        init?.signal ?? undefined,
      );
  }
  if (typeof fetch === "function") return fetch;
  return null;
}

function buildHeaders(
  options?: HubRequestOptions,
  hasJsonBody = false,
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (hasJsonBody) {
    headers["Content-Type"] = "application/json";
  }
  const token = resolveAuthToken(options);
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  return headers;
}

function formatErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  return "Unknown Hub error";
}

function titleFromCwd(cwd: string): string {
  const trimmed = cwd.replace(/\/+$/, "");
  const segments = trimmed.split("/").filter(Boolean);
  return segments[segments.length - 1] || cwd || "workspace";
}

function makeMessageId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function readErrorBody(res: Response): Promise<string> {
  try {
    const text = await res.text();
    if (!text) return `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(text) as { error?: string; message?: string };
      if (typeof parsed.error === "string" && parsed.error.trim()) {
        return parsed.error.trim();
      }
      if (typeof parsed.message === "string" && parsed.message.trim()) {
        return parsed.message.trim();
      }
    } catch {
      // Plain text error body
    }
    return text.trim() || `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

function extractReplyText(payload: unknown): string | undefined {
  if (!payload || typeof payload !== "object") return undefined;
  const obj = payload as Record<string, unknown>;
  for (const key of ["replyText", "reply_text", "reply", "text", "body"]) {
    const val = obj[key];
    if (typeof val === "string" && val.trim()) {
      return val;
    }
  }
  if (obj.message && typeof obj.message === "object") {
    const msg = obj.message as Record<string, unknown>;
    if (typeof msg.body === "string" && msg.body.trim()) {
      return msg.body;
    }
  }
  return undefined;
}

function buildStatusFromProbe(probe: ProbeHubMachinesResult): PrecisionHubStatus {
  if (!probe.connected) {
    return {
      connected: false,
      machineId: null,
      machineName: "Offline",
      latencyMs: null,
      machines: [],
      error: probe.error,
    };
  }
  const primary =
    probe.machines.find((m) => m.online) ?? probe.machines[0] ?? null;
  return {
    connected: true,
    machineId: primary?.id ?? null,
    machineName: primary?.name ?? "Local Hub",
    latencyMs: probe.latencyMs,
    machines: probe.machines,
    error: null,
  };
}

// ── Hub REST Helpers ──────────────────────────────────────────────────────────

/**
 * Probes `GET /api/machines` on the Offdesk Hub, measuring RTT latency.
 * Never throws; returns `{ connected: false, machines: [], latencyMs: null }` on error.
 */
export async function probeHubMachines(
  options?: HubRequestOptions,
): Promise<ProbeHubMachinesResult> {
  const fetchFn = resolveFetch(options);
  if (!fetchFn) {
    return {
      connected: false,
      machines: [],
      latencyMs: null,
      error: "fetch is not available",
    };
  }

  const baseUrl = resolveBaseUrl(options);
  const url = `${baseUrl}/api/machines`;
  const startedAt = currentNow(options);

  try {
    const res = await fetchFn(url, {
      method: "GET",
      headers: buildHeaders(options, false),
      signal: options?.signal,
    });
    const latencyMs = Math.max(0, Math.round(currentNow(options) - startedAt));

    if (!res.ok) {
      const errText = await readErrorBody(res);
      return {
        connected: false,
        machines: [],
        latencyMs: null,
        error: errText,
      };
    }

    const raw = (await res.json()) as unknown;
    const list = Array.isArray(raw) ? raw : [];
    const machines: HubMachineSummary[] = list
      .filter((item): item is MachineInfo & { online?: boolean } =>
        Boolean(item && typeof item === "object" && typeof (item as MachineInfo).id === "string"),
      )
      .map((item) => ({
        id: item.id,
        name: typeof item.name === "string" && item.name.trim() ? item.name : item.id,
        online: item.online !== false,
      }));

    return {
      connected: true,
      machines,
      latencyMs,
      error: null,
    };
  } catch (err) {
    return {
      connected: false,
      machines: [],
      latencyMs: null,
      error: formatErrorMessage(err),
    };
  }
}

/**
 * Fetches `GET /api/local-task-refs` and puts the Hub's Cloud bindings on the
 * conversations already in `LocalTaskRefStore`. Its titles are from when each number was
 * given out ("Claude Code", a folder), so they only name a conversation that has no name.
 * It adds none: the Hub keeps a number for
 * every session it ever had, and which of them are conversations (with their folder, agent
 * and times) only the Hub's snapshot says.
 * Best-effort and non-fatal if the Hub is offline or predates `/api/local-task-refs`.
 */
export async function syncLocalTaskRefsFromHub(
  store: LocalTaskRefStore,
  options?: HubRequestOptions,
): Promise<SyncLocalTaskRefsResult> {
  const fetchFn = resolveFetch(options);
  if (!fetchFn) {
    return { synced: 0, records: [], error: "fetch is not available" };
  }

  const url = `${resolveBaseUrl(options)}/api/local-task-refs`;
  try {
    const res = await fetchFn(url, {
      method: "GET",
      headers: buildHeaders(options, false),
      signal: options?.signal,
    });

    if (!res.ok) {
      return {
        synced: 0,
        records: [],
        error: await readErrorBody(res),
      };
    }

    const raw = (await res.json()) as unknown;
    const records = Array.isArray(raw)
      ? (raw.filter(
          (item): item is HubLocalTaskRefRecord =>
            Boolean(
              item &&
                typeof item === "object" &&
                typeof (item as HubLocalTaskRefRecord).session_id === "string" &&
                typeof (item as HubLocalTaskRefRecord).local_ref === "string",
            ),
        ) as HubLocalTaskRefRecord[])
      : [];

    let synced = 0;
    for (const rec of records) {
      const local = store.getBySessionId(rec.session_id);
      if (!local) continue;
      if (rec.title && !local.title.trim()) {
        store.update(rec.session_id, { title: rec.title });
        synced += 1;
      }

      if (
        rec.promoted_cloud_ref &&
        rec.promoted_list_id &&
        local.cloudBinding?.cloudRef !== rec.promoted_cloud_ref
      ) {
        store.promoteToCloud(local.ref, {
          listKey: rec.promoted_list_id,
          cloudRef: rec.promoted_cloud_ref,
          taskId: rec.promoted_cloud_ref,
        });
      }
    }

    return { synced, records };
  } catch (err) {
    return {
      synced: 0,
      records: [],
      error: formatErrorMessage(err),
    };
  }
}

/**
 * Calls `POST /api/local-task-refs/assign` on the Hub to persist an `ODK-*` binding.
 * Best-effort and non-fatal: returns `null` if the Hub is older (404) or offline.
 */
export async function assignLocalTaskRefOnHub(
  sessionId: string,
  title?: string,
  options?: HubRequestOptions,
): Promise<HubLocalTaskRefRecord | null> {
  const trimmedSessionId = sessionId.trim();
  if (!trimmedSessionId) return null;

  const fetchFn = resolveFetch(options);
  if (!fetchFn) return null;

  const url = `${resolveBaseUrl(options)}/api/local-task-refs/assign`;
  const payload: { session_id: string; title?: string } = {
    session_id: trimmedSessionId,
  };
  if (title !== undefined && title.trim()) {
    payload.title = title.trim();
  }

  try {
    const res = await fetchFn(url, {
      method: "POST",
      headers: buildHeaders(options, true),
      body: JSON.stringify(payload),
      signal: options?.signal,
    });

    if (!res.ok) {
      return null;
    }

    const data = (await res.json()) as HubLocalTaskRefRecord;
    if (!data || typeof data.local_ref !== "string" || typeof data.session_id !== "string") {
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

/**
 * Dispatches a chat message to the live Hub:
 * - When `machineId` is present: `POST /api/machines/{machine_id}/agent-sessions/{session_id}/prompt`
 * - Otherwise: `POST /api/bot-messages` (`kind: "question"`, `to: sessionId`)
 *
 * Never throws; returns `{ delivered: false, error }` when offline or rejected.
 */
export async function dispatchHubChatMessage(
  params: DispatchHubChatMessageParams,
  options?: HubRequestOptions,
): Promise<DispatchHubChatMessageResult> {
  const text = params.text.trim();
  if (!text) {
    return { delivered: false, error: "Message text must not be empty" };
  }

  const fetchFn = resolveFetch(options);
  if (!fetchFn) {
    return { delivered: false, error: "fetch is not available" };
  }

  const baseUrl = resolveBaseUrl(options);
  const deviceId = params.deviceId ?? (typeof window !== "undefined" ? getDeviceId() : undefined);

  const hasMachine = Boolean(params.machineId && params.machineId.trim());
  const route = hasMachine
    ? `/api/machines/${encodeURIComponent(params.machineId!.trim())}/agent-sessions/${encodeURIComponent(params.sessionId)}/prompt`
    : "/api/bot-messages";

  const body = hasMachine
    ? {
        text,
        ...(deviceId ? { device_id: deviceId } : {}),
      }
    : {
        kind: "question",
        to: params.sessionId,
        text,
      };

  try {
    let res = await fetchFn(`${baseUrl}${route}`, {
      method: "POST",
      headers: buildHeaders(options, true),
      body: JSON.stringify(body),
      signal: options?.signal,
    });

    // Belt-and-suspenders: if a direct `/agent-sessions/{id}/prompt` call fails with
    // a control-lease 403/409, acquire control for this device and retry once.
    if (
      hasMachine &&
      deviceId &&
      (res.status === 403 || res.status === 409)
    ) {
      try {
        await fetchFn(`${baseUrl}/api/mode/control`, {
          method: "POST",
          headers: buildHeaders(options, true),
          body: JSON.stringify({
            machine_id: params.machineId!.trim(),
            device_id: deviceId,
          }),
          signal: options?.signal,
        });
        res = await fetchFn(`${baseUrl}${route}`, {
          method: "POST",
          headers: buildHeaders(options, true),
          body: JSON.stringify(body),
          signal: options?.signal,
        });
      } catch {
        // Fall through to normal error reporting below.
      }
    }

    if (!res.ok) {
      return {
        delivered: false,
        error: await readErrorBody(res),
        route,
      };
    }

    let replyText: string | undefined;
    try {
      const rawText = await res.text();
      if (rawText) {
        const parsed = JSON.parse(rawText) as unknown;
        // For `/api/bot-messages`, the echoed `MessageRow` contains our own outbound `text`,
        // so only surface `replyText` when the server returns an explicit reply payload.
        if (hasMachine) {
          replyText = extractReplyText(parsed);
        } else if (parsed && typeof parsed === "object" && "reply" in parsed) {
          replyText = extractReplyText(parsed);
        }
      }
    } catch {
      // Empty or non-JSON 200/204 response is normal for prompt delivery.
    }

    return {
      delivered: true,
      ...(replyText ? { replyText } : {}),
      route,
    };
  } catch (err) {
    return {
      delivered: false,
      error: formatErrorMessage(err),
      route,
    };
  }
}

/**
 * Starts a real headless Agent session on a Hub machine in `cwd`:
 * 1. `POST /api/machines/{machine_id}/agent-sessions`
 * 2. Best-effort `POST /api/local-task-refs/assign` for the new session
 * 3. Optional local `LocalTaskRefStore` allocation
 * 4. Optional initial prompt dispatch via `dispatchHubChatMessage`
 */
export async function startHubAgentInFolder(
  params: StartHubAgentInFolderParams,
  options?: HubRequestOptions,
): Promise<StartHubAgentInFolderResult> {
  const machineId = params.machineId.trim();
  const cwd = params.cwd.trim();
  if (!machineId || !cwd) {
    return {
      started: false,
      error: "machineId and cwd are required",
    };
  }

  const fetchFn = resolveFetch(options);
  if (!fetchFn) {
    return {
      started: false,
      error: "fetch is not available",
    };
  }

  const agentKind: BotAgentKind = params.agentKind ?? "claude";
  const title = params.title?.trim() || titleFromCwd(cwd);
  const deviceId = params.deviceId ?? (typeof window !== "undefined" ? getDeviceId() : undefined);
  const route = `/api/machines/${encodeURIComponent(machineId)}/agent-sessions`;

  try {
    const res = await fetchFn(`${resolveBaseUrl(options)}${route}`, {
      method: "POST",
      headers: buildHeaders(options, true),
      body: JSON.stringify({
        agent_kind: agentKind,
        cwd,
        title,
        ...(params.autoRun !== undefined ? { auto_run: params.autoRun } : {}),
        ...(deviceId ? { device_id: deviceId } : {}),
      }),
      signal: options?.signal,
    });

    if (!res.ok) {
      return {
        started: false,
        error: await readErrorBody(res),
      };
    }

    const session = (await res.json()) as BotSessionInfo;

    const hubTaskRef = await assignLocalTaskRefOnHub(
      session.id,
      session.title || title,
      options,
    );

    let localRef: string | undefined = hubTaskRef?.local_ref;
    if (params.taskRefStore) {
      const localRecord = params.taskRefStore.allocate({
        sessionId: session.id,
        title: session.title || title,
        cwd: session.cwd || cwd,
        machineId: session.machine_id || machineId,
        agentKind: session.agent_kind || agentKind,
      });
      localRef = localRef ?? localRecord.ref;
    }

    let promptDelivered: boolean | undefined;
    if (params.prompt && params.prompt.trim()) {
      const promptRes = await dispatchHubChatMessage(
        {
          sessionId: session.id,
          machineId,
          cwd,
          text: params.prompt.trim(),
          deviceId,
        },
        options,
      );
      promptDelivered = promptRes.delivered;
    }

    return {
      started: true,
      session,
      localRef,
      hubTaskRef,
      ...(promptDelivered !== undefined ? { promptDelivered } : {}),
    };
  } catch (err) {
    return {
      started: false,
      error: formatErrorMessage(err),
    };
  }
}

// ── WebSocket Event Parser ────────────────────────────────────────────────────

/**
 * Parses an incoming `/ws/events` JSON frame into a normalized chat event
 * when it represents an agent session or bot message update.
 */
export function parseHubWsEvent(
  raw: string | Record<string, unknown>,
): ParsedHubWsChatEvent | null {
  let data: Record<string, unknown>;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== "object") return null;
      data = parsed as Record<string, unknown>;
    } catch {
      return null;
    }
  } else {
    data = raw;
  }

  const eventType = typeof data.type === "string" ? data.type : "";

  if (
    eventType === "agent_session_event" &&
    typeof data.session_id === "string" &&
    data.event &&
    typeof data.event === "object"
  ) {
    const sessionId = data.session_id;
    const ev = data.event as AgentEvent;

    switch (ev.type) {
      case "agent_message_chunk":
        if (typeof ev.text === "string" && ev.text.length > 0) {
          return {
            threadId: sessionId,
            role: "agent",
            text: ev.text,
            appendChunk: true,
            rawEventType: ev.type,
          };
        }
        return null;
      case "question":
        if (typeof ev.prompt === "string" && ev.prompt.trim()) {
          return {
            threadId: sessionId,
            role: "agent",
            text: ev.prompt,
            rawEventType: ev.type,
          };
        }
        return null;
      case "error":
        if (typeof ev.message === "string" && ev.message.trim()) {
          return {
            threadId: sessionId,
            role: "system",
            text: ev.message,
            status: "error",
            rawEventType: ev.type,
          };
        }
        return null;
      case "turn_ended":
        return {
          threadId: sessionId,
          role: "system",
          text: "",
          rawEventType: ev.type,
          turnEnded: true,
        };
      default:
        return null;
    }
  }

  if (
    (eventType === "bot_message" || eventType === "message_created") &&
    typeof data.body === "string" &&
    data.body.trim()
  ) {
    const threadId =
      (typeof data.thread_id === "string" && data.thread_id) ||
      (typeof data.from_bot_id === "string" && data.from_bot_id) ||
      (typeof data.to_bot_id === "string" && data.to_bot_id) ||
      "";
    if (!threadId) return null;
    return {
      threadId,
      role: "agent",
      text: data.body,
      rawEventType: eventType,
    };
  }

  return null;
}

// ── React Hook ────────────────────────────────────────────────────────────────

export function usePrecisionHubChat(
  options: UsePrecisionHubChatOptions = {},
): UsePrecisionHubChatResult {
  const {
    taskRefStore = localTaskRefStore,
    enabled = true,
    baseUrl,
    token,
    fetchImpl,
    webSocketFactory,
    autoConnectWs = true,
    onHubEvent,
  } = options;

  const onHubEventRef = useRef(onHubEvent);
  onHubEventRef.current = onHubEvent;

  const [hubStatus, setHubStatus] = useState<PrecisionHubStatus>(
    DEFAULT_OFFLINE_STATUS,
  );
  const [messagesByThread, setMessagesByThread] = useState<
    Record<string, HubChatMessage[]>
  >({});
  const [sendingThreadId, setSendingThreadId] = useState<string | null>(null);

  // Maps optimistic local thread IDs -> real Hub session IDs (and vice-versa for WS routing).
  const hubSessionByThreadRef = useRef<Map<string, string>>(new Map());
  const threadByHubSessionRef = useRef<Map<string, string>>(new Map());
  const hubStatusRef = useRef<PrecisionHubStatus>(hubStatus);
  hubStatusRef.current = hubStatus;

  const requestOptsRef = useRef<HubRequestOptions>({
    baseUrl,
    token,
    fetchImpl,
  });
  requestOptsRef.current = { baseUrl, token, fetchImpl };

  const appendMessage = useCallback(
    (threadId: string, msg: HubChatMessage) => {
      setMessagesByThread((prev) => {
        const list = prev[threadId] ?? [];
        return { ...prev, [threadId]: [...list, msg] };
      });
    },
    [],
  );

  const updateMessageStatus = useCallback(
    (
      threadId: string,
      messageId: string,
      status: "sending" | "sent" | "error",
    ) => {
      setMessagesByThread((prev) => {
        const list = prev[threadId];
        if (!list) return prev;
        return {
          ...prev,
          [threadId]: list.map((m) =>
            m.id === messageId ? { ...m, status } : m,
          ),
        };
      });
    },
    [],
  );

  const ingestWsEvent = useCallback((parsed: ParsedHubWsChatEvent) => {
    const targetThreadId =
      threadByHubSessionRef.current.get(parsed.threadId) ?? parsed.threadId;

    if (parsed.turnEnded) {
      setSendingThreadId((current) =>
        current === targetThreadId ? null : current,
      );
      return;
    }

    if (!parsed.text) return;

    setMessagesByThread((prev) => {
      const list = prev[targetThreadId] ?? [];
      if (parsed.appendChunk && list.length > 0) {
        const last = list[list.length - 1];
        if (
          last.role === "agent" &&
          last.rawEventType === "agent_message_chunk"
        ) {
          const updated: HubChatMessage = {
            ...last,
            text: last.text + parsed.text,
            timestamp: new Date().toISOString(),
          };
          return {
            ...prev,
            [targetThreadId]: [...list.slice(0, -1), updated],
          };
        }
      }

      const nextMsg: HubChatMessage = {
        id: makeMessageId("hub"),
        role: parsed.role,
        text: parsed.text,
        timestamp: new Date().toISOString(),
        status: parsed.status ?? "sent",
        rawEventType: parsed.rawEventType,
      };
      return {
        ...prev,
        [targetThreadId]: [...list, nextMsg],
      };
    });
  }, []);

  const refresh = useCallback(async (): Promise<ProbeHubMachinesResult> => {
    const probe = await probeHubMachines(requestOptsRef.current);
    setHubStatus(buildStatusFromProbe(probe));
    if (probe.connected) {
      void syncLocalTaskRefsFromHub(taskRefStore, requestOptsRef.current);
    }
    return probe;
  }, [taskRefStore]);

  // Probe Hub on mount when enabled.
  useEffect(() => {
    if (!enabled) {
      setHubStatus(DEFAULT_OFFLINE_STATUS);
      return;
    }
    let cancelled = false;
    void (async () => {
      const probe = await probeHubMachines(requestOptsRef.current);
      if (cancelled) return;
      setHubStatus(buildStatusFromProbe(probe));
      if (probe.connected) {
        void syncLocalTaskRefsFromHub(taskRefStore, requestOptsRef.current);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, taskRefStore]);

  const wsRef = useRef<WebSocket | null>(null);
  const [wsOpenGen, setWsOpenGen] = useState(0);
  const [wsConnected, setWsConnected] = useState(false);
  const [wsReconnecting, setWsReconnecting] = useState(false);

  const sendWsMessage = useCallback((payload: Record<string, unknown>): boolean => {
    const socket = wsRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    try {
      socket.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }, []);

  // Subscribe to `/ws/events` when connected, with bounded reconnect backoff and clean unmount.
  useEffect(() => {
    if (!enabled || !autoConnectWs || !hubStatus.connected) {
      return;
    }
    if (!webSocketFactory && typeof WebSocket === "undefined") {
      return;
    }

    let disposed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    let lastWsSeq = 0;
    /** When the event `lastWsSeq` came in: whatever is missed happened after it. */
    let lastWsSeqAtMs = 0;
    let openedOnce = false;

    const buildWsUrl = (): string => {
      const afterSeq = lastWsSeq > 0 ? lastWsSeq : undefined;
      if (baseUrl !== undefined) {
        const wsBase = baseUrl.replace(/\/+$/, "").replace(/^http/, "ws");
        const params = new URLSearchParams();
        const resolvedToken = resolveAuthToken(requestOptsRef.current);
        if (resolvedToken) params.set("token", resolvedToken);
        const deviceId = typeof window !== "undefined" ? getDeviceId() : "";
        if (deviceId) params.set("device_id", deviceId);
        if (afterSeq && afterSeq > 0) params.set("after_seq", String(afterSeq));
        const qs = params.toString();
        return `${wsBase}/ws/events${qs ? `?${qs}` : ""}`;
      }
      const deviceId = typeof window !== "undefined" ? getDeviceId() : undefined;
      return eventsWsUrl(deviceId || undefined, afterSeq);
    };

    const connect = () => {
      if (disposed) return;
      const url = absoluteWsUrl(buildWsUrl());
      if (!url) return;
      const usedAfterSeq = lastWsSeq > 0;
      const missedSinceMs = lastWsSeqAtMs;
      let openedAtMs = 0;
      let receivedAnyFrame = false;

      try {
        ws = webSocketFactory ? webSocketFactory(url) : openSocket(url);
        wsRef.current = ws;
      } catch {
        return;
      }

      ws.onopen = () => {
        attempt = 0;
        openedOnce = true;
        openedAtMs = Date.now();
        if (!disposed) {
          setWsConnected(true);
          setWsReconnecting(false);
          setWsOpenGen((g) => g + 1);
        }
      };

      ws.onmessage = (event) => {
        if (disposed || typeof event.data !== "string") return;
        receivedAnyFrame = true;
        try {
          const raw = JSON.parse(event.data) as unknown;
          if (raw && typeof raw === "object") {
            const record = raw as Record<string, unknown>;
            const unwrapped = unwrapHubWsFrame(record);
            if (
              unwrapped.eventType === "requires_resync" ||
              record.requires_resync === true
            ) {
              // Reset WS replay cursor so subsequent reconnects start cleanly from live tail.
              lastWsSeq = 0;
            } else if (
              typeof record.seq === "number" &&
              Number.isFinite(record.seq) &&
              record.seq > lastWsSeq
            ) {
              lastWsSeq = record.seq;
              lastWsSeqAtMs = Date.now();
            }
            if (onHubEventRef.current) {
              onHubEventRef.current(record);
            }
            dispatchBotSyncEventFrame(
              record,
              usedAfterSeq && Date.now() - openedAtMs < MISSED_EVENTS_WINDOW_MS
                ? missedSinceMs
                : undefined,
            );
            if (unwrapped.eventType === "machine_upgrade_progress") {
              emitMachineUpgradeProgress(
                unwrapped.payload as unknown as MachineUpgradeProgressEvent,
              );
            } else if (unwrapped.eventType === "consult_progress") {
              dispatchConsultProgressFrame(record);
            }
          }
        } catch {
          // Ignore malformed JSON frames
        }
        const parsed = parseHubWsEvent(event.data);
        if (parsed) {
          ingestWsEvent(parsed);
        }
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
        if (disposed) return;
        setWsConnected(false);
        if (openedOnce) {
          setWsReconnecting(true);
        }
        // If Hub closed immediately when we supplied `after_seq` (gap/resync), drop the stale
        // cursor so the next reconnect subscribes cleanly at the live tail instead of looping.
        if (usedAfterSeq && !receivedAnyFrame) {
          lastWsSeq = 0;
        }
        attempt = Math.min(attempt + 1, 5);
        const delayMs = Math.min(15_000, 1000 * 2 ** (attempt - 1));
        reconnectTimer = setTimeout(connect, delayMs);
      };
    };

    const handleOnline = () => {
      if (disposed) return;
      if (!ws || ws.readyState === WebSocket.CLOSED) {
        if (reconnectTimer !== null) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        attempt = 0;
        connect();
      }
    };
    if (typeof window !== "undefined") {
      window.addEventListener("online", handleOnline);
    }

    connect();

    return () => {
      disposed = true;
      if (typeof window !== "undefined") {
        window.removeEventListener("online", handleOnline);
      }
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
      }
      if (ws) {
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
        ws.onopen = null;
        ws.onmessage = null;
        ws.onclose = null;
        ws.onerror = null;
        try {
          ws.close();
        } catch {
          // Ignore close errors on teardown
        }
      }
    };
  }, [enabled, autoConnectWs, hubStatus.connected, baseUrl, webSocketFactory, ingestWsEvent]);

  const sendMessage = useCallback(
    async (
      thread: string | HubChatThreadTarget,
      text: string,
    ): Promise<DispatchHubChatMessageResult> => {
      const trimmed = text.trim();
      if (!trimmed) {
        return { delivered: false, error: "Message text must not be empty" };
      }

      const threadTarget: HubChatThreadTarget =
        typeof thread === "string" ? { id: thread } : thread;
      const threadId = threadTarget.id;
      const resolvedSessionId =
        hubSessionByThreadRef.current.get(threadId) ??
        threadTarget.sessionId ??
        threadId;
      const resolvedMachineId =
        threadTarget.machineId !== undefined
          ? threadTarget.machineId
          : hubStatusRef.current.machineId;

      const userMessageId = makeMessageId("usr");
      const nowIso = new Date().toISOString();

      appendMessage(threadId, {
        id: userMessageId,
        role: "user",
        text: trimmed,
        timestamp: nowIso,
        status: hubStatusRef.current.connected ? "sending" : "sent",
      });

      if (!hubStatusRef.current.connected) {
        appendMessage(threadId, {
          id: makeMessageId("sys"),
          role: "system",
          text: "Hub offline — message queued locally.",
          timestamp: new Date().toISOString(),
          status: "sent",
          rawEventType: "local_queued",
        });
        return {
          delivered: false,
          error: "Hub offline (queued locally)",
        };
      }

      setSendingThreadId(threadId);
      try {
        const result = await dispatchHubChatMessage(
          {
            sessionId: resolvedSessionId,
            machineId: resolvedMachineId,
            cwd: threadTarget.cwd,
            text: trimmed,
          },
          requestOptsRef.current,
        );

        if (result.delivered) {
          updateMessageStatus(threadId, userMessageId, "sent");
          if (result.replyText) {
            appendMessage(threadId, {
              id: makeMessageId("agt"),
              role: "agent",
              text: result.replyText,
              timestamp: new Date().toISOString(),
              status: "sent",
            });
          }
        } else {
          updateMessageStatus(threadId, userMessageId, "error");
          appendMessage(threadId, {
            id: makeMessageId("sys"),
            role: "system",
            text: `Delivery failed: ${result.error ?? "Hub unreachable"}`,
            timestamp: new Date().toISOString(),
            status: "error",
            rawEventType: "delivery_error",
          });
        }

        return result;
      } finally {
        setSendingThreadId((current) =>
          current === threadId ? null : current,
        );
      }
    },
    [appendMessage, updateMessageStatus],
  );

  const startSessionInFolder = useCallback(
    async (
      machineId: string,
      folderPath: string,
      prompt?: string,
    ): Promise<StartSessionInFolderResult> => {
      const cleanMachineId =
        machineId.trim() || hubStatusRef.current.machineId || "local-machine";
      const cleanPath = folderPath.trim() || "~";
      const title = titleFromCwd(cleanPath);
      const localSessionId = `local-session-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

      // Allocate local ODK-* ref immediately so UI updates optimistically.
      const localRecord = taskRefStore.allocate({
        sessionId: localSessionId,
        title,
        cwd: cleanPath,
        machineId: cleanMachineId,
        agentKind: "claude",
        status: "in-progress",
      });

      if (prompt && prompt.trim()) {
        appendMessage(localRecord.id, {
          id: makeMessageId("usr"),
          role: "user",
          text: prompt.trim(),
          timestamp: new Date().toISOString(),
          status: hubStatusRef.current.connected ? "sending" : "sent",
        });
      }

      if (!hubStatusRef.current.connected) {
        appendMessage(localRecord.id, {
          id: makeMessageId("sys"),
          role: "system",
          text: `Created ${localRecord.ref} locally in ${cleanPath} (Hub offline).`,
          timestamp: new Date().toISOString(),
          status: "sent",
          rawEventType: "local_session_created",
        });
        return { localRecord, hubResult: null };
      }

      const hubResult = await startHubAgentInFolder(
        {
          machineId: cleanMachineId,
          cwd: cleanPath,
          prompt,
          title,
        },
        requestOptsRef.current,
      );

      if (hubResult.started && hubResult.session) {
        hubSessionByThreadRef.current.set(localRecord.id, hubResult.session.id);
        threadByHubSessionRef.current.set(hubResult.session.id, localRecord.id);
      } else if (hubResult.error) {
        appendMessage(localRecord.id, {
          id: makeMessageId("sys"),
          role: "system",
          text: `Hub session start failed: ${hubResult.error}`,
          timestamp: new Date().toISOString(),
          status: "error",
          rawEventType: "session_start_error",
        });
      }

      return { localRecord, hubResult };
    },
    [taskRefStore, appendMessage],
  );

  return {
    hubStatus,
    messagesByThread,
    sendingThreadId,
    wsOpenGen,
    wsConnected,
    wsReconnecting,
    sendWsMessage,
    refresh,
    sendMessage,
    startSessionInFolder,
  };
}
