// Client & persisted favorites store for Owner-facing Embed Ops Debug Console
// (hub routes in crates/hub/src/routes/embed_ops.rs).

import { ApiError, eventsWsUrl, getAuthToken, getBaseUrl } from "./api";
import {
  createSseParser,
  type EmbedAgentEvent,
  type EmbedSequencedEvent,
  type SseFrame,
} from "./embedChatApi";
import { orchRequest } from "./orchestrationApi";

export type DebugSessionMode = "synthetic" | "customer";

export interface DebugScenario {
  brand?: string;
  country?: string;
  stage?: string;
  notes?: string;
}

export interface DebugCustomerSummary {
  customerId: string;
  customerName?: string | null;
  threadId?: string | null;
  channel?: string | null;
  lastTurnAt: number;
  sessionCount: number;
}

export interface ListDebugCustomersResponse {
  customers: DebugCustomerSummary[];
}

export interface ListDebugCustomersOptions {
  spaceId?: string | null;
  botId?: string | null;
  q?: string;
  limit?: number;
}

export interface CreateDebugSessionInput {
  botId: string;
  mode: DebugSessionMode;
  scenario?: DebugScenario;
  customerId?: string;
  customerName?: string | null;
  threadId?: string | null;
  channel?: string | null;
}

export interface DebugSessionInfo {
  sessionId: string;
  botId: string;
  botName: string;
  botHandle: string;
  mode: DebugSessionMode;
  customerId: string;
  customerName: string;
  threadId?: string | null;
  channel?: string | null;
  isDebug: true;
  lastSeq: number;
}

export interface SendDebugMessageResponse {
  ok: true;
  sessionId: string;
  turnSeq: number;
}

export interface FetchDebugEventsResponse {
  sessionId: string;
  status: string;
  events: EmbedSequencedEvent[];
  lastSeq: number;
}

export interface SendDebugCorrectionInput {
  question: string;
  assistantReply: string;
  toolSummary?: string;
  correction: string;
}

export interface SendDebugCorrectionResponse {
  ok: true;
  messageId: string;
  botId: string;
  botName: string;
  botHandle: string;
  delivered: boolean;
}

export interface StreamDebugEventsCallbacks {
  onEvent?: (item: EmbedSequencedEvent) => void;
  onStatus?: (status: string) => void;
  onError?: (error: Error) => void;
  onDone?: () => void;
}

export interface StreamDebugEventsOptions {
  afterSeq?: number;
  signal?: AbortSignal;
  reconnect?: boolean;
  reconnectDelayMs?: number;
}

function resolveHubBearerToken(): string | null {
  const direct = getAuthToken();
  if (direct && direct.trim()) return direct.trim();
  try {
    const ws = eventsWsUrl();
    const parsed = new URL(ws, "http://localhost");
    const fromWs = parsed.searchParams.get("token");
    return fromWs && fromWs.trim() ? fromWs.trim() : null;
  } catch {
    return null;
  }
}

export function listDebugCustomers(
  opts?: ListDebugCustomersOptions,
  signal?: AbortSignal,
): Promise<ListDebugCustomersResponse> {
  const params = new URLSearchParams();
  if (opts?.spaceId?.trim()) {
    params.set("spaceId", opts.spaceId.trim());
  }
  if (opts?.botId?.trim()) {
    params.set("botId", opts.botId.trim());
  }
  if (opts?.q?.trim()) {
    params.set("q", opts.q.trim());
  }
  if (opts?.limit !== undefined && Number.isFinite(opts.limit)) {
    params.set(
      "limit",
      String(Math.max(1, Math.min(100, Math.floor(opts.limit)))),
    );
  }
  const qs = params.toString();
  return orchRequest<ListDebugCustomersResponse>(
    "GET",
    `/api/embed-ops/debug/customers${qs ? `?${qs}` : ""}`,
    undefined,
    signal,
  );
}

export function createDebugSession(
  input: CreateDebugSessionInput,
  signal?: AbortSignal,
): Promise<DebugSessionInfo> {
  return orchRequest<DebugSessionInfo>(
    "POST",
    "/api/embed-ops/debug/sessions",
    input,
    signal,
  );
}

export function sendDebugMessage(
  sessionId: string,
  text: string,
  signal?: AbortSignal,
): Promise<SendDebugMessageResponse> {
  return orchRequest<SendDebugMessageResponse>(
    "POST",
    `/api/embed-ops/debug/sessions/${encodeURIComponent(sessionId)}/messages`,
    { text },
    signal,
  );
}

