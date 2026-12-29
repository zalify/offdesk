import type { AgentRunInfo, BackgroundWorkItem } from "@offdesk/shared";
export type { BackgroundWorkItem };
import { ApiError, eventsWsUrl, getBaseUrl } from "./api";
import type { SessionUsageSummary } from "./composerEngineControls";
import type { QueuedPromptInfo } from "./promptQueueApi";
import { isSecureConnection, secureFetch } from "./secureTransport";

export type TerminalTranscriptRole = "user" | "agent" | "tool";

export interface TerminalTranscriptQuestionOption {
  id?: string;
  label: string;
  description?: string;
}

export interface TerminalTranscriptQuestion {
  request_id?: string;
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
  /**
   * On a live message made from events the Hub sent again after a lost connection: it was
   * said after this time, and `at_ms` is only when it arrived.
   */
  missed_since_ms?: number;
  tool_name?: string;
  questions?: TerminalTranscriptQuestion[];
  /** The agent's whole plan, on a plan-update tool call. */
  plan?: TerminalPlanStep[];
}

export type SwarmMemberState = "working" | "idle" | "stopped";

export interface SwarmMemberInfo {
  name: string;
  conversation_id: string;
  model?: string | null;
  state: SwarmMemberState;
  task?: string | null;
  activity?: string | null;
  activity_at_ms?: number | null;
}

export interface SwarmBoardPost {
  seq: number;
  agent: string;
  text: string;
  time?: string | null;
}

export interface SwarmPlanThread {
  title: string;
  status?: string | null;
  owner?: string | null;
}

export interface SwarmOverview {
  title?: string | null;
  goal?: string | null;
  threads?: SwarmPlanThread[];
  recent_posts?: SwarmBoardPost[];
}

export interface TerminalTranscriptResponse {
  messages: TerminalTranscriptMessage[];
  found: boolean;
  usage?: SessionUsageSummary | null;
  reset?: boolean;
  /** Whether `before` can read older ones; absent on `after` reads and older Hubs or nodes. */
  has_earlier?: boolean;
  /** Observed Antigravity Swarm workers for this session, when present. */
  swarm_members?: SwarmMemberInfo[];
  /** Observed Swarm metadata and recent message board posts, when present. */
  swarm_overview?: SwarmOverview | null;
  /** Latest active/recent background work items persisted for a structured session. */
  background_work?: BackgroundWorkItem[];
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
  /** The person's messages can be recalled (撤回) here; absent on older Hubs. */
  can_rewind?: boolean;
  /** `true` when the caller's `after` cursor was stale and `messages` is a fresh tail. */
  reset?: boolean;
  has_earlier?: boolean;
  /** Observed Antigravity Swarm workers for this session, when present. */
  swarm_members?: SwarmMemberInfo[];
  /** Observed Swarm metadata and recent message board posts, when present. */
  swarm_overview?: SwarmOverview | null;
  /** Latest active/recent background work items persisted for a structured session. */
  background_work?: BackgroundWorkItem[];
}

export interface GetTerminalTranscriptOptions {
  after?: string;
  /** The last `limit` messages before this one. */
  before?: string;
  limit?: number;
  signal?: AbortSignal;
}

export function buildTerminalTranscriptPath(
  machineId: string,
  terminalId: string,
  opts?: Pick<GetTerminalTranscriptOptions, "after" | "before" | "limit">,
): string {
  const params = new URLSearchParams();
  if (opts?.after) params.set("after", opts.after);
  if (opts?.before) params.set("before", opts.before);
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
    // An older Hub has no such route (an empty 404). A Hub that has it says why,
    // e.g. "Machine not found or offline" for one terminal: that must not turn
    // the session view off for every other terminal.
    const body = await res.text().catch(() => "");
    if (!body.trim()) sessionViewUnsupportedBases.add(baseKey);
    return null;
  }
  if (!res.ok) {
    const text = await res.text();
    throw new ApiError(res.status, text);
  }
  return (await res.json()) as TerminalSessionViewResponse;
}

export interface AnswerBotSessionBody {
  request_id: string;
  option_id?: string;
  text?: string;
  device_id?: string;
}

/**
 * Answers a pending structured `AgentEvent::Question` on a Hub `agent_session`.
 */
