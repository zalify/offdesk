import type { AgentRunInfo } from "@offdesk/shared";
import { ApiError, eventsWsUrl, getBaseUrl } from "./api";
import type { SessionUsageSummary } from "./composerEngineControls";
import type { QueuedPromptInfo } from "./promptQueueApi";
import { isSecureConnection, secureFetch } from "./secureTransport";

export type TerminalTranscriptRole = "user" | "agent" | "tool";

export interface TerminalTranscriptQuestionOption {
  label: string;
  description?: string;
}

export interface TerminalTranscriptQuestion {
  question: string;
  header?: string;
  multi_select?: boolean;
  options: TerminalTranscriptQuestionOption[];
}

export type TerminalPlanStatus = "pending" | "in_progress" | "completed";

export interface TerminalPlanStep {
  title: string;
  status: TerminalPlanStatus;
}

export interface TerminalTranscriptMessage {
  id: string;
  role: TerminalTranscriptRole;
  text: string;
  at_ms?: number;
  tool_name?: string;
  questions?: TerminalTranscriptQuestion[];
  /** The agent's whole plan, on a plan-update tool call. */
  plan?: TerminalPlanStep[];
}

export interface TerminalTranscriptResponse {
  messages: TerminalTranscriptMessage[];
  found: boolean;
  usage?: SessionUsageSummary | null;
}

export type SessionViewActivity =
  | "idle"
  | "thinking"
  | "tooling"
  | "waiting_user";

export interface TerminalSessionViewResponse {
  terminal_id: string;
  machine_id: string;
  found: boolean;
  messages: TerminalTranscriptMessage[];
  usage?: SessionUsageSummary | null;
  active_run?: AgentRunInfo | null;
  queued_prompts: QueuedPromptInfo[];
  activity: SessionViewActivity;
  revision_ms: number;
}

export interface GetTerminalTranscriptOptions {
  after?: string;
  limit?: number;
  signal?: AbortSignal;
}

export function buildTerminalTranscriptPath(
  machineId: string,
  terminalId: string,
  opts?: Pick<GetTerminalTranscriptOptions, "after" | "limit">,
): string {
  const params = new URLSearchParams();
  if (opts?.after) params.set("after", opts.after);
  if (opts?.limit && opts.limit > 0) params.set("limit", String(opts.limit));
  const qs = params.toString();
  const base = `/api/machines/${encodeURIComponent(machineId)}/terminals/${encodeURIComponent(terminalId)}/transcript`;
  return qs ? `${base}?${qs}` : base;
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

export async function getTerminalTranscript(
  machineId: string,
  terminalId: string,
  opts?: GetTerminalTranscriptOptions,
): Promise<TerminalTranscriptResponse> {
  const path = buildTerminalTranscriptPath(machineId, terminalId, opts);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  const token = currentAuthToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const res = isSecureConnection()
    ? await secureFetch("GET", path, undefined, opts?.signal)
    : await fetch(`${getBaseUrl()}${path}`, {
        method: "GET",
        headers,
        signal: opts?.signal,
      });

  if (!res.ok) {
    const text = await res.text();
    throw new ApiError(res.status, text);
  }

  return (await res.json()) as TerminalTranscriptResponse;
}

const sessionViewUnsupportedBases = new Set<string>();

export function buildTerminalSessionViewPath(
  machineId: string,
  terminalId: string,
  opts?: GetTerminalTranscriptOptions,
): string {
  const params = new URLSearchParams();
  if (opts?.after) params.set("after", opts.after);
  if (opts?.limit && opts.limit > 0) params.set("limit", String(opts.limit));
  const qs = params.toString();
  const base = `/api/machines/${encodeURIComponent(machineId)}/terminals/${encodeURIComponent(terminalId)}/session-view`;
  return qs ? `${base}?${qs}` : base;
}

/**
 * Fetches the unified Hub `SessionView` projection (transcript + active run /
 * pending user questions + prompt queue + authoritative activity) in one call.
 * Returns `null` when connected to an older Hub that does not yet expose
 * `/session-view` (404), allowing transparent fallback to legacy endpoints.
 */
export async function getTerminalSessionView(
  machineId: string,
  terminalId: string,
  opts?: GetTerminalTranscriptOptions,
): Promise<TerminalSessionViewResponse | null> {
  const baseKey = getBaseUrl() || "__secure__";
  if (sessionViewUnsupportedBases.has(baseKey)) return null;

  const path = buildTerminalSessionViewPath(machineId, terminalId, opts);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  const token = currentAuthToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const res = isSecureConnection()
    ? await secureFetch("GET", path, undefined, opts?.signal)
    : await fetch(`${getBaseUrl()}${path}`, {
        method: "GET",
        headers,
        signal: opts?.signal,
      });

  if (res.status === 404) {
    sessionViewUnsupportedBases.add(baseKey);
    return null;
  }
  if (!res.ok) {
    const text = await res.text();
    throw new ApiError(res.status, text);
  }
  return (await res.json()) as TerminalSessionViewResponse;
}

function parseOffsetId(id: string): [number, number] | null {
  const sep = id.indexOf(":");
  if (sep <= 0) return null;
  const offset = Number(id.slice(0, sep));
  const block = Number(id.slice(sep + 1));
  if (!Number.isFinite(offset) || !Number.isFinite(block)) return null;
  return [offset, block];
}

function isLessThan(a: [number, number], b: [number, number]): boolean {
  return a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
}

/**
 * Merge newly polled transcript messages into the existing list.
 * Deduplicates by `id` and resets cleanly if the agent started a fresh session
 * file (whose byte offsets are smaller than our previous tail).
 */
export function mergeTranscriptMessages(
  existing: TerminalTranscriptMessage[],
  incoming: TerminalTranscriptMessage[],
  maxMessages = 400,
): TerminalTranscriptMessage[] {
  if (incoming.length === 0) return existing;
  if (existing.length === 0) {
    return incoming.length > maxMessages ? incoming.slice(-maxMessages) : incoming;
  }

  const lastExisting = parseOffsetId(existing[existing.length - 1].id);
  const firstIncoming = parseOffsetId(incoming[0].id);
  if (lastExisting && firstIncoming && isLessThan(firstIncoming, lastExisting)) {
    // Session file rolled over (/clear or new agent process)
    return incoming.length > maxMessages ? incoming.slice(-maxMessages) : incoming;
  }

  // Drop optimistic placeholders that have now been confirmed by a real
  // incoming user message with the same text (or containing the optimistic
  // prompt when Hub appends a Bot dossier block or a prior PTY buffer was
  // prepended before Enter submitted).
  const incomingUserTexts = incoming
    .filter((m) => m.role === "user")
    .map((m) => m.text.trim())
    .filter(Boolean);
  const prunedExisting =
    incomingUserTexts.length > 0
      ? existing.filter((m) => {
          if (!m.id.startsWith("optimistic-") || m.role !== "user") return true;
          const optText = m.text.trim();
          if (!optText) return true;
          return !incomingUserTexts.some(
            (inc) =>
              inc === optText ||
              inc.startsWith(optText) ||
              inc.endsWith(optText) ||
              (optText.length >= 6 && inc.includes(optText)),
          );
        })
      : existing;

  const seen = new Set(prunedExisting.map((m) => m.id));
  const appended = incoming.filter((m) => !seen.has(m.id));
  if (appended.length === 0) return prunedExisting;

  const combined = [...prunedExisting, ...appended];
  return combined.length > maxMessages ? combined.slice(-maxMessages) : combined;
}