export function buildDebugEventsUrl(
  sessionId: string,
  opts: { afterSeq?: number; stream?: boolean; baseUrl?: string } = {},
): string {
  const params = new URLSearchParams();
  const afterSeq =
    opts.afterSeq !== undefined && Number.isFinite(opts.afterSeq) && opts.afterSeq >= 0
      ? Math.floor(opts.afterSeq)
      : 0;
  params.set("afterSeq", String(afterSeq));
  params.set("stream", opts.stream ? "1" : "0");
  const base = (opts.baseUrl ?? getBaseUrl()).replace(/\/+$/, "");
  return `${base}/api/embed-ops/debug/sessions/${encodeURIComponent(sessionId)}/events?${params.toString()}`;
}

export function fetchDebugEvents(
  sessionId: string,
  afterSeq = 0,
  signal?: AbortSignal,
): Promise<FetchDebugEventsResponse> {
  const normalized =
    Number.isFinite(afterSeq) && afterSeq >= 0 ? Math.floor(afterSeq) : 0;
  return orchRequest<FetchDebugEventsResponse>(
    "GET",
    `/api/embed-ops/debug/sessions/${encodeURIComponent(sessionId)}/events?afterSeq=${normalized}&stream=0`,
    undefined,
    signal,
  );
}

function parseSequencedEventFrame(
  frame: SseFrame,
  fallbackSeq: number,
): EmbedSequencedEvent | null {
  if (!frame.data) return null;
  const parsed = JSON.parse(frame.data) as Record<string, unknown>;
  const frameIdSeq =
    frame.id !== undefined ? Number.parseInt(frame.id, 10) : Number.NaN;

  // Primary backend contract: `event: embed_event` with JSON `EmbedSequencedEvent` (`{ seq, event }`).
  if (
    parsed &&
    typeof parsed === "object" &&
    parsed.event &&
    typeof parsed.event === "object" &&
    typeof (parsed.event as { type?: unknown }).type === "string"
  ) {
    const rawSeq =
      typeof parsed.seq === "number" && Number.isFinite(parsed.seq)
        ? parsed.seq
        : Number.isFinite(frameIdSeq)
          ? frameIdSeq
          : fallbackSeq;
    return {
      seq: rawSeq,
      event: parsed.event as EmbedAgentEvent,
    };
  }

  // Fallback compatibility if raw `EmbedAgentEvent` payload is sent directly.
  if (parsed && typeof parsed === "object" && typeof parsed.type === "string") {
    const rawSeq = Number.isFinite(frameIdSeq) ? frameIdSeq : fallbackSeq;
    return {
      seq: rawSeq,
      event: parsed as unknown as EmbedAgentEvent,
    };
  }

  return null;
}

/**
 * Subscribe to a debug sandbox session's SSE stream via `fetch` + Bearer auth
 * + `AbortController`. Returns a cleanup function that aborts immediately.
 */
export function streamDebugEvents(
  sessionId: string,
  callbacks: StreamDebugEventsCallbacks,
  options: StreamDebugEventsOptions = {},
): () => void {
  const {
    afterSeq = 0,
    signal: externalSignal,
    reconnect = true,
    reconnectDelayMs = 1500,
  } = options;

  let closed = Boolean(externalSignal?.aborted);
  let currentSeq =
    Number.isFinite(afterSeq) && afterSeq >= 0 ? Math.floor(afterSeq) : 0;
  let activeController: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const stop = () => {
    closed = true;
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (activeController) {
      activeController.abort();
      activeController = null;
    }
    if (externalSignal) {
      externalSignal.removeEventListener("abort", stop);
    }
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      return stop;
    }
    externalSignal.addEventListener("abort", stop, { once: true });
  }

  const handleFrame = (frame: SseFrame) => {
    if (!frame.data) return;
    if (
      frame.event === "embed_event" ||
      frame.event === "agent_event" ||
      frame.event === "message"
    ) {
      try {
        const item = parseSequencedEventFrame(frame, currentSeq + 1);
        if (!item) return;
        if (item.seq > currentSeq) currentSeq = item.seq;
        callbacks.onEvent?.(item);
      } catch (err) {
        callbacks.onError?.(
          err instanceof Error ? err : new Error("Malformed embed_event payload"),
        );
      }
      return;
    }
    if (frame.event === "session_status") {
      try {
        const payload = JSON.parse(frame.data) as { status?: unknown };
        if (typeof payload.status === "string") {
          callbacks.onStatus?.(payload.status);
        }
      } catch (err) {
        callbacks.onError?.(
          err instanceof Error
            ? err
            : new Error("Malformed session_status payload"),
        );
      }
    }
  };

  const scheduleReconnect = () => {
    if (closed || !reconnect) {
      if (!closed) callbacks.onDone?.();
      return;
    }
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (!closed) void connect();
    }, reconnectDelayMs);
  };

  const connect = async () => {
    if (closed) return;
    const controller = new AbortController();
    activeController = controller;

    const headers: Record<string, string> = {
      Accept: "text/event-stream",
    };
    const token = resolveHubBearerToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const url = buildDebugEventsUrl(sessionId, {
      afterSeq: currentSeq,
      stream: true,
    });

    try {
      const response = await fetch(url, {
        method: "GET",
        headers,
        signal: controller.signal,
      });

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new ApiError(response.status, text || `HTTP ${response.status}`);
      }

      const body = response.body;
      if (!body) {
        scheduleReconnect();
        return;
      }

      const reader = body.getReader();
      const decoder = new TextDecoder();
      const parser = createSseParser();

      while (!closed) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          const chunk = decoder.decode(value, { stream: true });
          for (const frame of parser.push(chunk)) {
            handleFrame(frame);
          }
        }
      }

      const trailing = decoder.decode();
      if (trailing) {
        for (const frame of parser.push(trailing)) {
          handleFrame(frame);
        }
      }
      for (const frame of parser.flush()) {
        handleFrame(frame);
      }

      scheduleReconnect();
    } catch (err) {
      if (closed || controller.signal.aborted) return;
      callbacks.onError?.(err instanceof Error ? err : new Error(String(err)));
      scheduleReconnect();
    }
  };

  void connect();

  return stop;
}

