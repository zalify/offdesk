import { ApiError, eventsWsUrl, getBaseUrl } from "./api";
import { isSecureConnection, secureFetch } from "./secureTransport";

export type QueuedPromptStatus = "queued" | "dispatched" | "cancelled" | "failed";

export interface QueuedPromptInfo {
  id: string;
  terminal_id: string;
  machine_id: string;
  body: string;
  position: number;
  status: QueuedPromptStatus;
  error_reason?: string | null;
  created_at: number;
  updated_at: number;
}

export interface TerminalQueueSnapshot {
  terminal_id: string;
  paused: boolean;
  pause_reason?: string | null;
  items: QueuedPromptInfo[];
}

export type AgentKeyPayload =
  | { key: "text"; value: string }
  | { key: "digit"; value: number }
  | { key: "enter" }
  | { key: "escape" }
  | { key: "ctrl_c" }
  | { key: "choose"; value: string }
  | { key: "up" }
  | { key: "down" }
  | { key: "left" }
  | { key: "right" }
  | { key: "space" }
  | { key: "pause_ms"; value: number };

export function buildPromptQueuePath(terminalId: string, suffix = ""): string {
  const base = `/api/terminals/${encodeURIComponent(terminalId)}/queue`;
  return suffix ? `${base}/${suffix}` : base;
}

export function buildTerminalKeysPath(terminalId: string): string {
  return `/api/terminals/${encodeURIComponent(terminalId)}/keys`;
}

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

async function queueRequest<T>(
  method: string,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  const token = currentAuthToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const serialized = body !== undefined ? JSON.stringify(body) : undefined;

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
  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

export const getTerminalPromptQueue = (terminalId: string, signal?: AbortSignal) =>
  queueRequest<TerminalQueueSnapshot>("GET", buildPromptQueuePath(terminalId), undefined, signal);

export const enqueueTerminalPrompt = (terminalId: string, body: string) =>
  queueRequest<TerminalQueueSnapshot>("POST", buildPromptQueuePath(terminalId), { body });

export const removeQueuedTerminalPrompt = (terminalId: string, itemId: string) =>
  queueRequest<TerminalQueueSnapshot>(
    "DELETE",
    buildPromptQueuePath(terminalId, encodeURIComponent(itemId)),
  );

export const reorderTerminalPromptQueue = (terminalId: string, itemIds: string[]) =>
  queueRequest<TerminalQueueSnapshot>("POST", buildPromptQueuePath(terminalId, "reorder"), {
    item_ids: itemIds,
  });

export const steerTerminalPrompt = (terminalId: string, body: string, deviceId?: string) =>
  queueRequest<TerminalQueueSnapshot>("POST", buildPromptQueuePath(terminalId, "steer"), {
    body,
    ...(deviceId ? { device_id: deviceId } : {}),
  });

export const jumpQueuedTerminalPrompt = (
  terminalId: string,
  itemId: string,
  deviceId?: string,
) =>
  queueRequest<TerminalQueueSnapshot>(
    "POST",
    buildPromptQueuePath(terminalId, `${encodeURIComponent(itemId)}/jump`),
    deviceId ? { device_id: deviceId } : {},
  );

export const resumeTerminalPromptQueue = (terminalId: string, deviceId?: string) =>
  queueRequest<TerminalQueueSnapshot>(
    "POST",
    buildPromptQueuePath(terminalId, "resume"),
    deviceId ? { device_id: deviceId } : {},
  );

export const discardTerminalPromptQueue = (terminalId: string) =>
  queueRequest<TerminalQueueSnapshot>("POST", buildPromptQueuePath(terminalId, "discard"));

export const sendTerminalKeys = (
  terminalId: string,
  keys: readonly AgentKeyPayload[],
  deviceId?: string,
) =>
  queueRequest<void>("POST", buildTerminalKeysPath(terminalId), {
    keys,
    ...(deviceId ? { device_id: deviceId } : {}),
  });

export function buildTerminalRewindPath(terminalId: string): string {
  return `/api/terminals/${encodeURIComponent(terminalId)}/rewind`;
}

export interface RewindCheckpointStatus {
  can_restore_files: boolean;
  reason?: string | null;
}

export function buildTerminalRewindCheckpointPath(
  terminalId: string,
  messageId: string,
  text?: string,
): string {
  const params = new URLSearchParams({ message_id: messageId });
  if (text !== undefined && text !== "") {
    params.set("text", text);
  }
  return `/api/terminals/${encodeURIComponent(terminalId)}/rewind/checkpoint?${params.toString()}`;
}

export const checkTerminalRewindCheckpoint = (
  terminalId: string,
  messageId: string,
  text?: string,
  signal?: AbortSignal,
) =>
  queueRequest<RewindCheckpointStatus>(
    "GET",
    buildTerminalRewindCheckpointPath(terminalId, messageId, text),
    undefined,
    signal,
  );

export interface TerminalRewindResult {
  terminal_id: string;
  agent: string;
  session_id: string;
  files_restored?: boolean;
  portable?: boolean;
}

/**
 * Recall (撤回) one of the person's messages: rolls the agent back to just before that
 * message (copy+resume for Claude/Codex, native rewind for Antigravity, or structured
 * rewind with pre-turn git checkpoints across all engines). When `revertFiles` is true,
 * also reverts workspace file changes made at/after that message. Needs the machine's
 * control lease for legacy PTY terminals.
 */
export const rewindTerminalMessage = (
  terminalId: string,
  messageId: string,
  text: string,
  deviceId?: string,
  revertFiles?: boolean,
) =>
  queueRequest<TerminalRewindResult>("POST", buildTerminalRewindPath(terminalId), {
    message_id: messageId,
    text,
    ...(deviceId ? { device_id: deviceId } : {}),
    ...(revertFiles ? { revert_files: true } : {}),
  });

/** Pure helper to move an item up or down by one slot and return the new id order. */
export function moveQueueItem(
  items: readonly Pick<QueuedPromptInfo, "id">[],
  itemId: string,
  direction: "up" | "down",
): string[] {
  const ids = items.map((item) => item.id);
  const idx = ids.indexOf(itemId);
  if (idx === -1) return ids;
  const target = direction === "up" ? idx - 1 : idx + 1;
  if (target < 0 || target >= ids.length) return ids;
  const next = [...ids];
  const [moved] = next.splice(idx, 1);
  next.splice(target, 0, moved);
  return next;
}
