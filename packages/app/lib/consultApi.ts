import { ApiError, eventsWsUrl, getAuthToken, getBaseUrl } from "./api";
import { isSecureConnection, secureFetch } from "./secureTransport";

export type ConsultMode = "auto" | "manual" | "off";
export type ConsultSensitivity = "proactive" | "balanced" | "conservative";
export type ConsultEffort = "medium" | "high" | "xhigh";
export type ConsultEngine = "claude" | "codex" | "antigravity" | "other";
export type ConsultProgressPhase =
  | "started"
  | "completed"
  | "skipped"
  | "failed";

export interface ConsultPreferredEntry {
  engine: ConsultEngine;
  model?: string | null;
}

export interface SecondBrainConfig {
  mode: ConsultMode;
  sensitivity?: ConsultSensitivity;
  preferred: ConsultPreferredEntry[];
  effort: ConsultEffort;
  allow_fallback: boolean;
  max_per_task: number;
  daily_limit: number;
}

export interface ConsultConfigResponse {
  config: SecondBrainConfig;
  is_override: boolean;
  today_used: number;
  daily_limit: number;
}

export interface ConsultLogRow {
  id: string;
  request_id?: string | null;
  terminal_id?: string | null;
  bot_id?: string | null;
  caller_engine?: string | null;
  engine?: string | null;
  target_engine?: string | null;
  model?: string | null;
  effort?: string | null;
  reason?: string | null;
  phase?: ConsultProgressPhase | string;
  status?: string | null;
  duration_ms: number;
  recommendation?: string | null;
  blind_spots_count?: number;
  skip_reason?: string | null;
  error?: string | null;
  created_at: number;
}

export interface ConsultLogsResponse {
  logs: ConsultLogRow[];
  today_used: number;
}

export interface ConsultProgressEvent {
  type: "consult_progress";
  request_id: string;
  terminal_id?: string | null;
  bot_id?: string | null;
  phase: ConsultProgressPhase;
  reason?: string | null;
  engine?: string | null;
  model?: string | null;
  effort?: string | null;
  duration_ms: number;
  recommendation?: string | null;
  blind_spots_count: number;
  skip_reason?: string | null;
  error?: string | null;
}

export const DEFAULT_SECOND_BRAIN_CONFIG: SecondBrainConfig = {
  mode: "auto",
  sensitivity: "proactive",
  preferred: [],
  effort: "high",
  allow_fallback: true,
  max_per_task: 0,
  daily_limit: 0,
};

function currentAuthToken(): string | null {
  const direct = getAuthToken();
  if (direct) return direct;
  try {
    const ws = eventsWsUrl();
    const qIdx = ws.indexOf("?");
    if (qIdx === -1) return null;
    return new URLSearchParams(ws.slice(qIdx + 1)).get("token");
  } catch {
    return null;
  }
}