export function sendDebugCorrection(
  sessionId: string,
  input: SendDebugCorrectionInput,
  signal?: AbortSignal,
): Promise<SendDebugCorrectionResponse> {
  return orchRequest<SendDebugCorrectionResponse>(
    "POST",
    `/api/embed-ops/debug/sessions/${encodeURIComponent(sessionId)}/correct`,
    input,
    signal,
  );
}

// ---------------------------------------------------------------------------
// Persisted 常用考题收藏 (Favorite Debug Prompts) Store
// ---------------------------------------------------------------------------

export interface DebugSavedPrompt {
  id: string;
  label: string;
  question: string;
  mode: DebugSessionMode;
  scenario?: DebugScenario;
  customerId?: string;
  customerName?: string | null;
  threadId?: string | null;
  channel?: string | null;
  createdAt: number;
}

export interface DebugSavedPromptScope {
  spaceId?: string | null;
  botId?: string | null;
}

export interface SaveDebugPromptInput {
  id?: string;
  label?: string;
  question: string;
  mode: DebugSessionMode;
  scenario?: DebugScenario;
  customerId?: string;
  customerName?: string | null;
  threadId?: string | null;
  channel?: string | null;
  createdAt?: number;
}

const SAVED_PROMPTS_PREFIX = "offdesk:ops-debug:saved-prompts:v1";
const MAX_SAVED_PROMPTS = 50;

export function buildDebugSavedPromptsStorageKey(
  scope?: DebugSavedPromptScope,
): string {
  const spacePart = scope?.spaceId?.trim() || "__global__";
  const botPart = scope?.botId?.trim() || "__any__";
  return `${SAVED_PROMPTS_PREFIX}:${spacePart}:${botPart}`;
}

function resolveStorage(
  storage?: Pick<Storage, "getItem" | "setItem"> | null,
): Pick<Storage, "getItem" | "setItem"> | null {
  if (storage !== undefined) return storage;
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    // Ignore private browsing / SSR storage access errors
  }
  return null;
}

function normalizeScenario(
  scenario?: DebugScenario | null,
): DebugScenario | undefined {
  if (!scenario) return undefined;
  const cleaned: DebugScenario = {};
  if (scenario.brand?.trim()) cleaned.brand = scenario.brand.trim();
  if (scenario.country?.trim()) cleaned.country = scenario.country.trim();
  if (scenario.stage?.trim()) cleaned.stage = scenario.stage.trim();
  if (scenario.notes?.trim()) cleaned.notes = scenario.notes.trim();
  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
}

function isValidSavedPrompt(raw: unknown): raw is DebugSavedPrompt {
  if (!raw || typeof raw !== "object") return false;
  const item = raw as Record<string, unknown>;
  return (
    typeof item.id === "string" &&
    item.id.trim().length > 0 &&
    typeof item.question === "string" &&
    item.question.trim().length > 0 &&
    (item.mode === "synthetic" || item.mode === "customer") &&
    typeof item.createdAt === "number" &&
    Number.isFinite(item.createdAt)
  );
}

export function buildDefaultPromptLabel(question: string): string {
  const oneLine = question.replace(/\s+/g, " ").trim();
  if (oneLine.length <= 28) return oneLine;
  return `${oneLine.slice(0, 27)}…`;
}

