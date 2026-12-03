import type { SpaceInfo } from "@offdesk/shared";
import { ApiError, eventsWsUrl, getBaseUrl, type BotAgentKind, type BotSessionInfo } from "./api";
import { isSecureConnection, secureFetch } from "./secureTransport";

export interface CoordinatorBotSessionInfo extends BotSessionInfo {
  space_id?: string | null;
  handle?: string | null;
  persistent?: boolean;
  is_coordinator?: boolean;
}

export interface SpaceBotDirectoryEntry {
  session_id: string;
  title: string;
  handle: string;
  status: string;
  is_coordinator: boolean;
  persistent: boolean;
  soul_excerpt: string;
  active_items_count: number;
  needs_you_count: number;
}

export interface SpaceCoordinatorResponse {
  space_id: string;
  coordinator: CoordinatorBotSessionInfo | null;
  directory: SpaceBotDirectoryEntry[];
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

async function coordRequest<T>(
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

export const getSpaceCoordinator = (spaceId: string, signal?: AbortSignal) =>
  coordRequest<SpaceCoordinatorResponse>(
    "GET",
    `/api/spaces/${encodeURIComponent(spaceId)}/coordinator`,
    undefined,
    signal,
  );

export const promoteSpaceCoordinator = (spaceId: string, sessionId: string) =>
  coordRequest<SpaceCoordinatorResponse>(
    "PUT",
    `/api/spaces/${encodeURIComponent(spaceId)}/coordinator`,
    { session_id: sessionId },
  );

export const provisionSpaceCoordinator = (
  spaceId: string,
  payload: {
    machine_id: string;
    agent_kind?: BotAgentKind;
    cwd?: string;
    title?: string;
    handle?: string;
    device_id?: string;
  },
) =>
  coordRequest<SpaceCoordinatorResponse>(
    "PUT",
    `/api/spaces/${encodeURIComponent(spaceId)}/coordinator`,
    payload,
  );

export const unsetSpaceCoordinator = (spaceId: string) =>
  coordRequest<SpaceCoordinatorResponse>(
    "DELETE",
    `/api/spaces/${encodeURIComponent(spaceId)}/coordinator`,
  );

export function channelSlug(raw: string): string {
  return raw
    .trim()
    .replace(/^#+/, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Match a `#channel` name to a Space by normalized slug. */
export function findSpaceForChannel(
  spaces: readonly SpaceInfo[],
  channel: string,
): SpaceInfo | null {
  const target = channelSlug(channel);
  if (!target) return null;
  return spaces.find((s) => channelSlug(s.name) === target) ?? null;
}

/** Summarize total bots, active items, and needs_you items in a Space directory. */
export function summarizeCoordinatorDirectory(entries: readonly SpaceBotDirectoryEntry[]): {
  botCount: number;
  activeItems: number;
  needsYouItems: number;
  coordinatorHandle: string | null;
} {
  let activeItems = 0;
  let needsYouItems = 0;
  let coordinatorHandle: string | null = null;
  for (const e of entries) {
    activeItems += e.active_items_count;
    needsYouItems += e.needs_you_count;
    if (e.is_coordinator) {
      coordinatorHandle = `@${e.handle}`;
    }
  }
  return {
    botCount: entries.length,
    activeItems,
    needsYouItems,
    coordinatorHandle,
  };
}