async function consultRequest<T>(
  method: "GET" | "PUT",
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const headers: Record<string, string> = {};
  const token = currentAuthToken();
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  const serialized = body !== undefined ? JSON.stringify(body) : undefined;
  if (serialized !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const res = isSecureConnection()
    ? await secureFetch(method, path, serialized, signal)
    : await fetch(`${getBaseUrl()}${path}`, {
        method,
        headers,
        body: serialized,
        signal,
      });

  if (!res.ok) {
    const text = await res.text();
    throw new ApiError(res.status, text);
  }
  const text = await res.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

function buildConfigPath(botId?: string | null): string {
  const trimmed = botId?.trim();
  if (!trimmed) return "/api/consult/config";
  return `/api/consult/config?bot_id=${encodeURIComponent(trimmed)}`;
}

export function getConsultConfig(
  botId?: string | null,
  signal?: AbortSignal,
): Promise<ConsultConfigResponse> {
  return consultRequest<ConsultConfigResponse>(
    "GET",
    buildConfigPath(botId),
    undefined,
    signal,
  );
}

export function updateConsultConfig(
  config: SecondBrainConfig | null,
  botId?: string | null,
  signal?: AbortSignal,
): Promise<ConsultConfigResponse> {
  return consultRequest<ConsultConfigResponse>(
    "PUT",
    buildConfigPath(botId),
    { config },
    signal,
  );
}

export function listConsultLogs(
  limit = 30,
  signal?: AbortSignal,
): Promise<ConsultLogsResponse> {
  const bounded = Number.isFinite(limit)
    ? Math.max(1, Math.min(200, Math.floor(limit)))
    : 30;
  return consultRequest<ConsultLogsResponse>(
    "GET",
    `/api/consult/logs?limit=${bounded}`,
    undefined,
    signal,
  );
}

/**
 * Returns true when an older Hub responds with HTTP 404 for `/api/consult/*`,
 * allowing settings UI to degrade gracefully without scary error alerts.
 */
export function isConsultNotSupportedError(err: unknown): boolean {
  if (err instanceof ApiError && err.status === 404) {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /^\s*404\b/.test(msg) || /\bHTTP\s*404\b/i.test(msg);
}

export function formatConsultEngineLabel(
  engine: string | null | undefined,
  model?: string | null,
): string {
  const normalized = (engine ?? "").trim().toLowerCase();
  let label: string;
  switch (normalized) {
    case "claude":
    case "claude-code":
    case "anthropic":
      label = "Claude";
      break;
    case "codex":
    case "openai":
      label = "Codex";
      break;
    case "antigravity":
    case "agy":
      label = "Antigravity";
      break;
    case "other":
      label = "Other";
      break;
    case "":
      label = "Second Brain";
      break;
    default:
      label = (engine ?? "").trim();
      break;
  }

  const trimmedModel = model?.trim();
  if (trimmedModel) {
    return `${label} (${trimmedModel})`;
  }
  return label;
}

export function formatConsultEffortLabel(
  effort: string | null | undefined,
): string {
  const normalized = (effort ?? "").trim().toLowerCase();
  switch (normalized) {
    case "medium":
      return "Medium";
    case "high":
      return "High";
    case "xhigh":
      return "XHigh";
    case "":
      return "";
    default:
      return (effort ?? "").trim();
  }
}

export function formatConsultDuration(
  durationMs: number | null | undefined,
): string {
  if (
    typeof durationMs !== "number" ||
    !Number.isFinite(durationMs) ||
    durationMs <= 0
  ) {
    return "0s";
  }
  if (durationMs < 1000) {
    return `${Math.round(durationMs)}ms`;
  }
  const totalSeconds = Math.round(durationMs / 1000);
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

function normalizeConsultEngine(raw: string): ConsultEngine | null {
  switch (raw.trim().toLowerCase()) {
    case "claude":
    case "claude-code":
    case "anthropic":
      return "claude";
    case "codex":
    case "openai":
      return "codex";
    case "antigravity":
    case "agy":
    case "gemini":
      return "antigravity";
    case "other":
      return "other";
    default:
      return null;
  }
}

/**
 * Parses a comma/newline-separated preferred-model specification such as
 * `"codex:gpt-6.3-astra, claude"` into ordered `ConsultPreferredEntry[]`.
 * Duplicate `(engine, model)` pairs are collapsed while keeping first order.
 */
export function parsePreferredSpec(raw: string): ConsultPreferredEntry[] {
  if (!raw || !raw.trim()) return [];
  const tokens = raw.split(/[,;\n，]+/);
  const result: ConsultPreferredEntry[] = [];
  const seen = new Set<string>();

  for (const token of tokens) {
    const trimmed = token.trim();
    if (!trimmed) continue;

    const colonIdx = trimmed.indexOf(":");
    let engine: ConsultEngine;
    let model: string | null = null;

    if (colonIdx !== -1) {
      const left = trimmed.slice(0, colonIdx).trim();
      const right = trimmed.slice(colonIdx + 1).trim();
      const matched = normalizeConsultEngine(left);
      if (matched) {
        engine = matched;
        model = right || null;
      } else {
        engine = "other";
        model = trimmed;
      }
    } else {
      const matched = normalizeConsultEngine(trimmed);
      if (matched) {
        engine = matched;
        model = null;
      } else {
        engine = "other";
        model = trimmed;
      }
    }

    const dedupeKey = `${engine}::${model ?? ""}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    result.push(model ? { engine, model } : { engine });
  }

  return result;
}

/**
 * Formats an ordered `ConsultPreferredEntry[]` list back into a compact spec
 * string such as `"codex:gpt-6.3-astra, claude"`.
 */
export function formatPreferredSpec(
  entries: readonly ConsultPreferredEntry[] | null | undefined,
): string {
  if (!entries || entries.length === 0) return "";
  return entries
    .map((entry) => {
      const model = entry.model?.trim();
      return model ? `${entry.engine}:${model}` : entry.engine;
    })
    .join(", ");
}
