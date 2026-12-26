import type { AgentQuestionOption } from "@offdesk/shared";
import {
  ApiError,
  eventsWsUrl,
  getBaseUrl,
  getDeviceId,
  type VaultSecretSummary,
} from "./api";
import { isSecureConnection, secureFetch } from "./secureTransport";

function currentAuthToken(): string | null {
  try {
    const ws = eventsWsUrl();
    const qIdx = ws.indexOf("?");
    if (qIdx === -1) return null;
    return new URLSearchParams(ws.slice(qIdx + 1)).get("token");
  } catch {
    return null;
  }
}

export interface BotAskSecretSpec {
  name: string;
  category: string;
  env_var?: string | null;
  project_group?: string | null;
  username?: string | null;
  require_username?: boolean;
  url?: string | null;
  hint?: string | null;
}

export interface BotAskInfo {
  id: string;
  user_id: string;
  space_id: string | null;
  bot_id: string;
  bot_name: string;
  terminal_id: string;
  item_id: string | null;
  item_number: number | null;
  /** What the item is called (`OFF-187`, `ODK-12`). Absent from older hubs. */
  item_ref?: string | null;
  question: string;
  options: AgentQuestionOption[];
  recommended: string | null;
  allow_free_text: boolean;
  secret_spec?: BotAskSecretSpec | null;
  status: string;
  answer_option_id: string | null;
  answer_text: string | null;
  answered_by_device: string | null;
  answered_at: number | null;
  delivery_status: string | null;
  delivered_at: number | null;
  created_at: number;
}

export interface FulfillBotAskSecretPayload {
  secret_value: string;
  name?: string;
  category?: string;
  env_var?: string;
  project_group?: string;
  username?: string;
  notes?: string;
  replace_existing_id?: string;
}

export interface FulfillBotAskSecretResponse {
  ask: BotAskInfo;
  secret: VaultSecretSummary;
}

const BOT_ASK_MUTATION_TIMEOUT_MS = 10_000;

async function botAskRequest<T>(
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const headers: Record<string, string> = {};
  const token = currentAuthToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const serialized = body !== undefined ? JSON.stringify(body) : undefined;
  if (serialized !== undefined) headers["Content-Type"] = "application/json";

  let timeoutController: AbortController | null = null;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  let effectiveSignal = signal;
  if (method === "POST" && !signal) {
    timeoutController = new AbortController();
    effectiveSignal = timeoutController.signal;
    timeoutId = setTimeout(() => {
      timeoutController?.abort();
    }, BOT_ASK_MUTATION_TIMEOUT_MS);
  }

  let res: Response;
  try {
    res = isSecureConnection()
      ? await secureFetch(method, path, serialized, effectiveSignal)
      : await fetch(`${getBaseUrl()}${path}`, {
          method,
          headers,
          body: serialized,
          signal: effectiveSignal,
        });
  } catch (err) {
    if (timeoutController?.signal.aborted) {
      throw new Error("Request timed out — please check your Hub connection and retry.");
    }
    throw err;
  } finally {
    if (timeoutId !== null) clearTimeout(timeoutId);
  }

  if (!res.ok) {
    const text = await res.text();
    throw new ApiError(res.status, text);
  }
  return (await res.json()) as T;
}

export function listOpenBotAsks(signal?: AbortSignal): Promise<BotAskInfo[]> {
  return botAskRequest<BotAskInfo[]>(
    "GET",
    "/api/bot-asks?status=open&limit=100",
    undefined,
    signal,
  );
}

export function answerBotAsk(
  askId: string,
  payload: { option_id?: string; text?: string },
): Promise<BotAskInfo> {
  return botAskRequest<BotAskInfo>(
    "POST",
    `/api/bot-asks/${encodeURIComponent(askId)}/answer`,
    {
      ...payload,
      device_id: getDeviceId(),
    },
  );
}

export function skipBotAsk(askId: string): Promise<BotAskInfo> {
  return botAskRequest<BotAskInfo>(
    "POST",
    `/api/bot-asks/${encodeURIComponent(askId)}/skip`,
    {
      device_id: getDeviceId(),
    },
  );
}

export function fulfillBotAskSecret(
  askId: string,
  payload: FulfillBotAskSecretPayload,
): Promise<FulfillBotAskSecretResponse> {
  return botAskRequest<FulfillBotAskSecretResponse>(
    "POST",
    `/api/bot-asks/${encodeURIComponent(askId)}/fulfill-secret`,
    {
      ...payload,
      device_id: getDeviceId(),
    },
  );
}

/**
 * Returns true when Hub reports the ask was already answered/skipped/closed
 * (HTTP 409 Conflict or 404 Not Found), so the UI can cleanly dismiss the stale
 * card instead of displaying a raw error.
 */
export function isBotAskAlreadyClosedError(err: unknown): boolean {
  if (err instanceof ApiError && (err.status === 409 || err.status === 404)) {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /\b(409|404)\b/i.test(msg) || /already closed/i.test(msg);
}

/**
 * Selects open `offdesk ask` cards raised from the active chat thread, sorted
 * oldest-first. An ask belongs to the terminal that ran `offdesk ask`, so a Bot
 * with several conversations only shows each ask in the one that asked it.
 */
export function filterOpenBotAsksForThread(
  asks: readonly BotAskInfo[],
  threadId: string | null | undefined,
): BotAskInfo[] {
  if (!threadId) return [];
  return asks
    .filter((ask) => ask.status === "open" && ask.terminal_id === threadId)
    .sort((a, b) => a.created_at - b.created_at);
}