export async function answerBotSession(
  machineId: string,
  sessionId: string,
  body: AnswerBotSessionBody,
  signal?: AbortSignal,
): Promise<void> {
  const path = `/api/machines/${encodeURIComponent(machineId)}/agent-sessions/${encodeURIComponent(sessionId)}/answer`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  const token = currentAuthToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const serialized = JSON.stringify(body);

  const res = isSecureConnection()
    ? await secureFetch("POST", path, serialized, signal)
    : await fetch(`${getBaseUrl()}${path}`, {
        method: "POST",
        headers,
        body: serialized,
        signal,
      });

  if (!res.ok) {
    const text = await res.text();
    throw new ApiError(res.status, text);
  }
}

export function parseOffsetId(id: string): [number, number] | null {
  const sep = id.indexOf(":");
  if (sep <= 0) return null;
  const offset = Number(id.slice(0, sep));
  const block = Number(id.slice(sep + 1));
  if (!Number.isFinite(offset) || !Number.isFinite(block)) return null;
  return [offset, block];
}

export function isOffsetIdLessThan(a: [number, number], b: [number, number]): boolean {
  return a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
}

function isLessThan(a: [number, number], b: [number, number]): boolean {
  return isOffsetIdLessThan(a, b);
}

export function isSyntheticLiveMessageId(id: string): boolean {
  return id.startsWith("live-");
}

export function isLocalPlaceholderMessageId(id: string): boolean {
  return id.startsWith("optimistic-") || id.startsWith("live-");
}

export function findLastConfirmedMessage(
  messages: readonly TerminalTranscriptMessage[],
): TerminalTranscriptMessage | undefined {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (!messages[i].id.startsWith("optimistic-")) {
      return messages[i];
    }
  }
  return undefined;
}

function findLastOffsetId(
  messages: readonly TerminalTranscriptMessage[],
): [number, number] | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const parsed = parseOffsetId(messages[i].id);
    if (parsed) return parsed;
  }
  return null;
}

/** From the Hub's own event log (`seq-3`), not from the agent's file (`3284:0`). */
function isEventLogId(id: string): boolean {
  return id.startsWith("seq-");
}

/** How far the Hub's clock and the machine's may differ for the same message. */
const EVENT_LOG_CLOCK_SKEW_MS = 60_000;

/**
 * Until a structured session's file exists, the Hub answers from its event log, and the
 * same messages come again under other ids once it does. So next to messages from the
 * file (in `messages` or `others`), those from the log go, except the ones the file
 * doesn't have yet (newer than all of it and not the same text), which follow it.
 */
export function withoutEventLogCopies(
  messages: TerminalTranscriptMessage[],
  others: readonly TerminalTranscriptMessage[] = [],
): TerminalTranscriptMessage[] {
  if (!messages.some((m) => isEventLogId(m.id))) return messages;
  const fromFile = [...messages, ...others].filter((m) => parseOffsetId(m.id));
  if (fromFile.length === 0) return messages;
  const readUpTo = Math.max(0, ...fromFile.map((m) => m.at_ms ?? 0));
  const waiting = messages.filter((m) => {
    if (!isEventLogId(m.id)) return false;
    const at = m.at_ms;
    if (at === undefined || at === null || at <= readUpTo) return false;
    const text = typedPromptShape(m.text);
    return !fromFile.some(
      (f) =>
        f.role === m.role &&
        at - (f.at_ms ?? 0) < EVENT_LOG_CLOCK_SKEW_MS &&
        typedPromptShape(f.text).startsWith(text),
    );
  });
  const next = messages.filter((m) => !isEventLogId(m.id));
  const lastFromFile = next.map((m) => parseOffsetId(m.id) !== null).lastIndexOf(true);
  next.splice(lastFromFile + 1, 0, ...waiting);
  return next.length === messages.length && next.every((m, i) => m === messages[i])
    ? messages
    : next;
}

/**
 * Merge newly polled transcript messages into the existing list.
 * - Preserves accumulated earlier history when an overlapping tail window or
 *   full-history refetch arrives (unions + sorts by numeric `(offset, block)`).
 * - Resets cleanly ONLY on a true session file rollover (`/clear` or brand-new
 *   agent process), where the entire incoming batch ends strictly before the
 *   existing tail AND shares zero IDs with existing messages.
 */
