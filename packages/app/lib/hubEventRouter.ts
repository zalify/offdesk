import type { QueuedPromptInfo } from "./promptQueueApi";
import type { TerminalTranscriptMessage } from "./terminalTranscriptApi";

export type HubSyncDomain = "hub" | "transcript";

/**
 * Granular Hub REST refresh scopes so high-frequency terminal/agent/bot WS
 * events never re-download multi-megabyte `/api/drafts` or full `/api/todos`
 * payloads on every tick.
 */
export interface HubSyncScope {
  /** Bootstrap snapshot, TerminalBots, Spaces, and local task refs (fast, ~15 KB). */
  core?: boolean;
  /** Open interactive Bot asks (lightweight). */
  botAsks?: boolean;
  /** Full local Todos list. */
  todos?: boolean;
  /** Full Scratchpad Drafts / Artifacts list (can be several MB of HTML/Markdown). */
  drafts?: boolean;
}

export const FULL_HUB_SYNC_SCOPE: Readonly<HubSyncScope> = {
  core: true,
  botAsks: true,
  todos: true,
  drafts: true,
};

export function mergeHubSyncScope(
  a: HubSyncScope | null | undefined,
  b: HubSyncScope | null | undefined,
): HubSyncScope {
  return {
    core: Boolean(a?.core || b?.core),
    botAsks: Boolean(a?.botAsks || b?.botAsks),
    todos: Boolean(a?.todos || b?.todos),
    drafts: Boolean(a?.drafts || b?.drafts),
  };
}

/**
 * Maps a `/ws/events` event type to the minimal Hub REST domains that actually
 * changed, preventing multi-megabyte draft payloads from flooding the tunnel on
 * unrelated terminal/agent activity.
 */
export function hubSyncScopeForEvent(
  eventType: string | null | undefined,
): HubSyncScope {
  if (!eventType) return { ...FULL_HUB_SYNC_SCOPE };
  if (eventType.startsWith("draft_")) return { drafts: true };
  if (eventType.startsWith("todo_")) return { todos: true };
  if (eventType.startsWith("bot_ask_")) return { core: true, botAsks: true };
  if (
    eventType.startsWith("bot_") ||
    eventType.startsWith("agent_") ||
    eventType.startsWith("run_")
  ) {
    return { core: true, botAsks: true };
  }
  return { core: true };
}

export interface UnwrappedHubEvent {
  seq: number | null;
  eventType: string | null;
  payload: Record<string, unknown>;
}

export type RoutedHubEvent =
  | {
      kind: "ignore";
      seq: number | null;
      eventType: string | null;
    }
  | {
      kind: "transcript-delta";
      seq: number | null;
      terminalId: string;
      messages: TerminalTranscriptMessage[];
      /** True when the delta contains interactive questions/prompts that may also update Hub run state. */
      syncHubState: boolean;
    }
  | {
      kind: "queue-updated";
      seq: number | null;
      terminalId: string;
      paused: boolean;
      pauseReason: string | null;
      items: QueuedPromptInfo[];
    }
  | {
      kind: "settings-updated";
      seq: number | null;
      settings: Record<string, string>;
    }
  | {
      kind: "state-sync";
      seq: number | null;
      eventType: string;
      domains: readonly HubSyncDomain[];
      /** Optional targeted terminal_id when the event scopes to a single conversation. */
      terminalId: string | null;
    };

const IGNORED_EVENT_TYPES = new Set([
  "ping",
  "pong",
  "heartbeat",
  "machine_stats",
  "terminal_output",
  "terminal_preview",
  "terminal_resized",
  // Handled directly in `consultProgressStore` without triggering Hub REST reloads.
  "consult_progress",
]);

const TRANSCRIPT_RELEVANT_PREFIXES = [
  "terminal_",
  "agent_",
  "bot_",
  "session_",
  "prompt_queue_",
  "run_",
  "orchestration_",
] as const;

const HUB_ONLY_PREFIXES = [
  "todo_",
  "draft_",
  "open_artifact_",
  "space_",
  "machine_",
  "workspace_",
  "file_",
  "cloud_",
] as const;

/**
 * Unwraps both direct `{ type, ... }` and sequenced envelope
 * `{ seq, event: { type, ... } }` frames from `/ws/events`.
 */
export function unwrapHubWsFrame(
  raw: Record<string, unknown>,
): UnwrappedHubEvent {
  // Direct (non-enveloped) frames carry a top-level `type` (including
  // `agent_session_event`, which ALSO has a nested `event: { type, ... }` payload).
  // Sequenced Hub envelopes `{ seq, event: { type, ... } }` never have a top-level `type`.
  const directType = typeof raw.type === "string" ? raw.type : null;
  if (directType) {
    return { seq: null, eventType: directType, payload: raw };
  }
  const seq =
    typeof raw.seq === "number" && Number.isFinite(raw.seq) ? raw.seq : null;
  const nested =
    raw.event && typeof raw.event === "object" && !Array.isArray(raw.event)
      ? (raw.event as Record<string, unknown>)
      : null;

  if (nested && typeof nested.type === "string") {
    return { seq, eventType: nested.type, payload: nested };
  }
  return { seq, eventType: null, payload: raw };
}

