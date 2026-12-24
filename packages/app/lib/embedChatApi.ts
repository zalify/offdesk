import type { MemoryRow } from "./botDossierApi";

export interface EmbedAgentQuestionOption {
  id?: string;
  label: string;
  description?: string;
}

export type EmbedAgentEvent =
  | { type: "user_message"; text: string }
  | { type: "agent_message_chunk"; text: string }
  | { type: "thought_chunk"; text: string }
  | {
      type: "tool_call";
      tool_call_id: string;
      title: string;
      kind?: string | null;
      status: string;
    }
  | {
      type: "tool_call_update";
      tool_call_id: string;
      status?: string | null;
      content?: string | null;
    }
  | { type: "plan"; entries_json: string }
  | {
      type: "question";
      request_id: string;
      prompt: string;
      options: EmbedAgentQuestionOption[];
    }
  | { type: "question_resolved"; request_id: string }
  | { type: "turn_ended"; stop_reason: string }
  | { type: "error"; message: string };

export interface EmbedSequencedEvent {
  seq: number;
  event: EmbedAgentEvent;
}

export interface EmbedSsoUser {
  id: string;
  displayName: string;
  externalUserId: string;
  tenantId: string;
}

export interface RedeemSsoResponse {
  token: string;
  expiresIn: number;
  user: EmbedSsoUser;
  botHandle: string;
  allowedOrigins: string[];
}

export interface EmbedOutputFile {
  name: string;
  size: number;
  modifiedAt: string | number;
  mime: string;
}

export interface ResolveEmbedSessionRequest {
  customerId: string;
  customerName?: string;
  threadId?: string;
  channel?: string;
  forceNew?: boolean;
}

export interface ResolveEmbedSessionResponse {
  sessionId: string;
  customerId: string;
  customerName?: string | null;
  threadId?: string | null;
  channel?: string | null;
  status: string;
  events: EmbedSequencedEvent[];
  lastSeq: number;
  hasMore?: boolean;
  outputs: EmbedOutputFile[];
}

export interface SendEmbedTurnRequest {
  text: string;
  customerName?: string;
  threadId?: string;
  channel?: string;
}

export interface SendEmbedTurnResponse {
  ok: boolean;
  sessionId: string;
  dossierVersion?: number;
  injectedDelta?: boolean;
}

export interface UploadEmbedFileRequest {
  name: string;
  dataBase64: string;
}

export interface UploadEmbedFileResponse {
  path: string;
  filename: string;
  size: number;
}

export interface KitikAuthStatusResponse {
  authenticated: boolean;
  userCode?: string;
  verificationUrl?: string;
  error?: string;
}

export interface EmbedConsultTarget {
  id: string;
  handle: string;
  name: string;
  role: string;
  spaceId?: string | null;
}

export interface EmbedConsultationDto {
  id: string;
  sessionId: string;
  customerId: string;
  customerName: string;
  targetBotId: string;
  targetBotHandle: string;
  questionText: string;
  replyText: string | null;
  status: "pending" | "replied" | "timeout" | "failed" | string;
  createdAt: number;
  repliedAt: number | null;
}

export interface CreateEmbedConsultRequest {
  targetHandle: string;
  question: string;
  customerId?: string;
  waitTimeoutMs?: number;
}

export interface EmbedMemoryListResponse {
  scopeKey: string;
  memories: MemoryRow[];
}

export interface EmbedMemoryMutationResponse {
  scopeKey: string;
  memory: MemoryRow;
}

export interface AddEmbedMemoryRequest {
  topic: string;
  text: string;
  kind?: string;
  pinned?: boolean;
}

export class EmbedApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "EmbedApiError";
    this.status = status;
  }
}

// ---------------------------------------------------------------------------
// Memory-first JWT store (sessionStorage fallback only; NEVER localStorage!)
// ---------------------------------------------------------------------------

const SESSION_TOKEN_KEY = "offdesk:embed:jwt";

let memoryToken: string | null = null;
let tokenEpoch = 0;
let notifiedExpiredEpoch = -1;
const authExpiredListeners = new Set<() => void>();

function readSessionStorageToken(): string | null {
  try {
    if (typeof sessionStorage === "undefined") return null;
    const raw = sessionStorage.getItem(SESSION_TOKEN_KEY);
    return raw && raw.trim().length > 0 ? raw.trim() : null;
  } catch {
    return null;
  }
}