/**
 * A prompt as the agent receives it from the Hub (`sanitize_prompt_body`): whitespace runs
 * collapsed to one space, trimmed, at most 2000 characters. Use it to tell whether a line
 * in the transcript is a message the app sent.
 */
export function typedPromptShape(text: string): string {
  return Array.from(text.replace(/\s+/g, " ").trim()).slice(0, 2000).join("");
}

export interface ParsedBotAskDelivery {
  kind: "answered" | "skipped";
  question: string;
  answer?: string;
}

const BOT_ASK_ANSWERED_RE =
  /^\[Offdesk\]\s*用户回答了你的问题「([\s\S]+?)」：([\s\S]*)$/;
const BOT_ASK_SKIPPED_RE =
  /^\[Offdesk\]\s*用户跳过了你的问题「([\s\S]+?)」，请自行判断或换个问法。?$/;

/**
 * Detect Hub's internal `[Offdesk] 用户回答了你的问题「...」：...` (or skipped)
 * terminal delivery wrapper so the chat UI can render a clean reply bubble
 * instead of exposing the raw machine prefix.
 */
export function parseBotAskDeliveryMessage(
  text: string,
): ParsedBotAskDelivery | null {
  const trimmed = text.trim();
  const answered = BOT_ASK_ANSWERED_RE.exec(trimmed);
  if (answered) {
    return {
      kind: "answered",
      question: answered[1].trim(),
      answer: answered[2].trim(),
    };
  }
  const skipped = BOT_ASK_SKIPPED_RE.exec(trimmed);
  if (skipped) {
    return {
      kind: "skipped",
      question: skipped[1].trim(),
    };
  }
  return null;
}

/**
 * Whether a confirmed user transcript message matches an optimistic user bubble
 * (handling exact matches, Bot dossier suffixes, Hub `[Offdesk]` ask-answer
 * prefixes, and PTY/IME echoes that strip whitespace between tokens).
 */
export function matchesOptimisticUserPrompt(
  confirmedText: string,
  optimisticText: string,
): boolean {
  const inc = typedPromptShape(confirmedText);
  const opt = typedPromptShape(optimisticText);
  if (!inc || !opt) return false;
  if (
    inc === opt ||
    inc.startsWith(opt) ||
    inc.endsWith(opt) ||
    (opt.length >= 6 && inc.includes(opt))
  ) {
    return true;
  }
  // Some TUI/PTY paste paths strip spaces inside CJK+ASCII input (e.g.
  // "感觉有问题 Mark Averin ..." -> "感觉有问题MarkAverin...").
  const incCompact = inc.replace(/\s+/g, "");
  const optCompact = opt.replace(/\s+/g, "");
  if (!incCompact || !optCompact) return false;
  return (
    incCompact === optCompact ||
    incCompact.startsWith(optCompact) ||
    incCompact.endsWith(optCompact) ||
    (optCompact.length >= 6 && incCompact.includes(optCompact))
  );
}

/** Maximum clock skew allowed when matching an optimistic send against a confirmed user message. */
export const OPTIMISTIC_CLOCK_SKEW_MS = 15_000;
/** A later confirmed user turn (>= 5s newer) retires any older unconfirmed optimistic bubble. */
const STALE_OPTIMISTIC_NEWER_USER_MS = 5_000;
/** Confirmed conversation activity >= 90s newer retires any lingering optimistic bubble. */
const STALE_OPTIMISTIC_NEWER_ACTIVITY_MS = 90_000;

/**
 * Decide whether an optimistic user placeholder should be retired given the
 * confirmed transcript messages currently present:
 * 1. A confirmed user message matches its text (including whitespace-stripped echoes)
 *    AND its timestamp is not older than `optimistic.at_ms - OPTIMISTIC_CLOCK_SKEW_MS`
 *    (so repeating an earlier prompt hours later is never falsely pruned).
 * 2. A strictly newer confirmed user message (>= 5s later) has already landed.
 * 3. Confirmed transcript activity >= 90s newer than the optimistic send exists.
 */
