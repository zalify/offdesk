import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type {
  AgentRunInfo,
  AgentSessionInfo,
  AgentSessionStatus,
  BotSleepState,
  BrowserStateSnapshot,
  LocalAgentTaskRecord,
} from "@offdesk/shared";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import {
  cancelBotSession,
  getBootstrap,
  getBotSessionEvents,
  getDeviceId,
  requestControl,
  terminalWsUrl,
} from "@/lib/api";
import { subscribeBotSyncEvents, type BotSyncEvent } from "@/lib/botEvents";
import type { TerminalBot } from "@/lib/terminalBotsApi";
import { openSocket } from "@/lib/secureTransport";
import {
  enqueueTerminalPrompt,
  getTerminalPromptQueue,
  removeQueuedTerminalPrompt,
  rewindTerminalMessage,
  sendTerminalKeys,
  steerTerminalPrompt,
  type QueuedPromptInfo,
  type TerminalQueueSnapshot,
  type TerminalRewindResult,
} from "@/lib/promptQueueApi";
import {
  answerBotSession,
  getTerminalSessionView,
  getTerminalTranscript,
  findLastConfirmedMessage,
  isLocalPlaceholderMessageId,
  isOffsetIdLessThan,
  isSyntheticLiveMessageId,
  matchesOptimisticUserPrompt,
  applyTranscriptTail,
  firstTranscriptId,
  lastTranscriptCursor,
  liveMessagesBase,
  MAX_TRANSCRIPT_MESSAGES,
  mergeTranscriptMessages,
  parseOffsetId,
  shouldPruneLiveMessage,
  withoutMissedCopies,
  shouldPruneOptimisticMessage,
  typedPromptShape,
  withoutEventLogCopies,
  type BackgroundWorkItem,
  type SessionViewActivity,
  type SwarmMemberInfo,
  type SwarmOverview,
  type TerminalTranscriptMessage,
  type TerminalTranscriptQuestion,
} from "@/lib/terminalTranscriptApi";
import {
  buildQuestionKeystrokes,
  deliverTerminalKeystrokes,
  keystrokeStepsToAgentKeys,
  type QuestionAnswerSelection,
} from "@/lib/questionKeystrokes";
import {
  isInstantControlSlashCommand,
  mergeSessionUsage,
  type SessionUsageSummary,
} from "@/lib/composerEngineControls";
import {
  recordLastTranscriptMessageAt,
  subscribeAgentTranscriptDelta,
  type AgentTranscriptDeltaEvent,
} from "@/lib/usePrecisionHubState";
import {
  deleteCachedTranscript,
  loadAllCachedTranscripts,
  loadCachedTranscript,
  peekCachedTranscript,
  saveCachedTranscript,
} from "@/lib/localFirstCache";
import { transcriptActivityAt } from "@/lib/threadLastMessageBackfill";
import {
  buildThreadLiveActivityMap,
  getActiveWorkingSwarmMembers,
  getEarliestBackgroundWorkExpiryDeadlineMs,
  getEarliestSwarmExpiryDeadlineMs,
  resolveEffectiveStructuredStatus,
  STALE_SWARM_MEMBER_MS,
  type StructuredStatusEntry,
} from "@/lib/threadLiveActivity";
import type { ChatAgentActivity } from "@/components/PrecisionChatPane.web";

export {
  getActiveWorkingSwarmMembers,
  getEarliestBackgroundWorkExpiryDeadlineMs,
  getEarliestSwarmExpiryDeadlineMs,
  resolveEffectiveStructuredStatus,
  STALE_SWARM_MEMBER_MS,
  type StructuredStatusEntry,
};

const OPTIMISTIC_TURNS_STORAGE_KEY = "odk:pending-optimistic-turns:v1";
const OPTIMISTIC_TURN_TTL_MS = 90_000;
// v2: v1 copies can have a hole in them
const TRANSCRIPT_CACHE_STORAGE_KEY = "odk:transcript-tail-cache:v2";
const TRANSCRIPT_CACHE_MAX_THREADS = 6;
const TRANSCRIPT_CACHE_TAIL_MESSAGES = 24;
const TRANSCRIPT_CACHE_MAX_CHARS = 180_000;

/**
 * First-paint transcript page size: ~8-14 KiB JSON, small enough to qualify for
 * the encrypted Noise tunnel's `is_small()` (<= 16 KiB) priority lane so opening
 * a chat never stalls behind a concurrent bulk transfer.
 */
export const FAST_INITIAL_TRANSCRIPT_LIMIT = 24;
/** Full history window backfilled silently in the background right after first paint. */
export const FULL_TRANSCRIPT_LIMIT = 200;
/** Suppress 6s background tail HTTP polling for threads that received a live delta within 30s. */
export const LIVE_DELTA_SUPPRESS_POLL_MS = 30_000;

export function resolveInitialTranscriptLimit(hasFullHistory: boolean): number {
  return hasFullHistory ? FULL_TRANSCRIPT_LIMIT : FAST_INITIAL_TRANSCRIPT_LIMIT;
}

function transcriptMessagesEqual(
  a: TerminalTranscriptMessage,
  b: TerminalTranscriptMessage,
): boolean {
  if (a === b) return true;
  if (
    a.id !== b.id ||
    a.role !== b.role ||
    a.text !== b.text ||
    a.at_ms !== b.at_ms ||
    a.tool_name !== b.tool_name
  ) {
    return false;
  }
  if (a.questions !== b.questions) {
    if (JSON.stringify(a.questions ?? null) !== JSON.stringify(b.questions ?? null)) {
      return false;
    }
  }
  if (a.plan !== b.plan) {
    if (JSON.stringify(a.plan ?? null) !== JSON.stringify(b.plan ?? null)) {
      return false;
    }
  }
  return true;
}

/**
 * Pure reducer for live `agent_transcript_delta` WS frames:
 * - When `reset` is `true`, replaces the existing transcript cleanly with `incoming`.
 * - Otherwise prunes matched optimistic user placeholders, updates existing
 *   messages in-place when an `id` already exists, and appends unseen messages
 *   in arrival order.
 */
export function mergeTranscriptDelta(
  existing: readonly TerminalTranscriptMessage[],
  incoming: readonly TerminalTranscriptMessage[],
  reset = false,
  maxMessages = MAX_TRANSCRIPT_MESSAGES,
): TerminalTranscriptMessage[] {
  return withoutEventLogCopies(
    mergeDeltaById(existing, incoming, reset, maxMessages),
  );
}

function mergeDeltaById(
  existing: readonly TerminalTranscriptMessage[],
  incoming: readonly TerminalTranscriptMessage[],
  reset: boolean,
  maxMessages: number,
): TerminalTranscriptMessage[] {
  if (reset) {
    const deduped: TerminalTranscriptMessage[] = [];
    const indexById = new Map<string, number>();
    for (const msg of incoming) {
      const idx = indexById.get(msg.id);
      if (idx !== undefined) {
        deduped[idx] = msg;
      } else {
        indexById.set(msg.id, deduped.length);
        deduped.push(msg);
      }
    }
    return deduped.length > maxMessages ? deduped.slice(-maxMessages) : deduped;
  }

  if (incoming.length === 0) {
    return existing as TerminalTranscriptMessage[];
  }

  const existingIds = new Set(existing.map((m) => m.id));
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

  let firstExistingOffset: [number, number] | null = null;
  let lastExistingOffset: [number, number] | null = null;
  for (const m of prunedExisting) {
    const parsed = parseOffsetId(m.id);
    if (!parsed) continue;
    if (!firstExistingOffset) firstExistingOffset = parsed;
    lastExistingOffset = parsed;
  }

  const result = prunedExisting.slice();
  const indexById = new Map<string, number>();
  for (let i = 0; i < result.length; i += 1) {
    indexById.set(result[i].id, i);
  }

  let changed = prunedExisting.length !== existing.length;
  let needsOffsetSort = false;
  for (const msg of incoming) {
    const idx = indexById.get(msg.id);
    if (idx !== undefined) {
      if (!transcriptMessagesEqual(result[idx], msg)) {
        result[idx] = msg;
        changed = true;
      }
      continue;
    }
    const parsed = parseOffsetId(msg.id);
    // Defense against historical replay deltas (e.g. a re-attached watcher
    // streaming from byte 0 with `reset: false`): never append messages older
    // than our entire active window onto the bottom of the chat.
    if (
      parsed &&
      firstExistingOffset &&
      isOffsetIdLessThan(parsed, firstExistingOffset)
    ) {
      continue;
    }
    if (
      parsed &&
      lastExistingOffset &&
      isOffsetIdLessThan(parsed, lastExistingOffset)
    ) {
      needsOffsetSort = true;
    }
    indexById.set(msg.id, result.length);
    result.push(msg);
    changed = true;
  }

  if (!changed) {
    return existing as TerminalTranscriptMessage[];
  }

  let ordered = result;
  if (needsOffsetSort) {
    const withOffsets: Array<{
      msg: TerminalTranscriptMessage;
      key: [number, number];
    }> = [];
    const nonOffsetTrailing: TerminalTranscriptMessage[] = [];
    for (const msg of result) {
      const parsed = parseOffsetId(msg.id);
      if (parsed) {
        withOffsets.push({ msg, key: parsed });
      } else {
        nonOffsetTrailing.push(msg);
      }
    }
    withOffsets.sort((a, b) =>
      a.key[0] !== b.key[0] ? a.key[0] - b.key[0] : a.key[1] - b.key[1],
    );
    ordered = [...withOffsets.map((item) => item.msg), ...nonOffsetTrailing];
  }

  return ordered.length > maxMessages ? ordered.slice(-maxMessages) : ordered;
}

/**
 * Returns true when the 6-second background `pollTails` HTTP fetch should be
 * skipped for a thread — either because the browser tab is hidden or because a
 * live `agent_transcript_delta` push arrived within `freshWindowMs` (30s).
 */
export function shouldSkipBackgroundTailPoll(params: {
  threadId: string;
  lastDeltaAtByThread: Readonly<Record<string, number>>;
  nowMs?: number;
  isDocumentHidden?: boolean;
  freshWindowMs?: number;
  terminalLive?: boolean;
  missingThreads?: ReadonlySet<string>;
}): boolean {
  if (params.isDocumentHidden) return true;
  if (params.terminalLive === false) return true;
  if (params.missingThreads?.has(params.threadId)) return true;
  const lastAt = params.lastDeltaAtByThread[params.threadId];
  if (typeof lastAt !== "number" || !Number.isFinite(lastAt)) return false;
  const nowMs = params.nowMs ?? Date.now();
  const windowMs = params.freshWindowMs ?? LIVE_DELTA_SUPPRESS_POLL_MS;
  return nowMs - lastAt < windowMs;
}

interface StoredTranscriptTailEntry {
  updatedAt: number;
  messages: TerminalTranscriptMessage[];
}