function writeSessionStorageToken(token: string | null): void {
  try {
    if (typeof sessionStorage === "undefined") return;
    if (token === null) {
      sessionStorage.removeItem(SESSION_TOKEN_KEY);
    } else {
      sessionStorage.setItem(SESSION_TOKEN_KEY, token);
    }
  } catch {
    // Blocked in third-party iframe / private browsing: memory token still works.
  }
}

export function setEmbedToken(token: string | null): void {
  const normalized = token && token.trim().length > 0 ? token.trim() : null;
  memoryToken = normalized;
  tokenEpoch += 1;
  notifiedExpiredEpoch = -1;
  writeSessionStorageToken(normalized);
}

export function getEmbedToken(): string | null {
  if (memoryToken) return memoryToken;
  const fromSession = readSessionStorageToken();
  if (fromSession) {
    memoryToken = fromSession;
  }
  return memoryToken;
}

export function clearEmbedToken(): void {
  setEmbedToken(null);
}

export function onEmbedAuthExpired(listener: () => void): () => void {
  authExpiredListeners.add(listener);
  return () => {
    authExpiredListeners.delete(listener);
  };
}

export function notifyEmbedAuthExpired(): void {
  if (notifiedExpiredEpoch === tokenEpoch) return;
  notifiedExpiredEpoch = tokenEpoch;
  for (const listener of Array.from(authExpiredListeners)) {
    try {
      listener();
    } catch {
      // Listener errors should not break other subscribers
    }
  }
}

export function resetEmbedAuthStateForTests(): void {
  memoryToken = null;
  tokenEpoch = 0;
  notifiedExpiredEpoch = -1;
  authExpiredListeners.clear();
  writeSessionStorageToken(null);
}

// ---------------------------------------------------------------------------
// Internal fetch helper
// ---------------------------------------------------------------------------

function normalizeApiBase(apiBase?: string): string {
  if (!apiBase) return "";
  return apiBase.replace(/\/+$/, "");
}

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const text = await response.text();
    if (!text) return `HTTP ${response.status}`;
    try {
      const parsed = JSON.parse(text) as { error?: unknown; message?: unknown };
      if (typeof parsed.error === "string" && parsed.error.trim()) {
        return parsed.error.trim();
      }
      if (typeof parsed.message === "string" && parsed.message.trim()) {
        return parsed.message.trim();
      }
    } catch {
      // Plain text error body
    }
    return text.slice(0, 300);
  } catch {
    return `HTTP ${response.status}`;
  }
}

interface EmbedFetchOptions {
  method?: string;
  body?: unknown;
  auth?: boolean;
  apiBase?: string;
  signal?: AbortSignal;
}