export function shouldPruneOptimisticMessage(
  optimistic: TerminalTranscriptMessage,
  confirmed: readonly TerminalTranscriptMessage[],
): boolean {
  if (!optimistic.id.startsWith("optimistic-") || optimistic.role !== "user") {
    return false;
  }
  const optAt = typeof optimistic.at_ms === "number" ? optimistic.at_ms : null;
  for (const c of confirmed) {
    if (c.id.startsWith("optimistic-")) continue;
    if (c.role === "user" && matchesOptimisticUserPrompt(c.text, optimistic.text)) {
      if (
        optAt === null ||
        typeof c.at_ms !== "number" ||
        c.at_ms >= optAt - OPTIMISTIC_CLOCK_SKEW_MS
      ) {
        return true;
      }
    }
    if (optAt !== null && typeof c.at_ms === "number") {
      if (c.role === "user" && c.at_ms >= optAt + STALE_OPTIMISTIC_NEWER_USER_MS) {
        return true;
      }
      if (c.at_ms >= optAt + STALE_OPTIMISTIC_NEWER_ACTIVITY_MS) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Decide whether a temporary `live-*` streaming placeholder should be retired
 * given the newly-arrived canonical transcript messages (`newCanonical`) and
 * the full confirmed canonical set (`confirmed`):
 * - Never drops a live placeholder when `confirmed` has no canonical messages
 *   covering it yet (e.g. a background poll returning stale on-disk history
 *   before the new turn flushes to JSONL).
 * - Cleanly replaces `live-seq-*` user messages when a canonical user message
 *   matches (or any new canonical agent message arrives).
 * - Cleanly replaces `live-tool-*` and `live-agent-turn-*` placeholders as
 *   soon as canonical tool/agent messages arrive for the turn so zero duplicate
 *   bubbles ever appear.
 */
export function shouldPruneLiveMessage(
  live: TerminalTranscriptMessage,
  confirmed: readonly TerminalTranscriptMessage[],
  newCanonical: readonly TerminalTranscriptMessage[],
): boolean {
  if (!isSyntheticLiveMessageId(live.id)) return false;
  const liveAt = typeof live.at_ms === "number" ? live.at_ms : null;
  const hasNewCanonicalAgent = newCanonical.some((c) => c.role === "agent");
  const hasNewCanonicalTool = newCanonical.some((c) => c.role === "tool");

  if (live.role === "user") {
    if (hasNewCanonicalAgent) return true;
    const liveSeqSuffix = live.id.startsWith("live-seq-")
      ? live.id.slice("live-seq-".length)
      : null;
    for (const c of newCanonical) {
      if (c.role === "user" && matchesOptimisticUserPrompt(c.text, live.text)) {
        return true;
      }
      if (liveSeqSuffix && c.id === `seq-${liveSeqSuffix}`) {
        return true;
      }
    }
    for (const c of confirmed) {
      if (isLocalPlaceholderMessageId(c.id)) continue;
      if (liveSeqSuffix && c.id === `seq-${liveSeqSuffix}`) {
        return true;
      }
      if (liveAt !== null && typeof c.at_ms === "number") {
        if (
          c.role === "user" &&
          matchesOptimisticUserPrompt(c.text, live.text) &&
          c.at_ms >= liveAt - 10_000
        ) {
          return true;
        }
        if (c.role === "user" && c.at_ms >= liveAt + STALE_OPTIMISTIC_NEWER_USER_MS) {
          return true;
        }
        if (c.at_ms >= liveAt + STALE_OPTIMISTIC_NEWER_ACTIVITY_MS) {
          return true;
        }
      }
    }
    return false;
  }

  if (live.role === "tool") {
    if (hasNewCanonicalAgent || hasNewCanonicalTool) return true;
    for (const c of confirmed) {
      if (isLocalPlaceholderMessageId(c.id)) continue;
      if (liveAt !== null && typeof c.at_ms === "number") {
        if (c.role === "agent" && c.at_ms >= liveAt - 2_000) return true;
        if (c.role === "user" && c.at_ms >= liveAt + 2_000) return true;
        if (c.at_ms >= liveAt + STALE_OPTIMISTIC_NEWER_ACTIVITY_MS) return true;
      }
    }
    return false;
  }

  // live.role === "agent"
  if (hasNewCanonicalAgent) return true;
  const liveTrim = live.text.trim();
  for (const c of confirmed) {
    if (isLocalPlaceholderMessageId(c.id)) continue;
    if (liveAt !== null && typeof c.at_ms === "number") {
      if (c.role === "agent" && c.at_ms >= liveAt - 5_000) {
        if (
          !liveTrim ||
          c.text.trim() === liveTrim ||
          c.text.trim().startsWith(liveTrim) ||
          liveTrim.startsWith(c.text.trim())
        ) {
          return true;
        }
      }
      if (c.role === "user" && c.at_ms >= liveAt + 2_000) return true;
      if (c.at_ms >= liveAt + STALE_OPTIMISTIC_NEWER_ACTIVITY_MS) return true;
    }
  }
  return false;
}

/** How far this device's clock may be ahead of the machine's. */
const MISSED_CLOCK_SKEW_MS = 10_000;

/**
 * After a lost connection the transcript is read again and the Hub also sends the missed
 * events again, in either order. Live messages made from those events go once the
 * transcript has the same words, or the answer would be there twice.
 *
 * Use it for what is shown, not for what is stored: an answer still coming in can match
 * by chance while it is a few characters long, and must be able to grow.
 */
export function withoutMissedCopies(
  messages: readonly TerminalTranscriptMessage[],
): readonly TerminalTranscriptMessage[] {
  const since = messages.reduce(
    (min, m) => Math.min(min, m.missed_since_ms ?? Infinity),
    Infinity,
  );
  if (since === Infinity) return messages;

  const read = messages.filter(
    (m) =>
      !isLocalPlaceholderMessageId(m.id) &&
      (m.at_ms ?? 0) >= since - MISSED_CLOCK_SKEW_MS,
  );
  if (read.length === 0) return messages;
  const bare = (text: string) => text.replace(/\s+/g, "");
  // One live message can hold what the transcript has as several, so look in all of it
  const said = bare(
    read.filter((m) => m.role === "agent").map((m) => m.text).join(""),
  );

  const kept: TerminalTranscriptMessage[] = [];
  // From the end: what came before words the transcript has is in it as well
  let covered = false;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m.missed_since_ms !== undefined && isSyntheticLiveMessageId(m.id)) {
      covered ||=
        m.role === "agent"
          ? m.text.trim() !== "" && said.includes(bare(m.text))
          : m.role === "user" &&
            read.some((r) => r.role === "user" && matchesOptimisticUserPrompt(r.text, m.text));
      if (covered) continue;
    }
    kept.push(m);
  }
  return kept.length === messages.length ? messages : kept.reverse();
}

export function mergeTranscriptMessages(
  existing: TerminalTranscriptMessage[],
  incoming: TerminalTranscriptMessage[],
  maxMessages = 400,
): TerminalTranscriptMessage[] {
  return pruneStaleHubErrorMessages(
    withoutEventLogCopies(
      mergeById(existing, withoutEventLogCopies(incoming, existing), maxMessages),
    ),
  );
}

function mergeById(
  existing: TerminalTranscriptMessage[],
  incoming: TerminalTranscriptMessage[],
  maxMessages: number,
): TerminalTranscriptMessage[] {
  if (incoming.length === 0) return existing;
  if (existing.length === 0) {
    return incoming.length > maxMessages ? incoming.slice(-maxMessages) : incoming;
  }

  const existingIds = new Set(existing.map((m) => m.id));
  const hasOverlap = incoming.some((m) => existingIds.has(m.id));
  const lastExisting = findLastOffsetId(existing);
  const lastIncoming = findLastOffsetId(incoming);
  if (
    !hasOverlap &&
    lastExisting &&
    lastIncoming &&
    isLessThan(lastIncoming, lastExisting)
  ) {
    // True session file rollover (/clear or new agent process whose entire
    // byte-offset range starts fresh below the previous session tail)
    return incoming.length > maxMessages ? incoming.slice(-maxMessages) : incoming;
  }

  // Drop optimistic and temporary `live-*` streaming placeholders that have now
  // been confirmed or superseded by canonical transcript messages so duplicate
  // bubbles never appear.
  const confirmedMessages = [
    ...existing.filter((m) => !isLocalPlaceholderMessageId(m.id)),
    ...incoming.filter((m) => !isLocalPlaceholderMessageId(m.id)),
  ];
  const newCanonical = incoming.filter(
    (m) => !isLocalPlaceholderMessageId(m.id) && !existingIds.has(m.id),
  );
  const prunedExisting =
    confirmedMessages.length > 0
      ? existing.filter(
          (m) =>
            !shouldPruneOptimisticMessage(m, confirmedMessages) &&
            !shouldPruneLiveMessage(m, confirmedMessages, newCanonical),
        )
      : existing;

  const seen = new Set(prunedExisting.map((m) => m.id));
  const unseenIncoming = incoming.filter((m) => !seen.has(m.id));
  if (unseenIncoming.length === 0) return prunedExisting;

  // Check if any unseen incoming message predates our existing tail (e.g. a
  // full-history HTTP fetch completing after a late WS delta already arrived)
  // OR if canonical incoming messages arrived while live/optimistic placeholders
  // sit at the tail (so canonical messages stay ordered BEFORE trailing placeholders).
  const hasTrailingPlaceholders =
    prunedExisting.length > 0 &&
    isLocalPlaceholderMessageId(prunedExisting[prunedExisting.length - 1].id);
  const hasCanonicalIncoming = unseenIncoming.some(
    (m) => !isLocalPlaceholderMessageId(m.id),
  );
  const needsSort =
    (lastExisting !== null &&
      unseenIncoming.some((m) => {
        const parsed = parseOffsetId(m.id);
        return parsed !== null && isLessThan(parsed, lastExisting);
      })) ||
    (hasTrailingPlaceholders && hasCanonicalIncoming);

  let combined: TerminalTranscriptMessage[];
  if (!needsSort) {
    combined = [...prunedExisting, ...unseenIncoming];
  } else {
    const withOffsets: Array<{
      msg: TerminalTranscriptMessage;
      key: [number, number];
    }> = [];
    const nonOffsetCanonical: TerminalTranscriptMessage[] = [];
    const trailingPlaceholders: TerminalTranscriptMessage[] = [];
    for (const msg of [...prunedExisting, ...unseenIncoming]) {
      if (isLocalPlaceholderMessageId(msg.id)) {
        trailingPlaceholders.push(msg);
        continue;
      }
      const parsed = parseOffsetId(msg.id);
      if (parsed) {
        withOffsets.push({ msg, key: parsed });
      } else {
        nonOffsetCanonical.push(msg);
      }
    }
    withOffsets.sort((a, b) =>
      a.key[0] !== b.key[0] ? a.key[0] - b.key[0] : a.key[1] - b.key[1],
    );
    combined = [
      ...withOffsets.map((item) => item.msg),
      ...nonOffsetCanonical,
      ...trailingPlaceholders,
    ];
  }

  return combined.length > maxMessages ? combined.slice(-maxMessages) : combined;
}

/**
 * Drop Hub-synthesized interruption/error notices (`hub-error-<seq>`) once a
 * newer real turn/message has arrived after them. Because `hub-error-*` IDs do
 * not carry byte offsets, leaving a superseded notice in `existing` would pin
 * it to the bottom of the list even after later turns succeed.
 */
function pruneStaleHubErrorMessages(
  messages: TerminalTranscriptMessage[],
): TerminalTranscriptMessage[] {
  if (!messages.some((m) => m.id.startsWith("hub-error-"))) {
    return messages;
  }
  let latestRealAtMs = 0;
  let lastCanonicalRealIndex = -1;
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.id.startsWith("hub-error-")) continue;
    if (!isLocalPlaceholderMessageId(m.id)) {
      lastCanonicalRealIndex = i;
    }
    if (typeof m.at_ms === "number" && m.at_ms > latestRealAtMs) {
      latestRealAtMs = m.at_ms;
    }
  }
  return messages.filter((m, idx) => {
    if (!m.id.startsWith("hub-error-")) return true;
    // Superseded by a newer timestamped message (e.g. 07:38 error vs 09:29 prompt)
    if (typeof m.at_ms === "number" && m.at_ms > 0 && latestRealAtMs > m.at_ms + 2_000) {
      return false;
    }
    // Or a canonical (non-placeholder) real message already exists strictly after it
    if (lastCanonicalRealIndex > idx) {
      return false;
    }
    return true;
  });
}