function promptSignature(item: {
  question: string;
  mode: DebugSessionMode;
  scenario?: DebugScenario;
  customerId?: string;
  threadId?: string | null;
}): string {
  return JSON.stringify({
    q: item.question.trim(),
    m: item.mode,
    s: item.mode === "synthetic" ? normalizeScenario(item.scenario) ?? null : null,
    c: item.mode === "customer" ? item.customerId?.trim() ?? "" : "",
    t: item.mode === "customer" ? item.threadId?.trim() ?? "" : "",
  });
}

export function loadDebugSavedPrompts(
  scope?: DebugSavedPromptScope,
  storage?: Pick<Storage, "getItem"> | null,
): DebugSavedPrompt[] {
  const store =
    storage !== undefined
      ? storage
      : resolveStorage();
  if (!store) return [];
  try {
    const raw = store.getItem(buildDebugSavedPromptsStorageKey(scope));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(isValidSavedPrompt)
      .map((item) => ({
        ...item,
        label: item.label?.trim() || buildDefaultPromptLabel(item.question),
        question: item.question.trim(),
        scenario:
          item.mode === "synthetic" ? normalizeScenario(item.scenario) : undefined,
        customerId:
          item.mode === "customer" ? item.customerId?.trim() || undefined : undefined,
      }))
      .sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export function saveDebugPrompt(
  scope: DebugSavedPromptScope,
  input: SaveDebugPromptInput,
  storage?: Pick<Storage, "getItem" | "setItem"> | null,
): { item: DebugSavedPrompt; items: DebugSavedPrompt[] } {
  const question = input.question.trim();
  if (!question) {
    throw new Error("Question cannot be empty");
  }

  const now =
    input.createdAt !== undefined && Number.isFinite(input.createdAt)
      ? input.createdAt
      : Date.now();
  const normalizedScenario =
    input.mode === "synthetic" ? normalizeScenario(input.scenario) : undefined;
  const normalizedCustomerId =
    input.mode === "customer" ? input.customerId?.trim() || undefined : undefined;
  const normalizedCustomerName =
    input.mode === "customer" ? input.customerName?.trim() || null : undefined;
  const normalizedThreadId =
    input.mode === "customer" ? input.threadId?.trim() || null : undefined;
  const normalizedChannel =
    input.mode === "customer" ? input.channel?.trim() || null : undefined;

  const existing = loadDebugSavedPrompts(scope, storage);
  const nextSig = promptSignature({
    question,
    mode: input.mode,
    scenario: normalizedScenario,
    customerId: normalizedCustomerId,
    threadId: normalizedThreadId,
  });

  const duplicate = existing.find(
    (entry) =>
      (input.id && entry.id === input.id) || promptSignature(entry) === nextSig,
  );

  const item: DebugSavedPrompt = {
    id:
      input.id?.trim() ||
      duplicate?.id ||
      `dbg-prompt-${now}-${Math.random().toString(36).slice(2, 8)}`,
    label: input.label?.trim() || buildDefaultPromptLabel(question),
    question,
    mode: input.mode,
    ...(normalizedScenario ? { scenario: normalizedScenario } : {}),
    ...(normalizedCustomerId ? { customerId: normalizedCustomerId } : {}),
    ...(normalizedCustomerName !== undefined
      ? { customerName: normalizedCustomerName }
      : {}),
    ...(normalizedThreadId !== undefined ? { threadId: normalizedThreadId } : {}),
    ...(normalizedChannel !== undefined ? { channel: normalizedChannel } : {}),
    createdAt: now,
  };

  const items = [
    item,
    ...existing.filter(
      (entry) => entry.id !== item.id && promptSignature(entry) !== nextSig,
    ),
  ].slice(0, MAX_SAVED_PROMPTS);

  const store = resolveStorage(storage);
  if (store) {
    try {
      store.setItem(
        buildDebugSavedPromptsStorageKey(scope),
        JSON.stringify(items),
      );
    } catch {
      // Ignore quota / private browsing errors
    }
  }

  return { item, items };
}

export function deleteDebugSavedPrompt(
  scope: DebugSavedPromptScope,
  promptId: string,
  storage?: Pick<Storage, "getItem" | "setItem"> | null,
): DebugSavedPrompt[] {
  const existing = loadDebugSavedPrompts(scope, storage);
  const next = existing.filter((entry) => entry.id !== promptId);
  const store = resolveStorage(storage);
  if (store) {
    try {
      store.setItem(
        buildDebugSavedPromptsStorageKey(scope),
        JSON.stringify(next),
      );
    } catch {
      // Ignore quota / private browsing errors
    }
  }
  return next;
}