function extractTerminalId(payload: Record<string, unknown>): string | null {
  if (typeof payload.terminal_id === "string" && payload.terminal_id) {
    return payload.terminal_id;
  }
  const term = payload.terminal;
  if (term && typeof term === "object") {
    const id = (term as Record<string, unknown>).id;
    if (typeof id === "string" && id) return id;
  }
  const run = payload.run;
  if (run && typeof run === "object") {
    const tid = (run as Record<string, unknown>).terminal_id;
    if (typeof tid === "string" && tid) return tid;
  }
  return null;
}

/**
 * Routes any `/ws/events` frame by domain prefix instead of a fragile hardcoded
 * allowlist, so newly added Hub events automatically sync UI caches.
 */
export function routeHubWsEvent(raw: Record<string, unknown>): RoutedHubEvent {
  const { seq, eventType, payload } = unwrapHubWsFrame(raw);
  if (!eventType || IGNORED_EVENT_TYPES.has(eventType)) {
    return { kind: "ignore", seq, eventType };
  }

  if (
    eventType === "agent_session_event" &&
    typeof payload.session_id === "string"
  ) {
    // High-frequency live ACP streaming events (`agent_message_chunk`, `tool_call`,
    // `tool_call_update`, `user_message`, `thought_chunk`, `turn_ended`, `error`)
    // are consumed directly via `subscribeBotSyncEvents` in `usePrecisionTranscripts`
    // without triggering full Hub REST reloads on every streamed chunk.
    const innerType =
      payload.event &&
      typeof payload.event === "object" &&
      !Array.isArray(payload.event) &&
      typeof (payload.event as Record<string, unknown>).type === "string"
        ? ((payload.event as Record<string, unknown>).type as string)
        : null;
    if (innerType !== "question" && innerType !== "question_resolved") {
      return { kind: "ignore", seq, eventType };
    }
  }

  if (
    eventType === "terminal_queue_updated" &&
    typeof payload.terminal_id === "string" &&
    Array.isArray(payload.items)
  ) {
    return {
      kind: "queue-updated",
      seq,
      terminalId: payload.terminal_id,
      paused: Boolean(payload.paused),
      pauseReason:
        typeof payload.pause_reason === "string" ? payload.pause_reason : null,
      items: payload.items as QueuedPromptInfo[],
    };
  }

  if (
    eventType === "settings_updated" &&
    payload.settings &&
    typeof payload.settings === "object" &&
    !Array.isArray(payload.settings)
  ) {
    const settings: Record<string, string> = {};
    for (const [k, v] of Object.entries(
      payload.settings as Record<string, unknown>,
    )) {
      if (typeof v === "string") settings[k] = v;
    }
    return {
      kind: "settings-updated",
      seq,
      settings,
    };
  }

  if (eventType === "requires_resync") {
    return {
      kind: "state-sync",
      seq,
      eventType,
      domains: ["hub", "transcript"],
      terminalId: extractTerminalId(payload),
    };
  }

  if (
    eventType === "transcript_delta" &&
    typeof payload.terminal_id === "string" &&
    Array.isArray(payload.messages)
  ) {
    const messages = payload.messages as TerminalTranscriptMessage[];
    const syncHubState = messages.some(
      (m) =>
        m.role === "tool" &&
        Array.isArray(m.questions) &&
        m.questions.length > 0,
    );
    return {
      kind: "transcript-delta",
      seq,
      terminalId: payload.terminal_id,
      messages,
      syncHubState,
    };
  }

  if (TRANSCRIPT_RELEVANT_PREFIXES.some((p) => eventType.startsWith(p))) {
    return {
      kind: "state-sync",
      seq,
      eventType,
      domains: ["hub", "transcript"],
      terminalId: extractTerminalId(payload),
    };
  }

  if (HUB_ONLY_PREFIXES.some((p) => eventType.startsWith(p))) {
    return {
      kind: "state-sync",
      seq,
      eventType,
      domains: ["hub"],
      terminalId: extractTerminalId(payload),
    };
  }

  return { kind: "ignore", seq, eventType };
}

export interface SeqCheckResult {
  gapDetected: boolean;
  resetDetected: boolean;
  missedCount: number;
  lastSeq: number | null;
}

/**
 * Tracks monotonic `/ws/events` sequence numbers to detect dropped frames
 * (sleep/wake, Relay failover, OTA reload) or Hub restarts and trigger
 * automatic catch-up reconciliation.
 */
export class HubSeqTracker {
  private lastSeq: number | null = null;

  observe(seq: number | null): SeqCheckResult {
    if (seq === null || !Number.isFinite(seq)) {
      return {
        gapDetected: false,
        resetDetected: false,
        missedCount: 0,
        lastSeq: this.lastSeq,
      };
    }
    if (this.lastSeq === null) {
      this.lastSeq = seq;
      return {
        gapDetected: false,
        resetDetected: false,
        missedCount: 0,
        lastSeq: seq,
      };
    }
    if (seq < this.lastSeq) {
      this.lastSeq = seq;
      return {
        gapDetected: false,
        resetDetected: true,
        missedCount: 0,
        lastSeq: seq,
      };
    }
    if (seq > this.lastSeq + 1) {
      const missedCount = seq - this.lastSeq - 1;
      this.lastSeq = seq;
      return {
        gapDetected: true,
        resetDetected: false,
        missedCount,
        lastSeq: seq,
      };
    }
    this.lastSeq = seq;
    return {
      gapDetected: false,
      resetDetected: false,
      missedCount: 0,
      lastSeq: seq,
    };
  }

  reset(): void {
    this.lastSeq = null;
  }

  current(): number | null {
    return this.lastSeq;
  }
}