/** How many messages of a conversation are kept, besides the older ones someone loads. */
export const MAX_TRANSCRIPT_MESSAGES = 1200;

/** The first message on screen that is in the file; unsent ones aren't. */
export function firstTranscriptId(
  messages: readonly TerminalTranscriptMessage[],
): string | null {
  return messages.find((m) => parseOffsetId(m.id))?.id ?? null;
}

/** The last id read from the file itself, for the next read's `after`. */
export function lastTranscriptCursor(
  messages: readonly TerminalTranscriptMessage[],
): string | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (parseOffsetId(messages[i].id)) return messages[i].id;
  }
  return null;
}

/**
 * Put the end of a conversation, as just read from its file, over what is on screen.
 *
 * `snapshot` is one unbroken stretch up to the end of the file, but it only goes back so
 * far. What's on screen may stop hours before it (the copy kept on this device) or have a
 * hole in it (live messages added to such a copy), and joining the two would show a
 * conversation with a piece missing and nothing to say so. So older messages stay only
 * when they are known to run on into the snapshot:
 * - `readTo`: messages up to this id were read from the file without a hole.
 * - `keepOverlapping`: nothing was read yet, and a longer read follows; a copy that
 *   reaches the snapshot stays until then, so the list doesn't shrink and grow back.
 * - `reset`: the file may have changed, so nothing after the snapshot stays.
 */
