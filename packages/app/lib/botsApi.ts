import { ApiError, eventsWsUrl, getBaseUrl } from "./api";
import { isSecureConnection, secureFetch } from "./secureTransport";

export type BotItemStatus = "open" | "working" | "needs_you" | "done" | "failed";

export const BOT_ITEM_STATUSES: readonly BotItemStatus[] = [
  "open",
  "working",
  "needs_you",
  "done",
  "failed",
] as const;

export interface BotProfileInfo {
  session_id: string;
  title: string;
  handle: string | null;
  space_id: string | null;
  persistent: boolean;
  soul_md: string;
  memory_md: string;
}

export interface BotDocResponse {
  session_id: string;
  content: string;
}

export interface BotItemInfo {
  id: string;
  user_id: string;
  space_id: string | null;
  bot_session_id: string;
  kind: string;
  title: string;
  body: string;
  status: BotItemStatus;
  metadata_json: string;
  draft_id: string | null;
  todo_id: string | null;
  created_at: number;
  updated_at: number;
}

function currentAuthToken(): string | null {
  try {
    const wsUrl = eventsWsUrl();
    const parsed = new URL(wsUrl, "http://localhost");
    return parsed.searchParams.get("token");
  } catch {
    return null;
  }
}

async function botRequest<T>(
  method: string,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  const token = currentAuthToken();
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  const url = `${getBaseUrl()}${path}`;
  const res = isSecureConnection()
    ? await secureFetch(method, path, body !== undefined ? JSON.stringify(body) : undefined, signal)
    : await fetch(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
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

export const getBotProfile = (sessionId: string, signal?: AbortSignal) =>
  botRequest<BotProfileInfo>("GET", `/api/bots/${encodeURIComponent(sessionId)}/profile`, undefined, signal);

export const patchBotProfile = (
  sessionId: string,
  patch: { handle?: string | null; space_id?: string | null; persistent?: boolean },
) =>
  botRequest<BotProfileInfo>("PATCH", `/api/bots/${encodeURIComponent(sessionId)}/profile`, patch);

export const getBotSoul = (sessionId: string, signal?: AbortSignal) =>
  botRequest<BotDocResponse>("GET", `/api/bots/${encodeURIComponent(sessionId)}/soul`, undefined, signal);

export const putBotSoul = (sessionId: string, content: string) =>
  botRequest<BotDocResponse>("PUT", `/api/bots/${encodeURIComponent(sessionId)}/soul`, { content });

export const getBotMemory = (sessionId: string, signal?: AbortSignal) =>
  botRequest<BotDocResponse>("GET", `/api/bots/${encodeURIComponent(sessionId)}/memory`, undefined, signal);

export const putBotMemory = (sessionId: string, content: string, append = false) =>
  botRequest<BotDocResponse>("PUT", `/api/bots/${encodeURIComponent(sessionId)}/memory`, {
    content,
    append,
  });

export const listBotItems = (sessionId: string, status?: BotItemStatus, signal?: AbortSignal) => {
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  return botRequest<BotItemInfo[]>(
    "GET",
    `/api/bots/${encodeURIComponent(sessionId)}/items${qs}`,
    undefined,
    signal,
  );
};

export const listAllBotItems = (
  params?: { status?: BotItemStatus; space_id?: string },
  signal?: AbortSignal,
) => {
  const qs = new URLSearchParams();
  if (params?.status) qs.set("status", params.status);
  if (params?.space_id) qs.set("space_id", params.space_id);
  const query = qs.toString();
  return botRequest<BotItemInfo[]>(
    "GET",
    `/api/bot-items${query ? `?${query}` : ""}`,
    undefined,
    signal,
  );
};

export const createBotItem = (
  sessionId: string,
  payload: {
    title: string;
    body?: string;
    kind?: string;
    status?: BotItemStatus;
    space_id?: string | null;
    draft_id?: string | null;
    todo_id?: string | null;
  },
) =>
  botRequest<BotItemInfo>("POST", `/api/bots/${encodeURIComponent(sessionId)}/items`, payload);

export const updateBotItem = (
  itemId: string,
  patch: {
    title?: string;
    body?: string;
    status?: BotItemStatus;
    kind?: string;
  },
) => botRequest<BotItemInfo>("PATCH", `/api/bot-items/${encodeURIComponent(itemId)}`, patch);

export const deleteBotItem = (itemId: string) =>
  botRequest<void>("DELETE", `/api/bot-items/${encodeURIComponent(itemId)}`);

const STATUS_PRIORITY: Record<BotItemStatus, number> = {
  needs_you: 0,
  working: 1,
  open: 2,
  failed: 3,
  done: 4,
};

export function countNeedsYouItems(items: readonly BotItemInfo[]): number {
  return items.filter((item) => item.status === "needs_you").length;
}

export function sortBotItems(items: readonly BotItemInfo[]): BotItemInfo[] {
  return [...items].sort((a, b) => {
    const pa = STATUS_PRIORITY[a.status] ?? 99;
    const pb = STATUS_PRIORITY[b.status] ?? 99;
    if (pa !== pb) return pa - pb;
    return b.updated_at - a.updated_at;
  });
}

export function filterBotItems(
  items: readonly BotItemInfo[],
  filter: "all" | BotItemStatus,
): BotItemInfo[] {
  const filtered = filter === "all" ? items : items.filter((item) => item.status === filter);
  return sortBotItems(filtered);
}

export function formatBotHandle(handle?: string | null, title?: string): string {
  const raw = (handle && handle.trim()) || (title && title.trim()) || "bot";
  const slug = raw
    .replace(/^@+/, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `@${slug || "bot"}`;
}