export function readCachedTranscriptTails(
  storage?: Pick<Storage, "getItem"> | null,
): Record<string, TerminalTranscriptMessage[]> {
  const store =
    storage ?? (typeof window !== "undefined" ? window.sessionStorage : null);
  if (!store) return {};
  try {
    const raw = store.getItem(TRANSCRIPT_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, StoredTranscriptTailEntry>;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, TerminalTranscriptMessage[]> = {};
    for (const [tid, entry] of Object.entries(parsed)) {
      if (entry && Array.isArray(entry.messages) && entry.messages.length > 0) {
        out[tid] = entry.messages.slice(-TRANSCRIPT_CACHE_TAIL_MESSAGES);
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function writeCachedTranscriptTail(
  threadId: string,
  messages: readonly TerminalTranscriptMessage[],
  storage?: Pick<Storage, "getItem" | "setItem"> | null,
): void {
  const store =
    storage ?? (typeof window !== "undefined" ? window.sessionStorage : null);
  if (!store || !threadId) return;
  const real = messages
    .filter((m) => !isLocalPlaceholderMessageId(m.id))
    .slice(-TRANSCRIPT_CACHE_TAIL_MESSAGES);
  if (real.length === 0) return;
  try {
    const raw = store.getItem(TRANSCRIPT_CACHE_STORAGE_KEY);
    const current: Record<string, StoredTranscriptTailEntry> = raw
      ? (JSON.parse(raw) as Record<string, StoredTranscriptTailEntry>)
      : {};
    current[threadId] = { updatedAt: Date.now(), messages: real };
    // Keep only the most recent N threads and stay comfortably under quota
    const entries = Object.entries(current)
      .sort((a, b) => (b[1]?.updatedAt ?? 0) - (a[1]?.updatedAt ?? 0))
      .slice(0, TRANSCRIPT_CACHE_MAX_THREADS);
    let trimmed = Object.fromEntries(entries);
    let serialized = JSON.stringify(trimmed);
    while (serialized.length > TRANSCRIPT_CACHE_MAX_CHARS && entries.length > 1) {
      entries.pop();
      trimmed = Object.fromEntries(entries);
      serialized = JSON.stringify(trimmed);
    }
    if (serialized.length <= TRANSCRIPT_CACHE_MAX_CHARS) {
      store.setItem(TRANSCRIPT_CACHE_STORAGE_KEY, serialized);
    }
  } catch {
    // Ignore storage quota / private-mode errors
  }
}

interface StoredOptimisticTurn {
  id: string;
  text: string;
  at_ms: number;
}

function readStoredOptimisticTurns(): Record<string, StoredOptimisticTurn> {
  if (typeof window === "undefined" || !window.sessionStorage) return {};
  try {
    const raw = window.sessionStorage.getItem(OPTIMISTIC_TURNS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, StoredOptimisticTurn>;
    const now = Date.now();
    const fresh: Record<string, StoredOptimisticTurn> = {};
    for (const [tid, item] of Object.entries(parsed)) {
      if (
        item &&
        typeof item.text === "string" &&
        typeof item.at_ms === "number" &&
        now - item.at_ms < OPTIMISTIC_TURN_TTL_MS
      ) {
        fresh[tid] = item;
      }
    }
    return fresh;
  } catch {
    return {};
  }
}

function persistOptimisticTurn(threadId: string, item: StoredOptimisticTurn | null): void {
  if (typeof window === "undefined" || !window.sessionStorage) return;
  try {
    const current = readStoredOptimisticTurns();
    if (item) {
      current[threadId] = item;
    } else {
      delete current[threadId];
    }
    window.sessionStorage.setItem(
      OPTIMISTIC_TURNS_STORAGE_KEY,
      JSON.stringify(current),
    );
  } catch {
    // Ignore storage quota / private-mode errors
  }
}

export interface TranscriptRefetchIntervalInput {
  active: boolean;
  inFlight: boolean;
  hasWaitingRun?: boolean;
}

/**
 * Determines the foreground TanStack Query refetch interval for the active
 * chat transcript. Uses an incremental `?after=` cursor and disables
 * background-tab polling (`refetchIntervalInBackground: false`) so staying on
 * a chat detail screen always receives new user questions and replies without
 * needing to switch away and back.
 */
export function resolveTranscriptRefetchInterval({
  active,
  inFlight,
  hasWaitingRun = false,
}: TranscriptRefetchIntervalInput): number | false {
  if (!active) return false;
  if (inFlight || hasWaitingRun) return 2_000;
  return 4_000;
}

export type SteerErrorKind = "control_conflict" | "busy" | "fatal";

function extractErrorStatus(err: unknown): number | null {
  if (err && typeof err === "object" && "status" in err) {
    const n = Number((err as { status?: unknown }).status);
    if (Number.isFinite(n) && n >= 100 && n < 600) return n;
  }
  const msg = err instanceof Error ? err.message : String(err ?? "");
  const match = msg.match(/^\s*(\d{3})\s*:/);
  if (match) {
    const n = Number(match[1]);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

/**
 * Classify a `steerTerminalPrompt` error so control-lease 409 conflicts are
 * retried after acquiring control (and NEVER misclassified as "busy" to enqueue
 * in an infinite loop).
 */
export function classifySteerError(err: unknown): SteerErrorKind {
  const status = extractErrorStatus(err);
  const msg = err instanceof Error ? err.message : String(err ?? "");
  if (/take control/i.test(msg)) {
    return "control_conflict";
  }
  if (status === 429) {
    return "busy";
  }
  if (status === 409) {
    return /\b(busy|running|queued)\b/i.test(msg) ? "busy" : "control_conflict";
  }
  if (/\b(busy|running|queued)\b/i.test(msg)) {
    return "busy";
  }
  return "fatal";
}

/**
 * The Hub's reason a recall (撤回) failed. The node already words its refusals for the
 * person (e.g. the message is no longer in the session); the Hub's few English ones are
 * put in the app's language.
 */
export function formatRecallErrorMessage(err: unknown, isZh: boolean): string {
  const status = extractErrorStatus(err);
  const raw = (err instanceof Error ? err.message : String(err ?? "")).trim();
  const body = raw.replace(/^\d{3}\s*:\s*/, "").trim();
  if (status === 404) {
    return isZh
      ? "这个对话的终端已经关闭，没有撤回"
      : "This conversation's terminal is closed. Nothing was recalled.";
  }
  if (status === 503) {
    return isZh
      ? "电脑离线或没有及时回应，没有撤回"
      : "The computer is offline or didn't answer. Nothing was recalled.";
  }
  if (/take control/i.test(body)) {
    return isZh
      ? "这台设备没有电脑的控制权，没有撤回"
      : "This device doesn't control the computer. Nothing was recalled.";
  }
  return body || (isZh ? "撤回失败" : "Couldn't recall the message");
}

/**
 * Format a failed send error into a concise, actionable message for the composer
 * error strip.
 */
export function formatSendErrorMessage(err: unknown, isZh: boolean): string {
  const status = extractErrorStatus(err);
  const raw = (err instanceof Error ? err.message : String(err ?? "")).trim();
  const body = raw.replace(/^\d{3}\s*:\s*/, "").trim();

  if (status === 404 || /terminal(?: or queue item)? not found/i.test(body)) {
    return isZh
      ? "当前终端已关闭或不可用，消息未发出（请刷新或新建对话）"
      : "This terminal is no longer running — message not sent. Refresh or start a new chat.";
  }
  if (status === 503 || /machine is offline|offline/i.test(body)) {
    return isZh
      ? "电脑当前离线，消息未发出，请等电脑重新上线后重试"
      : "Computer is offline — message not sent. Retry once it reconnects.";
  }
  if (status === 409 || /take control/i.test(body)) {
    return isZh
      ? "当前设备未持有控制权，消息未发出，请重试"
      : "This device doesn't hold control of the computer — please retry.";
  }
  if (status === 413 || /20,000 characters/i.test(body)) {
    return isZh
      ? "消息超过 20,000 字上限，请改用附件发送"
      : "Message exceeds 20,000 characters — attach it as a file instead.";
  }
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(body)) {
    return isZh
      ? "网络连接中断，消息未发出，请检查网络后重试"
      : "Network connection interrupted — message not sent. Please retry.";
  }
  return body || (isZh ? "发送失败，请重试" : "Failed to send message");
}

export interface ShouldAutoDrainInput {
  hasActiveThread: boolean;
  busy: boolean;
  queuedCount: number;
  paused: boolean;
  botSleepState?: BotSleepState | null;
  /** True when the head queue item was queued by Hub for wake-on-send (`TerminalPromptReady` owns flushing it). */
  headIsWakeQueued?: boolean;
  /** True when this thread is a Hub-owned structured `agent_session` (Hub drains structured queues authoritatively). */
  isStructuredSession?: boolean;
}

/**
 * Resolve the effective sleep state for a specific thread ID, accounting for both
 * a Bot's primary terminal (`bot.sleep_state`) and independently hibernated / waking
 * secondary sub-sessions (`bot.sessions[].sleep_state` / `hibernated_at`).
 */
export function resolveThreadSleepState(
  hubBots: readonly Pick<
    TerminalBot,
    "terminal_id" | "archived_at" | "sleep_state" | "sessions" | "runtime_mode" | "structured_session_id"
  >[],
  threadId: string | null | undefined,
): BotSleepState | null {
  if (!threadId) return null;
  for (const bot of hubBots) {
    if (bot.archived_at) continue;
    if (
      bot.runtime_mode === "structured" &&
      bot.structured_session_id === threadId
    ) {
      return bot.sleep_state ?? "active";
    }
    if (bot.terminal_id === threadId) {
      return bot.sleep_state ?? null;
    }
    const sub = bot.sessions?.find((s) => s.terminal_id === threadId);
    if (sub) {
      return sub.sleep_state ?? (sub.hibernated_at ? "hibernated" : "active");
    }
  }
  return null;
}

/**
 * Guard for client-side queue auto-drain: never pop and re-steer prompts while
 * the queue is paused, while a Bot/sub-session is hibernated / hibernating /
 * waking / wake_failed, or when the item was queued by Hub for wake-on-send
 * (the Hub flushes wake-queued prompts on `TerminalPromptReady`).
 */
export function shouldAutoDrainPromptQueue({
  hasActiveThread,
  busy,
  queuedCount,
  paused,
  botSleepState,
  headIsWakeQueued,
  isStructuredSession,
}: ShouldAutoDrainInput): boolean {
  if (!hasActiveThread || busy || queuedCount <= 0 || paused) return false;
  if (isStructuredSession) return false;
  if (headIsWakeQueued) return false;
  if (botSleepState && botSleepState !== "active") return false;
  return true;
}

/**
 * True iff a *confirmed* (non-optimistic) user message matching `body` already
 * landed in the agent's transcript within the recent window. Never counts local
 * `optimistic-*` placeholders as delivered — doing so would let auto-drain
 * delete a queued prompt on Hub and then skip sending it.
 */
export function hasConfirmedRecentUserPrompt(
  messages: readonly Pick<TerminalTranscriptMessage, "id" | "role" | "text" | "at_ms">[],
  body: string,
  nowMs: number,
  windowMs = 5 * 60_000,
): boolean {
  const normalizedBody = body.trim();
  if (!normalizedBody) return false;
  return messages.some(
    (m) =>
      !m.id.startsWith("optimistic-") &&
      m.role === "user" &&
      m.text.trim() === normalizedBody &&
      (!m.at_ms || nowMs - m.at_ms < windowMs),
  );
}

type AgentRunState = Pick<
  AgentRunInfo,
  "id" | "terminal_id" | "status" | "updated_at_ms"
>;

/**
 * Whether an agent run vouches for a sent message that hasn't shown up in the
 * transcript. A message sent into a turn in progress waits for that turn, so a
 * working run is enough. Sent to an idle agent, the run has to have moved since:
 * one that already said "working" is stale, and trusting it hides a lost message
 * (OFF-220).
 */
export function runVouchesForSentMessage(input: {
  terminalId: string;
  busyAtSend: boolean;
  runsAtSend: readonly AgentRunState[] | undefined;
  runsNow: readonly AgentRunState[] | undefined;
}): boolean {
  const { terminalId, busyAtSend, runsAtSend, runsNow } = input;
  return (runsNow ?? []).some((run) => {
    if (run.terminal_id !== terminalId) return false;
    if (run.status !== "working" && run.status !== "starting") return false;
    if (busyAtSend) return true;
    const before = runsAtSend?.find((r) => r.id === run.id);
    return (
      !before ||
      before.status !== run.status ||
      before.updated_at_ms !== run.updated_at_ms
    );
  });
}

/**
 * True when `threadId` identifies a structured ACP `agent_session` (either
 * present in `hubSnapshot.agent_sessions` or bound as an active Bot's
 * `structured_session_id`). Structured sessions have no PTY keyboard lock, so
 * sending a prompt skips the extra `requestControl` round-trip.
 */
export function isStructuredSessionThread(params: {
  threadId: string | null | undefined;
  agentSessions?: readonly Pick<AgentSessionInfo, "id">[] | null;
  hubBots?: readonly Pick<
    TerminalBot,
    "archived_at" | "runtime_mode" | "structured_session_id"
  >[] | null;
}): boolean {
  const tid = params.threadId?.trim();
  if (!tid) return false;
  if (params.agentSessions?.some((s) => s.id === tid)) return true;
  if (
    params.hubBots?.some(
      (b) =>
        !b.archived_at &&
        b.structured_session_id?.trim() === tid &&
        (b.runtime_mode === "structured" || b.runtime_mode == null),
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Pure helper to append an optimistic user message at 0ms without duplicating
 * an identical trailing user bubble.
 */
export function appendOptimisticUserMessage(
  existing: readonly TerminalTranscriptMessage[],
  optMsg: TerminalTranscriptMessage,
): { messages: TerminalTranscriptMessage[]; appended: boolean } {
  const tail = existing[existing.length - 1];
  if (
    tail?.role === "user" &&
    typedPromptShape(tail.text) === typedPromptShape(optMsg.text)
  ) {
    return { messages: existing as TerminalTranscriptMessage[], appended: false };
  }
  return { messages: [...existing, optMsg], appended: true };
}

/**
 * Pure helper to roll back a specific optimistic user bubble by exact `id`
 * when a send falls back to queue (`busy`) or fails with an error.
 */
export function removeOptimisticUserMessage(
  existing: readonly TerminalTranscriptMessage[],
  optId: string,
): TerminalTranscriptMessage[] {
  if (!optId) return existing as TerminalTranscriptMessage[];
  const idx = existing.findIndex((m) => m.id === optId);
  if (idx < 0) return existing as TerminalTranscriptMessage[];
  return [...existing.slice(0, idx), ...existing.slice(idx + 1)];
}

export interface PendingStructuredQuestionOption {
  id: string;
  label: string;
  detail?: string;
}

export interface PendingStructuredQuestion {
  requestId: string;
  prompt: string;
  options: PendingStructuredQuestionOption[];
  receivedAtMs: number;
}

/**
 * Extracts a numeric structured event sequence from canonical or live structured
 * transcript message IDs (`seq-<N>`, `live-seq-<N>`, `live-agent-turn-<N>`,
 * `live-tool-seq-<N>`).
 */
function parseStructuredMessageSeq(id: string): number | null {
  const match = /^(?:seq|live-seq|live-agent-turn|live-tool-seq)-(\d+)$/.exec(id);
  if (!match) return null;
  const seq = Number(match[1]);
  return Number.isFinite(seq) ? seq : null;
}

/**
 * Pure reducer for `agent_session_rewound` WS frames:
 * drops every message whose structured seq (`seq-<N>`, `live-seq-<N>`,
 * `live-agent-turn-<N>`, `live-tool-seq-<N>`) is `>= cutBeforeSeq`, plus any
 * `live-*` / `optimistic-*` placeholders after the cut point or trailing at the tail.
 */
export function applyAgentSessionRewound(
  messages: readonly TerminalTranscriptMessage[],
  cutBeforeSeq: number,
): TerminalTranscriptMessage[] {
  if (!Number.isFinite(cutBeforeSeq) || messages.length === 0) {
    return messages as TerminalTranscriptMessage[];
  }
  const kept: TerminalTranscriptMessage[] = [];
  let cutReached = false;
  for (const msg of messages) {
    const seq = parseStructuredMessageSeq(msg.id);
    if (seq !== null) {
      if (seq >= cutBeforeSeq) {
        cutReached = true;
        continue;
      }
      kept.push(msg);
      continue;
    }
    if (cutReached && isLocalPlaceholderMessageId(msg.id)) {
      continue;
    }
    kept.push(msg);
  }
  while (
    kept.length > 0 &&
    parseStructuredMessageSeq(kept[kept.length - 1].id) === null &&
    isLocalPlaceholderMessageId(kept[kept.length - 1].id)
  ) {
    kept.pop();
  }
  if (kept.length === messages.length) {
    return messages as TerminalTranscriptMessage[];
  }
  return kept;
}

/**
 * Removes orphaned `live-tool-*` placeholders whenever a structured session
 * transitions to a terminal state (`idle`, `error`, `disconnected`).
 */
export function sweepOrphanedLiveTools(
  messages: readonly TerminalTranscriptMessage[],
): TerminalTranscriptMessage[] {
  if (!messages.some((m) => m.id.startsWith("live-tool-"))) {
    return messages as TerminalTranscriptMessage[];
  }
  return messages.filter((m) => !m.id.startsWith("live-tool-"));
}

export function mapSessionViewActivityToStructuredStatus(
  activity: SessionViewActivity,
): AgentSessionStatus {
  switch (activity) {
    case "thinking":
    case "tooling":
      return "working";
    case "waiting_user":
      return "asked";
    case "idle":
    default:
      return "idle";
  }
}

/**
 * Reconciles `structuredStatusByThread` against a `GET /session-view` response
 * guarded by `requestStartedAtMs` (captured BEFORE firing the HTTP request):
 * - Never clobbers a live WS update with `updatedAtMs >= requestStartedAtMs`.
 * - Never overwrites a terminal `disconnected`/`error` status with `idle`.
 * - Reconciles all `sessionView.activity` values (`idle`, `thinking`, `tooling`, `waiting_user`).
 */
export function reconcileStructuredStatusFromSessionView(params: {
  current?: StructuredStatusEntry | null;
  snapshotStatus?: AgentSessionStatus | null;
  activity: SessionViewActivity;
  requestStartedAtMs: number;
}): StructuredStatusEntry | null {
  const { current, snapshotStatus, activity, requestStartedAtMs } = params;
  if (current && current.updatedAtMs >= requestStartedAtMs) {
    return current;
  }
  const mapped = mapSessionViewActivityToStructuredStatus(activity);
  if (
    mapped === "idle" &&
    (current?.status === "disconnected" ||
      current?.status === "error" ||
      snapshotStatus === "disconnected" ||
      snapshotStatus === "error")
  ) {
    return current ?? null;
  }
  if (
    current &&
    current.status === mapped &&
    current.updatedAtMs === requestStartedAtMs
  ) {
    return current;
  }
  return { status: mapped, updatedAtMs: requestStartedAtMs };
}

function normalizeStructuredQuestionOptions(
  raw: unknown,
): PendingStructuredQuestionOption[] {
  if (!Array.isArray(raw)) return [];
  const out: PendingStructuredQuestionOption[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === "string" ? obj.id.trim() : "";
    const label = typeof obj.label === "string" ? obj.label.trim() : "";
    if (!id || !label) continue;
    const detail =
      typeof obj.detail === "string" && obj.detail.trim()
        ? obj.detail.trim()
        : typeof obj.description === "string" && obj.description.trim()
          ? obj.description.trim()
          : undefined;
    out.push(detail ? { id, label, detail } : { id, label });
  }
  return out;
}

/**
 * Pure reducer for `pendingStructuredQuestionsByThread[tid]` driven by
 * `AgentEvent` frames (`question`, `question_resolved`, `turn_ended`, `error`).
 */
export function reducePendingStructuredQuestions(
  existing: readonly PendingStructuredQuestion[],
  event: Record<string, unknown>,
  nowMs = Date.now(),
): PendingStructuredQuestion[] {
  const evType = typeof event.type === "string" ? event.type : "";
  if (evType === "question") {
    const requestId =
      typeof event.request_id === "string" ? event.request_id.trim() : "";
    if (!requestId) return existing as PendingStructuredQuestion[];
    const prompt =
      typeof event.prompt === "string" ? event.prompt.trim() : "";
    const options = normalizeStructuredQuestionOptions(event.options);
    const nextItem: PendingStructuredQuestion = {
      requestId,
      prompt,
      options,
      receivedAtMs: nowMs,
    };
    const idx = existing.findIndex((q) => q.requestId === requestId);
    if (idx >= 0) {
      const prev = existing[idx];
      if (
        prev.prompt === nextItem.prompt &&
        JSON.stringify(prev.options) === JSON.stringify(nextItem.options)
      ) {
        return existing as PendingStructuredQuestion[];
      }
      const next = existing.slice();
      next[idx] = { ...nextItem, receivedAtMs: prev.receivedAtMs };
      return next;
    }
    return [...existing, nextItem];
  }
  if (evType === "question_resolved") {
    const requestId =
      typeof event.request_id === "string" ? event.request_id.trim() : "";
    if (!requestId) return existing as PendingStructuredQuestion[];
    const filtered = existing.filter((q) => q.requestId !== requestId);
    return filtered.length === existing.length
      ? (existing as PendingStructuredQuestion[])
      : filtered;
  }
  if (evType === "turn_ended" || evType === "error") {
    return existing.length === 0 ? (existing as PendingStructuredQuestion[]) : [];
  }
  return existing as PendingStructuredQuestion[];
}

/**
 * Clears pending structured questions when a session transitions to terminal
 * `disconnected` or `error` states.
 */
export function reducePendingStructuredQuestionsForStatus(
  existing: readonly PendingStructuredQuestion[],
  status: AgentSessionStatus,
): PendingStructuredQuestion[] {
  if (status === "disconnected" || status === "error") {
    return existing.length === 0 ? (existing as PendingStructuredQuestion[]) : [];
  }
  return existing as PendingStructuredQuestion[];
}

export function computeBotEventsTailFromSeq(
  lastEventSeq: number | null | undefined,
  windowSize = 200,
): number {
  if (
    typeof lastEventSeq !== "number" ||
    !Number.isFinite(lastEventSeq) ||
    lastEventSeq <= windowSize
  ) {
    return 0;
  }
  return Math.max(0, Math.floor(lastEventSeq) - windowSize);
}

/**
 * Fetches the tail window (last `windowSize` events) of a structured session's
 * event log, doing a single catch-up tail fetch when `page.last_seq` reveals
 * that the session has grown past the initial window.
 */
export async function fetchTailBotSessionEvents<
  TEvent extends { seq: number; event: Record<string, unknown> },
>(
  fetchPage: (
    fromSeq: number,
    limit: number,
  ) => Promise<{ events: TEvent[]; last_seq: number }>,
  knownLastSeq?: number | null,
  windowSize = 200,
): Promise<TEvent[]> {
  const initialFromSeq = computeBotEventsTailFromSeq(knownLastSeq, windowSize);
  let page = await fetchPage(initialFromSeq, windowSize);
  const returnedLastSeq = page?.events?.length
    ? page.events[page.events.length - 1].seq
    : 0;
  if (
    page &&
    typeof page.last_seq === "number" &&
    Number.isFinite(page.last_seq) &&
    page.last_seq > returnedLastSeq
  ) {
    const tailFromSeq = computeBotEventsTailFromSeq(page.last_seq, windowSize);
    if (tailFromSeq > initialFromSeq) {
      page = await fetchPage(tailFromSeq, windowSize);
    }
  }
  return page?.events ?? [];
}

/**
 * Parse a live `AgentEvent::BackgroundWork` payload into normalized `BackgroundWorkItem[]`.
 * Returns `null` when `event.type !== "background_work"`.
 */
export function extractBackgroundWorkFromEvent(
  event: Record<string, unknown>,
): BackgroundWorkItem[] | null {
  if (event.type !== "background_work") return null;
  const rawItems = Array.isArray(event.items) ? event.items : [];
  const items: BackgroundWorkItem[] = [];
  for (const raw of rawItems) {
    if (!raw || typeof raw !== "object") continue;
    const obj = raw as Record<string, unknown>;
    const id = typeof obj.id === "string" ? obj.id.trim() : "";
    const kind = typeof obj.kind === "string" ? obj.kind.trim() : "";
    const label = typeof obj.label === "string" ? obj.label.trim() : "";
    const status = typeof obj.status === "string" ? obj.status.trim() : "";
    if (!id || !kind || !label || !status) continue;
    const started_at_ms =
      typeof obj.started_at_ms === "number" &&
      Number.isFinite(obj.started_at_ms) &&
      obj.started_at_ms > 0
        ? obj.started_at_ms
        : null;
    const detail =
      typeof obj.detail === "string" && obj.detail.trim()
        ? obj.detail.trim()
        : null;
    items.push({
      id,
      kind,
      label,
      status,
      ...(started_at_ms !== null ? { started_at_ms } : {}),
      ...(detail !== null ? { detail } : {}),
    });
  }
  return items;
}

/**
 * Reconstructs the latest `background_work` snapshot by scanning ordered
 * `agent_session_events` returned by Hub.
 */
export function extractLatestBackgroundWorkFromEvents(
  events: readonly { seq: number; event: Record<string, unknown> }[],
): BackgroundWorkItem[] | null {
  let latest: BackgroundWorkItem[] | null = null;
  for (const entry of events) {
    if (!entry?.event || typeof entry.event !== "object") continue;
    const parsed = extractBackgroundWorkFromEvent(entry.event);
    if (parsed !== null) {
      latest = parsed;
    }
  }
  return latest;
}

export type ReconcileBackgroundWorkAction =
  | { action: "skip" }
  | { action: "clear" }
  | { action: "set"; items: BackgroundWorkItem[] };

/**
 * Fenced reconciliation of `sessionView.background_work` against live WS updates:
 * - Never clobbers a newer live WS `background_work` snapshot (`currentUpdatedAtMs > requestStartedAtMs`).
 * - Applies non-empty `sessionView.background_work` snapshots.
 * - Clears stale entries when `isStructured && found` and `sessionView.background_work`
 *   is empty or omitted (Hub uses `skip_serializing_if = "Vec::is_empty"`).
 */
export function reconcileBackgroundWorkFromSessionView(params: {
  currentUpdatedAtMs?: number | null;
  requestStartedAtMs: number;
  isStructured: boolean;
  found: boolean;
  items?: readonly BackgroundWorkItem[] | null;
}): ReconcileBackgroundWorkAction {
  const {
    currentUpdatedAtMs,
    requestStartedAtMs,
    isStructured,
    found,
    items,
  } = params;
  if (
    typeof currentUpdatedAtMs === "number" &&
    Number.isFinite(currentUpdatedAtMs) &&
    currentUpdatedAtMs > requestStartedAtMs
  ) {
    return { action: "skip" };
  }
  if (Array.isArray(items) && items.length > 0) {
    return { action: "set", items: [...items] };
  }
  if (isStructured && found) {
    return { action: "clear" };
  }
  return { action: "skip" };
}

/**
 * Reconstructs unresolved pending structured questions by replaying ordered
 * `agent_session_events` returned by Hub.
 */
export function extractPendingStructuredQuestionsFromEvents(
  events: readonly { seq: number; event: Record<string, unknown> }[],
  nowMs = Date.now(),
): PendingStructuredQuestion[] {
  let pending: PendingStructuredQuestion[] = [];
  for (const entry of events) {
    if (!entry?.event || typeof entry.event !== "object") continue;
    pending = reducePendingStructuredQuestions(pending, entry.event, nowMs);
  }
  return pending;
}

/**
 * Seeds unresolved structured questions from a fetched transcript when the
 * backend projects structured `AgentEvent::Question` items into trailing tool
 * messages with `request_id`.
 */
export function extractPendingStructuredQuestionsFromTranscript(
  messages: readonly TerminalTranscriptMessage[],
  nowMs = Date.now(),
): PendingStructuredQuestion[] {
  if (messages.length === 0) return [];
  const last = messages[messages.length - 1];
  if (last.role === "agent" || last.role === "user") return [];
  const pending: PendingStructuredQuestion[] = [];
  const seen = new Set<string>();
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg.role === "user" || msg.role === "agent") break;
    if (msg.role !== "tool" || !msg.questions?.length) continue;
    for (let qIdx = 0; qIdx < msg.questions.length; qIdx += 1) {
      const q = msg.questions[qIdx];
      const requestId =
        typeof q.request_id === "string" && q.request_id.trim()
          ? q.request_id.trim()
          : "";
      if (!requestId || seen.has(requestId)) continue;
      seen.add(requestId);
      const options: PendingStructuredQuestionOption[] = (q.options ?? [])
        .map((opt, oIdx) => {
          const id =
            typeof opt.id === "string" && opt.id.trim()
              ? opt.id.trim()
              : `opt-${oIdx}`;
          const label = typeof opt.label === "string" ? opt.label.trim() : "";
          if (!label) return null;
          const detail =
            typeof opt.description === "string" && opt.description.trim()
              ? opt.description.trim()
              : undefined;
          return detail ? { id, label, detail } : { id, label };
        })
        .filter((o): o is PendingStructuredQuestionOption => o !== null);
      pending.unshift({
        requestId,
        prompt: q.question?.trim() || msg.text?.trim() || "",
        options,
        receivedAtMs: typeof msg.at_ms === "number" ? msg.at_ms : nowMs,
      });
    }
  }
  return pending;
}

export interface WsReconnectResetState {
  structuredStatusByThread: Record<string, StructuredStatusEntry>;
  lastBotEventSeqByThread: Record<string, number>;
  reconcilingThreadIds: string[];
  shouldResyncHub: boolean;
}

/**
 * Pure state-transition plan executed when `/ws/events` connects/reconnects
 * (`wsOpenGen` increments):
 * - Always clears `structuredStatusByThread` and `lastBotEventSeqByThread`.
 * - On an actual reconnect (`prevWsOpenGen > 0`), marks visible threads as
 *   reconciling and flags an immediate Hub resync.
 */
export function computeWsReconnectReset(params: {
  prevWsOpenGen: number;
  nextWsOpenGen: number;
  visibleThreadIds: readonly string[];
}): WsReconnectResetState | null {
  if (params.nextWsOpenGen === params.prevWsOpenGen) return null;
  const wasReconnect = params.prevWsOpenGen > 0;
  return {
    structuredStatusByThread: {},
    lastBotEventSeqByThread: {},
    reconcilingThreadIds: wasReconnect
      ? params.visibleThreadIds.filter(Boolean)
      : [],
    shouldResyncHub: wasReconnect,
  };
}

/** What to show of each thread, see `withoutMissedCopies`. */
function withoutMissedCopiesByThread(
  stored: Record<string, TerminalTranscriptMessage[]>,
): Record<string, TerminalTranscriptMessage[]> {
  let shown = stored;
  for (const [threadId, messages] of Object.entries(stored)) {
    const next = withoutMissedCopies(messages);
    if (next === messages) continue;
    if (shown === stored) shown = { ...stored };
    shown[threadId] = next as TerminalTranscriptMessage[];
  }
  return shown;
}

export interface ApplyStructuredSessionEventInput {
  existing: readonly TerminalTranscriptMessage[];
  seq: number;
  event: Record<string, unknown>;
  /** Set when the Hub sent the event again after a lost connection (`BotSyncEvent`). */
  missedSinceMs?: number;
  nowMs?: number;
  maxMessages?: number;
}

export interface ApplyStructuredSessionEventResult {
  messages: TerminalTranscriptMessage[];
  changed: boolean;
  /** True when the turn ended, errored, or asked a question so canonical transcript should be polled immediately. */
  shouldPollCanonical: boolean;
  /** Implied session activity transition for instant Thinking indicator updates. */
  impliedStatus?: AgentSessionStatus;
  /** Optional error text when `event.type === "error"`. */
  errorMessage?: string;
  /** True when a matching `optimistic-*` user bubble was confirmed/pruned by `user_message`. */
  confirmedOptimistic?: boolean;
  /** Non-empty when the event reports a fresh reconstructed/reset session context. */
  contextResetNotice?: string;
}

/**
 * Pure, unit-testable reducer for live `agent_session_event` WebSocket frames
 * on structured `agent_sessions`:
 * - `user_message` -> confirms/replaces matching optimistic user bubble with `live-seq-<seq>`
 * - `agent_message_chunk` -> streams directly into trailing `live-agent-turn-<seq>` assistant bubble
 * - `tool_call` / `tool_call_update` -> appends/updates `live-tool-<tool_call_id>` step immediately
 * - `thought_chunk` -> marks session working without adding a chat bubble
 * - `turn_ended` / `error` / `question` -> flags immediate canonical poll so on-disk messages replace `live-*` placeholders cleanly
 */
export function applyStructuredSessionEvent({
  existing,
  seq,
  event,
  missedSinceMs,
  nowMs = Date.now(),
  maxMessages = MAX_TRANSCRIPT_MESSAGES,
}: ApplyStructuredSessionEventInput): ApplyStructuredSessionEventResult {
  const evType = typeof event.type === "string" ? event.type : "";
  const base = existing as TerminalTranscriptMessage[];
  const missed =
    missedSinceMs === undefined ? {} : { missed_since_ms: missedSinceMs };

  if (evType === "user_message") {
    const text = typeof event.text === "string" ? event.text.trim() : "";
    if (!text) {
      return { messages: base, changed: false, shouldPollCanonical: false };
    }
    const id = `live-seq-${seq}`;
    if (existing.some((m) => m.id === id)) {
      return {
        messages: base,
        changed: false,
        shouldPollCanonical: false,
        impliedStatus: "working",
      };
    }
    const last = existing[existing.length - 1];
    if (
      last &&
      last.role === "user" &&
      !isLocalPlaceholderMessageId(last.id) &&
      matchesOptimisticUserPrompt(last.text, text) &&
      (typeof last.at_ms !== "number" || nowMs - last.at_ms < 15_000)
    ) {
      return {
        messages: base,
        changed: false,
        shouldPollCanonical: false,
        impliedStatus: "working",
      };
    }
    const liveUserMsg: TerminalTranscriptMessage = {
      id,
      role: "user",
      text,
      at_ms: nowMs,
      ...missed,
    };
    const hadOptimistic = existing.some((m) => m.id.startsWith("optimistic-"));
    const pruned = existing.filter(
      (m) => !shouldPruneOptimisticMessage(m, [liveUserMsg]),
    );
    const confirmedOptimistic =
      hadOptimistic && !pruned.some((m) => m.id.startsWith("optimistic-"));
    const next = [...pruned, liveUserMsg];
    return {
      messages: next.length > maxMessages ? next.slice(-maxMessages) : next,
      changed: true,
      shouldPollCanonical: false,
      impliedStatus: "working",
      confirmedOptimistic,
    };
  }

  if (evType === "agent_message_chunk") {
    const chunk = typeof event.text === "string" ? event.text : "";
    if (!chunk) {
      return { messages: base, changed: false, shouldPollCanonical: false };
    }
    const last = existing[existing.length - 1];
    if (
      last &&
      last.role === "agent" &&
      last.id.startsWith("live-agent-turn-")
    ) {
      const updated: TerminalTranscriptMessage = {
        ...last,
        text: last.text + chunk,
        at_ms: last.at_ms ?? nowMs,
      };
      return {
        messages: [...existing.slice(0, -1), updated],
        changed: true,
        shouldPollCanonical: false,
        impliedStatus: "working",
      };
    }
    const nextMsg: TerminalTranscriptMessage = {
      id: `live-agent-turn-${seq}`,
      role: "agent",
      text: chunk,
      at_ms: nowMs,
      ...missed,
    };
    const next = [...existing, nextMsg];
    return {
      messages: next.length > maxMessages ? next.slice(-maxMessages) : next,
      changed: true,
      shouldPollCanonical: false,
      impliedStatus: "working",
    };
  }

  if (evType === "tool_call") {
    const toolCallId =
      typeof event.tool_call_id === "string" && event.tool_call_id.trim()
        ? event.tool_call_id.trim()
        : `seq-${seq}`;
    const id = `live-tool-${toolCallId}`;
    const kind =
      typeof event.kind === "string" && event.kind.trim()
        ? event.kind.trim()
        : "";
    const title =
      typeof event.title === "string" && event.title.trim()
        ? event.title.trim()
        : kind || "Tool call";
    const toolName = kind || title;

    const existingIdx = existing.findIndex((m) => m.id === id);
    if (existingIdx >= 0) {
      const cur = existing[existingIdx];
      const nextMsg: TerminalTranscriptMessage = {
        ...cur,
        tool_name: toolName,
        text: title,
      };
      if (cur.tool_name === nextMsg.tool_name && cur.text === nextMsg.text) {
        return {
          messages: base,
          changed: false,
          shouldPollCanonical: false,
          impliedStatus: "working",
        };
      }
      const next = existing.slice();
      next[existingIdx] = nextMsg;
      return {
        messages: next,
        changed: true,
        shouldPollCanonical: false,
        impliedStatus: "working",
      };
    }

    const nextMsg: TerminalTranscriptMessage = {
      id,
      role: "tool",
      tool_name: toolName,
      text: title,
      at_ms: nowMs,
      ...missed,
    };
    const next = [...existing, nextMsg];
    return {
      messages: next.length > maxMessages ? next.slice(-maxMessages) : next,
      changed: true,
      shouldPollCanonical: false,
      impliedStatus: "working",
    };
  }

  if (evType === "tool_call_update") {
    const toolCallId =
      typeof event.tool_call_id === "string" && event.tool_call_id.trim()
        ? event.tool_call_id.trim()
        : `seq-${seq}`;
    const id = `live-tool-${toolCallId}`;
    const content =
      typeof event.content === "string" ? event.content.trim() : "";
    const titleOverride =
      typeof event.title === "string" ? event.title.trim() : "";

    const existingIdx = existing.findIndex((m) => m.id === id);
    if (existingIdx >= 0) {
      const cur = existing[existingIdx];
      const nextText =
        titleOverride ||
        (cur.text && cur.text !== toolCallId ? cur.text : content || cur.text);
      if (nextText === cur.text) {
        return {
          messages: base,
          changed: false,
          shouldPollCanonical: false,
          impliedStatus: "working",
        };
      }
      const next = existing.slice();
      next[existingIdx] = { ...cur, text: nextText };
      return {
        messages: next,
        changed: true,
        shouldPollCanonical: false,
        impliedStatus: "working",
      };
    }

    const nextMsg: TerminalTranscriptMessage = {
      id,
      role: "tool",
      tool_name:
        typeof event.kind === "string" && event.kind.trim()
          ? event.kind.trim()
          : "tool",
      text: titleOverride || content || toolCallId,
      at_ms: nowMs,
      ...missed,
    };
    const next = [...existing, nextMsg];
    return {
      messages: next.length > maxMessages ? next.slice(-maxMessages) : next,
      changed: true,
      shouldPollCanonical: false,
      impliedStatus: "working",
    };
  }

  if (evType === "thought_chunk") {
    return {
      messages: base,
      changed: false,
      shouldPollCanonical: false,
      impliedStatus: "working",
    };
  }

  if (evType === "question") {
    return {
      messages: base,
      changed: false,
      shouldPollCanonical: true,
      impliedStatus: "asked",
    };
  }

  if (evType === "question_resolved") {
    return {
      messages: base,
      changed: false,
      shouldPollCanonical: false,
    };
  }

  if (evType === "turn_ended") {
    const swept = sweepOrphanedLiveTools(existing);
    return {
      messages: swept,
      changed: swept !== existing,
      shouldPollCanonical: true,
      impliedStatus: "idle",
    };
  }

  if (evType === "error") {
    const errorMessage =
      typeof event.message === "string" ? event.message.trim() : "";
    const swept = sweepOrphanedLiveTools(existing);
    return {
      messages: swept,
      changed: swept !== existing,
      shouldPollCanonical: true,
      impliedStatus: "error",
      ...(errorMessage ? { errorMessage } : null),
    };
  }

  if (
    evType === "context_reset" ||
    evType === "session_reconstructed" ||
    event.reconstructed === true
  ) {
    const reason =
      typeof event.message === "string" && event.message.trim()
        ? event.message.trim()
        : typeof event.reason === "string" && event.reason.trim()
          ? event.reason.trim()
          : "reconstructed";
    return {
      messages: base,
      changed: false,
      shouldPollCanonical: true,
      contextResetNotice: reason,
    };
  }

  return { messages: base, changed: false, shouldPollCanonical: false };
}

export interface ComputeThreadAgentActivityInput {
  thread: LocalAgentTaskRecord | null;
  transcriptsByThread: Readonly<Record<string, readonly TerminalTranscriptMessage[]>>;
  backgroundTailByThread: Readonly<Record<string, readonly TerminalTranscriptMessage[]>>;
  pendingTurnSinceByThread: Readonly<Record<string, number>>;
  sendingByThread: Readonly<Record<string, boolean>>;
  sendErrorByThread: Readonly<Record<string, string | null>>;
  unconfirmedTextByThread: Readonly<Record<string, string>>;
  stoppingByThread: Readonly<Record<string, boolean>>;
  interruptedAtByThread: Readonly<Record<string, number>>;
  answeredQuestions: Readonly<Record<string, string>>;
  hubSnapshot: BrowserStateSnapshot | null;
  botSleepState?: BotSleepState | null;
  /** Live status pushed via `agent_session_updated` / `agent_session_event` for structured sessions. */
  structuredStatusByThread?: Readonly<Record<string, StructuredStatusEntry>>;
  /** Timestamp (epoch ms) when `hubSnapshot.agent_sessions` was last fetched. */
  hubSnapshotFetchedAtMs?: number | null;
  /** Active Swarm members per thread (non-stale working helpers keep thread busy). */
  swarmMembersByThread?: Readonly<Record<string, readonly SwarmMemberInfo[]>>;
  /** Timestamp (epoch ms) when each thread's Swarm member list was last refreshed. */
  swarmUpdatedAtByThread?: Readonly<Record<string, number>>;
  /** Unresolved structured `AgentEvent::Question` items per thread. */
  pendingStructuredQuestionsByThread?: Readonly<
    Record<string, readonly PendingStructuredQuestion[]>
  >;
  isZh: boolean;
  nowMs?: number;
}

/**
 * Pure, testable activity resolver shared by ChatPane and Composer.
 * Preserves `sendError` and `canRetrySend` across idle/agent/tool/user return
 * paths so send failures are never silently swallowed.
 */
export function computeThreadAgentActivity({
  thread,
  transcriptsByThread,
  backgroundTailByThread,
  pendingTurnSinceByThread,
  sendingByThread,
  sendErrorByThread,
  unconfirmedTextByThread,
  stoppingByThread,
  interruptedAtByThread,
  answeredQuestions,
  hubSnapshot,
  botSleepState = null,
  structuredStatusByThread = {},
  hubSnapshotFetchedAtMs = null,
  swarmMembersByThread = {},
  swarmUpdatedAtByThread = {},
  pendingStructuredQuestionsByThread = {},
  isZh,
  nowMs = Date.now(),
}: ComputeThreadAgentActivityInput): ChatAgentActivity {
  if (!thread) return { busy: false, phase: "idle", startedAtMs: null };
  const msgs = transcriptsByThread[thread.id] ?? [];
  const lastMsg = msgs[msgs.length - 1];
  const lastConfirmedMsg = findLastConfirmedMessage(msgs);
  const pendingSince = pendingTurnSinceByThread[thread.id] ?? null;
  const isSending = Boolean(sendingByThread[thread.id]);
  const sendError = sendErrorByThread[thread.id] ?? null;
  const canRetrySend = Boolean(unconfirmedTextByThread[thread.id]);
  const isStopping = Boolean(stoppingByThread[thread.id]);
  const interruptedAt = interruptedAtByThread[thread.id] ?? null;
  const liveStructuredEntry = structuredStatusByThread[thread.id];
  const snapshotStructuredSession = hubSnapshot?.agent_sessions?.find(
    (s) => s.id === thread.id,
  );
  const liveStructuredStatus = resolveEffectiveStructuredStatus({
    liveEntry: liveStructuredEntry,
    snapshotStatus: snapshotStructuredSession?.status ?? null,
    hubSnapshotFetchedAtMs,
  });
  const workingSwarm = getActiveWorkingSwarmMembers(
    swarmMembersByThread[thread.id],
    nowMs,
    { fallbackUpdatedAtMs: swarmUpdatedAtByThread[thread.id] },
  );

  if (isSending) {
    // When our 0ms optimistic user bubble has already been appended to the
    // thread alongside `pendingSince`, show the live "Thinking…" state
    // immediately beneath the user bubble instead of blocking in "Sending…".
    const optimisticBubbleLanded =
      pendingSince !== null &&
      lastMsg !== undefined &&
      lastMsg.role !== "agent" &&
      (typeof lastMsg.at_ms !== "number" ||
        lastMsg.at_ms >= pendingSince - 2000);
    if (optimisticBubbleLanded) {
      return {
        busy: true,
        phase: lastMsg.role === "tool" ? "tooling" : "thinking",
        startedAtMs: pendingSince,
        sendError: null,
      };
    }
    return {
      busy: true,
      phase: "thinking",
      startedAtMs: null,
      sending: true,
      sendError: null,
    };
  }

  if (isStopping) {
    return {
      busy: true,
      phase: lastMsg?.role === "tool" ? "tooling" : "thinking",
      startedAtMs: pendingSince ?? lastMsg?.at_ms ?? null,
      stopping: true,
      sendError,
      canRetrySend,
    };
  }

  if (botSleepState === "waking") {
    return {
      busy: true,
      phase: "thinking",
      waking: true,
      startedAtMs: null,
      detail: isZh ? "正在唤醒智能体…" : "Waking agent…",
      sendError,
      canRetrySend,
    };
  }

  const lastMsgAt = typeof lastMsg?.at_ms === "number" ? lastMsg.at_ms : 0;
  const recentlyInterrupted =
    interruptedAt !== null &&
    (pendingSince === null || pendingSince < interruptedAt) &&
    !(lastMsg?.role === "agent" && lastMsgAt >= interruptedAt - 1000);

  if (recentlyInterrupted) {
    return {
      busy: false,
      phase: "idle",
      startedAtMs: null,
      interruptedAtMs: interruptedAt,
      sendError,
      canRetrySend,
    };
  }

  const hasOpenWaitingRequest = Boolean(
    hubSnapshot?.agent_runs?.some(
      (run) =>
        run.terminal_id === thread.id &&
        !run.ended_at_ms &&
        Boolean(run.request) &&
        !run.request?.answer_sent_at_ms,
    ) ||
      hubSnapshot?.terminals?.some(
        (term) =>
          term.id === thread.id &&
          (term.attention === "confirmation" ||
            term.attention === "folder_trust"),
      ),
  );
  const waitingOnUnansweredQuestion =
    lastMsg?.role === "tool" &&
    (lastMsg.questions?.length ?? 0) > 0 &&
    !lastMsg.questions!.every((_, idx) =>
      Boolean(answeredQuestions[`${lastMsg.id}:${idx}`]),
    );

  const hasPendingStructuredQuestion =
    (pendingStructuredQuestionsByThread[thread.id]?.length ?? 0) > 0;

  if (
    hasOpenWaitingRequest ||
    waitingOnUnansweredQuestion ||
    hasPendingStructuredQuestion ||
    liveStructuredStatus === "asked"
  ) {
    return {
      busy: false,
      phase: "idle",
      startedAtMs: null,
      sendError,
      canRetrySend,
    };
  }

  if (pendingSince !== null) {
    const lastAgentAfterSend =
      lastConfirmedMsg?.role === "agent" &&
      !isSyntheticLiveMessageId(lastConfirmedMsg.id) &&
      typeof lastConfirmedMsg.at_ms === "number" &&
      lastConfirmedMsg.at_ms >= pendingSince - 1000;
    if (!lastAgentAfterSend && nowMs - pendingSince < 180_000) {
      // Wait until the user's own message (or a newer tool call) has actually
      // appeared in the transcript before switching from "Sending…" to
      // "Thinking…", so "Thinking…" never appears above/before the user bubble.
      const userBubbleLanded =
        (lastMsg !== undefined &&
          (lastMsg.role !== "agent" || isSyntheticLiveMessageId(lastMsg.id)) &&
          (typeof lastMsg.at_ms !== "number" ||
            lastMsg.at_ms >= pendingSince - 2000)) ||
        (lastConfirmedMsg !== undefined &&
          (lastConfirmedMsg.role !== "agent" ||
            isSyntheticLiveMessageId(lastConfirmedMsg.id)) &&
          (typeof lastConfirmedMsg.at_ms !== "number" ||
            lastConfirmedMsg.at_ms >= pendingSince - 2000));
      if (!userBubbleLanded && nowMs - pendingSince < 6_000) {
        return {
          busy: true,
          phase: "thinking",
          sending: true,
          startedAtMs: null,
          sendError,
          canRetrySend,
        };
      }
      return {
        busy: true,
        phase:
          (lastConfirmedMsg?.role ?? lastMsg?.role) === "tool"
            ? "tooling"
            : "thinking",
        startedAtMs: pendingSince,
        sendError,
        canRetrySend,
      };
    }
  }

  // Authoritative real-time structured session status (pushed immediately via
  // `agent_session_updated` / `agent_session_event` over WS): turn Thinking on
  // or off at 0ms without waiting for fallback HTTP polling.
  if (
    liveStructuredStatus === "working" ||
    liveStructuredStatus === "starting"
  ) {
    const liveMapForStructured = buildThreadLiveActivityMap({
      threads: [thread],
      hubSnapshot,
      transcriptsByThread,
      backgroundTailByThread,
      pendingTurnSinceByThread,
      sendingByThread,
      interruptedAtByThread,
      structuredStatusByThread,
      hubSnapshotFetchedAtMs,
      swarmMembersByThread,
      swarmUpdatedAtByThread,
      isZh,
      nowMs,
    });
    const liveStructured = liveMapForStructured.get(thread.id);
    const isTooling =
      lastMsg?.role === "tool" || Boolean(liveStructured?.isTooling);
    const detail =
      liveStructured?.state === "working"
        ? liveStructured.summary
        : liveStructuredStatus === "starting"
          ? isZh
            ? "正在启动智能体…"
            : "Starting agent…"
          : undefined;
    return {
      busy: true,
      phase: isTooling ? "tooling" : "thinking",
      startedAtMs:
        pendingSince ??
        liveStructured?.startedAtMs ??
        liveStructuredEntry?.updatedAtMs ??
        lastMsg?.at_ms ??
        null,
      ...(detail ? { detail } : null),
      sendError,
      canRetrySend,
    };
  }
  if (
    liveStructuredStatus === "disconnected" ||
    liveStructuredStatus === "error" ||
    (liveStructuredStatus === "idle" && workingSwarm.length === 0)
  ) {
    return {
      busy: false,
      phase: "idle",
      startedAtMs: null,
      sendError,
      canRetrySend,
    };
  }

  // Unify with the single-source-of-truth live activity model so Sidebar
  // and ChatPane always agree on working status and live tool/progress detail.
  const liveMap = buildThreadLiveActivityMap({
    threads: [thread],
    hubSnapshot,
    transcriptsByThread,
    backgroundTailByThread,
    pendingTurnSinceByThread,
    sendingByThread,
    interruptedAtByThread,
    structuredStatusByThread,
    hubSnapshotFetchedAtMs,
    swarmMembersByThread,
    swarmUpdatedAtByThread,
    isZh,
    nowMs,
  });
  const live = liveMap.get(thread.id);
  if (live?.state === "working") {
    return {
      busy: true,
      phase: live.isTooling ? "tooling" : "thinking",
      startedAtMs: live.startedAtMs ?? pendingSince ?? lastMsg?.at_ms ?? null,
      detail: live.summary,
      sendError,
      canRetrySend,
    };
  }

  if (lastMsg?.role === "agent") {
    return {
      busy: false,
      phase: "idle",
      startedAtMs: null,
      sendError,
      canRetrySend,
    };
  }

  if (lastMsg && lastMsg.role === "tool" && !lastMsg.questions?.length) {
    const ageMs = lastMsg.at_ms ? nowMs - lastMsg.at_ms : 0;
    if (ageMs < 60_000) {
      return {
        busy: true,
        phase: "tooling",
        startedAtMs: lastMsg.at_ms ?? null,
        sendError,
        canRetrySend,
      };
    }
  }

  if (
    lastMsg &&
    lastMsg.role === "user" &&
    !lastMsg.id.startsWith("optimistic-send-")
  ) {
    const ageMs = lastMsg.at_ms ? nowMs - lastMsg.at_ms : 0;
    if (ageMs < 60_000) {
      return {
        busy: true,
        phase: "thinking",
        startedAtMs: lastMsg.at_ms ?? null,
        sendError,
        canRetrySend,
      };
    }
  }

  // A brand-new conversation with zero messages and no pending user turn
  // is idle and ready for the first message — never show "thinking" or
  // queue the user's first prompt just because the CLI process is booting.
  return {
    busy: false,
    phase: "idle",
    startedAtMs: null,
    sendError,
    canRetrySend,
  };
}

export interface UsePrecisionTranscriptsOptions {
  activeThread: LocalAgentTaskRecord | null;
  /** Additional threads currently visible simultaneously (e.g. Multi-Pane Command Grid cells). */
  extraVisibleThreads?: readonly LocalAgentTaskRecord[];
  hubSnapshot: BrowserStateSnapshot | null;
  /** Timestamp (epoch ms) when `hubSnapshot.agent_sessions` was last refreshed from Hub. */
  hubSnapshotFetchedAtMs?: number;
  hubBots?: readonly TerminalBot[];
  isZh?: boolean;
  onHubSnapshot: (
    updater:
      | BrowserStateSnapshot
      | ((prev: BrowserStateSnapshot | null) => BrowserStateSnapshot | null),
  ) => void;
  onFallbackSend: (thread: LocalAgentTaskRecord, text: string) => void;
  /** Called when a send wakes a hibernated Bot so Hub bot state refreshes promptly. */
  onWakeTriggered?: () => void;
  /** Called immediately when `/ws/events` reconnects so Hub snapshot resyncs without delay. */
  onWsReconnect?: () => void;
  /** Sends a JSON frame over the active `/ws/events` socket (returns true if sent). */
  sendHubWsMessage?: (payload: Record<string, unknown>) => boolean;
  /** Incremented each time `/ws/events` opens/reconnects so we re-subscribe with latest cursor. */
  wsOpenGen?: number;
}

/** `none`: the conversation's start is on screen, or older messages can't be read. */
export type EarlierMessagesStatus = "none" | "ready" | "loading" | "failed";

/**
 * Owns per-thread terminal transcript polling, live agent thinking/tooling
 * activity detection, prompt queue synchronization, and automatic queue
 * draining when CLI agents (e.g. `agy`) return to idle.
 */
export function usePrecisionTranscripts({
  activeThread,
  extraVisibleThreads = [],
  hubSnapshot,
  hubSnapshotFetchedAtMs,
  hubBots = [],
  isZh = false,
  onHubSnapshot,
  onFallbackSend,
  onWakeTriggered,
  onWsReconnect,
  sendHubWsMessage,
  wsOpenGen = 0,
}: UsePrecisionTranscriptsOptions) {
  const [storedTranscripts, setTranscriptsByThread] = useState<
    Record<string, TerminalTranscriptMessage[]>
  >(() => {
    const cached = readCachedTranscriptTails();
    const stored = readStoredOptimisticTurns();
    const initial: Record<string, TerminalTranscriptMessage[]> = { ...cached };
    for (const [tid, item] of Object.entries(stored)) {
      const optimisticMsg: TerminalTranscriptMessage = {
        id: item.id,
        role: "user",
        text: item.text,
        at_ms: item.at_ms,
      };
      initial[tid] = initial[tid]
        ? mergeTranscriptMessages(initial[tid], [optimisticMsg], MAX_TRANSCRIPT_MESSAGES)
        : [optimisticMsg];
    }
    return initial;
  });
  const [transcriptLoadingId, setTranscriptLoadingId] = useState<string | null>(
    null,
  );
  const [transcriptLoadedByThread, setTranscriptLoadedByThread] = useState<
    Record<string, boolean>
  >({});
  const transcriptLoadedRef = useRef<Set<string>>(new Set());
  const [usageByThread, setUsageByThread] = useState<
    Record<string, SessionUsageSummary>
  >({});
  const [swarmMembersByThread, setSwarmMembersByThread] = useState<
    Record<string, SwarmMemberInfo[]>
  >({});
  const [swarmUpdatedAtByThread, setSwarmUpdatedAtByThread] = useState<
    Record<string, number>
  >({});
  const swarmUpdatedAtByThreadRef = useRef(swarmUpdatedAtByThread);
  swarmUpdatedAtByThreadRef.current = swarmUpdatedAtByThread;
  const [swarmExpiryTick, setSwarmExpiryTick] = useState(0);
  const [swarmOverviewByThread, setSwarmOverviewByThread] = useState<
    Record<string, SwarmOverview>
  >({});
  const [backgroundWorkByThread, setBackgroundWorkByThread] = useState<
    Record<string, BackgroundWorkItem[]>
  >({});
  const [backgroundWorkUpdatedAtByThread, setBackgroundWorkUpdatedAtByThread] =
    useState<Record<string, number>>({});
  const backgroundWorkUpdatedAtByThreadRef = useRef(
    backgroundWorkUpdatedAtByThread,
  );
  backgroundWorkUpdatedAtByThreadRef.current = backgroundWorkUpdatedAtByThread;
  const [pendingStructuredQuestionsByThread, setPendingStructuredQuestionsByThread] =
    useState<Record<string, PendingStructuredQuestion[]>>({});
  const pendingStructuredQuestionsRef = useRef(pendingStructuredQuestionsByThread);
  pendingStructuredQuestionsRef.current = pendingStructuredQuestionsByThread;
  const [reconcilingByThread, setReconcilingByThread] = useState<
    Record<string, boolean>
  >({});
  const [contextResetNoticeByThread, setContextResetNoticeByThread] = useState<
    Record<string, string | null>
  >({});
  const lastAcpSessionIdByThreadRef = useRef<Record<string, string>>({});
  const reconcilingTimersRef = useRef<Record<string, number>>({});
  const prevAgentSessionsRef = useRef(hubSnapshot?.agent_sessions);
  const internalHubSnapshotFetchedAtMsRef = useRef<number>(
    hubSnapshot?.agent_sessions ? Date.now() : 0,
  );
  if (hubSnapshot?.agent_sessions !== prevAgentSessionsRef.current) {
    prevAgentSessionsRef.current = hubSnapshot?.agent_sessions;
    if (hubSnapshot?.agent_sessions) {
      internalHubSnapshotFetchedAtMsRef.current = Date.now();
    }
  }
  const effectiveHubSnapshotFetchedAtMs =
    typeof hubSnapshotFetchedAtMs === "number" && hubSnapshotFetchedAtMs > 0
      ? hubSnapshotFetchedAtMs
      : internalHubSnapshotFetchedAtMsRef.current || null;
  const effectiveHubSnapshotFetchedAtMsRef = useRef<number | null>(
    effectiveHubSnapshotFetchedAtMs,
  );
  effectiveHubSnapshotFetchedAtMsRef.current = effectiveHubSnapshotFetchedAtMs;
  const [answeredQuestions, setAnsweredQuestions] = useState<
    Record<string, string>
  >({});
  const [answeredQuestionAt, setAnsweredQuestionAt] = useState<
    Record<string, number>
  >({});
  const [questionErrorByMsgId, setQuestionErrorByMsgId] = useState<
    Record<string, string | null>
  >({});
  const [queuedByThread, setQueuedByThread] = useState<
    Record<string, QueuedPromptInfo[]>
  >({});
  const [queuePausedByThread, setQueuePausedByThread] = useState<
    Record<string, boolean>
  >({});
  const [pendingTurnSinceByThread, setPendingTurnSinceByThread] = useState<
    Record<string, number>
  >(() => {
    const stored = readStoredOptimisticTurns();
    const initial: Record<string, number> = {};
    for (const [tid, item] of Object.entries(stored)) {
      initial[tid] = item.at_ms;
    }
    return initial;
  });
  const [sendingByThread, setSendingByThread] = useState<
    Record<string, boolean>
  >({});
  const [sendErrorByThread, setSendErrorByThread] = useState<
    Record<string, string | null>
  >({});
  const [unconfirmedTextByThread, setUnconfirmedTextByThread] = useState<
    Record<string, string>
  >({});
  const [stoppingByThread, setStoppingByThread] = useState<
    Record<string, boolean>
  >({});
  const [interruptedAtByThread, setInterruptedAtByThread] = useState<
    Record<string, number>
  >({});
  /** Threads whose machine can recall (撤回) the person's messages (`can_rewind`). */
  const [canRewindByThread, setCanRewindByThread] = useState<
    Record<string, boolean>
  >({});
  /** The message being recalled in each thread, while the request runs. */
  const [recallingMessageIdByThread, setRecallingMessageIdByThread] = useState<
    Record<string, string>
  >({});
  /** Lightweight 6-message tails for working non-active threads (sidebar live activity). */
  const [backgroundTailByThread, setBackgroundTailByThread] = useState<
    Record<string, TerminalTranscriptMessage[]>
  >({});
  /** Live status pushed via `agent_session_updated` / `agent_session_event` for structured sessions. */
  const [structuredStatusByThread, setStructuredStatusByThread] = useState<
    Record<string, { status: AgentSessionStatus; updatedAtMs: number }>
  >({});
  const structuredStatusByThreadRef = useRef(structuredStatusByThread);
  structuredStatusByThreadRef.current = structuredStatusByThread;
  /** Last applied `agent_session_event.seq` per structured session (guards against replay duplication). */
  const lastBotEventSeqByThreadRef = useRef<Record<string, number>>({});
  /** Short follow-up canonical poll timers armed on `turn_ended` / `error` in case disk JSONL flush lags. */
  const turnEndedPollTimersRef = useRef<Record<string, number>>({});

  const transcriptTailRef = useRef<Record<string, string>>({});
  /**
   * How far each thread was read from its file without a hole. Only a read moves it: live
   * messages can start after a pause (another chat was open, the computer slept), and
   * reading on from one of those would leave what came before it missing for good.
   */
  const readToRef = useRef<Record<string, string>>({});
  /**
   * Threads whose older messages can be read, with the id of the conversation's very first
   * message once that is known.
   */
  const [historyStartByThread, setHistoryStartByThread] = useState<
    Record<string, { firstId: string | null }>
  >({});
  const historyStartRef = useRef(historyStartByThread);
  historyStartRef.current = historyStartByThread;
  const [earlierStatusByThread, setEarlierStatusByThread] = useState<
    Record<string, "loading" | "failed">
  >({});
  const loadingEarlierRef = useRef<Set<string>>(new Set());
  /** Older messages someone loaded stay, on top of the usual number. */
  const earlierCountRef = useRef<Record<string, number>>({});
  const roomFor = useCallback(
    (threadId: string) =>
      MAX_TRANSCRIPT_MESSAGES + (earlierCountRef.current[threadId] ?? 0),
    [],
  );
  const noteHistoryStart = useCallback(
    (threadId: string, firstId: string | null, hasEarlier: boolean | undefined) => {
      if (hasEarlier === undefined) return;
      setHistoryStartByThread((prev) => {
        const known = prev[threadId]?.firstId ?? null;
        const next = hasEarlier ? (known === firstId ? null : known) : firstId;
        if (prev[threadId] && known === next) return prev;
        return { ...prev, [threadId]: { firstId: next } };
      });
    },
    [],
  );
  /** Timestamp of the last full-tail self-heal resync per thread when stuck on an in-flight tool/user turn. */
  const lastStaleResyncAtRef = useRef<Record<string, number>>({});
  const lastTailChangeAtRef = useRef<Record<string, number>>({});
  const transcriptsByThreadRef = useRef(storedTranscripts);
  transcriptsByThreadRef.current = storedTranscripts;
  const transcriptsByThread = useMemo(
    () => withoutMissedCopiesByThread(storedTranscripts),
    [storedTranscripts],
  );
  const queuedByThreadRef = useRef(queuedByThread);
  queuedByThreadRef.current = queuedByThread;
  const hubBotsRef = useRef(hubBots);
  hubBotsRef.current = hubBots;
  const isZhRef = useRef(isZh);
  isZhRef.current = isZh;
  const onWakeTriggeredRef = useRef(onWakeTriggered);
  onWakeTriggeredRef.current = onWakeTriggered;
  const onWsReconnectRef = useRef(onWsReconnect);
  onWsReconnectRef.current = onWsReconnect;
  const unconfirmedTimersRef = useRef<Record<string, number>>({});
  /**
   * Synchronous mirror of the active optimistic user bubble per thread
   * (stores the full `{ id, role, text, at_ms }` so pre-render confirmation
   * always evaluates `shouldPruneOptimisticMessage` accurately without falling
   * back to `incomingConfirmed.length > 0`).
   */
  const activeOptimisticByThreadRef = useRef<
    Record<string, TerminalTranscriptMessage> | null
  >(null);
  if (activeOptimisticByThreadRef.current === null) {
    const stored = readStoredOptimisticTurns();
    const out: Record<string, TerminalTranscriptMessage> = {};
    for (const [tid, item] of Object.entries(stored)) {
      out[tid] = {
        id: item.id,
        role: "user",
        text: item.text,
        at_ms: item.at_ms,
      };
    }
    activeOptimisticByThreadRef.current = out;
  }
  const getActiveOptimisticMap = () => activeOptimisticByThreadRef.current!;

  const clearUnconfirmedWatchdog = useCallback((threadId: string) => {
    const timer = unconfirmedTimersRef.current[threadId];
    if (timer !== undefined) {
      window.clearTimeout(timer);
      delete unconfirmedTimersRef.current[threadId];
    }
  }, []);

  const confirmOptimisticIfMatched = useCallback(
    (
      threadId: string,
      incomingConfirmed: readonly TerminalTranscriptMessage[],
    ): boolean => {
      const optMap = getActiveOptimisticMap();
      const activeOpt = optMap[threadId];
      if (!activeOpt) return false;
      if (!shouldPruneOptimisticMessage(activeOpt, incomingConfirmed)) {
        return false;
      }
      delete optMap[threadId];
      clearUnconfirmedWatchdog(threadId);
      persistOptimisticTurn(threadId, null);
      setSendErrorByThread((errPrev) =>
        errPrev[threadId] ? { ...errPrev, [threadId]: null } : errPrev,
      );
      setUnconfirmedTextByThread((uPrev) => {
        if (!(threadId in uPrev)) return uPrev;
        const next = { ...uPrev };
        delete next[threadId];
        return next;
      });
      return true;
    },
    [clearUnconfirmedWatchdog],
  );

  const sweepLiveToolsForThread = useCallback((threadId: string) => {
    setTranscriptsByThread((prev) => {
      const cur = prev[threadId];
      if (!cur) return prev;
      const swept = sweepOrphanedLiveTools(cur);
      return swept === cur ? prev : { ...prev, [threadId]: swept };
    });
    setBackgroundTailByThread((prev) => {
      const cur = prev[threadId];
      if (!cur) return prev;
      const swept = sweepOrphanedLiveTools(cur);
      return swept === cur ? prev : { ...prev, [threadId]: swept };
    });
  }, []);

  const setThreadReconciling = useCallback(
    (threadId: string, reconciling: boolean) => {
      const prevTimer = reconcilingTimersRef.current[threadId];
      if (prevTimer !== undefined) {
        window.clearTimeout(prevTimer);
        delete reconcilingTimersRef.current[threadId];
      }
      if (reconciling) {
        setReconcilingByThread((prev) =>
          prev[threadId] ? prev : { ...prev, [threadId]: true },
        );
        if (typeof window !== "undefined") {
          reconcilingTimersRef.current[threadId] = window.setTimeout(() => {
            delete reconcilingTimersRef.current[threadId];
            setReconcilingByThread((prev) => {
              if (!prev[threadId]) return prev;
              const next = { ...prev };
              delete next[threadId];
              return next;
            });
          }, 8_000);
        }
      } else {
        setReconcilingByThread((prev) => {
          if (!prev[threadId]) return prev;
          const next = { ...prev };
          delete next[threadId];
          return next;
        });
      }
    },
    [],
  );

  const formatContextResetNotice = useCallback((reason?: string | null): string => {
    const clean = reason?.trim();
    if (clean && clean !== "reconstructed") {
      return clean;
    }
    return isZhRef.current
      ? "会话上下文已在新会话中重新构建，此前未记录的临时状态可能未保留。"
      : "Session context was reconstructed in a fresh provider session. Unlogged ephemeral state may not carry over.";
  }, []);

  const dismissContextResetNotice = useCallback((threadId: string) => {
    setContextResetNoticeByThread((prev) => {
      if (!prev[threadId]) return prev;
      const next = { ...prev };
      delete next[threadId];
      return next;
    });
  }, []);

  const seedPendingQuestionsInFlightRef = useRef<Set<string>>(new Set());
  const seedPendingQuestionsFromEvents = useCallback(
    (machineId: string, sessionId: string) => {
      if (!machineId || !sessionId) return;
      if (seedPendingQuestionsInFlightRef.current.has(sessionId)) return;
      seedPendingQuestionsInFlightRef.current.add(sessionId);
      const knownLastSeq =
        hubSnapshotRef.current?.agent_sessions?.find((s) => s.id === sessionId)
          ?.last_event_seq ?? 0;
      void fetchTailBotSessionEvents(
        (fromSeq, limit) =>
          getBotSessionEvents(machineId, sessionId, fromSeq, limit),
        knownLastSeq,
        200,
      )
        .then((events) => {
          if (!events.length) return;
          const seededBg = extractLatestBackgroundWorkFromEvents(events);
          if (seededBg !== null) {
            const updatedAt = Date.now();
            setBackgroundWorkByThread((prev) =>
              seededBg.length > 0
                ? { ...prev, [sessionId]: seededBg }
                : prev[sessionId]
                  ? (() => {
                      const next = { ...prev };
                      delete next[sessionId];
                      return next;
                    })()
                  : prev,
            );
            setBackgroundWorkUpdatedAtByThread((prev) => ({
              ...prev,
              [sessionId]: updatedAt,
            }));
          }
          const seeded = extractPendingStructuredQuestionsFromEvents(
            events,
            Date.now(),
          );
          if (seeded.length === 0) return;
          setPendingStructuredQuestionsByThread((prev) => {
            const cur = prev[sessionId] ?? [];
            const byId = new Map(cur.map((q) => [q.requestId, q]));
            let changed = false;
            for (const item of seeded) {
              if (!byId.has(item.requestId)) {
                byId.set(item.requestId, item);
                changed = true;
              }
            }
            if (!changed) return prev;
            return { ...prev, [sessionId]: Array.from(byId.values()) };
          });
        })
        .catch(() => {
          // Best-effort seed when session is in `asked` state
        })
        .finally(() => {
          seedPendingQuestionsInFlightRef.current.delete(sessionId);
        });
    },
    [],
  );

  useEffect(() => {
    return () => {
      for (const id of Object.values(unconfirmedTimersRef.current)) {
        window.clearTimeout(id);
      }
      unconfirmedTimersRef.current = {};
      for (const id of Object.values(turnEndedPollTimersRef.current)) {
        window.clearTimeout(id);
      }
      turnEndedPollTimersRef.current = {};
      for (const id of Object.values(reconcilingTimersRef.current)) {
        window.clearTimeout(id);
      }
      reconcilingTimersRef.current = {};
    };
  }, []);
  const hubSnapshotRef = useRef<BrowserStateSnapshot | null>(hubSnapshot);
  hubSnapshotRef.current = hubSnapshot;
  /** Threads whose initial full tail history (`after: undefined`) has been fetched via HTTP. */
  const fullHistoryFetchedRef = useRef<Set<string>>(new Set());
  /** Threads whose background 200-message backfill is already running or completed. */
  const deepHistoryBackfilledRef = useRef<Set<string>>(new Set());
  const autoDrainedIdsRef = useRef<Set<string>>(new Set());
  /** Queue item IDs that Hub queued for wake-on-send (`TerminalPromptReady` owns flushing them). */
  const wakeQueuedItemIdsRef = useRef<Set<string>>(new Set());
  const wsLiveThreadsRef = useRef<Set<string>>(new Set());
  /** Timestamp (ms) of the last live `agent_transcript_delta` received per thread. */
  const lastDeltaAtByThreadRef = useRef<Record<string, number>>({});

  // Cold-start local-first hydration: load cached transcript tails from IndexedDB
  // once on mount so switching between recently used threads renders in 0ms.
  useEffect(() => {
    let cancelled = false;
    void loadAllCachedTranscripts().then((cachedMap) => {
      if (cancelled) return;
      const entries = Object.entries(cachedMap);
      if (entries.length === 0) return;
      setTranscriptsByThread((prev) => {
        let next: Record<string, TerminalTranscriptMessage[]> | null = null;
        for (const [tid, entry] of entries) {
          if (!entry.messages.length || fullHistoryFetchedRef.current.has(tid)) {
            continue;
          }
          const existing = prev[tid];
          if (existing && existing.some((m) => !m.id.startsWith("optimistic-"))) {
            continue;
          }
          const merged =
            existing && existing.length > 0
              ? mergeTranscriptMessages(entry.messages, existing, MAX_TRANSCRIPT_MESSAGES)
              : entry.messages;
          if (!next) next = { ...prev };
          next[tid] = merged;
        }
        return next ?? prev;
      });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Thread-switch local-first hydration: seed the active thread immediately from
  // IndexedDB / in-memory mirror before network fetch completes (and touch LRU).
  useEffect(() => {
    const tid = activeThread?.id;
    if (!tid) return;
    const applyCached = (messages: TerminalTranscriptMessage[]) => {
      if (!messages.length || fullHistoryFetchedRef.current.has(tid)) return;
      setTranscriptsByThread((prev) => {
        const existing = prev[tid];
        if (existing && existing.some((m) => !m.id.startsWith("optimistic-"))) {
          return prev;
        }
        const merged =
          existing && existing.length > 0
            ? mergeTranscriptMessages(messages, existing, MAX_TRANSCRIPT_MESSAGES)
            : messages;
        return { ...prev, [tid]: merged };
      });
    };

    const peeked = peekCachedTranscript(tid);
    if (peeked && peeked.messages.length > 0) {
      applyCached(peeked.messages);
    }

    let cancelled = false;
    void loadCachedTranscript(tid).then((entry) => {
      if (cancelled || !entry || entry.messages.length === 0) return;
      applyCached(entry.messages);
    });
    return () => {
      cancelled = true;
    };
  }, [activeThread?.id]);

  // Live `agent_transcript_delta` consumer from Hub WS event bus.
  const handleAgentTranscriptDelta = useCallback(
    (event: AgentTranscriptDeltaEvent) => {
      const terminalId = event.terminal_id;
      if (!terminalId) return;
      lastDeltaAtByThreadRef.current[terminalId] = Date.now();
      wsLiveThreadsRef.current.add(terminalId);

      if (event.usage) {
        const nextUsage = event.usage;
        setUsageByThread((prev) => ({
          ...prev,
          [terminalId]: mergeSessionUsage(prev[terminalId], nextUsage, {
            isIncremental: !event.reset,
            hasNewMessages: event.messages.length > 0,
          }),
        }));
      }
      if (event.swarm_members && event.swarm_members.length > 0) {
        const nextMembers = event.swarm_members;
        const swarmNow = Date.now();
        setSwarmMembersByThread((prev) => ({
          ...prev,
          [terminalId]: nextMembers,
        }));
        setSwarmUpdatedAtByThread((prev) => ({
          ...prev,
          [terminalId]: swarmNow,
        }));
      }
      if (event.swarm_overview !== undefined) {
        const nextOverview = event.swarm_overview;
        if (nextOverview) {
          setSwarmOverviewByThread((prev) => ({
            ...prev,
            [terminalId]: nextOverview,
          }));
        } else {
          setSwarmOverviewByThread((prev) => {
            if (!(terminalId in prev)) return prev;
            const next = { ...prev };
            delete next[terminalId];
            return next;
          });
        }
      }

      if (event.messages.length === 0 && !event.reset) return;

      // Synchronously confirm/clear the active optimistic watchdog BEFORE
      // React 18 potentially defers the `setTranscriptsByThread` updater, and
      // never wipe `sendErrorByThread` unconditionally on polls with no optimistic bubble.
      const incomingConfirmed = event.messages.filter(
        (m) => !isLocalPlaceholderMessageId(m.id),
      );
      if (incomingConfirmed.length > 0) {
        confirmOptimisticIfMatched(terminalId, incomingConfirmed);
      }

      const historyLoaded = fullHistoryFetchedRef.current.has(terminalId);
      transcriptLoadedRef.current.add(terminalId);
      if (event.messages.length > 0) {
        recordLastTranscriptMessageAt(
          terminalId,
          transcriptActivityAt(event.messages, historyLoaded),
        );
      }
      setTranscriptLoadedByThread((prev) =>
        prev[terminalId] ? prev : { ...prev, [terminalId]: true },
      );
      setTranscriptLoadingId((cur) => (cur === terminalId ? null : cur));
      setTranscriptsByThread((prev) => {
        const existing = prev[terminalId] ?? [];
        const merged = mergeTranscriptDelta(
          historyLoaded ? existing : liveMessagesBase(existing, event.messages),
          event.messages,
          Boolean(event.reset),
          roomFor(terminalId),
        );
        if (merged === existing && terminalId in prev) {
          return prev;
        }
        if (event.reset) {
          const resetCursor = lastTranscriptCursor(merged);
          if (resetCursor) readToRef.current[terminalId] = resetCursor;
          else delete readToRef.current[terminalId];
        }
        const lastConfirmed = findLastConfirmedMessage(merged);
        const hasOptimistic = merged.some((m) => m.id.startsWith("optimistic-"));
        if (lastConfirmed) {
          if (transcriptTailRef.current[terminalId] !== lastConfirmed.id) {
            lastTailChangeAtRef.current[terminalId] = Date.now();
          }
          transcriptTailRef.current[terminalId] = lastConfirmed.id;
        } else if (event.reset && merged.length === 0) {
          delete transcriptTailRef.current[terminalId];
        }
        if (lastConfirmed && lastConfirmed.role === "agent" && !hasOptimistic) {
          setPendingTurnSinceByThread((p) => {
            if (!(terminalId in p)) return p;
            const next = { ...p };
            delete next[terminalId];
            return next;
          });
        }
        writeCachedTranscriptTail(terminalId, merged);
        void saveCachedTranscript(terminalId, merged);
        return { ...prev, [terminalId]: merged };
      });
      setBackgroundTailByThread((prev) => {
        const existing = prev[terminalId] ?? [];
        const merged = mergeTranscriptDelta(
          existing,
          event.messages,
          Boolean(event.reset),
          6,
        );
        if (merged === existing && terminalId in prev) {
          return prev;
        }
        return { ...prev, [terminalId]: merged };
      });
    },
    [confirmOptimisticIfMatched, roomFor],
  );

  useEffect(() => {
    return subscribeAgentTranscriptDelta(handleAgentTranscriptDelta);
  }, [handleAgentTranscriptDelta]);

  const pendingDeltaBatchRef = useRef<Map<string, TerminalTranscriptMessage[]>>(
    new Map(),
  );
  const deltaRafIdRef = useRef<number | null>(null);
  const pendingCachePersistRef = useRef<
    Map<string, { timer: number; messages: TerminalTranscriptMessage[] }>
  >(new Map());

  const flushCachedTranscriptPersist = useCallback((terminalId?: string) => {
    const map = pendingCachePersistRef.current;
    if (terminalId !== undefined) {
      const entry = map.get(terminalId);
      if (!entry) return;
      if (typeof window !== "undefined") window.clearTimeout(entry.timer);
      map.delete(terminalId);
      writeCachedTranscriptTail(terminalId, entry.messages);
      void saveCachedTranscript(terminalId, entry.messages);
      return;
    }
    for (const [tid, entry] of map.entries()) {
      if (typeof window !== "undefined") window.clearTimeout(entry.timer);
      writeCachedTranscriptTail(tid, entry.messages);
      void saveCachedTranscript(tid, entry.messages);
    }
    map.clear();
  }, []);

  const scheduleCachedTranscriptPersist = useCallback(
    (terminalId: string, messages: TerminalTranscriptMessage[]) => {
      if (typeof window === "undefined") {
        writeCachedTranscriptTail(terminalId, messages);
        void saveCachedTranscript(terminalId, messages);
        return;
      }
      const map = pendingCachePersistRef.current;
      const existing = map.get(terminalId);
      if (existing) {
        // Keep the existing timer window so continuous streaming persists at most once
        // every 1.5s instead of running synchronous JSON.stringify + IndexedDB on every token.
        existing.messages = messages;
        return;
      }
      const timer = window.setTimeout(() => {
        const latest = map.get(terminalId);
        if (!latest) return;
        map.delete(terminalId);
        writeCachedTranscriptTail(terminalId, latest.messages);
        void saveCachedTranscript(terminalId, latest.messages);
      }, 1500);
      map.set(terminalId, { timer, messages });
    },
    [],
  );

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onHide = () => {
      if (document.visibilityState === "hidden") {
        flushCachedTranscriptPersist();
      }
    };
    const onPageHide = () => {
      flushCachedTranscriptPersist();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
      if (deltaRafIdRef.current !== null && typeof window !== "undefined") {
        window.cancelAnimationFrame(deltaRafIdRef.current);
        deltaRafIdRef.current = null;
      }
      flushCachedTranscriptPersist();
    };
  }, [flushCachedTranscriptPersist]);

  const applyTranscriptDeltaBatch = useCallback(
    (entries: Array<[string, TerminalTranscriptMessage[]]>) => {
      if (entries.length === 0) return;
      const now = Date.now();
      const loadedIds: string[] = [];
      const clearedLoadingIds = new Set<string>();
      const clearedPendingTurnIds: string[] = [];

      for (const [terminalId, incoming] of entries) {
        const historyLoaded = fullHistoryFetchedRef.current.has(terminalId);
        lastDeltaAtByThreadRef.current[terminalId] = now;
        wsLiveThreadsRef.current.add(terminalId);
        transcriptLoadedRef.current.add(terminalId);
        loadedIds.push(terminalId);
        clearedLoadingIds.add(terminalId);
        const incomingConfirmed = incoming.filter(
          (m) => !isLocalPlaceholderMessageId(m.id),
        );
        if (incomingConfirmed.length > 0) {
          confirmOptimisticIfMatched(terminalId, incomingConfirmed);
        }
        recordLastTranscriptMessageAt(
          terminalId,
          transcriptActivityAt(incoming, historyLoaded),
        );
      }

      setTranscriptLoadedByThread((prev) => {
        let next = prev;
        for (const tid of loadedIds) {
          if (!next[tid]) {
            if (next === prev) next = { ...prev };
            next[tid] = true;
          }
        }
        return next;
      });
      setTranscriptLoadingId((cur) => (cur && clearedLoadingIds.has(cur) ? null : cur));

      setTranscriptsByThread((prev) => {
        let next = prev;
        for (const [terminalId, incoming] of entries) {
          const current = next[terminalId] ?? [];
          const merged = mergeTranscriptMessages(
            fullHistoryFetchedRef.current.has(terminalId)
              ? current
              : liveMessagesBase(current, incoming),
            incoming,
            roomFor(terminalId),
          );
          if (merged === current) continue;
          if (next === prev) next = { ...prev };
          next[terminalId] = merged;

          const lastConfirmed = findLastConfirmedMessage(merged);
          const hasOptimistic = merged.some((m) => m.id.startsWith("optimistic-"));
          if (lastConfirmed) {
            if (transcriptTailRef.current[terminalId] !== lastConfirmed.id) {
              lastTailChangeAtRef.current[terminalId] = now;
            }
            transcriptTailRef.current[terminalId] = lastConfirmed.id;
          }
          if (lastConfirmed && lastConfirmed.role === "agent" && !hasOptimistic) {
            clearedPendingTurnIds.push(terminalId);
          }
          scheduleCachedTranscriptPersist(terminalId, merged);
        }
        return next;
      });

      if (clearedPendingTurnIds.length > 0) {
        setPendingTurnSinceByThread((pPrev) => {
          let next = pPrev;
          for (const tid of clearedPendingTurnIds) {
            if (tid in next) {
              if (next === pPrev) next = { ...pPrev };
              delete next[tid];
            }
          }
          return next;
        });
      }
    },
    [confirmOptimisticIfMatched, roomFor, scheduleCachedTranscriptPersist],
  );

  const ingestTranscriptDelta = useCallback(
    (terminalId: string, incoming: TerminalTranscriptMessage[]) => {
      if (!terminalId || incoming.length === 0) return;
      const batch = pendingDeltaBatchRef.current;
      const queued = batch.get(terminalId);
      if (queued) {
        queued.push(...incoming);
      } else {
        batch.set(terminalId, [...incoming]);
      }
      // Coalesce high-frequency streaming deltas (<2ms from Linux inotify) to at
      // most one React commit per animation frame (~16ms).
      if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
        if (deltaRafIdRef.current !== null) return;
        deltaRafIdRef.current = window.requestAnimationFrame(() => {
          deltaRafIdRef.current = null;
          const entries = Array.from(batch.entries());
          batch.clear();
          applyTranscriptDeltaBatch(entries);
        });
      } else {
        const entries = Array.from(batch.entries());
        batch.clear();
        applyTranscriptDeltaBatch(entries);
      }
    },
    [applyTranscriptDeltaBatch],
  );

  const pollActiveTranscript = useCallback(
    async (
      thread: LocalAgentTaskRecord,
      opts?: { initial?: boolean; signal?: AbortSignal; machineIdOverride?: string },
    ) => {
      const targetMachineId = opts?.machineIdOverride || thread.machineId;
      if (!targetMachineId || !thread.id) return;
      const needsFullHistory =
        Boolean(opts?.initial) || !fullHistoryFetchedRef.current.has(thread.id);
      const currentMsgs = transcriptsByThreadRef.current[thread.id] ?? [];
      const currentLast = currentMsgs[currentMsgs.length - 1];
      const nowMs = Date.now();
      const stuckInFlight =
        !needsFullHistory &&
        Boolean(transcriptTailRef.current[thread.id]) &&
        (currentLast?.role === "tool" || currentLast?.role === "user") &&
        nowMs - (lastTailChangeAtRef.current[thread.id] ?? 0) > 20_000 &&
        nowMs - (lastStaleResyncAtRef.current[thread.id] ?? 0) > 20_000;
      if (stuckInFlight) {
        lastStaleResyncAtRef.current[thread.id] = nowMs;
      }
      const after =
        needsFullHistory || stuckInFlight
          ? undefined
          : readToRef.current[thread.id];
      // Two-phase initial paint: fetch a compact 24-message tail first (~8-14 KiB,
      // fits inside the encrypted Noise tunnel's <= 16 KiB `is_small()` fast lane)
      // so the chat renders immediately, then backfill the full 200-message history
      // silently in the background.
      const fetchLimit = needsFullHistory
        ? resolveInitialTranscriptLimit(deepHistoryBackfilledRef.current.has(thread.id))
        : FULL_TRANSCRIPT_LIMIT;
      if (opts?.initial) {
        setTranscriptLoadingId(thread.id);
      }
      try {
        // Capture timestamp BEFORE firing `GET /session-view` so slow RTTs
        // (>1.5s) can never overwrite fresher WS status updates with stale activity.
        const requestStartedAtMs = Date.now();
        // Prefer Hub's unified single-call SessionView projection (messages +
        // active run / user questions + prompt queue + authoritative activity).
        // Transparently falls back to legacy `/transcript` + `/bootstrap` +
        // `/prompt-queue` when connected to an older Hub (404).
        const sessionView = await getTerminalSessionView(
          targetMachineId,
          thread.id,
          {
            after,
            limit: fetchLimit,
            signal: opts?.signal,
          },
        );
        const res =
          sessionView ??
          (await getTerminalTranscript(targetMachineId, thread.id, {
            after,
            limit: fetchLimit,
            signal: opts?.signal,
          }));
        setThreadReconciling(thread.id, false);
        if (needsFullHistory) {
          fullHistoryFetchedRef.current.add(thread.id);
        }
        transcriptLoadedRef.current.add(thread.id);
        setTranscriptLoadedByThread((prev) =>
          prev[thread.id] ? prev : { ...prev, [thread.id]: true },
        );
        if (res.usage) {
          const nextUsage = res.usage;
          const isIncremental = Boolean(after);
          const hasNewMessages = res.messages.length > 0;
          setUsageByThread((prev) => ({
            ...prev,
            [thread.id]: mergeSessionUsage(prev[thread.id], nextUsage, {
              isIncremental,
              hasNewMessages,
            }),
          }));
        }
        if (res.swarm_members && res.swarm_members.length > 0) {
          const nextMembers = res.swarm_members;
          const swarmNow = Date.now();
          setSwarmMembersByThread((prev) => ({
            ...prev,
            [thread.id]: nextMembers,
          }));
          setSwarmUpdatedAtByThread((prev) => ({
            ...prev,
            [thread.id]: swarmNow,
          }));
        } else if (!after && res.found) {
          setSwarmMembersByThread((prev) => {
            if (!(thread.id in prev)) return prev;
            const next = { ...prev };
            delete next[thread.id];
            return next;
          });
          setSwarmUpdatedAtByThread((prev) => {
            if (!(thread.id in prev)) return prev;
            const next = { ...prev };
            delete next[thread.id];
            return next;
          });
        }
        if (res.swarm_overview) {
          const nextOverview = res.swarm_overview;
          setSwarmOverviewByThread((prev) => ({
            ...prev,
            [thread.id]: nextOverview,
          }));
        } else if (res.swarm_overview === null || (!after && res.found)) {
          setSwarmOverviewByThread((prev) => {
            if (!(thread.id in prev)) return prev;
            const next = { ...prev };
            delete next[thread.id];
            return next;
          });
        }
        // Only messages after the loaded tail are new. Opening a conversation
        // loads its history, and that alone mustn't move it in the list (OFF-177).
        recordLastTranscriptMessageAt(
          thread.id,
          transcriptActivityAt(res.messages, !needsFullHistory),
        );
        const longerReadFollows =
          needsFullHistory &&
          fetchLimit < FULL_TRANSCRIPT_LIMIT &&
          !deepHistoryBackfilledRef.current.has(thread.id) &&
          res.messages.length >= fetchLimit;
        const readTo = readToRef.current[thread.id];
        const cursor = lastTranscriptCursor(res.messages);
        if (cursor) readToRef.current[thread.id] = cursor;
        else if (res.reset) delete readToRef.current[thread.id];
        // Until the longer read is in, older messages would have nothing to join
        if (!longerReadFollows) {
          noteHistoryStart(thread.id, firstTranscriptId(res.messages), res.has_earlier);
        }
        // Synchronously confirm active optimistic turn BEFORE React 18 deferred updater
        // and without unconditionally wiping `sendErrorByThread` on polls with no optimistic bubble.
        const incomingConfirmed = res.messages.filter(
          (m) => !isLocalPlaceholderMessageId(m.id),
        );
        if (incomingConfirmed.length > 0) {
          confirmOptimisticIfMatched(thread.id, incomingConfirmed);
        }
        if (
          res.reset &&
          !needsFullHistory &&
          currentMsgs.some((m) => !isLocalPlaceholderMessageId(m.id))
        ) {
          setContextResetNoticeByThread((prev) =>
            prev[thread.id]
              ? prev
              : { ...prev, [thread.id]: formatContextResetNotice() },
          );
        }
        // Seed unresolved structured questions from fetched transcript if projected.
        const transcriptQuestions = extractPendingStructuredQuestionsFromTranscript(
          res.messages,
          Date.now(),
        );
        if (transcriptQuestions.length > 0) {
          setPendingStructuredQuestionsByThread((prev) => {
            const cur = prev[thread.id] ?? [];
            const byId = new Map(cur.map((q) => [q.requestId, q]));
            let changed = false;
            for (const q of transcriptQuestions) {
              if (!byId.has(q.requestId)) {
                byId.set(q.requestId, q);
                changed = true;
              }
            }
            return changed ? { ...prev, [thread.id]: Array.from(byId.values()) } : prev;
          });
        }
        if (res.messages.length > 0 || res.reset) {
          setTranscriptsByThread((prev) => {
            const existing = prev[thread.id] ?? [];
            const merged = res.reset
              ? applyTranscriptTail(
                  existing,
                  res.messages,
                  { readTo, reset: true },
                  roomFor(thread.id),
                )
              : after
                ? mergeTranscriptMessages(
                    existing,
                    // With the message it was read from, this is always the same file:
                    // a live message past it doesn't make it look like a new one
                    [...existing.filter((m) => m.id === after), ...res.messages],
                    roomFor(thread.id),
                  )
                : applyTranscriptTail(
                    existing,
                    res.messages,
                    { readTo, keepOverlapping: longerReadFollows },
                    roomFor(thread.id),
                  );
            if (merged === existing && thread.id in prev) {
              return prev;
            }
            const lastConfirmed = findLastConfirmedMessage(merged);
            const hasOptimistic = merged.some((m) =>
              m.id.startsWith("optimistic-"),
            );
            if (lastConfirmed) {
              if (transcriptTailRef.current[thread.id] !== lastConfirmed.id) {
                lastTailChangeAtRef.current[thread.id] = Date.now();
              }
              transcriptTailRef.current[thread.id] = lastConfirmed.id;
            }
            if (lastConfirmed && lastConfirmed.role === "agent" && !hasOptimistic) {
              setPendingTurnSinceByThread((p) => {
                if (!(thread.id in p)) return p;
                const next = { ...p };
                delete next[thread.id];
                return next;
              });
            }
            writeCachedTranscriptTail(thread.id, merged);
            void saveCachedTranscript(thread.id, merged);
            return { ...prev, [thread.id]: merged };
          });
        }

        // Silent Phase-2 backfill: when fast first-paint returned a full 24-message
        // window, pull the remaining older history (up to 200 messages) in the
        // background without blocking paint or showing a spinner.
        if (
          needsFullHistory &&
          fetchLimit < FULL_TRANSCRIPT_LIMIT &&
          !deepHistoryBackfilledRef.current.has(thread.id)
        ) {
          deepHistoryBackfilledRef.current.add(thread.id);
          if (longerReadFollows) {
            void getTerminalTranscript(targetMachineId, thread.id, {
              limit: FULL_TRANSCRIPT_LIMIT,
            })
              .then((fullRes) => {
                if (!fullRes?.messages?.length) return;
                noteHistoryStart(
                  thread.id,
                  firstTranscriptId(fullRes.messages),
                  fullRes.has_earlier,
                );
                const backfillCursor = lastTranscriptCursor(fullRes.messages);
                if (backfillCursor) {
                  const prevReadTo = readToRef.current[thread.id];
                  const prevParsed = prevReadTo ? parseOffsetId(prevReadTo) : null;
                  const nextParsed = parseOffsetId(backfillCursor);
                  if (
                    !prevParsed ||
                    (nextParsed && isOffsetIdLessThan(prevParsed, nextParsed))
                  ) {
                    readToRef.current[thread.id] = backfillCursor;
                  }
                }
                setTranscriptsByThread((prev) => {
                  const merged = applyTranscriptTail(
                    prev[thread.id] ?? [],
                    fullRes.messages,
                    { readTo: readToRef.current[thread.id] },
                    roomFor(thread.id),
                  );
                  if (merged === prev[thread.id]) return prev;
                  writeCachedTranscriptTail(thread.id, merged);
                  void saveCachedTranscript(thread.id, merged);
                  return { ...prev, [thread.id]: merged };
                });
              })
              .catch(() => {
                // Allow retry next time if background backfill failed transiently
                deepHistoryBackfilledRef.current.delete(thread.id);
                fullHistoryFetchedRef.current.delete(thread.id);
              });
          }
        }

        const isStructured = isStructuredSessionThread({
          threadId: thread.id,
          agentSessions: hubSnapshotRef.current?.agent_sessions,
          hubBots: hubBotsRef.current,
        });
        const snapshotStructuredStatus =
          hubSnapshotRef.current?.agent_sessions?.find(
            (s) => s.id === thread.id,
          )?.status ?? null;

        if (sessionView) {
          const canRewind = Boolean(sessionView.can_rewind);
          setCanRewindByThread((prev) =>
            Boolean(prev[thread.id]) === canRewind
              ? prev
              : { ...prev, [thread.id]: canRewind },
          );
          const bgReconcile = reconcileBackgroundWorkFromSessionView({
            currentUpdatedAtMs: backgroundWorkUpdatedAtByThreadRef.current[thread.id],
            requestStartedAtMs,
            isStructured,
            found: Boolean(sessionView.found),
            items: sessionView.background_work,
          });
          if (bgReconcile.action === "set") {
            const bgNow = Date.now();
            backgroundWorkUpdatedAtByThreadRef.current = {
              ...backgroundWorkUpdatedAtByThreadRef.current,
              [thread.id]: bgNow,
            };
            setBackgroundWorkByThread((prev) => ({
              ...prev,
              [thread.id]: bgReconcile.items,
            }));
            setBackgroundWorkUpdatedAtByThread((prev) => ({
              ...prev,
              [thread.id]: bgNow,
            }));
          } else if (bgReconcile.action === "clear") {
            const bgNow = Date.now();
            backgroundWorkUpdatedAtByThreadRef.current = {
              ...backgroundWorkUpdatedAtByThreadRef.current,
              [thread.id]: bgNow,
            };
            setBackgroundWorkByThread((prev) => {
              if (!(thread.id in prev)) return prev;
              const next = { ...prev };
              delete next[thread.id];
              return next;
            });
            setBackgroundWorkUpdatedAtByThread((prev) => ({
              ...prev,
              [thread.id]: bgNow,
            }));
          }
          if (isStructured) {
            let reconciledStatus: AgentSessionStatus | null = null;
            setStructuredStatusByThread((prev) => {
              const cur = prev[thread.id] ?? null;
              const nextEntry = reconcileStructuredStatusFromSessionView({
                current: cur,
                snapshotStatus: snapshotStructuredStatus,
                activity: sessionView.activity,
                requestStartedAtMs,
              });
              reconciledStatus = nextEntry?.status ?? null;
              if (!nextEntry || nextEntry === cur) return prev;
              return { ...prev, [thread.id]: nextEntry };
            });
            const effectiveAfterView =
              reconciledStatus ??
              reconcileStructuredStatusFromSessionView({
                current: structuredStatusByThreadRef.current[thread.id] ?? null,
                snapshotStatus: snapshotStructuredStatus,
                activity: sessionView.activity,
                requestStartedAtMs,
              })?.status ??
              null;
            if (effectiveAfterView === "idle") {
              sweepLiveToolsForThread(thread.id);
              setPendingTurnSinceByThread((p) => {
                const since = p[thread.id];
                if (since === undefined || since >= requestStartedAtMs) return p;
                const next = { ...p };
                delete next[thread.id];
                return next;
              });
            } else if (
              effectiveAfterView === "asked" &&
              (pendingStructuredQuestionsRef.current[thread.id]?.length ?? 0) === 0
            ) {
              seedPendingQuestionsFromEvents(targetMachineId, thread.id);
            }
          }
          const liveRun = sessionView.active_run ?? null;
          if (liveRun) {
            onHubSnapshot((prev) => {
              if (!prev) return prev;
              const prevRuns = prev.agent_runs ?? [];
              const idx = prevRuns.findIndex(
                (r) => r.id === liveRun.id || r.terminal_id === thread.id,
              );
              const nextRuns =
                idx >= 0
                  ? prevRuns.map((r, i) => (i === idx ? liveRun : r))
                  : [liveRun, ...prevRuns];
              return {
                ...prev,
                agent_runs: nextRuns,
              };
            });
          }
          if (
            liveRun &&
            liveRun.status !== "working" &&
            liveRun.status !== "starting"
          ) {
            setPendingTurnSinceByThread((p) => {
              const since = p[thread.id];
              if (since === undefined || since >= requestStartedAtMs) return p;
              const next = { ...p };
              delete next[thread.id];
              return next;
            });
          }
          const pendingItems = (sessionView.queued_prompts ?? []).filter(
            (item) => item.status === "queued",
          );
          setQueuedByThread((prev) => {
            const cur = prev[thread.id] ?? [];
            if (
              cur.length === pendingItems.length &&
              cur.every(
                (item, idx) =>
                  item.id === pendingItems[idx]?.id &&
                  item.body === pendingItems[idx]?.body &&
                  item.status === pendingItems[idx]?.status,
              )
            ) {
              return prev;
            }
            return {
              ...prev,
              [thread.id]: pendingItems,
            };
          });
          return;
        }

        if (
          isStructured &&
          snapshotStructuredStatus === "asked" &&
          (pendingStructuredQuestionsRef.current[thread.id]?.length ?? 0) === 0
        ) {
          seedPendingQuestionsFromEvents(targetMachineId, thread.id);
        }

        const [freshSnap, queueSnap] = await Promise.all([
          getBootstrap(getDeviceId()).catch(() => null),
          getTerminalPromptQueue(thread.id, opts?.signal).catch(() => null),
        ]);

        if (freshSnap) {
          onHubSnapshot(freshSnap);
          const liveRun = freshSnap.agent_runs?.find(
            (r) => r.terminal_id === thread.id || r.id === thread.id,
          );
          if (
            liveRun &&
            liveRun.status !== "working" &&
            liveRun.status !== "starting"
          ) {
            setPendingTurnSinceByThread((p) => {
              const since = p[thread.id];
              if (since === undefined || since >= requestStartedAtMs) return p;
              const next = { ...p };
              delete next[thread.id];
              return next;
            });
          }
        }

        if (queueSnap) {
          setQueuePausedByThread((prev) =>
            Boolean(prev[thread.id]) === Boolean(queueSnap.paused)
              ? prev
              : { ...prev, [thread.id]: Boolean(queueSnap.paused) },
          );
          const pendingItems = (queueSnap.items ?? []).filter(
            (item) => item.status === "queued",
          );
          setQueuedByThread((prev) => {
            const cur = prev[thread.id] ?? [];
            if (
              cur.length === pendingItems.length &&
              cur.every(
                (item, idx) =>
                  item.id === pendingItems[idx]?.id &&
                  item.body === pendingItems[idx]?.body &&
                  item.status === pendingItems[idx]?.status,
              )
            ) {
              return prev;
            }
            return {
              ...prev,
              [thread.id]: pendingItems,
            };
          });
        }
      } catch {
        // Terminal may not have a JSONL agent transcript yet, or Hub/Relay
        // transport is still reconnecting right after an OTA reload.
      } finally {
        if (opts?.initial) {
          setTranscriptLoadingId((cur) => (cur === thread.id ? null : cur));
        }
      }
    },
    [
      confirmOptimisticIfMatched,
      formatContextResetNotice,
      noteHistoryStart,
      onHubSnapshot,
      roomFor,
      seedPendingQuestionsFromEvents,
      setThreadReconciling,
      sweepLiveToolsForThread,
    ],
  );

  const hasHubSnapshot = Boolean(hubSnapshot);
  const findBotMachineIdForThread = useCallback(
    (
      bots: readonly TerminalBot[],
      threadId: string | null | undefined,
    ): string => {
      if (!threadId) return "";
      const bot = bots.find(
        (b) =>
          !b.archived_at &&
          (b.terminal_id === threadId ||
            b.structured_session_id === threadId ||
            Boolean(b.sessions?.some((s) => s.terminal_id === threadId))),
      );
      return bot?.machine_id ?? "";
    },
    [],
  );

  const resolvedActiveMachineId =
    activeThread?.machineId ||
    (activeThread?.id
      ? (hubSnapshot?.terminals?.find((t) => t.id === activeThread.id)
          ?.machine_id ??
        hubSnapshot?.agent_sessions?.find((s) => s.id === activeThread.id)
          ?.machine_id ??
        findBotMachineIdForThread(hubBots, activeThread.id))
      : "");

  // Subscribe to live WS `transcript_delta` push on `/ws/events` with SSE-style `after` cursor.
  useEffect(() => {
    if (!activeThread?.id || !resolvedActiveMachineId || !sendHubWsMessage || wsOpenGen === 0) {
      return;
    }
    const machineId = resolvedActiveMachineId;
    const terminalId = activeThread.id;
    const after = fullHistoryFetchedRef.current.has(terminalId)
      ? readToRef.current[terminalId]
      : undefined;
    sendHubWsMessage({
      type: "subscribe_transcript",
      machine_id: machineId,
      terminal_id: terminalId,
      ...(after ? { after } : {}),
    });
    return () => {
      sendHubWsMessage({
        type: "unsubscribe_transcript",
        machine_id: machineId,
        terminal_id: terminalId,
      });
    };
  }, [activeThread?.id, resolvedActiveMachineId, sendHubWsMessage, wsOpenGen]);

  // Subscribe to live WS `transcript_delta` push on `/ws/events` with SSE-style `after` cursor
  // for any additional threads currently open in Multi-Pane Command Grid cells.
  const extraVisibleEntries = useMemo(() => {
    const out: { thread: LocalAgentTaskRecord; machineId: string }[] = [];
    const seen = new Set<string>();
    if (activeThread?.id) seen.add(activeThread.id);
    for (const thread of extraVisibleThreads) {
      if (!thread?.id || seen.has(thread.id)) continue;
      const machineId =
        thread.machineId ||
        hubSnapshot?.terminals?.find((t) => t.id === thread.id)?.machine_id ||
        hubSnapshot?.agent_sessions?.find((s) => s.id === thread.id)
          ?.machine_id ||
        findBotMachineIdForThread(hubBots, thread.id);
      if (!machineId) continue;
      seen.add(thread.id);
      out.push({ thread, machineId });
    }
    return out;
  }, [
    activeThread?.id,
    extraVisibleThreads,
    findBotMachineIdForThread,
    hubBots,
    hubSnapshot?.agent_sessions,
    hubSnapshot?.terminals,
  ]);

  const extraVisibleSubKey = extraVisibleEntries
    .map((e) => `${e.machineId}:${e.thread.id}`)
    .join("|");
  const extraVisibleEntriesRef = useRef(extraVisibleEntries);
  extraVisibleEntriesRef.current = extraVisibleEntries;

  useEffect(() => {
    if (!sendHubWsMessage || wsOpenGen === 0 || !extraVisibleSubKey) {
      return;
    }
    const targets = extraVisibleEntriesRef.current.map(({ thread, machineId }) => ({
      machineId,
      terminalId: thread.id,
    }));
    for (const target of targets) {
      const after = fullHistoryFetchedRef.current.has(target.terminalId)
        ? readToRef.current[target.terminalId]
        : undefined;
      sendHubWsMessage({
        type: "subscribe_transcript",
        machine_id: target.machineId,
        terminal_id: target.terminalId,
        ...(after ? { after } : {}),
      });
    }
    return () => {
      for (const target of targets) {
        sendHubWsMessage({
          type: "unsubscribe_transcript",
          machine_id: target.machineId,
          terminal_id: target.terminalId,
        });
      }
    };
  }, [extraVisibleSubKey, sendHubWsMessage, wsOpenGen]);

  // Hydrate full transcript history for newly mounted extra visible grid cells
  // so every cell immediately renders complete messages instead of waiting for a delta.
  useEffect(() => {
    if (!extraVisibleSubKey) return;
    for (const { thread, machineId } of extraVisibleEntriesRef.current) {
      if (!transcriptLoadedRef.current.has(thread.id)) {
        void pollActiveTranscript(thread, {
          initial: false,
          machineIdOverride: machineId,
        });
      }
    }
  }, [extraVisibleSubKey, pollActiveTranscript, wsOpenGen]);

  // Safety-net 3s refresh ONLY for extra visible grid threads with an active in-flight turn.
  const hasExtraInFlight = extraVisibleEntries.some(({ thread }) => {
    if (pendingTurnSinceByThread[thread.id] != null) return true;
    const msgs = transcriptsByThread[thread.id];
    const last = msgs?.[msgs.length - 1];
    if (last?.role === "tool" || last?.role === "user") return true;
    return Boolean(
      hubSnapshot?.agent_runs?.some(
        (r) =>
          r.terminal_id === thread.id &&
          (r.status === "working" || r.status === "starting"),
      ),
    );
  });

  useEffect(() => {
    if (!hasExtraInFlight || !extraVisibleSubKey) return;
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      for (const { thread, machineId } of extraVisibleEntriesRef.current) {
        void pollActiveTranscript(thread, {
          initial: false,
          machineIdOverride: machineId,
        });
      }
    }, 3000);
    return () => window.clearInterval(timer);
  }, [extraVisibleSubKey, hasExtraInFlight, pollActiveTranscript]);

  // Client-side SWR cache powered by TanStack Query:
  // - Idle threads: ZERO polling (`refetchInterval: false`), instant cache hits,
  //   revalidates on window refocus / reconnect / Hub WS state transitions.
  // - Active in-flight turn: 3s silent safety-net revalidation (auto-stops the
  //   moment the reply arrives and clears `busy`, in case mobile WS drops a delta).
  const activeThreadRef = useRef(activeThread);
  activeThreadRef.current = activeThread;

  const activeThreadMsgs = activeThread?.id
    ? (transcriptsByThread[activeThread.id] ?? [])
    : [];
  const lastActiveMsg = activeThreadMsgs[activeThreadMsgs.length - 1];

  const activeStructuredStatus = activeThread?.id
    ? resolveEffectiveStructuredStatus({
        liveEntry: structuredStatusByThread[activeThread.id],
        snapshotStatus:
          hubSnapshot?.agent_sessions?.find((s) => s.id === activeThread.id)
            ?.status ?? null,
        hubSnapshotFetchedAtMs: effectiveHubSnapshotFetchedAtMs,
      })
    : null;

  const isActiveTurnInFlight = Boolean(
    activeThread?.id &&
      (pendingTurnSinceByThread[activeThread.id] != null ||
        activeStructuredStatus === "working" ||
        activeStructuredStatus === "starting" ||
        lastActiveMsg?.role === "tool" ||
        lastActiveMsg?.role === "user" ||
        hubSnapshot?.agent_runs?.some(
          (r) =>
            r.terminal_id === activeThread.id &&
            (r.status === "working" || r.status === "starting"),
        )),
  );

  const hasActiveWaitingRun = Boolean(
    activeThread?.id &&
      hubSnapshot?.agent_runs?.some(
        (r) =>
          r.terminal_id === activeThread.id &&
          !r.ended_at_ms &&
          (r.status === "waiting" ||
            Boolean(r.request && !r.request.answer_sent_at_ms)),
      ),
  );

  const transcriptRefetchInterval = resolveTranscriptRefetchInterval({
    active: Boolean(activeThread?.id && resolvedActiveMachineId),
    inFlight: isActiveTurnInFlight,
    hasWaitingRun: hasActiveWaitingRun,
  });

  const queryMachineId = resolvedActiveMachineId;
  const queryThreadId = activeThread?.id ?? "";
  const transcriptQuery = useQuery(
    {
      queryKey: odkQueryKeys.transcript(
        queryMachineId || "__none__",
        queryThreadId || "__none__",
      ),
      enabled: Boolean(queryThreadId && queryMachineId),
      staleTime: 15_000,
      gcTime: 10 * 60_000,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
      refetchInterval: transcriptRefetchInterval,
      refetchIntervalInBackground: false,
      retry: 2,
      retryDelay: 600,
      queryFn: async ({ signal }) => {
        const current = activeThreadRef.current;
        if (!current || current.id !== queryThreadId) return null;
        await pollActiveTranscript(current, {
          initial: false,
          signal,
          machineIdOverride: queryMachineId || undefined,
        });
        return Date.now();
      },
    },
    odkQueryClient,
  );

  // Swarm & BackgroundWork deadline expiry tick: schedule a single exact timeout for
  // the earliest working Swarm helper or non-cron BackgroundWork expiry so stale items
  // stop spinning automatically without polling.
  useEffect(() => {
    const now = Date.now();
    const earliestSwarm = getEarliestSwarmExpiryDeadlineMs(
      swarmMembersByThread,
      swarmUpdatedAtByThread,
      now,
    );
    const earliestBg = getEarliestBackgroundWorkExpiryDeadlineMs(
      backgroundWorkByThread,
      backgroundWorkUpdatedAtByThread,
      now,
    );
    const earliest =
      earliestSwarm !== null && earliestBg !== null
        ? Math.min(earliestSwarm, earliestBg)
        : (earliestSwarm ?? earliestBg);
    if (earliest === null || typeof window === "undefined") return;
    const delayMs = Math.max(100, earliest - now + 50);
    const timer = window.setTimeout(() => {
      setSwarmExpiryTick((t) => t + 1);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [
    backgroundWorkByThread,
    backgroundWorkUpdatedAtByThread,
    swarmExpiryTick,
    swarmMembersByThread,
    swarmUpdatedAtByThread,
  ]);

  // Monitor `hubSnapshot.agent_sessions` updates to:
  // 1. Detect fresh reconstructed provider sessions (`acp_session_id` change).
  // 2. Sweep orphaned `live-tool-*` placeholders & clear pending questions on terminal states.
  // 3. Clear `reconcilingByThread` once a fresh snapshot arrives.
  useEffect(() => {
    const sessions = hubSnapshot?.agent_sessions;
    if (!sessions) return;
    for (const session of sessions) {
      const sid = session.id;
      if (!sid) continue;
      setThreadReconciling(sid, false);
      const nextAcp =
        typeof session.acp_session_id === "string"
          ? session.acp_session_id.trim()
          : "";
      if (nextAcp) {
        const prevAcp = lastAcpSessionIdByThreadRef.current[sid];
        if (prevAcp && prevAcp !== nextAcp) {
          setContextResetNoticeByThread((prev) =>
            prev[sid] ? prev : { ...prev, [sid]: formatContextResetNotice() },
          );
        }
        lastAcpSessionIdByThreadRef.current[sid] = nextAcp;
      }
      if (
        session.status === "idle" ||
        session.status === "error" ||
        session.status === "disconnected"
      ) {
        sweepLiveToolsForThread(sid);
      }
      if (session.status === "error" || session.status === "disconnected") {
        setPendingStructuredQuestionsByThread((prev) => {
          const cur = prev[sid];
          if (!cur || cur.length === 0) return prev;
          const next = { ...prev };
          delete next[sid];
          return next;
        });
      } else if (
        session.status === "asked" &&
        (pendingStructuredQuestionsRef.current[sid]?.length ?? 0) === 0 &&
        session.machine_id
      ) {
        seedPendingQuestionsFromEvents(session.machine_id, sid);
      }
    }
  }, [
    formatContextResetNotice,
    hubSnapshot?.agent_sessions,
    seedPendingQuestionsFromEvents,
    setThreadReconciling,
    sweepLiveToolsForThread,
  ]);

  const markReconcilingForResync = useCallback(() => {
    setStructuredStatusByThread({});
    lastBotEventSeqByThreadRef.current = {};
    const active = activeThreadRef.current;
    if (active?.id) {
      setThreadReconciling(active.id, true);
    }
    for (const entry of extraVisibleEntriesRef.current) {
      if (entry.thread.id) {
        setThreadReconciling(entry.thread.id, true);
      }
    }
  }, [setThreadReconciling]);

  // When WS connects/reconnects (e.g. after OTA reload or sleep/wake):
  // - Clear stale `structuredStatusByThread` and `lastBotEventSeqByThreadRef`
  // - Trigger immediate Hub resync + mark active threads reconciling
  // - Invalidate active transcript query so any missed messages are fetched cleanly.
  const prevWsOpenGenRef = useRef(wsOpenGen);
  useEffect(() => {
    const visibleThreadIds: string[] = [];
    if (activeThreadRef.current?.id) {
      visibleThreadIds.push(activeThreadRef.current.id);
    }
    for (const entry of extraVisibleEntriesRef.current) {
      if (entry.thread.id) visibleThreadIds.push(entry.thread.id);
    }
    const plan = computeWsReconnectReset({
      prevWsOpenGen: prevWsOpenGenRef.current,
      nextWsOpenGen: wsOpenGen,
      visibleThreadIds,
    });
    if (!plan) return;
    prevWsOpenGenRef.current = wsOpenGen;
    setStructuredStatusByThread(plan.structuredStatusByThread);
    lastBotEventSeqByThreadRef.current = plan.lastBotEventSeqByThread;
    for (const tid of plan.reconcilingThreadIds) {
      setThreadReconciling(tid, true);
    }
    if (plan.shouldResyncHub) {
      onWsReconnectRef.current?.();
    }
    if (!activeThread?.id || !resolvedActiveMachineId) return;
    void odkQueryClient.invalidateQueries({
      queryKey: odkQueryKeys.transcript(
        resolvedActiveMachineId,
        activeThread.id,
      ),
    });
  }, [activeThread?.id, resolvedActiveMachineId, setThreadReconciling, wsOpenGen]);

  // Lightweight background tail poller (limit=6) for actively working non-active
  // threads so sidebar rows show real live tool calls & progress instead of a generic fallback.
  useEffect(() => {
    const runs = hubSnapshot?.agent_runs;
    const terminals = hubSnapshot?.terminals;
    if (!runs || runs.length === 0) return;

    const termMap = new Map((terminals ?? []).map((t) => [t.id, t]));
    const now = Date.now();
    const candidates: Array<{ machineId: string; terminalId: string; updatedAt: number }> = [];
    const seen = new Set<string>();

    for (const run of runs) {
      if (run.ended_at_ms) continue;
      if (run.status !== "working" && run.status !== "starting") continue;
      const tid = run.terminal_id;
      if (!tid || tid === activeThread?.id || seen.has(tid)) continue;
      const term = termMap.get(tid);
      // Never poll terminals that are not currently live/reachable on the machine
      // (closed or hibernated terminals otherwise trigger repeated Hub "no terminal" RPCs).
      if (!term || term.reachable === false) continue;
      const latestMs = Math.max(run.updated_at_ms, term.last_activity_ms ?? 0);
      if (now - latestMs > 5 * 60_000) continue;
      const machineId = term.machine_id || run.machine_id;
      if (!machineId) continue;
      seen.add(tid);
      candidates.push({ machineId, terminalId: tid, updatedAt: latestMs });
    }

    if (candidates.length === 0) return;
    candidates.sort((a, b) => b.updatedAt - a.updatedAt);
    const targets = candidates.slice(0, 4);

    let cancelled = false;
    const missingInRun = new Set<string>();
    const pollTails = async () => {
      const hidden =
        typeof document !== "undefined" &&
        document.visibilityState === "hidden";
      if (hidden) return;
      const nowMs = Date.now();
      await Promise.all(
        targets.map(async ({ machineId, terminalId }) => {
          if (
            shouldSkipBackgroundTailPoll({
              threadId: terminalId,
              lastDeltaAtByThread: lastDeltaAtByThreadRef.current,
              nowMs,
              isDocumentHidden: hidden,
              missingThreads: missingInRun,
            })
          ) {
            return;
          }
          try {
            const resp = await getTerminalTranscript(machineId, terminalId, {
              limit: 6,
            });
            if (cancelled) return;
            if (!resp?.found) {
              missingInRun.add(terminalId);
              return;
            }
            if (!Array.isArray(resp.messages)) return;
            setBackgroundTailByThread((prev) => {
              const cur = prev[terminalId];
              const next = resp.messages;
              if (
                cur &&
                cur.length === next.length &&
                cur[cur.length - 1]?.id === next[next.length - 1]?.id &&
                cur[cur.length - 1]?.text === next[next.length - 1]?.text
              ) {
                return prev;
              }
              return { ...prev, [terminalId]: next };
            });
          } catch {
            // Stop hammering a terminal that disappeared mid-interval until snapshot updates.
            missingInRun.add(terminalId);
          }
        }),
      );
    };

    void pollTails();
    const timer = window.setInterval(() => {
      void pollTails();
    }, 6_000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeThread?.id, hubSnapshot?.agent_runs, hubSnapshot?.terminals]);

  // Also ensure `transcriptLoadingId` mirrors TanStack Query's true initial-pending
  // state (only when no cached data exists yet — never flashes during background refocus!).
  const effectiveTranscriptLoadingId =
    activeThread &&
    resolvedActiveMachineId &&
    transcriptQuery.isPending &&
    (transcriptsByThread[activeThread.id]?.length ?? 0) === 0 &&
    !transcriptLoadedRef.current.has(activeThread.id)
      ? activeThread.id
      : transcriptLoadingId;

  const resolveThreadAgentActivity = useCallback(
    (thread: LocalAgentTaskRecord | null): ChatAgentActivity => {
      const botSleepState = resolveThreadSleepState(hubBots, thread?.id);
      return computeThreadAgentActivity({
        thread,
        transcriptsByThread,
        backgroundTailByThread,
        pendingTurnSinceByThread,
        sendingByThread,
        sendErrorByThread,
        unconfirmedTextByThread,
        stoppingByThread,
        interruptedAtByThread,
        answeredQuestions,
        hubSnapshot,
        hubSnapshotFetchedAtMs: effectiveHubSnapshotFetchedAtMs,
        botSleepState,
        structuredStatusByThread,
        swarmMembersByThread,
        swarmUpdatedAtByThread,
        pendingStructuredQuestionsByThread,
        isZh,
      });
    },
    [
      answeredQuestions,
      backgroundTailByThread,
      effectiveHubSnapshotFetchedAtMs,
      hubBots,
      hubSnapshot,
      interruptedAtByThread,
      isZh,
      pendingStructuredQuestionsByThread,
      pendingTurnSinceByThread,
      sendErrorByThread,
      sendingByThread,
      stoppingByThread,
      structuredStatusByThread,
      swarmExpiryTick,
      swarmMembersByThread,
      swarmUpdatedAtByThread,
      transcriptsByThread,
      unconfirmedTextByThread,
    ],
  );

  // Real-time WebSocket streaming for structured `agent_sessions` via `botEvents`:
  // - `agent_session_event`: streams `user_message`, `agent_message_chunk`,
  //   `tool_call` / `tool_call_update` directly into the chat thread at 0ms,
  //   and triggers an immediate canonical poll on `turn_ended` / `error` so
  //   on-disk `<byte>:<block>` messages + usage cleanly replace `live-*` placeholders.
  // - `agent_session_updated`: updates activity state immediately (`working` /
  //   `starting` / `idle` / `asked`) so the Thinking indicator flips with 0ms lag.
  const handleBotSyncEvent = useCallback(
    (ev: BotSyncEvent) => {
      const now = Date.now();
      if (
        ev.type === "agent_session_updated" ||
        ev.type === "agent_session_created"
      ) {
        const session = ev.session;
        if (!session?.id) return;
        const sessionId = session.id;
        const nextStatus = session.status as AgentSessionStatus;
        setThreadReconciling(sessionId, false);
        const nextAcp =
          typeof session.acp_session_id === "string"
            ? session.acp_session_id.trim()
            : "";
        if (nextAcp) {
          const prevAcp = lastAcpSessionIdByThreadRef.current[sessionId];
          if (prevAcp && prevAcp !== nextAcp) {
            setContextResetNoticeByThread((prev) =>
              prev[sessionId]
                ? prev
                : { ...prev, [sessionId]: formatContextResetNotice() },
            );
          }
          lastAcpSessionIdByThreadRef.current[sessionId] = nextAcp;
        }
        setStructuredStatusByThread((prev) => {
          const cur = prev[sessionId];
          if (cur?.status === nextStatus && now - cur.updatedAtMs < 500) {
            return prev;
          }
          return {
            ...prev,
            [sessionId]: { status: nextStatus, updatedAtMs: now },
          };
        });
        if (session.current_model_id) {
          const modelId = session.current_model_id;
          setUsageByThread((prev) => {
            const cur = prev[sessionId];
            if (cur?.model === modelId) return prev;
            return {
              ...prev,
              [sessionId]: { ...(cur ?? {}), model: modelId },
            };
          });
        }
        if (
          nextStatus === "idle" ||
          nextStatus === "error" ||
          nextStatus === "disconnected"
        ) {
          sweepLiveToolsForThread(sessionId);
        }
        if (nextStatus === "error" || nextStatus === "disconnected") {
          setPendingStructuredQuestionsByThread((prev) => {
            const cur = prev[sessionId];
            if (!cur || cur.length === 0) return prev;
            const reduced = reducePendingStructuredQuestionsForStatus(
              cur,
              nextStatus,
            );
            if (reduced === cur) return prev;
            const next = { ...prev };
            if (reduced.length === 0) delete next[sessionId];
            else next[sessionId] = reduced;
            return next;
          });
        } else if (
          nextStatus === "asked" &&
          (pendingStructuredQuestionsRef.current[sessionId]?.length ?? 0) === 0 &&
          session.machine_id
        ) {
          seedPendingQuestionsFromEvents(session.machine_id, sessionId);
        }
        if (
          nextStatus === "idle" ||
          nextStatus === "asked" ||
          nextStatus === "error" ||
          nextStatus === "disconnected"
        ) {
          setPendingTurnSinceByThread((prev) => {
            if (!(sessionId in prev)) return prev;
            const next = { ...prev };
            delete next[sessionId];
            return next;
          });
          clearUnconfirmedWatchdog(sessionId);
        }
        // `PrecisionLiveBridge` owns merging `agent_session_created/updated` into
        // `hubSnapshot.agent_sessions` via a functional updater — do not duplicate it here.
        return;
      }

      if (ev.type === "agent_session_destroyed") {
        const sessionId = ev.session_id;
        if (!sessionId) return;
        delete lastBotEventSeqByThreadRef.current[sessionId];
        delete lastAcpSessionIdByThreadRef.current[sessionId];
        setThreadReconciling(sessionId, false);
        sweepLiveToolsForThread(sessionId);
        setStructuredStatusByThread((prev) => {
          if (!(sessionId in prev)) return prev;
          const next = { ...prev };
          delete next[sessionId];
          return next;
        });
        setPendingStructuredQuestionsByThread((prev) => {
          if (!(sessionId in prev)) return prev;
          const next = { ...prev };
          delete next[sessionId];
          return next;
        });
        setBackgroundWorkByThread((prev) => {
          if (!(sessionId in prev)) return prev;
          const next = { ...prev };
          delete next[sessionId];
          return next;
        });
        setBackgroundWorkUpdatedAtByThread((prev) => {
          if (!(sessionId in prev)) return prev;
          const next = { ...prev };
          delete next[sessionId];
          return next;
        });
        return;
      }

      if (ev.type === "agent_session_rewound") {
        const sessionId = ev.session_id;
        if (!sessionId) return;
        const cutBeforeSeq = ev.cut_before_seq;
        const lastEventSeq = ev.last_event_seq;
        if (typeof lastEventSeq === "number" && Number.isFinite(lastEventSeq)) {
          const prevSeq = lastBotEventSeqByThreadRef.current[sessionId] ?? 0;
          lastBotEventSeqByThreadRef.current[sessionId] = Math.max(
            prevSeq,
            lastEventSeq,
          );
        }
        const pendingFollowup = turnEndedPollTimersRef.current[sessionId];
        if (pendingFollowup !== undefined) {
          window.clearTimeout(pendingFollowup);
          delete turnEndedPollTimersRef.current[sessionId];
        }
        setThreadReconciling(sessionId, false);
        delete readToRef.current[sessionId];
        fullHistoryFetchedRef.current.delete(sessionId);
        delete getActiveOptimisticMap()[sessionId];
        clearUnconfirmedWatchdog(sessionId);
        void deleteCachedTranscript(sessionId);
        persistOptimisticTurn(sessionId, null);

        setTranscriptsByThread((prev) => {
          const existing = prev[sessionId];
          if (!existing) return prev;
          const next = applyAgentSessionRewound(existing, cutBeforeSeq);
          const last = next[next.length - 1];
          if (last) {
            transcriptTailRef.current[sessionId] = last.id;
          } else {
            delete transcriptTailRef.current[sessionId];
          }
          if (next === existing) return prev;
          return { ...prev, [sessionId]: next };
        });
        setBackgroundTailByThread((prev) => {
          const existing = prev[sessionId];
          if (!existing) return prev;
          const next = applyAgentSessionRewound(existing, cutBeforeSeq);
          if (next === existing) return prev;
          return { ...prev, [sessionId]: next };
        });
        setPendingStructuredQuestionsByThread((prev) => {
          if (!(sessionId in prev)) return prev;
          const next = { ...prev };
          delete next[sessionId];
          return next;
        });
        delete backgroundWorkUpdatedAtByThreadRef.current[sessionId];
        setBackgroundWorkByThread((prev) => {
          if (!(sessionId in prev)) return prev;
          const next = { ...prev };
          delete next[sessionId];
          return next;
        });
        setBackgroundWorkUpdatedAtByThread((prev) => {
          if (!(sessionId in prev)) return prev;
          const next = { ...prev };
          delete next[sessionId];
          return next;
        });
        setPendingTurnSinceByThread((prev) => {
          if (!(sessionId in prev)) return prev;
          const next = { ...prev };
          delete next[sessionId];
          return next;
        });
        setUnconfirmedTextByThread((prev) => {
          if (!(sessionId in prev)) return prev;
          const next = { ...prev };
          delete next[sessionId];
          return next;
        });
        setQueuedByThread((prev) => {
          if (!(sessionId in prev)) return prev;
          const next = { ...prev };
          delete next[sessionId];
          return next;
        });
        setStructuredStatusByThread((prev) => {
          const cur = prev[sessionId];
          if (cur?.status === "idle") return prev;
          return {
            ...prev,
            [sessionId]: { status: "idle", updatedAtMs: now },
          };
        });

        const active = activeThreadRef.current;
        const extraMatch = extraVisibleEntriesRef.current.find(
          (e) => e.thread.id === sessionId,
        );
        const targetThread: LocalAgentTaskRecord | null =
          active?.id === sessionId ? active : extraMatch?.thread ?? null;
        if (targetThread) {
          const machineOverride =
            targetThread.machineId ||
            hubSnapshotRef.current?.agent_sessions?.find(
              (s) => s.id === sessionId,
            )?.machine_id ||
            findBotMachineIdForThread(hubBotsRef.current, sessionId) ||
            undefined;
          void pollActiveTranscript(targetThread, {
            initial: false,
            machineIdOverride: machineOverride,
          });
        }
        return;
      }

      if (ev.type !== "agent_session_event") return;
      const sessionId = ev.session_id;
      if (!sessionId || !ev.event || typeof ev.event !== "object") return;

      // Guard against duplicate seq replay on WS reconnect.
      if (
        typeof ev.seq === "number" &&
        Number.isFinite(ev.seq) &&
        ev.seq > 0
      ) {
        const prevSeq = lastBotEventSeqByThreadRef.current[sessionId] ?? 0;
        if (ev.seq <= prevSeq) return;
        lastBotEventSeqByThreadRef.current[sessionId] = ev.seq;
      }

      setThreadReconciling(sessionId, false);

      // Always track unified `background_work` snapshots (Claude/Codex/Antigravity)
      // even for background threads so Sidebar live activity & drawers stay live.
      const bgWorkItems = extractBackgroundWorkFromEvent(ev.event);
      if (bgWorkItems !== null) {
        backgroundWorkUpdatedAtByThreadRef.current = {
          ...backgroundWorkUpdatedAtByThreadRef.current,
          [sessionId]: now,
        };
        setBackgroundWorkByThread((prev) => {
          if (bgWorkItems.length === 0) {
            if (!(sessionId in prev)) return prev;
            const next = { ...prev };
            delete next[sessionId];
            return next;
          }
          return { ...prev, [sessionId]: bgWorkItems };
        });
        setBackgroundWorkUpdatedAtByThread((prev) => ({
          ...prev,
          [sessionId]: now,
        }));
        return;
      }

      // Always maintain pending structured questions regardless of whether the
      // thread is currently active in the main pane so switching threads shows them immediately.
      setPendingStructuredQuestionsByThread((prev) => {
        const cur = prev[sessionId] ?? [];
        const reduced = reducePendingStructuredQuestions(cur, ev.event, now);
        if (reduced === cur) return prev;
        const next = { ...prev };
        if (reduced.length === 0) delete next[sessionId];
        else next[sessionId] = reduced;
        return next;
      });

      const active = activeThreadRef.current;
      const extraMatch = extraVisibleEntriesRef.current.find(
        (e) => e.thread.id === sessionId,
      );
      const isTracked =
        active?.id === sessionId ||
        Boolean(extraMatch) ||
        sessionId in transcriptsByThreadRef.current;

      if (!isTracked) {
        const quick = applyStructuredSessionEvent({
          existing: [],
          seq: ev.seq,
          event: ev.event,
          missedSinceMs: ev.missed_since_ms,
          nowMs: now,
        });
        if (quick.impliedStatus) {
          const implied = quick.impliedStatus;
          setStructuredStatusByThread((prev) =>
            prev[sessionId]?.status === implied
              ? prev
              : { ...prev, [sessionId]: { status: implied, updatedAtMs: now } },
          );
        }
        if (quick.contextResetNotice) {
          setContextResetNoticeByThread((prev) => ({
            ...prev,
            [sessionId]: formatContextResetNotice(quick.contextResetNotice),
          }));
        }
        return;
      }

      lastDeltaAtByThreadRef.current[sessionId] = now;
      wsLiveThreadsRef.current.add(sessionId);
      transcriptLoadedRef.current.add(sessionId);
      recordLastTranscriptMessageAt(sessionId, now);
      setTranscriptLoadedByThread((prev) =>
        prev[sessionId] ? prev : { ...prev, [sessionId]: true },
      );
      setTranscriptLoadingId((cur) => (cur === sessionId ? null : cur));

      let shouldPollCanonical = false;
      let impliedStatus: AgentSessionStatus | undefined;
      let confirmedOptimistic = false;
      let errorMessage: string | undefined;
      let contextResetNotice: string | undefined;

      setTranscriptsByThread((prev) => {
        const existing = prev[sessionId] ?? [];
        const reduced = applyStructuredSessionEvent({
          existing,
          seq: ev.seq,
          event: ev.event,
          missedSinceMs: ev.missed_since_ms,
          nowMs: now,
          maxMessages: roomFor(sessionId),
        });
        shouldPollCanonical = reduced.shouldPollCanonical;
        impliedStatus = reduced.impliedStatus;
        confirmedOptimistic = Boolean(reduced.confirmedOptimistic);
        errorMessage = reduced.errorMessage;
        contextResetNotice = reduced.contextResetNotice;
        if (!reduced.changed) return prev;
        lastTailChangeAtRef.current[sessionId] = now;
        return { ...prev, [sessionId]: reduced.messages };
      });

      // Mirror the live streaming event into `backgroundTailByThread` for sidebar previews.
      setBackgroundTailByThread((prev) => {
        const existing = prev[sessionId] ?? [];
        const reduced = applyStructuredSessionEvent({
          existing,
          seq: ev.seq,
          event: ev.event,
          missedSinceMs: ev.missed_since_ms,
          nowMs: now,
          maxMessages: 6,
        });
        if (!reduced.changed) return prev;
        return { ...prev, [sessionId]: reduced.messages };
      });

      // Fallback inspect on the event directly in case React batches the state updater
      // asynchronously (React 18+ concurrent mode may defer updater execution).
      const directProbe = applyStructuredSessionEvent({
        existing: transcriptsByThreadRef.current[sessionId] ?? [],
        seq: ev.seq,
        event: ev.event,
        nowMs: now,
      });
      shouldPollCanonical = shouldPollCanonical || directProbe.shouldPollCanonical;
      impliedStatus = impliedStatus ?? directProbe.impliedStatus;
      confirmedOptimistic =
        confirmedOptimistic || Boolean(directProbe.confirmedOptimistic);
      errorMessage = errorMessage ?? directProbe.errorMessage;
      contextResetNotice = contextResetNotice ?? directProbe.contextResetNotice;

      if (confirmedOptimistic) {
        delete getActiveOptimisticMap()[sessionId];
        clearUnconfirmedWatchdog(sessionId);
        persistOptimisticTurn(sessionId, null);
        setSendErrorByThread((errPrev) =>
          errPrev[sessionId] ? { ...errPrev, [sessionId]: null } : errPrev,
        );
        setUnconfirmedTextByThread((uPrev) => {
          if (!(sessionId in uPrev)) return uPrev;
          const next = { ...uPrev };
          delete next[sessionId];
          return next;
        });
      }

      if (contextResetNotice) {
        setContextResetNoticeByThread((prev) => ({
          ...prev,
          [sessionId]: formatContextResetNotice(contextResetNotice),
        }));
      }

      if (impliedStatus) {
        const nextStatus = impliedStatus;
        setStructuredStatusByThread((prev) =>
          prev[sessionId]?.status === nextStatus
            ? prev
            : { ...prev, [sessionId]: { status: nextStatus, updatedAtMs: now } },
        );
        if (
          nextStatus === "idle" ||
          nextStatus === "asked" ||
          nextStatus === "error"
        ) {
          setPendingTurnSinceByThread((prev) => {
            if (!(sessionId in prev)) return prev;
            const next = { ...prev };
            delete next[sessionId];
            return next;
          });
        }
      }

      if (errorMessage) {
        setSendErrorByThread((prev) => ({
          ...prev,
          [sessionId]: errorMessage!,
        }));
      }

      if (shouldPollCanonical) {
        const targetThread: LocalAgentTaskRecord | null =
          active?.id === sessionId
            ? active
            : extraMatch?.thread ?? null;
        if (targetThread) {
          const machineOverride =
            targetThread.machineId ||
            hubSnapshotRef.current?.agent_sessions?.find(
              (s) => s.id === sessionId,
            )?.machine_id ||
            findBotMachineIdForThread(hubBotsRef.current, sessionId) ||
            undefined;
          void pollActiveTranscript(targetThread, {
            initial: false,
            machineIdOverride: machineOverride,
          });
          // Short follow-up poll ONLY if temporary `live-*` messages remain
          // (handles minor disk JSONL flush lag after `turn_ended`).
          const prevFollowup = turnEndedPollTimersRef.current[sessionId];
          if (prevFollowup !== undefined) {
            window.clearTimeout(prevFollowup);
          }
          turnEndedPollTimersRef.current[sessionId] = window.setTimeout(() => {
            delete turnEndedPollTimersRef.current[sessionId];
            const latestMsgs = transcriptsByThreadRef.current[sessionId] ?? [];
            if (latestMsgs.some((m) => isSyntheticLiveMessageId(m.id))) {
              const latestActive = activeThreadRef.current;
              const pollTarget =
                latestActive?.id === sessionId ? latestActive : targetThread;
              void pollActiveTranscript(pollTarget, {
                initial: false,
                machineIdOverride: machineOverride,
              });
            }
          }, 450);
        }
      }
    },
    [
      clearUnconfirmedWatchdog,
      findBotMachineIdForThread,
      formatContextResetNotice,
      pollActiveTranscript,
      roomFor,
      seedPendingQuestionsFromEvents,
      setThreadReconciling,
      sweepLiveToolsForThread,
    ],
  );

  useEffect(() => {
    return subscribeBotSyncEvents(handleBotSyncEvent);
  }, [handleBotSyncEvent]);

  const sendPromptToLiveTerminal = useCallback(
    async (
      targetThread: LocalAgentTaskRecord,
      text: string,
      opts?: { forceSteer?: boolean },
    ): Promise<boolean> => {
      setInterruptedAtByThread((prev) => {
        if (!(targetThread.id in prev)) return prev;
        const next = { ...prev };
        delete next[targetThread.id];
        return next;
      });
      setSendErrorByThread((prev) => {
        if (!prev[targetThread.id]) return prev;
        const next = { ...prev };
        delete next[targetThread.id];
        return next;
      });
      setUnconfirmedTextByThread((prev) => {
        if (!(targetThread.id in prev)) return prev;
        const next = { ...prev };
        delete next[targetThread.id];
        return next;
      });
      const activity = resolveThreadAgentActivity(targetThread);
      const runsAtSend = hubSnapshotRef.current?.agent_runs;
      const hasAnyMessages =
        (transcriptsByThreadRef.current[targetThread.id]?.length ?? 0) > 0;
      const shouldQueue =
        activity.busy &&
        !activity.sending &&
        !opts?.forceSteer &&
        (hasAnyMessages ||
          Boolean(activity.waking) ||
          pendingTurnSinceByThread[targetThread.id] != null);

      const resolvedMachineId =
        targetThread.machineId ||
        hubSnapshotRef.current?.terminals?.find((t) => t.id === targetThread.id)
          ?.machine_id ||
        hubSnapshotRef.current?.agent_sessions?.find(
          (s) => s.id === targetThread.id,
        )?.machine_id ||
        findBotMachineIdForThread(hubBotsRef.current, targetThread.id);

      const isStructuredSession = isStructuredSessionThread({
        threadId: targetThread.id,
        agentSessions: hubSnapshotRef.current?.agent_sessions,
        hubBots: hubBotsRef.current,
      });

      const sentAt = Date.now();
      const trimmedSent = text.trim();
      const isInstantSlash = isInstantControlSlashCommand(trimmedSent);
      const optimisticId = `optimistic-send-${sentAt}`;
      let appendedOptimistic = false;

      // 0ms optimistic send: append the user bubble and arm Thinking state
      // IMMEDIATELY before awaiting network calls so mobile/desktop taps feel
      // instantaneous instead of freezing 1-3s waiting for HTTP round-trips.
      if (!shouldQueue && !isInstantSlash && trimmedSent) {
        const optMsg: TerminalTranscriptMessage = {
          id: optimisticId,
          role: "user",
          text: trimmedSent,
          at_ms: sentAt,
        };
        const existingNow = transcriptsByThreadRef.current[targetThread.id] ?? [];
        const preview = appendOptimisticUserMessage(existingNow, optMsg);
        if (preview.appended) {
          appendedOptimistic = true;
          getActiveOptimisticMap()[targetThread.id] = optMsg;
          persistOptimisticTurn(targetThread.id, {
            id: optimisticId,
            text: trimmedSent,
            at_ms: sentAt,
          });
          setTranscriptsByThread((prev) => {
            const cur = prev[targetThread.id] ?? [];
            const res = appendOptimisticUserMessage(cur, optMsg);
            return res.appended
              ? { ...prev, [targetThread.id]: res.messages }
              : prev;
          });
        }
        setPendingTurnSinceByThread((prev) => ({
          ...prev,
          [targetThread.id]: sentAt,
        }));
        recordLastTranscriptMessageAt(targetThread.id, sentAt);
      }

      const rollbackOptimisticSend = () => {
        if (appendedOptimistic) {
          appendedOptimistic = false;
          if (getActiveOptimisticMap()[targetThread.id]?.id === optimisticId) {
            delete getActiveOptimisticMap()[targetThread.id];
          }
          clearUnconfirmedWatchdog(targetThread.id);
          setTranscriptsByThread((prev) => {
            const cur = prev[targetThread.id];
            if (!cur) return prev;
            const next = removeOptimisticUserMessage(cur, optimisticId);
            return next === cur ? prev : { ...prev, [targetThread.id]: next };
          });
          persistOptimisticTurn(targetThread.id, null);
        }
        setPendingTurnSinceByThread((prev) => {
          if (prev[targetThread.id] !== sentAt) return prev;
          const next = { ...prev };
          delete next[targetThread.id];
          return next;
        });
      };

      setSendingByThread((prev) => ({ ...prev, [targetThread.id]: true }));
      try {
        if (shouldQueue) {
          const snap = await enqueueTerminalPrompt(targetThread.id, text);
          setQueuePausedByThread((prev) => ({
            ...prev,
            [targetThread.id]: Boolean(snap?.paused),
          }));
          setQueuedByThread((prev) => ({
            ...prev,
            [targetThread.id]: (snap.items ?? []).filter(
              (item) => item.status === "queued",
            ),
          }));
          return true;
        }

        const deviceId = getDeviceId();
        // Structured `agent_sessions` have no PTY keyboard lock — skip the extra
        // `requestControl` round-trip completely!
        if (resolvedMachineId && !isStructuredSession) {
          try {
            await requestControl(resolvedMachineId, deviceId);
          } catch {
            // Best-effort
          }
        }
        const prevQueuedIds = new Set(
          (queuedByThreadRef.current[targetThread.id] ?? []).map((i) => i.id),
        );
        let steerSnap: Awaited<ReturnType<typeof steerTerminalPrompt>> | null =
          null;
        try {
          steerSnap = await steerTerminalPrompt(targetThread.id, text, deviceId);
          recordLastTranscriptMessageAt(targetThread.id, Date.now());
        } catch (err) {
          const kind = classifySteerError(err);
          if (kind === "control_conflict" && resolvedMachineId) {
            // Control lease may have been held by another device or dropped on reconnect;
            // explicitly re-acquire control and retry steer once — NEVER enqueue a 409
            // control conflict as "busy".
            await requestControl(resolvedMachineId, deviceId);
            steerSnap = await steerTerminalPrompt(
              targetThread.id,
              text,
              deviceId,
            );
            recordLastTranscriptMessageAt(targetThread.id, Date.now());
          } else if (kind === "busy") {
            rollbackOptimisticSend();
            const snap = await enqueueTerminalPrompt(targetThread.id, text);
            setQueuePausedByThread((prev) => ({
              ...prev,
              [targetThread.id]: Boolean(snap?.paused),
            }));
            setQueuedByThread((prev) => ({
              ...prev,
              [targetThread.id]: (snap.items ?? []).filter(
                (item) => item.status === "queued",
              ),
            }));
            return true;
          } else {
            throw err;
          }
        }

        if (steerSnap) {
          setQueuePausedByThread((prev) => ({
            ...prev,
            [targetThread.id]: Boolean(steerSnap?.paused),
          }));
          const nextQueued = (steerSnap.items ?? []).filter(
            (item) => item.status === "queued",
          );
          const queuedForWake = nextQueued.some(
            (item) => !prevQueuedIds.has(item.id),
          );
          if (queuedForWake) {
            // Hub queued the prompt and triggered WakeTerminal for a hibernated/waking Bot
            // or sub-session. Track these IDs so client-side auto-drain never cancels them
            // before `TerminalPromptReady` flushes them on Hub.
            for (const item of nextQueued) {
              if (!prevQueuedIds.has(item.id)) {
                wakeQueuedItemIdsRef.current.add(item.id);
              }
            }
            if (prevQueuedIds.size > 0) {
              // Prior queued items already exist — roll back our optimistic bubble so
              // the queue strip owns display cleanly.
              rollbackOptimisticSend();
            } else {
              // Keep the already-appended optimistic bubble (no duplicate!) and clear
              // `pendingTurnSince` so we don't arm a premature 15s watchdog while waking.
              setPendingTurnSinceByThread((prev) => {
                if (prev[targetThread.id] !== sentAt) return prev;
                const next = { ...prev };
                delete next[targetThread.id];
                return next;
              });
            }
            setQueuedByThread((prev) => ({
              ...prev,
              [targetThread.id]: nextQueued,
            }));
            onWakeTriggeredRef.current?.();
            return true;
          }
        }

        if (isInstantSlash) {
          // Local CLI control slash commands (e.g. `/effort medium`, `/model ...`)
          // execute immediately without generating an LLM assistant reply turn.
          // Do not enter the "Thinking..." pending state or arm the unconfirmed
          // turn watchdog, otherwise the thread stays falsely busy and traps the
          // user's next message in the queue.
          window.setTimeout(() => {
            void pollActiveTranscript(targetThread, { initial: false });
          }, 400);
          return true;
        }
        const prevTimer = unconfirmedTimersRef.current[targetThread.id];
        if (prevTimer !== undefined) {
          window.clearTimeout(prevTimer);
        }
        const optId = optimisticId;
        unconfirmedTimersRef.current[targetThread.id] = window.setTimeout(() => {
          delete unconfirmedTimersRef.current[targetThread.id];
          // Synchronous guard: if the optimistic turn was already confirmed or
          // cancelled via Stop before React flushed state, do NOT fire the watchdog.
          if (getActiveOptimisticMap()[targetThread.id]?.id !== optId) {
            return;
          }
          const currentMsgs = transcriptsByThreadRef.current[targetThread.id] ?? [];
          const stillUnconfirmed = currentMsgs.some((m) => m.id === optId);
          const effectiveStatus = resolveEffectiveStructuredStatus({
            liveEntry: structuredStatusByThreadRef.current[targetThread.id],
            snapshotStatus:
              hubSnapshotRef.current?.agent_sessions?.find(
                (s) => s.id === targetThread.id,
              )?.status ?? null,
            hubSnapshotFetchedAtMs: effectiveHubSnapshotFetchedAtMsRef.current,
          });
          const structuredActive =
            isStructuredSession &&
            (effectiveStatus === "working" || effectiveStatus === "starting");
          const received =
            structuredActive ||
            runVouchesForSentMessage({
              terminalId: targetThread.id,
              busyAtSend: activity.busy,
              runsAtSend,
              runsNow: hubSnapshotRef.current?.agent_runs,
            });
          if (stillUnconfirmed && !received) {
            delete getActiveOptimisticMap()[targetThread.id];
            setPendingTurnSinceByThread((prev) => {
              if (!(targetThread.id in prev)) return prev;
              const next = { ...prev };
              delete next[targetThread.id];
              return next;
            });
            setUnconfirmedTextByThread((prev) => ({
              ...prev,
              [targetThread.id]: text,
            }));
            setSendErrorByThread((prev) => ({
              ...prev,
              [targetThread.id]: isZhRef.current
                ? "消息可能未被终端接收（终端长时间空闲、刚重连或停留在交互弹窗），可点击重试或打开终端查看。"
                : "Message may not have reached the terminal (idle, reconnected, or waiting at a prompt). Click Retry or open Terminal.",
            }));
          }
        }, 15_000);
        window.setTimeout(() => {
          void pollActiveTranscript(targetThread, { initial: false });
        }, 200);
        window.setTimeout(() => {
          void pollActiveTranscript(targetThread, { initial: false });
        }, 550);
        window.setTimeout(() => {
          void pollActiveTranscript(targetThread, { initial: false });
        }, 1100);
        window.setTimeout(() => {
          void pollActiveTranscript(targetThread, { initial: false });
        }, 1900);
        return true;
      } catch (err) {
        rollbackOptimisticSend();
        setSendErrorByThread((prev) => ({
          ...prev,
          [targetThread.id]: formatSendErrorMessage(err, isZhRef.current),
        }));
        return false;
      } finally {
        setSendingByThread((prev) => {
          if (!(targetThread.id in prev)) return prev;
          const next = { ...prev };
          delete next[targetThread.id];
          return next;
        });
      }
    },
    [
      clearUnconfirmedWatchdog,
      findBotMachineIdForThread,
      pendingTurnSinceByThread,
      pollActiveTranscript,
      resolveThreadAgentActivity,
    ],
  );

  const ingestTerminalQueueUpdate = useCallback(
    (snapshot: Pick<TerminalQueueSnapshot, "terminal_id" | "paused" | "items">) => {
      const tid = snapshot.terminal_id;
      if (!tid) return;
      const nextPaused = Boolean(snapshot.paused);
      setQueuePausedByThread((prev) =>
        Boolean(prev[tid]) === nextPaused ? prev : { ...prev, [tid]: nextPaused },
      );
      const pendingItems = (snapshot.items ?? []).filter(
        (item) => item.status === "queued",
      );
      setQueuedByThread((prev) => {
        const cur = prev[tid] ?? [];
        if (
          cur.length === pendingItems.length &&
          cur.every(
            (item, idx) =>
              item.id === pendingItems[idx]?.id &&
              item.body === pendingItems[idx]?.body &&
              item.status === pendingItems[idx]?.status,
          )
        ) {
          return prev;
        }
        return {
          ...prev,
          [tid]: pendingItems,
        };
      });
    },
    [],
  );

  // Auto-drain queued prompts for CLI agents without Hub agent_run completion hooks (e.g. agy)
  const activeAgentActivity = resolveThreadAgentActivity(activeThread);
  const activeQueued = activeThread
    ? (queuedByThread[activeThread.id] ?? [])
    : [];
  const activeQueuePaused = activeThread
    ? Boolean(queuePausedByThread[activeThread.id])
    : false;
  const activeBotSleepState = resolveThreadSleepState(
    hubBots,
    activeThread?.id,
  );
  const activeIsStructuredSession = isStructuredSessionThread({
    threadId: activeThread?.id,
    agentSessions: hubSnapshot?.agent_sessions,
    hubBots,
  });

  useEffect(() => {
    const head = activeQueued[0];
    if (
      !shouldAutoDrainPromptQueue({
        hasActiveThread: Boolean(activeThread),
        busy: activeAgentActivity.busy,
        queuedCount: activeQueued.length,
        paused: activeQueuePaused,
        botSleepState: activeBotSleepState,
        headIsWakeQueued: Boolean(head && wakeQueuedItemIdsRef.current.has(head.id)),
        isStructuredSession: activeIsStructuredSession,
      }) ||
      !activeThread ||
      !head
    ) {
      return;
    }
    if (autoDrainedIdsRef.current.has(head.id)) return;
    autoDrainedIdsRef.current.add(head.id);

    setQueuedByThread((prev) => ({
      ...prev,
      [activeThread.id]: (prev[activeThread.id] ?? []).filter(
        (it) => it.id !== head.id,
      ),
    }));
    // Atomically claim the queued item from Hub before steering so two open
    // clients (e.g. desktop + phone) can never double-send the same prompt.
    void (async () => {
      if (!head.id.startsWith("local-queue-")) {
        try {
          await removeQueuedTerminalPrompt(activeThread.id, head.id);
        } catch {
          // Already claimed/removed by another client or Hub — do not re-send.
          return;
        }
      }
      // Read live ref (never stale React closure) after awaiting Hub removal.
      const recentMsgs = transcriptsByThreadRef.current[activeThread.id] ?? [];
      if (hasConfirmedRecentUserPrompt(recentMsgs, head.body, Date.now())) {
        return;
      }

      const ok = await sendPromptToLiveTerminal(activeThread, head.body, {
        forceSteer: true,
      });
      if (!ok) {
        // Pause queue locally on failure to stop infinite pop->fail->re-enqueue loops.
        setQueuePausedByThread((prev) => ({
          ...prev,
          [activeThread.id]: true,
        }));
        // Re-enqueue so a transient Hub/relay failure during auto-drain never silently drops the message.
        try {
          const snap = await enqueueTerminalPrompt(activeThread.id, head.body);
          setQueuedByThread((prev) => ({
            ...prev,
            [activeThread.id]: (snap.items ?? []).filter(
              (item) => item.status === "queued",
            ),
          }));
        } catch {
          // Error is already surfaced via sendErrorByThread; queue remains paused.
        }
      }
    })();
  }, [
    activeAgentActivity.busy,
    activeBotSleepState,
    activeIsStructuredSession,
    activeQueuePaused,
    activeQueued,
    activeThread,
    sendPromptToLiveTerminal,
  ]);

  const steerQueuedItem = useCallback(
    (thread: LocalAgentTaskRecord, itemId: string, body: string) => {
      setQueuedByThread((prev) => ({
        ...prev,
        [thread.id]: (prev[thread.id] ?? []).filter((it) => it.id !== itemId),
      }));
      void (async () => {
        if (!itemId.startsWith("local-queue-")) {
          try {
            await removeQueuedTerminalPrompt(thread.id, itemId);
          } catch {
            return;
          }
        }
        await sendPromptToLiveTerminal(thread, body, { forceSteer: true });
      })();
    },
    [sendPromptToLiveTerminal],
  );

  const removeQueuedItem = useCallback(
    (thread: LocalAgentTaskRecord, itemId: string) => {
      setQueuedByThread((prev) => ({
        ...prev,
        [thread.id]: (prev[thread.id] ?? []).filter((it) => it.id !== itemId),
      }));
      if (!itemId.startsWith("local-queue-")) {
        void removeQueuedTerminalPrompt(thread.id, itemId).catch(() => {});
      }
    },
    [],
  );

  const interruptThread = useCallback(
    async (thread: LocalAgentTaskRecord) => {
      // Clear any armed 15s optimistic watchdog immediately so Stop never
      // triggers a stale "Message may not have reached the terminal" error later.
      delete getActiveOptimisticMap()[thread.id];
      clearUnconfirmedWatchdog(thread.id);
      persistOptimisticTurn(thread.id, null);
      // Keep the Stop button + inline pill visibly in "Stopping…" state while
      // the Esc / cancel signal is actively delivered over WS.
      setStoppingByThread((prev) => ({ ...prev, [thread.id]: true }));
      setPendingTurnSinceByThread((prev) => {
        if (!(thread.id in prev)) return prev;
        const next = { ...prev };
        delete next[thread.id];
        return next;
      });

      const deviceId = getDeviceId();
      const snap = hubSnapshotRef.current;
      const liveTerm = (snap?.terminals ?? []).find((t) => t.id === thread.id);
      const liveSession = (snap?.agent_sessions ?? []).find(
        (s) => s.id === thread.id,
      );
      const machineId =
        thread.machineId ||
        liveTerm?.machine_id ||
        liveSession?.machine_id ||
        findBotMachineIdForThread(hubBotsRef.current, thread.id) ||
        "";

      if (machineId) {
        // 1. If this thread is a structured agent_session (or structured Bot session),
        //    acquire the control lease and cancel directly via the structured cancel API —
        //    do NOT spend 4s opening a PTY WebSocket that does not exist for structured sessions.
        const isAgentSession = isStructuredSessionThread({
          threadId: thread.id,
          agentSessions: snap?.agent_sessions,
          hubBots: hubBotsRef.current,
        });
        if (isAgentSession) {
          try {
            await requestControl(machineId, deviceId).catch(() => {});
            await cancelBotSession(machineId, thread.id, deviceId);
          } catch {
            // Best-effort structured cancel.
          }
        } else {
          // 2. Send Escape (\x1b) over a one-shot terminal WS to cleanly cancel PTY CLI agents (agy/claude/codex).
          // Send promptly after attach opens (and repeat once 150ms later so tmux escape-time never eats it).
          try {
            await requestControl(machineId, deviceId).catch(() => {});
            await new Promise<void>((resolve) => {
              const ws = openSocket(terminalWsUrl(machineId, thread.id, deviceId));
              ws.binaryType = "arraybuffer";
              let sent = false;
              let done = false;
              let openDelay: ReturnType<typeof setTimeout> | undefined;
              let secondEsc: ReturnType<typeof setTimeout> | undefined;
              let closeDelay: ReturnType<typeof setTimeout> | undefined;
              const finish = () => {
                if (done) return;
                done = true;
                clearTimeout(hardTimer);
                if (openDelay) clearTimeout(openDelay);
                if (secondEsc) clearTimeout(secondEsc);
                if (closeDelay) clearTimeout(closeDelay);
                ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
                try {
                  ws.close();
                } catch {
                  // Ignore close errors.
                }
                resolve();
              };
              const sendEsc = () => {
                if (sent || done) return;
                sent = true;
                try {
                  ws.send(JSON.stringify({ type: "input", data: "\x1b" }));
                } catch {
                  finish();
                  return;
                }
                secondEsc = setTimeout(() => {
                  if (done) return;
                  try {
                    ws.send(JSON.stringify({ type: "input", data: "\x1b" }));
                  } catch {
                    // Ignore if already closed
                  }
                  closeDelay = setTimeout(finish, 260);
                }, 160);
              };
              const hardTimer = setTimeout(finish, 4000);
              ws.onerror = ws.onclose = finish;
              ws.onopen = () => {
                openDelay = setTimeout(sendEsc, 150);
              };
              ws.onmessage = () => {
                sendEsc();
              };
            });
          } catch {
            // Best-effort interrupt.
          }
        }
      }

      setStoppingByThread((prev) => {
        if (!(thread.id in prev)) return prev;
        const next = { ...prev };
        delete next[thread.id];
        return next;
      });
      setInterruptedAtByThread((prev) => ({
        ...prev,
        [thread.id]: Date.now(),
      }));

      window.setTimeout(() => {
        void pollActiveTranscript(thread, { initial: false });
      }, 450);
      window.setTimeout(() => {
        void pollActiveTranscript(thread, { initial: false });
      }, 1300);
    },
    [
      clearUnconfirmedWatchdog,
      findBotMachineIdForThread,
      pollActiveTranscript,
    ],
  );

  const answerStructuredQuestion = useCallback(
    async (
      threadId: string,
      requestId: string,
      optionId?: string,
      text?: string,
    ): Promise<void> => {
      const cleanThreadId = threadId.trim();
      const cleanRequestId = requestId.trim();
      if (!cleanThreadId || !cleanRequestId) return;
      const snap = hubSnapshotRef.current;
      const active = activeThreadRef.current;
      const extraMatch = extraVisibleEntriesRef.current.find(
        (e) => e.thread.id === cleanThreadId,
      );
      const machineId =
        snap?.agent_sessions?.find((s) => s.id === cleanThreadId)?.machine_id ||
        findBotMachineIdForThread(hubBotsRef.current, cleanThreadId) ||
        (active?.id === cleanThreadId ? active.machineId : "") ||
        extraMatch?.machineId ||
        "";
      if (!machineId) {
        throw new Error(
          isZhRef.current
            ? "未找到该会话所属电脑，无法提交回复"
            : "Could not resolve machine for this session",
        );
      }
      const deviceId = getDeviceId() || undefined;
      const payload = {
        request_id: cleanRequestId,
        ...(optionId !== undefined ? { option_id: optionId } : {}),
        ...(text !== undefined ? { text } : {}),
        ...(deviceId ? { device_id: deviceId } : {}),
      };
      if (deviceId) {
        await requestControl(machineId, deviceId).catch(() => {});
      }
      try {
        await answerBotSession(machineId, cleanThreadId, payload);
      } catch (err) {
        const kind = classifySteerError(err);
        if (kind === "control_conflict" && deviceId) {
          await requestControl(machineId, deviceId);
          await answerBotSession(machineId, cleanThreadId, payload);
        } else {
          throw err;
        }
      }
      setPendingStructuredQuestionsByThread((prev) => {
        const cur = prev[cleanThreadId];
        if (!cur || cur.length === 0) return prev;
        const remaining = cur.filter((q) => q.requestId !== cleanRequestId);
        if (remaining.length === cur.length) return prev;
        const next = { ...prev };
        if (remaining.length === 0) delete next[cleanThreadId];
        else next[cleanThreadId] = remaining;
        return next;
      });
      setStructuredStatusByThread((prev) => ({
        ...prev,
        [cleanThreadId]: { status: "working", updatedAtMs: Date.now() },
      }));
      const pollTarget =
        active?.id === cleanThreadId ? active : extraMatch?.thread ?? null;
      if (pollTarget) {
        window.setTimeout(() => {
          void pollActiveTranscript(pollTarget, {
            initial: false,
            machineIdOverride: machineId,
          });
        }, 450);
      }
    },
    [findBotMachineIdForThread, pollActiveTranscript],
  );

  const sendRawTerminalKeystrokes = useCallback(
    async (
      machineId: string,
      terminalId: string,
      steps: readonly { data: string; delayAfterMs: number }[],
    ) => {
      if (!machineId || steps.length === 0) return;
      const deviceId = getDeviceId();
      const agentKeys = keystrokeStepsToAgentKeys(steps);
      if (agentKeys && agentKeys.length > 0) {
        await requestControl(machineId, deviceId).catch(() => {});
        try {
          await sendTerminalKeys(terminalId, agentKeys, deviceId);
          return;
        } catch (err) {
          const status =
            err && typeof err === "object" && "status" in err
              ? Number((err as { status?: unknown }).status)
              : 0;
          const msg = err instanceof Error ? err.message : String(err);
          const canFallbackToWs =
            status === 404 ||
            status === 405 ||
            status === 501 ||
            (status === 503 && /TUI navigation keys/i.test(msg));
          if (!canFallbackToWs) {
            throw err;
          }
        }
      }
      await deliverTerminalKeystrokes({
        steps,
        prepareControl: () => requestControl(machineId, deviceId),
        openSocket: () =>
          openSocket(terminalWsUrl(machineId, terminalId, deviceId)),
      });
    },
    [],
  );

  /**
   * Recall (撤回) one of the person's messages: the Hub restarts the agent on its session
   * cut just before it. On success the message and everything after it leave the
   * transcript here too (the kept messages keep their ids, so a merge alone would keep
   * them) and the transcript is read again from the start. Resolves with the Hub's
   * error text when it refused.
   */
  const recallMessage = useCallback(
    async (
      thread: LocalAgentTaskRecord,
      message: TerminalTranscriptMessage,
      options?: { revertFiles?: boolean },
    ): Promise<
      | { ok: true; filesRestored?: boolean; portable?: boolean }
      | { ok: false; error: string }
      | null
    > => {
      const machineId =
        thread.machineId ||
        (hubSnapshotRef.current?.terminals ?? []).find((t) => t.id === thread.id)
          ?.machine_id ||
        (hubSnapshotRef.current?.agent_sessions ?? []).find(
          (s) => s.id === thread.id,
        )?.machine_id ||
        findBotMachineIdForThread(hubBotsRef.current, thread.id);
      if (recallingMessageIdByThread[thread.id]) return null;
      setRecallingMessageIdByThread((prev) => ({
        ...prev,
        [thread.id]: message.id,
      }));
      let rewindResult: TerminalRewindResult;
      try {
        const deviceId = getDeviceId();
        if (machineId) {
          await requestControl(machineId, deviceId).catch(() => {});
        }
        rewindResult = await rewindTerminalMessage(
          thread.id,
          message.id,
          message.text,
          deviceId,
          Boolean(options?.revertFiles),
        );
      } catch (err) {
        return {
          ok: false,
          error: formatRecallErrorMessage(err, isZhRef.current),
        };
      } finally {
        setRecallingMessageIdByThread((prev) => {
          if (!(thread.id in prev)) return prev;
          const next = { ...prev };
          delete next[thread.id];
          return next;
        });
      }

      setTranscriptsByThread((prev) => {
        const current = prev[thread.id] ?? [];
        const index = current.findIndex((m) => m.id === message.id);
        if (index < 0) return prev;
        const kept = current.slice(0, index);
        const last = kept[kept.length - 1];
        if (last) {
          transcriptTailRef.current[thread.id] = last.id;
        } else {
          delete transcriptTailRef.current[thread.id];
        }
        return { ...prev, [thread.id]: kept };
      });
      setBackgroundTailByThread((prev) => {
        const current = prev[thread.id];
        if (!current) return prev;
        const index = current.findIndex((m) => m.id === message.id);
        if (index < 0) return prev;
        return { ...prev, [thread.id]: current.slice(0, index) };
      });
      delete readToRef.current[thread.id];
      fullHistoryFetchedRef.current.delete(thread.id);
      delete getActiveOptimisticMap()[thread.id];
      clearUnconfirmedWatchdog(thread.id);
      void deleteCachedTranscript(thread.id);
      persistOptimisticTurn(thread.id, null);
      delete backgroundWorkUpdatedAtByThreadRef.current[thread.id];
      setBackgroundWorkByThread((prev) => {
        if (!(thread.id in prev)) return prev;
        const next = { ...prev };
        delete next[thread.id];
        return next;
      });
      setBackgroundWorkUpdatedAtByThread((prev) => {
        if (!(thread.id in prev)) return prev;
        const next = { ...prev };
        delete next[thread.id];
        return next;
      });
      setPendingStructuredQuestionsByThread((prev) => {
        if (!(thread.id in prev)) return prev;
        const next = { ...prev };
        delete next[thread.id];
        return next;
      });
      setQueuedByThread((prev) => {
        if (!(thread.id in prev)) return prev;
        const next = { ...prev };
        delete next[thread.id];
        return next;
      });
      setPendingTurnSinceByThread((prev) => {
        if (!(thread.id in prev)) return prev;
        const next = { ...prev };
        delete next[thread.id];
        return next;
      });
      setUnconfirmedTextByThread((prev) => {
        if (!(thread.id in prev)) return prev;
        const next = { ...prev };
        delete next[thread.id];
        return next;
      });
      // The agent is starting again on the new session: read it once it is up
      void pollActiveTranscript(thread, { initial: false });
      window.setTimeout(() => {
        void pollActiveTranscript(thread, { initial: false });
      }, 2500);
      return {
        ok: true,
        filesRestored: rewindResult.files_restored,
        portable: rewindResult.portable,
      };
    },
    [clearUnconfirmedWatchdog, pollActiveTranscript, recallingMessageIdByThread],
  );

  const submitQuestions = useCallback(
    async (
      thread: LocalAgentTaskRecord,
      msgId: string,
      questions: readonly TerminalTranscriptQuestion[],
      answers: readonly QuestionAnswerSelection[],
    ) => {
      if (questions.length === 0 || answers.length === 0) return;

      const submittedAt = Date.now();
      setAnsweredQuestions((prev) => {
        const next = { ...prev };
        answers.forEach((ans, idx) => {
          next[`${msgId}:${idx}`] = ans.label;
        });
        return next;
      });
      setAnsweredQuestionAt((prev) => ({
        ...prev,
        [msgId]: prev[msgId] ?? submittedAt,
      }));
      setQuestionErrorByMsgId((prev) =>
        prev[msgId] ? { ...prev, [msgId]: null } : prev,
      );

      const liveTerm = (hubSnapshot?.terminals ?? []).find(
        (t) => t.id === thread.id,
      );
      const matchingRun = (hubSnapshot?.agent_runs ?? []).find(
        (r) => r.terminal_id === thread.id,
      );
      const machineId = thread.machineId || liveTerm?.machine_id || "";
      const resolvedAgentKind =
        matchingRun?.agent ||
        (thread.agentKind && thread.agentKind !== "terminal"
          ? thread.agentKind
          : undefined);
      const steps = buildQuestionKeystrokes(questions, answers, {
        agentKind: resolvedAgentKind,
      });

      if (machineId && steps.length > 0) {
        const now = Date.now();
        setPendingTurnSinceByThread((prev) => ({
          ...prev,
          [thread.id]: now,
        }));
        try {
          await sendRawTerminalKeystrokes(machineId, thread.id, steps);
        } catch (err) {
          // Delivery failed even after retry — surface recovery buttons and reason
          // immediately instead of waiting for the stall timeout.
          const detail =
            err instanceof Error ? err.message.trim() : String(err || "").trim();
          setQuestionErrorByMsgId((prev) => ({
            ...prev,
            [msgId]: detail || "Terminal keystroke delivery failed",
          }));
          setAnsweredQuestionAt((prev) => ({
            ...prev,
            [msgId]: 1,
          }));
        }

        window.setTimeout(() => {
          void pollActiveTranscript(thread, { initial: false });
        }, 500);
        window.setTimeout(() => {
          void pollActiveTranscript(thread, { initial: false });
        }, 1400);
        window.setTimeout(() => {
          void pollActiveTranscript(thread, { initial: false });
        }, 2800);
        return;
      }

      // Fallback when no live PTY terminal is attached (e.g. non-PTY session).
      const combined = answers.map((a) => a.label).join("\n");
      void sendPromptToLiveTerminal(thread, combined, { forceSteer: true });
    },
    [
      hubSnapshot?.agent_runs,
      hubSnapshot?.terminals,
      pollActiveTranscript,
      sendPromptToLiveTerminal,
      sendRawTerminalKeystrokes,
    ],
  );

  const nudgeQuestionConfirm = useCallback(
    async (thread: LocalAgentTaskRecord) => {
      const liveTerm = (hubSnapshot?.terminals ?? []).find(
        (t) => t.id === thread.id,
      );
      const machineId = thread.machineId || liveTerm?.machine_id || "";
      if (!machineId) return;
      setPendingTurnSinceByThread((prev) => ({
        ...prev,
        [thread.id]: Date.now(),
      }));
      try {
        await sendRawTerminalKeystrokes(machineId, thread.id, [
          { data: "\r", delayAfterMs: 450 },
        ]);
      } catch {
        // Best-effort confirmation nudge
      }
      window.setTimeout(() => {
        void pollActiveTranscript(thread, { initial: false });
      }, 600);
      window.setTimeout(() => {
        void pollActiveTranscript(thread, { initial: false });
      }, 1800);
    },
    [hubSnapshot?.terminals, pollActiveTranscript, sendRawTerminalKeystrokes],
  );

  const seedOptimisticTurn = useCallback(
    (threadId: string, promptText: string) => {
      const trimmed = promptText.trim();
      if (!threadId || !trimmed) return;
      const now = Date.now();
      recordLastTranscriptMessageAt(threadId, now);
      const optimisticMsg: TerminalTranscriptMessage = {
        id: `optimistic-assign-${now}`,
        role: "user",
        text: trimmed,
        at_ms: now,
      };
      transcriptLoadedRef.current.add(threadId);
      setTranscriptLoadedByThread((prev) =>
        prev[threadId] ? prev : { ...prev, [threadId]: true },
      );
      setTranscriptLoadingId((cur) => (cur === threadId ? null : cur));
      setTranscriptsByThread((prev) => {
        const existing = prev[threadId] ?? [];
        if (
          existing.some(
            (m) =>
              m.role === "user" &&
              matchesOptimisticUserPrompt(m.text, trimmed),
          )
        ) {
          return prev;
        }
        getActiveOptimisticMap()[threadId] = optimisticMsg;
        persistOptimisticTurn(threadId, {
          id: optimisticMsg.id,
          text: trimmed,
          at_ms: now,
        });
        return {
          ...prev,
          [threadId]: [...existing, optimisticMsg],
        };
      });
      setPendingTurnSinceByThread((prev) => ({
        ...prev,
        [threadId]: now,
      }));
    },
    [],
  );

  /** The messages before the first one on screen. Resolves to whether there were any. */
  const loadEarlierMessages = useCallback(
    async (thread: LocalAgentTaskRecord): Promise<boolean> => {
      const threadId = thread.id;
      const first = firstTranscriptId(transcriptsByThreadRef.current[threadId] ?? []);
      const start = historyStartRef.current[threadId];
      if (!thread.machineId || !first || !start || start.firstId === first) return false;
      if (loadingEarlierRef.current.has(threadId)) return false;
      loadingEarlierRef.current.add(threadId);
      setEarlierStatusByThread((prev) => ({ ...prev, [threadId]: "loading" }));
      let failed = false;
      try {
        const res = await getTerminalTranscript(thread.machineId, threadId, {
          before: first,
          limit: FULL_TRANSCRIPT_LIMIT,
        });
        if (res.reset || res.has_earlier === undefined) {
          // The agent moved to another file, or the computer's Offdesk to an older one:
          // read the end again, which also says what can be loaded
          setHistoryStartByThread((prev) => {
            const { [threadId]: _, ...rest } = prev;
            return rest;
          });
          fullHistoryFetchedRef.current.delete(threadId);
          return false;
        }
        noteHistoryStart(threadId, firstTranscriptId(res.messages) ?? first, res.has_earlier);
        if (res.messages.length === 0) return false;
        earlierCountRef.current[threadId] =
          (earlierCountRef.current[threadId] ?? 0) + res.messages.length;
        setTranscriptsByThread((prev) => {
          const existing = prev[threadId] ?? [];
          // Replaced meanwhile: these no longer come right before it
          if (firstTranscriptId(existing) !== first) return prev;
          return { ...prev, [threadId]: [...res.messages, ...existing] };
        });
        return true;
      } catch {
        failed = true;
        return false;
      } finally {
        loadingEarlierRef.current.delete(threadId);
        setEarlierStatusByThread((prev) => {
          const { [threadId]: _, ...rest } = prev;
          return failed ? { ...rest, [threadId]: "failed" } : rest;
        });
      }
    },
    [noteHistoryStart],
  );

  /** Whether older messages can be loaded, and how that is going. */
  const earlierMessagesStatus = useCallback(
    (threadId: string): EarlierMessagesStatus => {
      const start = historyStartByThread[threadId];
      const first = firstTranscriptId(transcriptsByThread[threadId] ?? []);
      if (!start || !first || start.firstId === first) return "none";
      return earlierStatusByThread[threadId] ?? "ready";
    },
    [earlierStatusByThread, historyStartByThread, transcriptsByThread],
  );

  const clearThreadTranscript = useCallback((threadId: string) => {
    setTranscriptsByThread((prev) => {
      if (!(threadId in prev)) return prev;
      const next = { ...prev };
      delete next[threadId];
      return next;
    });
    setBackgroundTailByThread((prev) => {
      if (!(threadId in prev)) return prev;
      const next = { ...prev };
      delete next[threadId];
      return next;
    });
    setUsageByThread((prev) => {
      if (!(threadId in prev)) return prev;
      const next = { ...prev };
      delete next[threadId];
      return next;
    });
    setSwarmMembersByThread((prev) => {
      if (!(threadId in prev)) return prev;
      const next = { ...prev };
      delete next[threadId];
      return next;
    });
    setSwarmUpdatedAtByThread((prev) => {
      if (!(threadId in prev)) return prev;
      const next = { ...prev };
      delete next[threadId];
      return next;
    });
    setPendingStructuredQuestionsByThread((prev) => {
      if (!(threadId in prev)) return prev;
      const next = { ...prev };
      delete next[threadId];
      return next;
    });
    setThreadReconciling(threadId, false);
    setContextResetNoticeByThread((prev) => {
      if (!(threadId in prev)) return prev;
      const next = { ...prev };
      delete next[threadId];
      return next;
    });
    delete lastAcpSessionIdByThreadRef.current[threadId];
    delete getActiveOptimisticMap()[threadId];
    clearUnconfirmedWatchdog(threadId);
    setSwarmOverviewByThread((prev) => {
      if (!(threadId in prev)) return prev;
      const next = { ...prev };
      delete next[threadId];
      return next;
    });
    setBackgroundWorkByThread((prev) => {
      if (!(threadId in prev)) return prev;
      const next = { ...prev };
      delete next[threadId];
      return next;
    });
    setBackgroundWorkUpdatedAtByThread((prev) => {
      if (!(threadId in prev)) return prev;
      const next = { ...prev };
      delete next[threadId];
      return next;
    });
    setPendingTurnSinceByThread((prev) => {
      if (!(threadId in prev)) return prev;
      const next = { ...prev };
      delete next[threadId];
      return next;
    });
    setSendingByThread((prev) => {
      if (!(threadId in prev)) return prev;
      const next = { ...prev };
      delete next[threadId];
      return next;
    });
    setInterruptedAtByThread((prev) => {
      if (!(threadId in prev)) return prev;
      const next = { ...prev };
      delete next[threadId];
      return next;
    });
    setSendErrorByThread((prev) => {
      if (!(threadId in prev)) return prev;
      const next = { ...prev };
      delete next[threadId];
      return next;
    });
    setUnconfirmedTextByThread((prev) => {
      if (!(threadId in prev)) return prev;
      const next = { ...prev };
      delete next[threadId];
      return next;
    });
    persistOptimisticTurn(threadId, null);
    delete transcriptTailRef.current[threadId];
    delete readToRef.current[threadId];
    delete earlierCountRef.current[threadId];
    setHistoryStartByThread((prev) => {
      if (!(threadId in prev)) return prev;
      const { [threadId]: _, ...rest } = prev;
      return rest;
    });
    delete lastDeltaAtByThreadRef.current[threadId];
    delete lastBotEventSeqByThreadRef.current[threadId];
    const pendingTurnTimer = turnEndedPollTimersRef.current[threadId];
    if (pendingTurnTimer !== undefined) {
      window.clearTimeout(pendingTurnTimer);
      delete turnEndedPollTimersRef.current[threadId];
    }
    setStructuredStatusByThread((prev) => {
      if (!(threadId in prev)) return prev;
      const next = { ...prev };
      delete next[threadId];
      return next;
    });
    fullHistoryFetchedRef.current.delete(threadId);
    deepHistoryBackfilledRef.current.delete(threadId);
    transcriptLoadedRef.current.delete(threadId);
    void deleteCachedTranscript(threadId);
    odkQueryClient.removeQueries({
      predicate: (q) =>
        Array.isArray(q.queryKey) &&
        q.queryKey[0] === "odk" &&
        q.queryKey[1] === "transcript" &&
        q.queryKey[3] === threadId,
    });
  }, [clearUnconfirmedWatchdog, setThreadReconciling]);

  // Automatically clear stale cached model/usage & pending-turn spinner when an
  // existing thread switches engines (e.g. Claude -> Codex via CLI or another tab).
  const prevEngineByThreadRef = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    const normalizeEngine = (raw?: string | null): string | null => {
      const lower = (raw ?? "").trim().toLowerCase();
      if (!lower || lower === "terminal" || lower === "other") return null;
      if (lower.includes("codex")) return "codex";
      if (lower.includes("antigravity") || lower === "agy" || lower.includes("gemini")) {
        return "antigravity";
      }
      if (lower.includes("claude")) return "claude";
      return null;
    };
    const nextById = new Map<string, string>();
    for (const bot of hubBots ?? []) {
      if (bot.archived_at) continue;
      const eng = normalizeEngine(bot.engine);
      if (!eng) continue;
      if (bot.terminal_id) nextById.set(bot.terminal_id, eng);
      if (bot.structured_session_id) {
        nextById.set(bot.structured_session_id, eng);
      }
    }
    for (const run of hubSnapshot?.agent_runs ?? []) {
      if (!run.terminal_id || run.ended_at_ms || run.status === "done") continue;
      const eng = normalizeEngine(run.agent);
      if (eng) nextById.set(run.terminal_id, eng);
    }
    const switchedIds: string[] = [];
    for (const [tid, eng] of nextById.entries()) {
      const prev = prevEngineByThreadRef.current.get(tid);
      if (prev && prev !== eng) {
        switchedIds.push(tid);
      }
      prevEngineByThreadRef.current.set(tid, eng);
    }
    if (switchedIds.length === 0) return;
    setUsageByThread((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const tid of switchedIds) {
        if (tid in next) {
          delete next[tid];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    setPendingTurnSinceByThread((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const tid of switchedIds) {
        if (tid in next) {
          delete next[tid];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [hubBots, hubSnapshot?.agent_runs]);

  const retryLastUnconfirmed = useCallback(
    (thread: LocalAgentTaskRecord) => {
      const text = unconfirmedTextByThread[thread.id];
      if (!text) return;
      setUnconfirmedTextByThread((prev) => {
        if (!(thread.id in prev)) return prev;
        const next = { ...prev };
        delete next[thread.id];
        return next;
      });
      setSendErrorByThread((prev) => {
        if (!prev[thread.id]) return prev;
        const next = { ...prev };
        delete next[thread.id];
        return next;
      });
      const trimmed = text.trim();
      setTranscriptsByThread((prev) => {
        const existing = prev[thread.id];
        if (!existing) return prev;
        const filtered = existing.filter(
          (m) =>
            !(
              m.id.startsWith("optimistic-send-") &&
              typedPromptShape(m.text) === typedPromptShape(trimmed)
            ),
        );
        return filtered.length === existing.length
          ? prev
          : { ...prev, [thread.id]: filtered };
      });
      void sendPromptToLiveTerminal(thread, text, { forceSteer: true });
    },
    [sendPromptToLiveTerminal, unconfirmedTextByThread],
  );

  return {
    transcriptsByThread,
    backgroundTailByThread,
    transcriptLoadingId: effectiveTranscriptLoadingId,
    pendingTurnSinceByThread,
    sendingByThread,
    interruptedAtByThread,
    usageByThread,
    swarmMembersByThread,
    swarmUpdatedAtByThread,
    swarmExpiryTick,
    swarmOverviewByThread,
    backgroundWorkByThread,
    backgroundWorkUpdatedAtByThread,
    structuredStatusByThread,
    pendingStructuredQuestionsByThread,
    answerStructuredQuestion,
    reconcilingByThread,
    contextResetNoticeByThread,
    dismissContextResetNotice,
    markReconcilingForResync,
    answeredQuestions,
    answeredQuestionAt,
    questionErrorByMsgId,
    queuedByThread,
    queuePausedByThread,
    canRewindByThread,
    earlierMessagesStatus,
    loadEarlierMessages,
    recallingMessageIdByThread,
    recallMessage,
    resolveThreadAgentActivity,
    sendPromptToLiveTerminal,
    retryLastUnconfirmed,
    steerQueuedItem,
    removeQueuedItem,
    interruptThread,
    submitQuestions,
    nudgeQuestionConfirm,
    seedOptimisticTurn,
    clearThreadTranscript,
    ingestTranscriptDelta,
    ingestTerminalQueueUpdate,
  };
}