export function applyTranscriptTail(
  existing: TerminalTranscriptMessage[],
  snapshot: TerminalTranscriptMessage[],
  opts: { readTo?: string | null; keepOverlapping?: boolean; reset?: boolean } = {},
  maxMessages = MAX_TRANSCRIPT_MESSAGES,
): TerminalTranscriptMessage[] {
  if (snapshot.length === 0) return opts.reset ? [] : existing;
  const start = parseOffsetId(snapshot[0].id);
  const end = findLastOffsetId(snapshot);
  if (!start || !end) return mergeTranscriptMessages(existing, snapshot, maxMessages);

  const readTo = opts.readTo ? parseOffsetId(opts.readTo) : null;
  const joined =
    // The text too: another file can have a message at the same place
    existing.some((m) => m.id === snapshot[0].id && m.text === snapshot[0].text) &&
    (readTo ? !isLessThan(readTo, start) : Boolean(opts.keepOverlapping));
  const endAt = snapshot[snapshot.length - 1].at_ms;

  const older: TerminalTranscriptMessage[] = [];
  const newer: TerminalTranscriptMessage[] = [];
  const unsent: TerminalTranscriptMessage[] = [];
  for (const message of existing) {
    const at = parseOffsetId(message.id);
    if (!at) unsent.push(message);
    else if (isLessThan(at, start)) {
      if (joined) older.push(message);
    } else if (isLessThan(end, at)) {
      // Live messages that came in while the file was being read. A previous session's
      // file can have higher offsets too, but its messages are older.
      if (endAt === undefined || (message.at_ms ?? 0) >= endAt) newer.push(message);
    }
  }
  const confirmed = [...snapshot, ...newer];
  const existingCanonicalIds = new Set(
    existing.filter((m) => !isLocalPlaceholderMessageId(m.id)).map((m) => m.id),
  );
  const newCanonical = confirmed.filter(
    (m) => !isLocalPlaceholderMessageId(m.id) && !existingCanonicalIds.has(m.id),
  );
  const waiting = unsent.filter(
    (m) =>
      !shouldPruneOptimisticMessage(m, confirmed) &&
      !shouldPruneLiveMessage(m, confirmed, newCanonical),
  );
  const next = withoutEventLogCopies(
    opts.reset
      ? [...older, ...snapshot]
      : [...older, ...snapshot, ...newer, ...waiting],
  );
  if (next.length === existing.length && next.every((m, i) => m.id === existing[i].id && m.text === existing[i].text)) {
    return existing;
  }
  return next.length > maxMessages ? next.slice(-maxMessages) : next;
}

/**
 * What live messages may be added to while a thread's history hasn't been read yet: the
 * copy kept on this device if they carry on from it, else only the unsent messages.
 */
export function liveMessagesBase(
  existing: TerminalTranscriptMessage[],
  incoming: readonly TerminalTranscriptMessage[],
): TerminalTranscriptMessage[] {
  const last = lastTranscriptCursor(existing);
  if (!last || incoming.some((m) => m.id === last)) return existing;
  return existing.filter((m) => !parseOffsetId(m.id));
}