async function embedFetchRaw(
  path: string,
  options: EmbedFetchOptions = {},
): Promise<Response> {
  const { method = "GET", body, auth = true, apiBase, signal } = options;
  const headers: Record<string, string> = {};
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (auth) {
    const token = getEmbedToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  const response = await fetch(`${normalizeApiBase(apiBase)}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  });

  if (response.status === 401) {
    notifyEmbedAuthExpired();
    const message = await readErrorMessage(response);
    throw new EmbedApiError(401, message || "Unauthorized");
  }

  if (!response.ok) {
    const message = await readErrorMessage(response);
    throw new EmbedApiError(response.status, message);
  }

  return response;
}

async function embedFetchJson<T>(
  path: string,
  options: EmbedFetchOptions = {},
): Promise<T> {
  const response = await embedFetchRaw(path, options);
  return (await response.json()) as T;
}

// ---------------------------------------------------------------------------
// Hub Embed API endpoints
// ---------------------------------------------------------------------------

export async function redeemEmbedSsoCode(
  code: string,
  apiBase?: string,
): Promise<RedeemSsoResponse> {
  const data = await embedFetchJson<RedeemSsoResponse>("/api/auth/sso/redeem", {
    method: "POST",
    body: { code },
    auth: false,
    apiBase,
  });
  setEmbedToken(data.token);
  return data;
}

export async function resolveEmbedSession(
  req: ResolveEmbedSessionRequest,
  apiBase?: string,
): Promise<ResolveEmbedSessionResponse> {
  return embedFetchJson<ResolveEmbedSessionResponse>("/api/embed/sessions/resolve", {
    method: "POST",
    body: req,
    auth: true,
    apiBase,
  });
}

export async function sendEmbedTurn(
  sessionId: string,
  req: SendEmbedTurnRequest,
  apiBase?: string,
): Promise<SendEmbedTurnResponse> {
  return embedFetchJson<SendEmbedTurnResponse>(
    `/api/embed/sessions/${encodeURIComponent(sessionId)}/turns`,
    {
      method: "POST",
      body: req,
      auth: true,
      apiBase,
    },
  );
}

export async function cancelEmbedSession(
  sessionId: string,
  apiBase?: string,
): Promise<{ ok: boolean }> {
  return embedFetchJson<{ ok: boolean }>(
    `/api/embed/sessions/${encodeURIComponent(sessionId)}/cancel`,
    {
      method: "POST",
      auth: true,
      apiBase,
    },
  );
}

export async function uploadEmbedFile(
  sessionId: string,
  req: UploadEmbedFileRequest,
  apiBase?: string,
): Promise<UploadEmbedFileResponse> {
  return embedFetchJson<UploadEmbedFileResponse>(
    `/api/embed/sessions/${encodeURIComponent(sessionId)}/uploads`,
    {
      method: "POST",
      body: req,
      auth: true,
      apiBase,
    },
  );
}

export async function listEmbedOutputs(
  sessionId: string,
  apiBase?: string,
): Promise<{ files: EmbedOutputFile[] }> {
  return embedFetchJson<{ files: EmbedOutputFile[] }>(
    `/api/embed/sessions/${encodeURIComponent(sessionId)}/outputs`,
    {
      method: "GET",
      auth: true,
      apiBase,
    },
  );
}

export interface EmbedOutputBlobResult {
  blob: Blob;
  url: string;
  mime: string;
}

export async function fetchEmbedOutputBlob(
  sessionId: string,
  filename: string,
  apiBase?: string,
): Promise<EmbedOutputBlobResult> {
  const response = await embedFetchRaw(
    `/api/embed/sessions/${encodeURIComponent(sessionId)}/outputs/${encodeURIComponent(filename)}`,
    {
      method: "GET",
      auth: true,
      apiBase,
    },
  );
  const blob = await response.blob();
  const mime =
    response.headers.get("content-type")?.split(";")[0]?.trim() ||
    blob.type ||
    "application/octet-stream";
  const url = URL.createObjectURL(blob);
  return { blob, url, mime };
}

/**
 * Trigger an in-place Blob file download without navigating or reloading the iframe.
 */
export function triggerBlobDownload(blob: Blob, filename: string): void {
  if (typeof document === "undefined") return;
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.rel = "noopener noreferrer";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // Ignore revoke errors
      }
    }, 1000);
  }
}

/**
 * Encode a File or Blob to raw base64 (without `data:...;base64,` prefix).
 */
export async function fileToBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export async function getKitikAuthStatus(
  apiBase?: string,
): Promise<KitikAuthStatusResponse> {
  return embedFetchJson<KitikAuthStatusResponse>("/api/embed/kitik-auth/status", {
    method: "GET",
    auth: true,
    apiBase,
  });
}

export async function startKitikAuth(
  apiBase?: string,
): Promise<KitikAuthStatusResponse> {
  return embedFetchJson<KitikAuthStatusResponse>("/api/embed/kitik-auth/start", {
    method: "POST",
    auth: true,
    apiBase,
  });
}

// ---------------------------------------------------------------------------
// Controlled Read-Only Cross-Bot Consultation & Customer-Scoped Memory v2
// ---------------------------------------------------------------------------

export async function listEmbedConsultTargets(
  sessionId: string,
  apiBase?: string,
): Promise<{ targets: EmbedConsultTarget[] }> {
  return embedFetchJson<{ targets: EmbedConsultTarget[] }>(
    `/api/embed/sessions/${encodeURIComponent(sessionId)}/consult/targets`,
    {
      method: "GET",
      auth: true,
      apiBase,
    },
  );
}

export async function createEmbedConsult(
  sessionId: string,
  input: CreateEmbedConsultRequest,
  apiBase?: string,
): Promise<{ consult: EmbedConsultationDto }> {
  return embedFetchJson<{ consult: EmbedConsultationDto }>(
    `/api/embed/sessions/${encodeURIComponent(sessionId)}/consult`,
    {
      method: "POST",
      body: input,
      auth: true,
      apiBase,
    },
  );
}

export async function listEmbedConsults(
  sessionId: string,
  apiBase?: string,
): Promise<{ consults: EmbedConsultationDto[] }> {
  return embedFetchJson<{ consults: EmbedConsultationDto[] }>(
    `/api/embed/sessions/${encodeURIComponent(sessionId)}/consults`,
    {
      method: "GET",
      auth: true,
      apiBase,
    },
  );
}

export async function getEmbedConsult(
  sessionId: string,
  consultId: string,
  apiBase?: string,
): Promise<{ consult: EmbedConsultationDto }> {
  return embedFetchJson<{ consult: EmbedConsultationDto }>(
    `/api/embed/sessions/${encodeURIComponent(sessionId)}/consult/${encodeURIComponent(consultId)}`,
    {
      method: "GET",
      auth: true,
      apiBase,
    },
  );
}

export async function listEmbedMemories(
  sessionId: string,
  opts?: { topic?: string; includeGlobal?: boolean },
  apiBase?: string,
): Promise<EmbedMemoryListResponse> {
  const params = new URLSearchParams();
  if (opts?.topic?.trim()) {
    params.set("topic", opts.topic.trim());
  }
  if (opts?.includeGlobal) {
    params.set("include_global", "1");
  }
  const qs = params.toString();
  return embedFetchJson<EmbedMemoryListResponse>(
    `/api/embed/sessions/${encodeURIComponent(sessionId)}/memories${qs ? `?${qs}` : ""}`,
    {
      method: "GET",
      auth: true,
      apiBase,
    },
  );
}

export async function searchEmbedMemories(
  sessionId: string,
  query: string,
  opts?: { limit?: number; scope?: "customer" | "global" | "all" },
  apiBase?: string,
): Promise<EmbedMemoryListResponse> {
  const params = new URLSearchParams();
  params.set("q", query.trim());
  if (opts?.limit !== undefined && Number.isFinite(opts.limit)) {
    params.set("limit", String(Math.max(1, Math.min(100, Math.floor(opts.limit)))));
  }
  if (opts?.scope) {
    params.set("scope", opts.scope);
  }
  return embedFetchJson<EmbedMemoryListResponse>(
    `/api/embed/sessions/${encodeURIComponent(sessionId)}/memories/search?${params.toString()}`,
    {
      method: "GET",
      auth: true,
      apiBase,
    },
  );
}

export async function addEmbedMemory(
  sessionId: string,
  input: AddEmbedMemoryRequest,
  apiBase?: string,
): Promise<EmbedMemoryMutationResponse> {
  const body: AddEmbedMemoryRequest = {
    topic: input.topic.trim(),
    text: input.text.trim(),
  };
  if (input.kind !== undefined) body.kind = input.kind;
  if (input.pinned !== undefined) body.pinned = input.pinned;
  return embedFetchJson<EmbedMemoryMutationResponse>(
    `/api/embed/sessions/${encodeURIComponent(sessionId)}/memories`,
    {
      method: "POST",
      body,
      auth: true,
      apiBase,
    },
  );
}

export async function forgetEmbedMemory(
  sessionId: string,
  memoryId: string,
  apiBase?: string,
): Promise<EmbedMemoryMutationResponse> {
  return embedFetchJson<EmbedMemoryMutationResponse>(
    `/api/embed/sessions/${encodeURIComponent(sessionId)}/memories/${encodeURIComponent(memoryId)}/forget`,
    {
      method: "POST",
      auth: true,
      apiBase,
    },
  );
}

// ---------------------------------------------------------------------------
// SSE streaming subscription (`fetch` + `ReadableStream` + `AbortController`)
// ---------------------------------------------------------------------------

export interface SseFrame {
  event: string;
  id?: string;
  data: string;
}

export interface SseStreamParser {
  push: (chunk: string) => SseFrame[];
  flush: () => SseFrame[];
}

export function createSseParser(): SseStreamParser {
  let buffer = "";
  let eventName = "";
  let eventId: string | undefined;
  let dataLines: string[] = [];

  const dispatchFrame = (): SseFrame | null => {
    if (!eventName && eventId === undefined && dataLines.length === 0) {
      return null;
    }
    const frame: SseFrame = {
      event: eventName || "message",
      ...(eventId !== undefined ? { id: eventId } : {}),
      data: dataLines.join("\n"),
    };
    eventName = "";
    eventId = undefined;
    dataLines = [];
    return frame;
  };

  const processLine = (rawLine: string, out: SseFrame[]) => {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line === "") {
      const frame = dispatchFrame();
      if (frame) out.push(frame);
      return;
    }
    if (line.startsWith(":")) {
      // SSE comment / heartbeat
      return;
    }
    const colon = line.indexOf(":");
    const field = colon >= 0 ? line.slice(0, colon) : line;
    let value = colon >= 0 ? line.slice(colon + 1) : "";
    if (value.startsWith(" ")) value = value.slice(1);

    if (field === "event") {
      eventName = value;
    } else if (field === "id") {
      eventId = value;
    } else if (field === "data") {
      dataLines.push(value);
    }
  };

  return {
    push(chunk: string): SseFrame[] {
      buffer += chunk;
      const out: SseFrame[] = [];
      let nlIdx = buffer.indexOf("\n");
      while (nlIdx >= 0) {
        const line = buffer.slice(0, nlIdx);
        buffer = buffer.slice(nlIdx + 1);
        processLine(line, out);
        nlIdx = buffer.indexOf("\n");
      }
      return out;
    },
    flush(): SseFrame[] {
      const out: SseFrame[] = [];
      if (buffer.length > 0) {
        processLine(buffer, out);
        buffer = "";
      }
      const tail = dispatchFrame();
      if (tail) out.push(tail);
      return out;
    },
  };
}

export interface SubscribeEmbedEventsCallbacks {
  onEvent?: (item: EmbedSequencedEvent) => void;
  onStatus?: (status: string) => void;
  onError?: (error: Error) => void;
  onAuthExpired?: () => void;
}

export interface SubscribeEmbedEventsOptions {
  apiBase?: string;
  reconnect?: boolean;
  reconnectDelayMs?: number;
}

/**
 * Subscribe to a session's SSE stream using `fetch` + `Authorization: Bearer`
 * and a streaming `ReadableStream` parser. Returns a cleanup function that aborts
 * the stream immediately.
 */
export function subscribeEmbedEvents(
  sessionId: string,
  fromSeq: number,
  callbacks: SubscribeEmbedEventsCallbacks,
  options: SubscribeEmbedEventsOptions = {},
): () => void {
  const { apiBase, reconnect = true, reconnectDelayMs = 1500 } = options;
  let closed = false;
  let currentSeq = Number.isFinite(fromSeq) && fromSeq >= 0 ? fromSeq : 0;
  let activeController: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const handleFrame = (frame: SseFrame) => {
    if (!frame.data) return;
    if (frame.event === "agent_event") {
      try {
        const event = JSON.parse(frame.data) as EmbedAgentEvent;
        const parsedId = frame.id !== undefined ? Number.parseInt(frame.id, 10) : NaN;
        const seq = Number.isFinite(parsedId) ? parsedId : currentSeq + 1;
        if (seq > currentSeq) currentSeq = seq;
        callbacks.onEvent?.({ seq, event });
      } catch (err) {
        callbacks.onError?.(
          err instanceof Error ? err : new Error("Malformed agent_event payload"),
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
          err instanceof Error ? err : new Error("Malformed session_status payload"),
        );
      }
    }
  };

  const scheduleReconnect = () => {
    if (closed || !reconnect) return;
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
    const token = getEmbedToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const url =
      `${normalizeApiBase(apiBase)}/api/embed/sessions/${encodeURIComponent(sessionId)}/events` +
      `?from_seq=${encodeURIComponent(String(currentSeq))}&stream=1`;

    try {
      const response = await fetch(url, {
        method: "GET",
        headers,
        signal: controller.signal,
      });

      if (response.status === 401) {
        closed = true;
        notifyEmbedAuthExpired();
        callbacks.onAuthExpired?.();
        return;
      }

      if (!response.ok) {
        const msg = await readErrorMessage(response);
        throw new EmbedApiError(response.status, msg);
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
          const text = decoder.decode(value, { stream: true });
          for (const frame of parser.push(text)) {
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

  return () => {
    closed = true;
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (activeController) {
      activeController.abort();
      activeController = null;
    }
  };
}
