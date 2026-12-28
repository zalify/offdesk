import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  FULL_HUB_SYNC_SCOPE,
  mergeHubSyncScope,
  unwrapHubWsFrame,
  type HubSyncScope,
} from "@/lib/hubEventRouter";
import {
  applyDraftWsDelta,
  applyTodoWsDelta,
  extractHubDeltaEvent,
} from "@/lib/hubDeltaPatch";
import {
  agentStartEngine,
  splitModelEffort,
  writeThreadComposerPrefs,
  type SessionUsageSummary,
} from "@/lib/composerEngineControls";
import type {
  SwarmMemberInfo,
  SwarmOverview,
  TerminalTranscriptMessage,
} from "@/lib/terminalTranscriptApi";
import {
  formatOdkRef,
  isOdkRef,
  type BrowserStateSnapshot,
  type CloudTaskItem,
  type CloudTaskList,
  type LocalAgentTaskRecord,
  type LocalAgentTaskStatus,
  type SpaceInfo,
} from "@offdesk/shared";
import {
  odkQueryClient,
  odkQueryKeys,
  setSharedQueryData,
} from "@/lib/queryClient";
import { useOdkUiStore } from "@/lib/odkUiStore";
import { markTerminalThread } from "@/lib/terminalThreads";
import { setAgentAvatarPref } from "@/lib/agentAvatarPrefs";
import {
  assignLocalTaskRef,
  createBotSession,
  createTerminal,
  deleteBotSession,
  destroyTerminal,
  getBootstrap,
  getDeviceId,
  getDraft,
  listDrafts,
  listLocalTaskRefs,
  listSpaces,
  listTodos,
  promoteLocalTaskRefApi,
  promptBotSession,
  renameBotSession,
  renameTerminal,
  requestControl,
  type DraftInfo,
  type HubLocalTaskRefRecord,
  type TodoInfo,
} from "@/lib/api";
import {
  readLocalTaskStatusOverride,
  type LocalTaskRefStore,
} from "@/lib/localTaskRefs";
import {
  mapAgentStatusToLocal,
  promoteLocalSessionToCloud,
  purgeStaleMockSeedRecords,
  seedDefaultLocalSessions,
  type CloudWorkspaceOverride,
  type RelayFailoverOverride,
} from "@/lib/precisionSessionHelpers";
import {
  deriveArchivedAgentMembers,
  deriveRelayStatus,
} from "@/lib/precisionLiveDerivations";
import { RelayFailoverController } from "@/lib/relayFailover";
import {
  collectDormantPtyTerminalIds,
  isStructuredBot,
  resolveBotActiveThreadId,
} from "@/lib/botRuntimeMode";
import {
  adoptTerminalBot,
  archiveTerminalBot,
  attachBotSession,
  forkBotFromSession,
  listArchivedTerminalBots,
  listTerminalBots,
  markBotSeen,
  patchTerminalBot,
  restoreTerminalBot,
  sendToBot,
  startAgentRun,
  type ForkBotFromSessionInput,
  type ForkBotFromSessionResult,
  type TerminalBot,
} from "@/lib/terminalBotsApi";
import {
  recordLocalAgentSession,
  removeLocalAgentSession,
} from "@/lib/agentSessionsStore";
import {
  listOpenBotAsks,
  type BotAskInfo,
} from "@/lib/botAsksApi";
import { getDossier } from "@/lib/botDossierApi";
import type { AdoptAgentDialogState } from "@/components/PrecisionAdoptAgentDialog.web";
import { resolveConversationAgent } from "@/components/PrecisionAgentIcon.web";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";

export interface LiveHubThreadItem {
  id: string;
  title: string;
  cwd: string;
  machineId: string;
  agentKind: string;
  status: LocalAgentTaskStatus;
  createdAt: number;
  spaceId: string | null;
  groupId: string | null;
  cloudBinding?: LocalAgentTaskRecord["cloudBinding"];
}

const CLOUD_TASK_REF_RE = /^([A-Z][A-Z0-9]{1,9})-(\d+)$/i;

export function parseCloudTaskRefBinding(
  rawRef: string | null | undefined,
  terminalId: string,
): LocalAgentTaskRecord["cloudBinding"] | undefined {
  const trimmed = rawRef?.trim();
  if (!trimmed) return undefined;
  const match = CLOUD_TASK_REF_RE.exec(trimmed);
  if (!match) return undefined;
  const listKey = match[1].toUpperCase();
  return {
    cloudRef: `${listKey}-${match[2]}`,
    listKey,
    taskId: terminalId,
  };
}

/**
 * Merge Hub `agent_sessions` and live `terminals` into a single deterministic
 * list of threads. Both sources are preserved and deduplicated by id so legacy
 * or disconnected `agent_sessions` never hide active PTY terminals.
 */
/**
 * When each thread last got a new message seen live in this app (streamed or
 * sent from here), kept in memory only. It only ever moves forward, and loading
 * a conversation's history never writes it, so opening a conversation doesn't
 * move it in the list (OFF-177). After a reload the list goes by the Hub's own
 * times, the same on every device.
 */
const lastTranscriptMsgAtCache = new Map<string, number>();
const lastTranscriptMsgAtListeners = new Set<
  (threadId: string, atMs: number) => void
>();

function loadLastTranscriptMsgAtCache(): Map<string, number> {
  return lastTranscriptMsgAtCache;
}

export function recordLastTranscriptMessageAt(
  threadId: string,
  atMs: number,
): void {
  if (!threadId || !Number.isFinite(atMs) || atMs <= 0) return;
  const prev = lastTranscriptMsgAtCache.get(threadId) ?? 0;
  if (atMs <= prev) return;
  lastTranscriptMsgAtCache.set(threadId, atMs);
  for (const listener of lastTranscriptMsgAtListeners) {
    listener(threadId, atMs);
  }
}

/** The last real message time this app has seen for a thread, if any. */
export function lastTranscriptMessageAt(threadId: string): number | undefined {
  return lastTranscriptMsgAtCache.get(threadId);
}

export function subscribeLastTranscriptMessageAt(
  listener: (threadId: string, atMs: number) => void,
): () => void {
  lastTranscriptMsgAtListeners.add(listener);
  return () => {
    lastTranscriptMsgAtListeners.delete(listener);
  };
}

export interface AgentTranscriptDeltaEvent {
  type: "agent_transcript_delta";
  machine_id: string;
  terminal_id: string;
  messages: TerminalTranscriptMessage[];
  reset?: boolean;
  usage?: SessionUsageSummary | null;
  swarm_members?: SwarmMemberInfo[];
  swarm_overview?: SwarmOverview | null;
}

const agentTranscriptDeltaListeners = new Set<
  (event: AgentTranscriptDeltaEvent) => void
>();

export function isAgentTranscriptDeltaEvent(
  raw: unknown,
): raw is AgentTranscriptDeltaEvent {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  return (
    obj.type === "agent_transcript_delta" &&
    typeof obj.terminal_id === "string" &&
    obj.terminal_id.length > 0 &&
    Array.isArray(obj.messages)
  );
}

/** Publish a live `agent_transcript_delta` WS event to subscribed transcript consumers. */
export function emitAgentTranscriptDelta(
  event: AgentTranscriptDeltaEvent,
): void {
  for (const listener of agentTranscriptDeltaListeners) {
    try {
      listener(event);
    } catch {
      // Isolate subscriber errors so one consumer never blocks others.
    }
  }
}

/** Subscribe to live `agent_transcript_delta` WS events pushed from Hub / Machine Daemon. */
export function subscribeAgentTranscriptDelta(
  listener: (event: AgentTranscriptDeltaEvent) => void,
): () => void {
  agentTranscriptDeltaListeners.add(listener);
  return () => {
    agentTranscriptDeltaListeners.delete(listener);
  };
}

/**
 * Inspect a raw `/ws/events` frame (direct or `{ seq, event }` envelope) and
 * dispatch `agent_transcript_delta` events to the lightweight pub/sub bus.
 * Returns `true` when the frame was an `agent_transcript_delta`.
 */
export function dispatchAgentTranscriptDeltaFrame(
  raw: Record<string, unknown>,
): boolean {
  const unwrapped = unwrapHubWsFrame(raw);
  if (unwrapped.eventType !== "agent_transcript_delta") return false;
  const payload = unwrapped.payload;
  if (
    typeof payload.terminal_id !== "string" ||
    !payload.terminal_id ||
    !Array.isArray(payload.messages)
  ) {
    return false;
  }
  const event: AgentTranscriptDeltaEvent = {
    type: "agent_transcript_delta",
    machine_id: typeof payload.machine_id === "string" ? payload.machine_id : "",
    terminal_id: payload.terminal_id,
    messages: payload.messages as TerminalTranscriptMessage[],
    ...(typeof payload.reset === "boolean" ? { reset: payload.reset } : null),
    ...(payload.usage !== undefined
      ? { usage: (payload.usage as SessionUsageSummary | null) ?? null }
      : null),
    ...(Array.isArray(payload.swarm_members)
      ? { swarm_members: payload.swarm_members as SwarmMemberInfo[] }
      : null),
    ...(payload.swarm_overview !== undefined
      ? {
          swarm_overview:
            payload.swarm_overview && typeof payload.swarm_overview === "object"
              ? (payload.swarm_overview as SwarmOverview)
              : null,
        }
      : null),
  };
  emitAgentTranscriptDelta(event);
  return true;
}

export function buildLiveItemsFromSnapshot(params: {
  snapshot: Pick<
    BrowserStateSnapshot,
    "agent_sessions" | "terminals" | "agent_runs" | "workspace_groups" | "side_chats"
  >;
  bots?: readonly TerminalBot[] | null;
  existingById?: ReadonlyMap<
    string,
    Pick<
      LocalAgentTaskRecord,
      "agentKind" | "spaceId" | "groupId" | "cloudBinding"
    > &
      Partial<Pick<LocalAgentTaskRecord, "title" | "cwd" | "machineId" | "createdAt">>
  >;
  lastTranscriptMessageAtById?: ReadonlyMap<string, number>;
  /** Reference wall-clock time (ms) for stale-working checks. Defaults to Date.now(). */
  nowMs?: number;
}): {
  liveItems: LiveHubThreadItem[];
  lastActivityByTerminalId: Map<string, number>;
} {
  const { snapshot, bots, existingById } = params;
  const sessions = snapshot.agent_sessions ?? [];
  const terminals = snapshot.terminals ?? [];

  const groupSpaceById = new Map<string, string>();
  for (const grp of snapshot.workspace_groups ?? []) {
    if (grp.id && grp.space_id) {
      groupSpaceById.set(grp.id, grp.space_id);
    }
  }

  const termGroupById = new Map<string, string>();
  const termSpaceById = new Map<string, string>();
  const customTitleById = new Map<string, string>();
  const agentRunActivityByTerminalId = new Map<string, number>();
  const ptyActivityByTerminalId = new Map<string, number>();
  const hubLastMessageByTerminalId = new Map<string, number>();
  const recordMax = (map: Map<string, number>, id: string, ts?: number | null) => {
    if (typeof ts === "number" && Number.isFinite(ts) && ts > 0) {
      const prev = map.get(id) ?? 0;
      if (ts > prev) map.set(id, ts);
    }
  };

  for (const term of terminals) {
    const custom = term.custom_title?.trim();
    if (custom) customTitleById.set(term.id, custom);
    if (term.workspace_group_id) {
      termGroupById.set(term.id, term.workspace_group_id);
      const spId = groupSpaceById.get(term.workspace_group_id);
      if (spId) termSpaceById.set(term.id, spId);
    }
    recordMax(ptyActivityByTerminalId, term.id, term.last_activity_ms);
    recordMax(hubLastMessageByTerminalId, term.id, term.last_message_ms);
  }

  for (const session of sessions) {
    if (session.workspace_group_id && !termGroupById.has(session.id)) {
      termGroupById.set(session.id, session.workspace_group_id);
      const spId = groupSpaceById.get(session.workspace_group_id);
      if (spId && !termSpaceById.has(session.id)) {
        termSpaceById.set(session.id, spId);
      }
    }
    const sessionSpaceId = (session as { space_id?: string | null }).space_id;
    if (sessionSpaceId && !termSpaceById.has(session.id)) {
      termSpaceById.set(session.id, sessionSpaceId);
    }
  }

  const taskRefByTerminalId = new Map<string, string>();
  const botLastAtByTerminalId = new Map<string, number>();
  const activeBots = (bots ?? []).filter((b) => !b.archived_at);
  const dormantPtyIds = collectDormantPtyTerminalIds(activeBots);
  for (const bot of bots ?? []) {
    const structuredSid = bot.structured_session_id?.trim() || "";
    if (bot.terminal_id) {
      recordMax(botLastAtByTerminalId, bot.terminal_id, bot.last_at);
    }
    if (structuredSid) {
      recordMax(botLastAtByTerminalId, structuredSid, bot.last_at);
      if (bot.space_id && !termSpaceById.has(structuredSid)) {
        termSpaceById.set(structuredSid, bot.space_id);
      }
    }
    if (bot.space_id && bot.terminal_id && !termSpaceById.has(bot.terminal_id)) {
      termSpaceById.set(bot.terminal_id, bot.space_id);
    }
    for (const link of bot.sessions ?? []) {
      if (link.terminal_id) {
        if (bot.space_id && !termSpaceById.has(link.terminal_id)) {
          termSpaceById.set(link.terminal_id, bot.space_id);
        }
        const ref = link.task_ref?.trim();
        if (ref && !taskRefByTerminalId.has(link.terminal_id)) {
          taskRefByTerminalId.set(link.terminal_id, ref);
        }
        recordMax(hubLastMessageByTerminalId, link.terminal_id, link.last_message_at);
      }
    }
  }

  const runAgentByTerminalId = new Map<string, string>();
  const runLabelByTerminalId = new Map<string, string>();
  const workingTerminalIds = new Set<string>();
  const runStartedAtByTerminalId = new Map<string, number>();
  const nowMs = params.nowMs ?? Date.now();
  const FRESH_WORKING_WINDOW_MS = 3 * 60_000;

  // Only for conversations without the Hub's own `last_message_ms` (older Hub or node,
  // plain shells): the stamps below are guesses that restarts can move (OFF-206).
  // Detect Hub-restart / machine-reconnect mass timestamp stamps: when >= 4
  // distinct terminals share `run.updated_at_ms` or `term.last_activity_ms`
  // within a 30-second window, that cluster is a synthetic reconnect wave
  // (not real user activity).
  const RESTART_BUCKET_MS = 30_000;
  const RESTART_CLUSTER_THRESHOLD = 4;
  const terminalsPerBucket = new Map<number, Set<string>>();
  const recordBucket = (terminalId: string, ts?: number | null) => {
    if (!terminalId || typeof ts !== "number" || !Number.isFinite(ts) || ts <= 0) return;
    const bucket = Math.floor(ts / RESTART_BUCKET_MS);
    let set = terminalsPerBucket.get(bucket);
    if (!set) {
      set = new Set<string>();
      terminalsPerBucket.set(bucket, set);
    }
    set.add(terminalId);
  };
  for (const run of snapshot.agent_runs ?? []) {
    if (run.terminal_id) {
      recordBucket(run.terminal_id, run.updated_at_ms);
      // A run opened for every terminal at once is a restart, too
      recordBucket(run.terminal_id, run.started_at_ms);
    }
  }
  for (const term of terminals) {
    recordBucket(term.id, term.last_activity_ms);
  }
  const restartStampBuckets = new Set<number>();
  for (const [bucket, termSet] of terminalsPerBucket.entries()) {
    const neighborCount =
      termSet.size +
      (terminalsPerBucket.get(bucket - 1)?.size ?? 0) +
      (terminalsPerBucket.get(bucket + 1)?.size ?? 0);
    if (termSet.size >= RESTART_CLUSTER_THRESHOLD || neighborCount >= RESTART_CLUSTER_THRESHOLD + 2) {
      restartStampBuckets.add(bucket);
    }
  }
  const isRestartStamp = (ts?: number | null): boolean => {
    if (typeof ts !== "number" || !Number.isFinite(ts) || ts <= 0) return false;
    return restartStampBuckets.has(Math.floor(ts / RESTART_BUCKET_MS));
  };

  // A terminal keeps its ended runs: after an engine switch (Claude Code → Antigravity)
  // the conversation's engine is the run still open, else the one started last (OFF-218).
  const runAgentRankByTerminalId = new Map<string, number>();
  const openRunTerminalIds = new Set<string>();
  for (const run of snapshot.agent_runs ?? []) {
    if (run.terminal_id && run.agent && run.agent !== "other") {
      const isOpen = run.status !== "done" && !run.ended_at_ms;
      if (isOpen) {
        openRunTerminalIds.add(run.terminal_id);
      }
      const rank = (isOpen ? 1e15 : 0) + (run.started_at_ms ?? 0);
      const prevRank = runAgentRankByTerminalId.get(run.terminal_id);
      if (prevRank === undefined || rank >= prevRank) {
        runAgentRankByTerminalId.set(run.terminal_id, rank);
        runAgentByTerminalId.set(run.terminal_id, run.agent);
      }
    }
    if (run.terminal_id) {
      const runUpd = run.updated_at_ms ?? 0;
      const termPty = ptyActivityByTerminalId.get(run.terminal_id) ?? 0;
      const hasFreshSignal =
        (!isRestartStamp(runUpd) && nowMs - runUpd <= FRESH_WORKING_WINDOW_MS) ||
        (!isRestartStamp(termPty) && nowMs - termPty <= FRESH_WORKING_WINDOW_MS);
      if (
        (run.status === "working" || run.status === "starting") &&
        !isRestartStamp(runUpd) &&
        hasFreshSignal
      ) {
        workingTerminalIds.add(run.terminal_id);
      }
      const extRef = (run as { external_ref?: string | null }).external_ref?.trim();
      if (extRef && !taskRefByTerminalId.has(run.terminal_id)) {
        taskRefByTerminalId.set(run.terminal_id, extRef);
      }
      const lbl = (run as { label?: string | null }).label?.trim();
      if (lbl && !runLabelByTerminalId.has(run.terminal_id)) {
        runLabelByTerminalId.set(run.terminal_id, lbl);
      }
      recordMax(runStartedAtByTerminalId, run.terminal_id, run.started_at_ms);
      if (!isRestartStamp(run.updated_at_ms)) {
        recordMax(agentRunActivityByTerminalId, run.terminal_id, run.updated_at_ms);
      }
      if (!isRestartStamp(run.ended_at_ms)) {
        recordMax(agentRunActivityByTerminalId, run.terminal_id, run.ended_at_ms);
      }
      if (!isRestartStamp(run.started_at_ms)) {
        recordMax(agentRunActivityByTerminalId, run.terminal_id, run.started_at_ms);
      }
    }
  }

  // The Hub's stored last message time is the answer when there is one; only a message
  // this app has already seen can be newer. Otherwise estimate:
  // Prefer real last-message transcript timestamps, Bot last_at & agent_run timestamps over
  // raw PTY last_activity_ms so node/hub restarts, tmux re-attaches, or screen
  // redraws never reset idle conversations to "just now" / "1h". For actively working/streaming
  // terminals, include live PTY/transcript-mtime activity so active chats immediately show fresh time.
  const lastActivityByTerminalId = new Map<string, number>();
  for (const [id, ts] of ptyActivityByTerminalId.entries()) {
    if (!isRestartStamp(ts)) {
      lastActivityByTerminalId.set(id, ts);
    }
  }
  const transcriptMap =
    params.lastTranscriptMessageAtById ?? loadLastTranscriptMsgAtCache();
  const knownIds = new Set<string>([
    ...hubLastMessageByTerminalId.keys(),
    ...ptyActivityByTerminalId.keys(),
    ...agentRunActivityByTerminalId.keys(),
    ...botLastAtByTerminalId.keys(),
    ...runStartedAtByTerminalId.keys(),
  ]);
  for (const id of knownIds) {
    const transcriptTs = transcriptMap.get(id) ?? 0;
    const hubLastMessageTs = hubLastMessageByTerminalId.get(id) ?? 0;
    if (hubLastMessageTs > 0) {
      lastActivityByTerminalId.set(id, Math.max(hubLastMessageTs, transcriptTs));
      continue;
    }
    const runTs = agentRunActivityByTerminalId.get(id) ?? 0;
    const rawBotTs = botLastAtByTerminalId.get(id) ?? 0;
    const botTs = isRestartStamp(rawBotTs) ? 0 : rawBotTs;
    const rawPtyTs = ptyActivityByTerminalId.get(id) ?? 0;
    const ptyTs =
      workingTerminalIds.has(id) && !isRestartStamp(rawPtyTs) ? rawPtyTs : 0;
    const realTs = Math.max(transcriptTs, runTs, botTs, ptyTs);
    if (realTs > 0) {
      lastActivityByTerminalId.set(id, realTs);
    }
  }

  const mergedById = new Map<string, LiveHubThreadItem>();

  for (const s of sessions) {
    const derivedBinding =
      parseCloudTaskRefBinding(taskRefByTerminalId.get(s.id), s.id) ??
      existingById?.get(s.id)?.cloudBinding;
    mergedById.set(s.id, {
      id: s.id,
      title:
        customTitleById.get(s.id) ||
        runLabelByTerminalId.get(s.id) ||
        s.title ||
        s.cwd ||
        s.agent_kind,
      cwd: s.cwd || "~",
      machineId: s.machine_id,
      agentKind: s.agent_kind,
      status: mapAgentStatusToLocal(s.status),
      createdAt: s.created_at_ms ?? 0,
      spaceId:
        termSpaceById.get(s.id) ?? existingById?.get(s.id)?.spaceId ?? null,
      groupId:
        termGroupById.get(s.id) ?? existingById?.get(s.id)?.groupId ?? null,
      ...(derivedBinding ? { cloudBinding: derivedBinding } : null),
    });
  }

  for (const term of terminals) {
    if (dormantPtyIds.has(term.id)) continue;
    const existingSession = mergedById.get(term.id);
    if (existingSession) {
      if ((!existingSession.cwd || existingSession.cwd === "~") && term.cwd) {
        existingSession.cwd = term.cwd;
      }
      continue;
    }
    const runAgent = runAgentByTerminalId.get(term.id);
    // Prefer authoritative `agent_runs` engine kind, then infer from underlying PTY title.
    const inferred = resolveConversationAgent({
      agentKind:
        runAgent ??
        (term as { agent_kind?: string }).agent_kind ??
        "terminal",
      title: term.title,
    });
    const prevKind = existingById?.get(term.id)?.agentKind;
    const agentKind =
      inferred !== "terminal"
        ? inferred
        : prevKind && prevKind !== "terminal"
          ? prevKind
          : "terminal";
    const derivedBinding =
      parseCloudTaskRefBinding(taskRefByTerminalId.get(term.id), term.id) ??
      existingById?.get(term.id)?.cloudBinding;
    mergedById.set(term.id, {
      id: term.id,
      title:
        term.custom_title?.trim() ||
        runLabelByTerminalId.get(term.id) ||
        term.title ||
        term.cwd ||
        "Terminal",
      cwd: term.cwd || "~",
      machineId: term.machine_id,
      agentKind,
      status: "in-progress" as const,
      createdAt: (term as { created_at?: number }).created_at ?? 0,
      spaceId:
        termSpaceById.get(term.id) ??
        existingById?.get(term.id)?.spaceId ??
        null,
      groupId:
        termGroupById.get(term.id) ??
        existingById?.get(term.id)?.groupId ??
        null,
      ...(derivedBinding ? { cloudBinding: derivedBinding } : null),
    });
  }

  // Keep non-archived Bots in the thread list when their primary terminal is
  // hibernated/waking/wake_failed (or while their machine is temporarily offline),
  // AND preserve their secondary parallel sessions (`bot.sessions[]`) while their
  // machine is offline/reconnecting, so `taskRefStore.reconcile` never evicts an
  // open Bot chat and causes the UI to bounce to another session.
  // Do NOT resurrect an active Bot whose primary terminal was destroyed on an
  // online machine (`sleep_state === "active" && reachable === false && machine_online !== false`).
  for (const bot of bots ?? []) {
    if (bot.archived_at) continue;
    const isMachineOffline = bot.machine_online === false;
    const structuredMode = isStructuredBot(bot);
    const structuredSid = bot.structured_session_id?.trim() || "";
    if (structuredMode && structuredSid) {
      const existingStructured = mergedById.get(structuredSid);
      if (existingStructured) {
        if (bot.space_id && !existingStructured.spaceId) {
          existingStructured.spaceId = bot.space_id;
        }
        if (bot.engine && existingStructured.agentKind === "terminal") {
          existingStructured.agentKind = bot.engine;
        }
      } else {
        const prev = existingById?.get(structuredSid);
        if (
          isMachineOffline ||
          bot.sleep_state === "waking" ||
          Boolean(prev)
        ) {
          mergedById.set(structuredSid, {
            id: structuredSid,
            title: bot.name || prev?.title || bot.cwd || "Bot",
            cwd: bot.cwd || prev?.cwd || "~",
            machineId: bot.machine_id,
            agentKind:
              bot.engine ||
              (prev?.agentKind && prev.agentKind !== "terminal"
                ? prev.agentKind
                : "claude"),
            status: bot.sleep_state === "waking" ? "in-progress" : "not-started",
            createdAt: bot.created_at ?? prev?.createdAt ?? 0,
            spaceId:
              bot.space_id ??
              termSpaceById.get(structuredSid) ??
              prev?.spaceId ??
              null,
            groupId: termGroupById.get(structuredSid) ?? prev?.groupId ?? null,
            ...(prev?.cloudBinding ? { cloudBinding: prev.cloudBinding } : null),
          });
        }
      }
    }
    if (bot.terminal_id && !dormantPtyIds.has(bot.terminal_id)) {
      const existing = mergedById.get(bot.terminal_id);
      if (existing) {
        // When a Bot has no open run yet (e.g. immediately after switching engines
        // before the new engine's run opens), trust `bot.engine` over a stale ended run.
        if (
          bot.engine &&
          (existing.agentKind === "terminal" ||
            !openRunTerminalIds.has(bot.terminal_id))
        ) {
          existing.agentKind = bot.engine;
        }
      } else {
        const isSleeping =
          Boolean(bot.sleep_state) && bot.sleep_state !== "active";
        if (isSleeping || isMachineOffline) {
          const prev = existingById?.get(bot.terminal_id);
          const derivedBinding =
            parseCloudTaskRefBinding(
              taskRefByTerminalId.get(bot.terminal_id),
              bot.terminal_id,
            ) ?? prev?.cloudBinding;
          const inferredEngine =
            bot.engine ||
            runAgentByTerminalId.get(bot.terminal_id) ||
            (prev?.agentKind && prev.agentKind !== "terminal"
              ? prev.agentKind
              : "terminal");
          mergedById.set(bot.terminal_id, {
            id: bot.terminal_id,
            title:
              customTitleById.get(bot.terminal_id) ||
              runLabelByTerminalId.get(bot.terminal_id) ||
              bot.name ||
              bot.cwd ||
              "Bot",
            cwd: bot.cwd || "~",
            machineId: bot.machine_id,
            agentKind: inferredEngine,
            status: bot.sleep_state === "waking" ? "in-progress" : "not-started",
            createdAt: bot.created_at ?? 0,
            spaceId:
              bot.space_id ??
              termSpaceById.get(bot.terminal_id) ??
              prev?.spaceId ??
              null,
            groupId:
              termGroupById.get(bot.terminal_id) ?? prev?.groupId ?? null,
            ...(derivedBinding ? { cloudBinding: derivedBinding } : null),
          });
        }
      }
    }

    for (const link of bot.sessions ?? []) {
      const sid = link.terminal_id;
      if (!sid || dormantPtyIds.has(sid) || mergedById.has(sid)) continue;
      const isHibernatedSub = Boolean(link.hibernated_at);
      const prev = existingById?.get(sid);
      if (!isHibernatedSub && !(isMachineOffline && prev)) continue;
      const derivedBinding =
        parseCloudTaskRefBinding(taskRefByTerminalId.get(sid), sid) ??
        prev?.cloudBinding;
      mergedById.set(sid, {
        id: sid,
        title:
          customTitleById.get(sid) ||
          link.title?.trim() ||
          runLabelByTerminalId.get(sid) ||
          bot.name ||
          bot.cwd ||
          "Bot",
        cwd: bot.cwd || "~",
        machineId: bot.machine_id,
        agentKind:
          bot.engine ||
          runAgentByTerminalId.get(sid) ||
          (prev?.agentKind && prev.agentKind !== "terminal"
            ? prev.agentKind
            : "terminal"),
        status: "not-started",
        createdAt: link.created_at || bot.created_at || 0,
        spaceId: bot.space_id ?? prev?.spaceId ?? null,
        groupId: termGroupById.get(sid) ?? prev?.groupId ?? null,
        ...(derivedBinding ? { cloudBinding: derivedBinding } : null),
      });
    }
  }

  // Preserve confirmed/hibernated/offline side chats (`snapshot.side_chats`) whose
  // terminal isn't in `snapshot.terminals` so users can still open and inspect
  // completed side chats (`chat done`) from the sidebar history drawer.
  for (const sc of snapshot.side_chats ?? []) {
    const sid = sc.terminal_id;
    if (!sid || mergedById.has(sid)) continue;
    const parent = mergedById.get(sc.parent_terminal_id);
    const prev = existingById?.get(sid);
    if (!parent && !prev) continue;
    if (sc.updated_at_ms > 0) {
      recordMax(lastActivityByTerminalId, sid, sc.updated_at_ms);
    }
    mergedById.set(sid, {
      id: sid,
      title:
        customTitleById.get(sid) ||
        sc.title?.trim() ||
        runLabelByTerminalId.get(sid) ||
        prev?.title ||
        sc.summary?.trim() ||
        "Side chat",
      cwd: parent?.cwd || prev?.cwd || "~",
      machineId: sc.machine_id || parent?.machineId || prev?.machineId || "",
      agentKind:
        runAgentByTerminalId.get(sid) ||
        parent?.agentKind ||
        prev?.agentKind ||
        "terminal",
      status:
        sc.state === "done"
          ? "done"
          : sc.state === "review"
            ? "in-review"
            : "not-started",
      createdAt: sc.created_at_ms || prev?.createdAt || 0,
      spaceId:
        parent?.spaceId ??
        termSpaceById.get(sid) ??
        prev?.spaceId ??
        null,
      groupId:
        parent?.groupId ??
        termGroupById.get(sid) ??
        prev?.groupId ??
        null,
    });
  }

  const liveItems = Array.from(mergedById.values());
  // Deterministic chronological order so first-time Hub assignment & fallback match across all devices
  liveItems.sort((a, b) => {
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    return a.id.localeCompare(b.id);
  });

  return { liveItems, lastActivityByTerminalId };
}

export interface ProtectedSessionEntry {
  record: LocalAgentTaskRecord;
  botId?: string;
  link?: { terminal_id: string; task_ref: string | null; created_at: number };
  expiresAt: number;
}

const PROTECTED_SESSION_TTL_MS = 20_000;

/**
 * Merge recently created sessions (within their grace TTL) into a Hub-reconciled
 * thread list so a slightly-behind snapshot never evicts a thread created via
 * `+ New` / `New Chat` / branch / engine switch and bounces the user back to an
 * earlier session. Also preserves the currently open `activeThreadId` when a
 * snapshot arrives transiently empty while machines are reconnecting.
 */
export function mergeProtectedThreadsIntoReconciled(params: {
  reconciled: readonly LocalAgentTaskRecord[];
  protectedEntries: ReadonlyMap<string, ProtectedSessionEntry>;
  existingById: ReadonlyMap<string, LocalAgentTaskRecord>;
  activeThreadId?: string | null;
  transientEmptySnapshot?: boolean;
  nowMs?: number;
}): LocalAgentTaskRecord[] {
  const nowMs = params.nowMs ?? Date.now();
  const seen = new Set(params.reconciled.map((r) => r.id));
  const out = [...params.reconciled];

  for (const entry of params.protectedEntries.values()) {
    if (entry.expiresAt <= nowMs) continue;
    if (!seen.has(entry.record.id)) {
      seen.add(entry.record.id);
      out.push(entry.record);
    }
  }

  if (
    params.transientEmptySnapshot &&
    params.activeThreadId &&
    !seen.has(params.activeThreadId)
  ) {
    const activeExisting = params.existingById.get(params.activeThreadId);
    if (activeExisting) {
      seen.add(activeExisting.id);
      out.push(activeExisting);
    }
  }

  return out;
}

/**
 * Preserve newly attached `bot.sessions` links within their grace window when a
 * behind `listTerminalBots` response arrives before the attachment is visible.
 */
export function mergeProtectedBotSessions(
  bots: readonly TerminalBot[],
  protectedEntries: ReadonlyMap<string, ProtectedSessionEntry>,
  nowMs = Date.now(),
): TerminalBot[] {
  const byBot = new Map<
    string,
    Array<{ terminal_id: string; task_ref: string | null; created_at: number }>
  >();
  for (const entry of protectedEntries.values()) {
    if (entry.expiresAt <= nowMs || !entry.botId || !entry.link) continue;
    const list = byBot.get(entry.botId) ?? [];
    list.push(entry.link);
    byBot.set(entry.botId, list);
  }
  if (byBot.size === 0) return [...bots];
  return bots.map((bot) => {
    const extra = byBot.get(bot.id);
    if (!extra || extra.length === 0) return bot;
    const existingIds = new Set(
      (bot.sessions ?? []).map((s) => s.terminal_id),
    );
    const missing = extra.filter((l) => !existingIds.has(l.terminal_id));
    if (missing.length === 0) return bot;
    return {
      ...bot,
      sessions: [...missing, ...(bot.sessions ?? [])],
    };
  });
}

export interface UsePrecisionHubStateOptions {
  taskRefStore: LocalTaskRefStore;
  seedIfEmpty: boolean;
  isZh: boolean;
  activeThreadId?: string | null;
  setActiveThreadId: (id: string | null) => void;
}

function buildBotOnboardingPrompt(
  name: string,
  role: string | undefined,
  isZh: boolean,
): string {
  const roleHint = role?.trim() ? (isZh ? `（职责：${role.trim()}）` : ` (Role: ${role.trim()})`) : "";
  if (isZh) {
    return (
      `你刚刚作为 Bot「${name}」${roleHint}入职。` +
      `请先运行 \`offdesk dossier\` 读取当前档案；如果人设（SOUL）或规则还是空的，` +
      `请直接在聊天里简洁友好地引导我回答 2–3 个关键问题` +
      `（职责边界、工作风格与偏好、交付标准/常用工具），` +
      `拿到我的回复后，直接用 \`offdesk soul propose\` 和 \`offdesk rule propose\` 帮我完善档案。`
    );
  }
  return (
    `You were just onboarded as Bot "${name}"${roleHint}. ` +
    `Run \`offdesk dossier\` first; if your Soul or standing rules are empty, ` +
    `guide me right in chat with 2–3 concise questions about your scope, working style, and delivery standards, ` +
    `then populate your profile using \`offdesk soul propose\` and \`offdesk rule propose\`.`
  );
}

const MAX_AGENT_START_PROMPT_BYTES = 28 * 1024;
const MAX_AGENT_START_LABEL_CHARS = 200;

function stripDisallowedPromptControls(text: string): string {
  // Keep \n (0x0a) and \t (0x09); remove all other ASCII control chars & DEL
  // to match AgentStart::normalize_prompt on the Hub/machine.
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "")
    .trim();
}

/** A conversation to start; `asAgent` makes a new Agent of it. */
export interface ChatLaunch {
  machineId: string;
  engine: "claude" | "codex" | "antigravity";
  cwd: string;
  label?: string;
  /** The first message. */
  prompt?: string;
  worktree?: boolean;
  model?: string;
  effort?: string;
  /** `"structured"` starts a native headless `agent_session` (no PTY); `"pty"` (default) starts a PTY terminal. */
  sessionMode?: "structured" | "pty";
  /** `spaceId`: the project the new Agent is in. */
  asAgent?: { name: string; handle?: string; role?: string; isManager?: boolean; spaceId?: string };
  /** Started beside what is open: the conversation shown doesn't change. */
  background?: boolean;
}

function sanitizeAgentStartLabel(text?: string | null): string | undefined {
  if (!text) return undefined;
  const cleaned = text.replace(/[\x00-\x1f\x7f]+/g, " ").trim();
  if (!cleaned) return undefined;
  return Array.from(cleaned).slice(0, MAX_AGENT_START_LABEL_CHARS).join("");
}

function truncateUtf8Bytes(text: string, maxBytes: number): string {
  const encoder = new TextEncoder();
  if (encoder.encode(text).length <= maxBytes) return text;
  let out = "";
  let bytes = 0;
  for (const ch of text) {
    const chBytes = encoder.encode(ch).length;
    if (bytes + chBytes > maxBytes) break;
    out += ch;
    bytes += chBytes;
  }
  return out.trimEnd();
}

/**
 * Build the initial prompt passed natively to `POST /api/agent-runs` (`StartAgentRun.prompt`).
 *
 * - Always places the user's task prompt FIRST so auto-titles and previews show the task
 *   rather than raw dossier boilerplate, and so the task is never truncated.
 * - Claude Bots (`bot: true`) already receive their dossier via the `SessionStart` hook,
 *   so we keep the user message clean for Claude and append the full dossier after a
 *   divider for Codex / Antigravity (safely capped under Hub's 32 KB limit).
 */
export function resolveLaunchModelAndEffort(
  engine: string,
  model?: string,
  effort?: string,
): { model?: string; effort?: string } {
  const cleanModel = model?.trim() || undefined;
  const cleanEffort = effort?.trim() || undefined;
  if (engine === "antigravity" && cleanModel && cleanModel !== "default" && cleanEffort) {
    if (splitModelEffort(cleanModel).effort === null) {
      return { model: `${cleanModel}-${cleanEffort}`, effort: undefined };
    }
    return { model: cleanModel, effort: undefined };
  }
  return { model: cleanModel, effort: cleanEffort };
}

/**
 * What a running structured session is told when its model or effort changes, and the id it then
 * runs. Antigravity's model ids carry the effort (`gemini-4-neon-high`), so nothing is added to
 * one that has it, and an effort is put into the id; other engines take `<model>::<effort>`.
 */
export function resolveSessionModelSwitch(
  engine: string | null | undefined,
  modelId: string,
  effort?: string | null,
): { model: string; effort?: string; persisted: string } {
  const cleanEffort = effort?.trim() || undefined;
  if (agentStartEngine(engine) === "antigravity" && !modelId.includes("::")) {
    const model = resolveLaunchModelAndEffort("antigravity", modelId, cleanEffort).model ?? modelId;
    return { model, persisted: model };
  }
  return {
    model: modelId,
    effort: cleanEffort,
    persisted: cleanEffort && !modelId.includes("::") ? `${modelId}::${cleanEffort}` : modelId,
  };
}

/** Format `model_id` for a structured `agent_session` (`<model>::<effort>` when both set). */
export function resolveStructuredLaunchModelId(
  engine: string,
  model?: string,
  effort?: string,
): string | undefined {
  const resolved = resolveLaunchModelAndEffort(engine, model, effort);
  if (!resolved.model || resolved.model === "default") return undefined;
  if (resolved.effort && !resolved.model.includes("::")) {
    return `${resolved.model}::${resolved.effort}`;
  }
  return resolved.model;
}

export function buildAgentSessionInitialPrompt(params: {
  userPrompt: string;
  agentName: string;
  agentRole?: string | null;
  engine: "claude" | "codex" | "antigravity";
  dossierText?: string | null;
  isZh: boolean;
}): string | undefined {
  const cleanUser = stripDisallowedPromptControls(params.userPrompt);
  if (!cleanUser) return undefined;

  const safeUser = cleanUser.startsWith("-")
    ? `${params.isZh ? "[任务] " : "[Task] "}${cleanUser}`
    : cleanUser;

  const identityLine = params.isZh
    ? `[智能体身份] 你是「${params.agentName}」${params.agentRole ? `（${params.agentRole}）` : ""}。`
    : `[Agent Identity] You are "${params.agentName}"${params.agentRole ? ` (${params.agentRole})` : ""}.`;

  const cleanDossier = params.dossierText
    ? stripDisallowedPromptControls(params.dossierText)
    : "";

  const contextFooter =
    params.engine === "claude"
      ? identityLine
      : cleanDossier || identityLine;

  const combined = `${safeUser}\n\n---\n\n${contextFooter}`;
  return truncateUtf8Bytes(combined, MAX_AGENT_START_PROMPT_BYTES);
}

/**
 * Build the takeover handoff prompt injected into an existing Ad-hoc chat when
 * the user hands it over to an existing Agent, so the running CLI session adopts
 * that Agent's identity, rules, and long-term memory while keeping full chat context.
 */
export function buildAgentTakeoverPrompt(params: {
  agentName: string;
  agentRole?: string | null;
  dossierText?: string | null;
  isZh: boolean;
}): string {
  const roleSuffix = params.agentRole?.trim()
    ? params.isZh
      ? `（${params.agentRole.trim()}）`
      : ` (${params.agentRole.trim()})`
    : "";
  const header = params.isZh
    ? `[对话接管] 从现在起，此对话正式交由智能体「${params.agentName}」${roleSuffix}接管。请保留当前对话的全部上下文，按以下人设、规则与记忆继续协助，并简短确认已接管。`
    : `[Chat Handoff] From now on, this conversation is taken over by Agent "${params.agentName}"${roleSuffix}. Keep all existing conversation context, follow the profile/rules/memory below going forward, and briefly confirm the handoff.`;
  const cleanDossier = params.dossierText
    ? stripDisallowedPromptControls(params.dossierText)
    : "";
  const combined = cleanDossier ? `${header}\n\n---\n\n${cleanDossier}` : header;
  return truncateUtf8Bytes(combined, MAX_AGENT_START_PROMPT_BYTES);
}

/**
 * Clone-as-Entity helper: prune a destroyed clone session (`terminalId`) from any
 * Bot in `hubBots` without ever removing the Bot entity itself. When the destroyed
 * session was the Bot's primary `terminal_id`, promote `terminal_id` to the next
 * remaining session id in `bot.sessions`, or `""` when 0 clones remain.
 */
export function pruneSessionFromBots(
  bots: readonly TerminalBot[],
  terminalId: string,
): TerminalBot[] {
  if (!terminalId) return [...bots];
  let changed = false;
  const next = bots.map((bot) => {
    const hasPrimary = bot.terminal_id === terminalId;
    const prevSessions = bot.sessions ?? [];
    const hasInSessions = prevSessions.some((s) => s.terminal_id === terminalId);
    if (!hasPrimary && !hasInSessions) return bot;
    changed = true;
    const remainingSessions = prevSessions.filter(
      (s) => s.terminal_id !== terminalId,
    );
    const nextTerminalId = hasPrimary
      ? (remainingSessions[0]?.terminal_id ?? "")
      : bot.terminal_id;
    return {
      ...bot,
      terminal_id: nextTerminalId,
      sessions: remainingSessions,
    };
  });
  return changed ? next : (bots as TerminalBot[]);
}

const EMPTY_TODOS: TodoInfo[] = [];
const EMPTY_DRAFTS: DraftInfo[] = [];
const EMPTY_BOTS: TerminalBot[] = [];
const EMPTY_ARCHIVED_BOTS: TerminalBot[] = [];
const EMPTY_SPACES: SpaceInfo[] = [];
const EMPTY_BOT_ASKS: BotAskInfo[] = [];

/**
 * Attempts to apply an incoming `/ws/events` frame (direct or `{ seq, event }`
 * envelope) directly to the TanStack Query cache for `hubTodos` or `hubDrafts`
 * in-place (0-RTT, 0 HTTP calls).
 *
 * Returns `{ handled: true }` when the cache was patched (or confirmed no-op),
 * signaling callers to skip scheduling a full `listTodos()` / `listDrafts()`
 * HTTP refetch. Returns `{ handled: false }` for legacy Hubs without inline
 * delta payloads or for non-todo/draft events so existing HTTP sync runs.
 */
export function applyHubWsDeltaToQueryCache(
  rawEvent: Record<string, unknown>,
  queryClient: Pick<
    typeof odkQueryClient,
    "getQueryData" | "setQueryData"
  > = odkQueryClient,
): { domain: "todos" | "drafts" | null; handled: boolean } {
  const extracted = extractHubDeltaEvent(rawEvent);
  if (!extracted) {
    return { domain: null, handled: false };
  }

  if (extracted.domain === "todos") {
    const key = odkQueryKeys.hubTodos();
    const prev = queryClient.getQueryData<TodoInfo[]>(key) ?? EMPTY_TODOS;
    const { next, handled } = applyTodoWsDelta(prev, extracted.event);
    if (!handled) {
      return { domain: "todos", handled: false };
    }
    if (queryClient === odkQueryClient) {
      setSharedQueryData<TodoInfo[]>(key, next, EMPTY_TODOS);
    } else {
      queryClient.setQueryData<TodoInfo[]>(key, next);
    }
    return { domain: "todos", handled: true };
  }

  const key = odkQueryKeys.hubDrafts();
  const prev = queryClient.getQueryData<DraftInfo[]>(key) ?? EMPTY_DRAFTS;
  const { next, handled } = applyDraftWsDelta(prev, extracted.event);
  if (!handled) {
    return { domain: "drafts", handled: false };
  }
  if (queryClient === odkQueryClient) {
    setSharedQueryData<DraftInfo[]>(key, next, EMPTY_DRAFTS);
  } else {
    queryClient.setQueryData<DraftInfo[]>(key, next);
  }
  return { domain: "drafts", handled: true };
}

/**
 * Merges incoming `summary_only` draft rows with any already-hydrated drafts in
 * local state so background list refreshes never discard cached full bodies
 * whose `updated_at` and `title` have not changed.
 */
export function mergeSummaryDraftsWithHydrated(
  prev: readonly DraftInfo[],
  incoming: readonly DraftInfo[],
): DraftInfo[] {
  if (prev.length === 0) return [...incoming];
  const prevById = new Map<string, DraftInfo>();
  for (const d of prev) {
    if (!d.summary_only) prevById.set(d.id, d);
  }
  if (prevById.size === 0) return [...incoming];
  return incoming.map((d) => {
    if (!d.summary_only) return d;
    const cached = prevById.get(d.id);
    if (
      cached &&
      cached.updated_at === d.updated_at &&
      cached.title === d.title
    ) {
      return {
        ...d,
        content: cached.content,
        summary_only: false,
        content_bytes: undefined,
        content_preview: undefined,
      };
    }
    return d;
  });
}

/**
 * Stores a full hydrated draft back into the shared TanStack Query cache so
 * reopening the draft from any stage or workspace is instant.
 */
export function cacheHydratedDraft(fullDraft: DraftInfo): void {
  const normalized: DraftInfo = {
    ...fullDraft,
    summary_only: false,
    content_bytes: undefined,
    content_preview: undefined,
  };
  setSharedQueryData<DraftInfo[]>(
    odkQueryKeys.hubDrafts(),
    (prev) => {
      const idx = prev.findIndex((d) => d.id === normalized.id);
      if (idx === -1) return prev;
      const next = [...prev];
      next[idx] = normalized;
      return next;
    },
    EMPTY_DRAFTS,
  );
}

const inflightDraftHydrations = new Map<string, Promise<DraftInfo>>();

/**
 * Transparently hydrates a `summary_only` draft via `GET /api/drafts/:id`,
 * deduplicating concurrent requests and caching the full body back into
 * `hubDrafts`. Already-hydrated drafts resolve immediately without network I/O.
 */
export async function hydrateDraft(draft: DraftInfo): Promise<DraftInfo> {
  if (!draft.summary_only) return draft;
  const cached = odkQueryClient
    .getQueryData<DraftInfo[]>(odkQueryKeys.hubDrafts())
    ?.find(
      (d) =>
        d.id === draft.id &&
        !d.summary_only &&
        d.updated_at === draft.updated_at,
    );
  if (cached) return cached;

  const inflightKey = `${draft.id}:${draft.updated_at}`;
  let pending = inflightDraftHydrations.get(inflightKey);
  if (!pending) {
    pending = getDraft(draft.id)
      .then((full) => {
        const normalized: DraftInfo = {
          ...full,
          summary_only: false,
          content_bytes: undefined,
          content_preview: undefined,
        };
        cacheHydratedDraft(normalized);
        return normalized;
      })
      .finally(() => {
        inflightDraftHydrations.delete(inflightKey);
      });
    inflightDraftHydrations.set(inflightKey, pending);
  }
  return pending;
}

export function usePrecisionHubState({
  taskRefStore,
  seedIfEmpty,
  isZh,
  activeThreadId = null,
  setActiveThreadId,
}: UsePrecisionHubStateOptions) {
  const activeThreadIdRef = useRef<string | null>(activeThreadId);
  activeThreadIdRef.current = activeThreadId;
  const protectedSessionsRef = useRef<Map<string, ProtectedSessionEntry>>(
    new Map(),
  );
  // Server state lives in TanStack Query (odkQueryClient) with structural sharing
  const hubSnapshotQuery = useQuery<BrowserStateSnapshot | null>(
    {
      queryKey: odkQueryKeys.hubBootstrap(),
      queryFn: () =>
        odkQueryClient.getQueryData<BrowserStateSnapshot | null>(
          odkQueryKeys.hubBootstrap(),
        ) ?? null,
      enabled: false,
      staleTime: Infinity,
      gcTime: Infinity,
    },
    odkQueryClient,
  );
  const hubTodosQuery = useQuery<TodoInfo[]>(
    {
      queryKey: odkQueryKeys.hubTodos(),
      queryFn: () =>
        odkQueryClient.getQueryData<TodoInfo[]>(odkQueryKeys.hubTodos()) ??
        EMPTY_TODOS,
      enabled: false,
      staleTime: Infinity,
      gcTime: Infinity,
    },
    odkQueryClient,
  );
  const hubDraftsQuery = useQuery<DraftInfo[]>(
    {
      queryKey: odkQueryKeys.hubDrafts(),
      queryFn: () =>
        odkQueryClient.getQueryData<DraftInfo[]>(odkQueryKeys.hubDrafts()) ??
        EMPTY_DRAFTS,
      enabled: false,
      staleTime: Infinity,
      gcTime: Infinity,
    },
    odkQueryClient,
  );
  const hubBotsQuery = useQuery<TerminalBot[]>(
    {
      queryKey: odkQueryKeys.hubBots(),
      queryFn: () =>
        odkQueryClient.getQueryData<TerminalBot[]>(odkQueryKeys.hubBots()) ??
        EMPTY_BOTS,
      enabled: false,
      staleTime: Infinity,
      gcTime: Infinity,
    },
    odkQueryClient,
  );
  const hubArchivedBotsQuery = useQuery<TerminalBot[]>(
    {
      queryKey: odkQueryKeys.hubArchivedBots(),
      queryFn: () =>
        odkQueryClient.getQueryData<TerminalBot[]>(
          odkQueryKeys.hubArchivedBots(),
        ) ?? EMPTY_ARCHIVED_BOTS,
      enabled: false,
      staleTime: Infinity,
      gcTime: Infinity,
    },
    odkQueryClient,
  );
  const hubSpacesQuery = useQuery<SpaceInfo[]>(
    {
      queryKey: odkQueryKeys.hubSpaces(),
      queryFn: () =>
        odkQueryClient.getQueryData<SpaceInfo[]>(odkQueryKeys.hubSpaces()) ??
        EMPTY_SPACES,
      enabled: false,
      staleTime: Infinity,
      gcTime: Infinity,
    },
    odkQueryClient,
  );
  const hubBotAsksQuery = useQuery<BotAskInfo[]>(
    {
      queryKey: odkQueryKeys.hubBotAsks(),
      queryFn: () =>
        odkQueryClient.getQueryData<BotAskInfo[]>(odkQueryKeys.hubBotAsks()) ??
        EMPTY_BOT_ASKS,
      enabled: false,
      staleTime: Infinity,
      gcTime: Infinity,
    },
    odkQueryClient,
  );

  const hubSnapshot = hubSnapshotQuery.data ?? null;
  const hubTodos = hubTodosQuery.data ?? EMPTY_TODOS;
  const hubDrafts = hubDraftsQuery.data ?? EMPTY_DRAFTS;
  const hubBots = hubBotsQuery.data ?? EMPTY_BOTS;
  const hubArchivedBots = hubArchivedBotsQuery.data ?? EMPTY_ARCHIVED_BOTS;
  const hubSpaces = hubSpacesQuery.data ?? EMPTY_SPACES;
  const hubBotAsks = hubBotAsksQuery.data ?? EMPTY_BOT_ASKS;
  const archivedAgentsLoadedRef = useRef(false);
  const archivedAgents = useMemo(
    () => deriveArchivedAgentMembers(hubArchivedBots),
    [hubArchivedBots],
  );

  const sessionMutationSeqRef = useRef(0);
  const protectSessionRecord = useCallback(
    (
      record: LocalAgentTaskRecord,
      botAttachment?: {
        botId: string;
        link: { terminal_id: string; task_ref: string | null; created_at: number };
      },
    ) => {
      sessionMutationSeqRef.current += 1;
      const now = Date.now();
      for (const [id, entry] of protectedSessionsRef.current.entries()) {
        if (entry.expiresAt <= now) {
          protectedSessionsRef.current.delete(id);
        }
      }
      protectedSessionsRef.current.set(record.id, {
        record,
        botId: botAttachment?.botId,
        link: botAttachment?.link,
        expiresAt: now + PROTECTED_SESSION_TTL_MS,
      });
    },
    [],
  );
  const setHubSnapshot = useCallback(
    (
      next:
        | BrowserStateSnapshot
        | null
        | ((prev: BrowserStateSnapshot | null) => BrowserStateSnapshot | null),
    ) => {
      sessionMutationSeqRef.current += 1;
      setSharedQueryData<BrowserStateSnapshot | null>(
        odkQueryKeys.hubBootstrap(),
        next,
        null,
      );
    },
    [],
  );
  const setHubTodos = useCallback(
    (next: TodoInfo[] | ((prev: TodoInfo[]) => TodoInfo[])) => {
      setSharedQueryData<TodoInfo[]>(
        odkQueryKeys.hubTodos(),
        next,
        EMPTY_TODOS,
      );
    },
    [],
  );
  const setHubDrafts = useCallback(
    (next: DraftInfo[] | ((prev: DraftInfo[]) => DraftInfo[])) => {
      setSharedQueryData<DraftInfo[]>(
        odkQueryKeys.hubDrafts(),
        next,
        EMPTY_DRAFTS,
      );
    },
    [],
  );
  const setHubBots = useCallback(
    (next: TerminalBot[] | ((prev: TerminalBot[]) => TerminalBot[])) => {
      sessionMutationSeqRef.current += 1;
      setSharedQueryData<TerminalBot[]>(
        odkQueryKeys.hubBots(),
        next,
        EMPTY_BOTS,
      );
    },
    [],
  );
  const setHubArchivedBots = useCallback(
    (next: TerminalBot[] | ((prev: TerminalBot[]) => TerminalBot[])) => {
      setSharedQueryData<TerminalBot[]>(
        odkQueryKeys.hubArchivedBots(),
        next,
        EMPTY_ARCHIVED_BOTS,
      );
    },
    [],
  );
  const setHubSpaces = useCallback(
    (next: SpaceInfo[] | ((prev: SpaceInfo[]) => SpaceInfo[])) => {
      setSharedQueryData<SpaceInfo[]>(
        odkQueryKeys.hubSpaces(),
        next,
        EMPTY_SPACES,
      );
    },
    [],
  );
  const botAskMutationSeqRef = useRef(0);
  const setHubBotAsks = useCallback(
    (next: BotAskInfo[] | ((prev: BotAskInfo[]) => BotAskInfo[])) => {
      botAskMutationSeqRef.current += 1;
      setSharedQueryData<BotAskInfo[]>(
        odkQueryKeys.hubBotAsks(),
        next,
        EMPTY_BOT_ASKS,
      );
    },
    [],
  );

  // Global dialog state lives in Zustand (useOdkUiStore)
  const adoptDialog = useOdkUiStore((s) => s.adoptDialog);
  const setAdoptDialog = useOdkUiStore((s) => s.setAdoptDialog);

  useEffect(() => {
    if (seedIfEmpty) {
      if (taskRefStore.list().length === 0) {
        seedDefaultLocalSessions(taskRefStore);
      }
      return;
    }
    purgeStaleMockSeedRecords(taskRefStore);
  }, [seedIfEmpty, taskRefStore]);

  // Hydrate real data from the connected Mac mini / remote Hub via authenticated api.ts.
  // Core shell data (bootstrap, bots, spaces, task refs) runs on an independent fast
  // lane and commits progressively as each response arrives, so multi-megabyte `/api/drafts`
  // or `/api/todos` payloads never block initial Agents/Chat rendering or saturate the
  // encrypted tunnel on unrelated WS updates.
  const [hubHydrating, setHubHydrating] = useState<boolean>(
    () =>
      !odkQueryClient.getQueryData<BrowserStateSnapshot | null>(
        odkQueryKeys.hubBootstrap(),
      ),
  );
  /** How the first load of conversations and agents together went. */
  const [firstSync, setFirstSync] = useState<"loading" | "failed" | "done">(() =>
    hubHydrating ? "loading" : "done",
  );
  const coreInFlightRef = useRef(false);
  const corePendingScopeRef = useRef<HubSyncScope | null>(null);
  const draftsInFlightRef = useRef(false);
  const draftsPendingRef = useRef(false);
  const todosInFlightRef = useRef(false);
  const todosPendingRef = useRef(false);
  const lastDraftsSyncAtRef = useRef(0);
  const lastTodosSyncAtRef = useRef(0);
  const retryTimerRef = useRef<number | null>(null);

  const syncDraftsFromHub = useCallback(async () => {
    if (draftsInFlightRef.current) {
      draftsPendingRef.current = true;
      return;
    }
    draftsInFlightRef.current = true;
    try {
      const drafts = await listDrafts({ summaryOnly: true }).catch(
        () => null as DraftInfo[] | null,
      );
      if (drafts !== null && Array.isArray(drafts)) {
        lastDraftsSyncAtRef.current = Date.now();
        setHubDrafts((prev) => mergeSummaryDraftsWithHydrated(prev, drafts));
      }
    } finally {
      draftsInFlightRef.current = false;
      if (draftsPendingRef.current) {
        draftsPendingRef.current = false;
        void syncDraftsFromHub();
      }
    }
  }, [setHubDrafts]);

  const syncTodosFromHub = useCallback(async () => {
    if (todosInFlightRef.current) {
      todosPendingRef.current = true;
      return;
    }
    todosInFlightRef.current = true;
    try {
      const todos = await listTodos({ view: "all" }).catch(
        () => null as TodoInfo[] | null,
      );
      if (todos !== null && Array.isArray(todos)) {
        lastTodosSyncAtRef.current = Date.now();
        setHubTodos(todos);
      }
    } finally {
      todosInFlightRef.current = false;
      if (todosPendingRef.current) {
        todosPendingRef.current = false;
        void syncTodosFromHub();
      }
    }
  }, [setHubTodos]);

  const syncCoreFromHub = useCallback(
    async (wantCore: boolean, wantBotAsks: boolean) => {
      if (!wantCore && !wantBotAsks) return;
      if (coreInFlightRef.current) {
        corePendingScopeRef.current = mergeHubSyncScope(
          corePendingScopeRef.current,
          { core: wantCore, botAsks: wantBotAsks },
        );
        return;
      }
      coreInFlightRef.current = true;
      const botAskSeqAtStart = botAskMutationSeqRef.current;
      const sessionSeqAtStart = sessionMutationSeqRef.current;
      try {
        const snapshotPromise = wantCore
          ? getBootstrap(getDeviceId()).catch(() => null)
          : Promise.resolve(null as BrowserStateSnapshot | null);
        const botsPromise = wantCore
          ? listTerminalBots({ kind: "all" })
              .then((bots) => {
                // Commit live bots immediately as soon as the lightweight list lands,
                // without waiting for bootstrap or task-ref assignment.
                if (
                  Array.isArray(bots) &&
                  sessionMutationSeqRef.current === sessionSeqAtStart
                ) {
                  const liveBots = bots.filter((b) => !b.archived_at);
                  const nowMs = Date.now();
                  for (const bot of liveBots) {
                    for (const link of bot.sessions ?? []) {
                      const entry = protectedSessionsRef.current.get(
                        link.terminal_id,
                      );
                      if (entry && entry.botId === bot.id) {
                        protectedSessionsRef.current.delete(link.terminal_id);
                      }
                    }
                  }
                  setSharedQueryData<TerminalBot[]>(
                    odkQueryKeys.hubBots(),
                    mergeProtectedBotSessions(
                      liveBots,
                      protectedSessionsRef.current,
                      nowMs,
                    ),
                    EMPTY_BOTS,
                  );
                  setHubHydrating(false);
                }
                return bots;
              })
              .catch(() => null as TerminalBot[] | null)
          : Promise.resolve(null as TerminalBot[] | null);
        const spacesPromise = wantCore
          ? listSpaces()
              .then((spaces) => {
                if (Array.isArray(spaces)) {
                  setHubSpaces(
                    [...spaces].sort(
                      (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0),
                    ),
                  );
                }
                return spaces;
              })
              .catch(() => null as SpaceInfo[] | null)
          : Promise.resolve(null as SpaceInfo[] | null);
        const hubRefsPromise = wantCore
          ? listLocalTaskRefs().catch(
              () => null as HubLocalTaskRefRecord[] | null,
            )
          : Promise.resolve(null as HubLocalTaskRefRecord[] | null);
        const botAsksPromise = wantBotAsks
          ? listOpenBotAsks()
              .then((botAsks) => {
                if (Array.isArray(botAsks)) {
                  if (botAskMutationSeqRef.current === botAskSeqAtStart) {
                    setSharedQueryData<BotAskInfo[]>(
                      odkQueryKeys.hubBotAsks(),
                      botAsks.filter((a) => a.status === "open"),
                      EMPTY_BOT_ASKS,
                    );
                  } else {
                    corePendingScopeRef.current = mergeHubSyncScope(
                      corePendingScopeRef.current,
                      { botAsks: true },
                    );
                  }
                }
                return botAsks;
              })
              .catch(() => null as BotAskInfo[] | null)
          : Promise.resolve(null as BotAskInfo[] | null);

        const [snapshot, bots, hubRefs] = await Promise.all([
          snapshotPromise,
          botsPromise,
          hubRefsPromise,
          spacesPromise,
          botAsksPromise,
        ]);

        if (wantCore) {
          const sessionStateMutatedInFlight =
            sessionMutationSeqRef.current !== sessionSeqAtStart;
          if (sessionStateMutatedInFlight) {
            corePendingScopeRef.current = mergeHubSyncScope(
              corePendingScopeRef.current,
              { core: true },
            );
          }

          if (snapshot && !sessionStateMutatedInFlight) {
            setSharedQueryData<BrowserStateSnapshot | null>(
              odkQueryKeys.hubBootstrap(),
              snapshot,
              null,
            );
            setHubHydrating(false);
            const existingById = new Map(
              taskRefStore.list().map((r) => [r.id, r]),
            );
            const effectiveBots =
              bots ??
              odkQueryClient.getQueryData<TerminalBot[]>(
                odkQueryKeys.hubBots(),
              ) ??
              null;
            const { liveItems, lastActivityByTerminalId } =
              buildLiveItemsFromSnapshot({
                snapshot,
                bots: effectiveBots,
                existingById,
              });

            if (hubRefs !== null) {
              const refBySession = new Map<string, HubLocalTaskRefRecord>();
              for (const r of hubRefs) {
                refBySession.set(r.session_id, r);
              }

              // Assign permanent Hub-side ODK-* refs in parallel for any newly
              // created sessions instead of awaiting them serially one by one.
              const missingRefItems = liveItems.filter(
                (item) => !refBySession.has(item.id),
              );
              if (missingRefItems.length > 0) {
                const assignedList = await Promise.all(
                  missingRefItems.map((item) =>
                    assignLocalTaskRef(item.id, item.title).catch(() => null),
                  ),
                );
                for (const assigned of assignedList) {
                  if (assigned) {
                    refBySession.set(assigned.session_id, assigned);
                  }
                }
              }

              // Re-check mutation sequence AFTER async `assignLocalTaskRef` calls:
              // if the user created/renamed/switched a session while refs were being
              // assigned, do NOT clobber `taskRefStore` with pre-mutation data.
              if (sessionMutationSeqRef.current !== sessionSeqAtStart) {
                corePendingScopeRef.current = mergeHubSyncScope(
                  corePendingScopeRef.current,
                  { core: true },
                );
              } else {
                const nowMs = Date.now();
                const reconciled: LocalAgentTaskRecord[] = [];
                for (const item of liveItems) {
                  const hubRec = refBySession.get(item.id);
                  const fallbackExisting = existingById.get(item.id);
                  const resolvedRef =
                    hubRec && isOdkRef(hubRec.local_ref)
                      ? hubRec.local_ref
                      : fallbackExisting && isOdkRef(fallbackExisting.ref)
                        ? fallbackExisting.ref
                        : taskRefStore.allocate({
                            sessionId: item.id,
                            title: item.title || "",
                            cwd: item.cwd,
                            machineId: item.machineId,
                            agentKind: item.agentKind,
                            status: item.status,
                          }).ref;
                  const createdAt =
                    hubRec?.created_at ||
                    fallbackExisting?.createdAt ||
                    item.createdAt ||
                    nowMs;
                  const liveActivity =
                    lastActivityByTerminalId.get(item.id) ?? 0;
                  const freshestActivity =
                    liveActivity > 0
                      ? liveActivity
                      : Math.max(
                          fallbackExisting?.updatedAt ?? 0,
                          hubRec?.updated_at ?? 0,
                          createdAt,
                        );
                  const resolvedCloudBinding =
                    hubRec?.promoted_cloud_ref && hubRec?.promoted_list_id
                      ? {
                          cloudRef: hubRec.promoted_cloud_ref,
                          listKey: hubRec.promoted_list_id,
                          taskId: item.id,
                        }
                      : item.cloudBinding;
                  reconciled.push({
                    id: item.id,
                    ref: resolvedRef,
                    title:
                      item.title ||
                      hubRec?.title ||
                      fallbackExisting?.title ||
                      "",
                    cwd: item.cwd,
                    machineId: item.machineId,
                    agentKind: item.agentKind,
                    status: readLocalTaskStatusOverride(item.id) ?? item.status,
                    createdAt,
                    updatedAt: freshestActivity || nowMs,
                    spaceId: item.spaceId,
                    groupId: item.groupId,
                    ...(resolvedCloudBinding
                      ? { cloudBinding: resolvedCloudBinding }
                      : null),
                  });
                }
                const transientEmptySnapshot =
                  reconciled.length === 0 &&
                  existingById.size > 0 &&
                  (snapshot.machines.length === 0 ||
                    snapshot.machines.every(
                      (m) => !(m as { online?: boolean }).online,
                    ));
                const finalReconciled = mergeProtectedThreadsIntoReconciled({
                  reconciled,
                  protectedEntries: protectedSessionsRef.current,
                  existingById,
                  activeThreadId: activeThreadIdRef.current,
                  transientEmptySnapshot,
                  nowMs,
                });
                const hubConfirmedIds = new Set(reconciled.map((r) => r.id));
                for (const id of hubConfirmedIds) {
                  const entry = protectedSessionsRef.current.get(id);
                  if (entry && !entry.botId) {
                    protectedSessionsRef.current.delete(id);
                  }
                }
                taskRefStore.reconcile(finalReconciled);
                if (bots) setFirstSync("done");
              }
            } else if (liveItems.length > 0) {
              const nowMs = Date.now();
              const fallback: LocalAgentTaskRecord[] = liveItems.map(
                (item, idx) => {
                  const createdAt = item.createdAt || nowMs;
                  const liveActivity =
                    lastActivityByTerminalId.get(item.id) ?? 0;
                  const freshestActivity =
                    liveActivity > 0
                      ? liveActivity
                      : Math.max(
                          existingById.get(item.id)?.updatedAt ?? 0,
                          item.createdAt || 0,
                        );
                  return {
                    id: item.id,
                    ref: formatOdkRef(idx + 1),
                    title: item.title,
                    cwd: item.cwd,
                    machineId: item.machineId,
                    agentKind: item.agentKind,
                    status: readLocalTaskStatusOverride(item.id) ?? item.status,
                    createdAt,
                    updatedAt: freshestActivity || nowMs,
                    spaceId: item.spaceId,
                    groupId: item.groupId,
                    ...(item.cloudBinding
                      ? { cloudBinding: item.cloudBinding }
                      : null),
                  };
                },
              );
              taskRefStore.reconcile(
                mergeProtectedThreadsIntoReconciled({
                  reconciled: fallback,
                  protectedEntries: protectedSessionsRef.current,
                  existingById,
                  activeThreadId: activeThreadIdRef.current,
                  nowMs,
                }),
              );
            }
          }

          // If any core Hub query failed transiently (e.g. during WLAN/Relay switch
          // or app resume before encrypted transport finishes re-handshaking), retry
          // quickly instead of leaving stale/empty lists for 30s.
          if (snapshot === null || bots === null) {
            setFirstSync((prev) => (prev === "done" ? prev : "failed"));
            if (typeof window !== "undefined" && !retryTimerRef.current) {
              retryTimerRef.current = window.setTimeout(() => {
                retryTimerRef.current = null;
                void syncCoreFromHub(true, true);
              }, 2_500);
            }
          } else {
            setHubHydrating(false);
            // An older Hub without task refs, or one with no conversations at all
            if (hubRefs === null) setFirstSync("done");
          }
        }
      } catch {
        // Non-fatal: Hub may be offline or not configured yet
      } finally {
        coreInFlightRef.current = false;
        const pending = corePendingScopeRef.current;
        if (pending && (pending.core || pending.botAsks)) {
          corePendingScopeRef.current = null;
          void syncCoreFromHub(Boolean(pending.core), Boolean(pending.botAsks));
        }
      }
    },
    [setHubSpaces, taskRefStore],
  );

  const syncFromRealHub = useCallback(
    async (scope?: HubSyncScope) => {
      const effective: HubSyncScope = scope ?? FULL_HUB_SYNC_SCOPE;
      const tasks: Promise<void>[] = [];
      if (effective.core || effective.botAsks) {
        tasks.push(
          syncCoreFromHub(Boolean(effective.core), Boolean(effective.botAsks)),
        );
      }
      if (effective.todos) {
        const todoTask = syncTodosFromHub();
        if (!effective.core && !effective.botAsks) {
          tasks.push(todoTask);
        }
      }
      if (effective.drafts) {
        const draftTask = syncDraftsFromHub();
        // Drafts can be multi-megabyte HTML/Markdown; only await when explicitly
        // syncing drafts alone so core UI hydration & mutations stay instant.
        if (!effective.core && !effective.botAsks && !effective.todos) {
          tasks.push(draftTask);
        }
      }
      if (tasks.length > 0) {
        await Promise.all(tasks);
      }
    },
    [syncCoreFromHub, syncDraftsFromHub, syncTodosFromHub],
  );

  const applyHubWsDelta = useCallback(
    (rawEvent: Record<string, unknown>): boolean => {
      const res = applyHubWsDeltaToQueryCache(rawEvent, odkQueryClient);
      if (!res.handled) return false;
      if (res.domain === "todos" && lastTodosSyncAtRef.current > 0) {
        lastTodosSyncAtRef.current = Date.now();
      } else if (res.domain === "drafts" && lastDraftsSyncAtRef.current > 0) {
        lastDraftsSyncAtRef.current = Date.now();
      }
      return true;
    },
    [],
  );

  useEffect(() => {
    // Hydrate fast core shell (`bootstrap`, `bots`, `spaces`, `localTaskRefs`,
    // `botAsks`) immediately at t=0 so the single encrypted Noise tunnel stays
    // 100% free for the active chat's first-paint transcript (avoiding head-of-line
    // blocking behind multi-megabyte `/api/drafts` payloads in `outbound.rs`).
    void syncFromRealHub({ core: true, botAsks: true });
    if (typeof window === "undefined") return;
    const todosTimer = window.setTimeout(() => {
      void syncFromRealHub({ todos: true });
    }, 500);
    const draftsTimer = window.setTimeout(() => {
      void syncFromRealHub({ drafts: true });
    }, 1_800);
    // Event-driven revalidation only (WS `/ws/events` handles live updates;
    // refocus / visibility / online revalidates core immediately and only
    // refreshes heavy drafts/todos when stale so tab switches stay lightweight).
    const SECONDARY_STALE_MS = 60_000;
    const revalidateOnActive = () => {
      const now = Date.now();
      void syncFromRealHub({
        core: true,
        botAsks: true,
        todos: now - lastTodosSyncAtRef.current >= SECONDARY_STALE_MS,
        drafts: now - lastDraftsSyncAtRef.current >= SECONDARY_STALE_MS,
      });
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        revalidateOnActive();
      }
    };
    window.addEventListener("focus", revalidateOnActive);
    window.addEventListener("online", revalidateOnActive);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }
    return () => {
      window.clearTimeout(todosTimer);
      window.clearTimeout(draftsTimer);
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      window.removeEventListener("focus", revalidateOnActive);
      window.removeEventListener("online", revalidateOnActive);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
    };
  }, [syncFromRealHub]);

  // Immediately patch `updatedAt` in taskRefStore whenever a thread's real
  // transcript messages arrive, so sidebar activity & sort order reflect the
  // true last-message timestamp without waiting for the next Hub snapshot.
  useEffect(() => {
    return subscribeLastTranscriptMessageAt((threadId, atMs) => {
      const current = taskRefStore.getSnapshot();
      const existing = current.find((r) => r.id === threadId);
      // Only ever forward: a new message moves a thread up, never down.
      if (!existing || existing.updatedAt >= atMs) return;
      taskRefStore.reconcile(
        current.map((r) => (r.id === threadId ? { ...r, updatedAt: atMs } : r)),
      );
    });
  }, [taskRefStore]);

  const renameThread = useCallback(
    async (
      record: LocalAgentTaskRecord,
      nextTitle: string,
      fallbackMachineId?: string,
    ) => {
      const trimmed = nextTitle.trim();
      if (!trimmed || trimmed === record.title) return;
      const preservedAgentKind = resolveConversationAgent(record);
      taskRefStore.update(record.id, {
        title: trimmed,
        ...(preservedAgentKind !== "terminal"
          ? { agentKind: preservedAgentKind }
          : null),
      });
      setHubSnapshot((prev) =>
        prev
          ? {
              ...prev,
              terminals: (prev.terminals ?? []).map((t) =>
                t.id === record.id ? { ...t, custom_title: trimmed } : t,
              ),
              agent_sessions: (prev.agent_sessions ?? []).map((s) =>
                s.id === record.id ? { ...s, title: trimmed } : s,
              ),
            }
          : prev,
      );
      const targetMachineId = record.machineId || fallbackMachineId;
      const isStructuredSession = Boolean(
        hubSnapshot?.agent_sessions?.some((s) => s.id === record.id),
      );
      if (targetMachineId) {
        if (isStructuredSession) {
          await renameBotSession(
            targetMachineId,
            record.id,
            trimmed,
            getDeviceId(),
          ).catch(() => {});
        } else {
          await renameTerminal(targetMachineId, record.id, trimmed).catch(
            () => {},
          );
        }
      }
      await assignLocalTaskRef(record.id, trimmed).catch(() => {});
    },
    [hubSnapshot?.agent_sessions, taskRefStore],
  );

  const deleteThread = useCallback(
    (
      record: LocalAgentTaskRecord,
      options: {
        activeThreadId: string | null;
        fallbackMachineId?: string;
        clearThreadTranscript: (threadId: string) => void;
      },
    ) => {
      sessionMutationSeqRef.current += 1;
      protectedSessionsRef.current.delete(record.id);
      taskRefStore.remove(record.id);
      removeLocalAgentSession(record.id);
      options.clearThreadTranscript(record.id);
      if (
        options.activeThreadId === record.id ||
        options.activeThreadId === record.ref
      ) {
        const remaining = taskRefStore.list();
        setActiveThreadId(remaining[0]?.id ?? null);
      }
      // If backed by a live Hub terminal OR a persisted/hibernated Bot session,
      // destroy it on the Hub and prune ONLY the session link from `hubBots`
      // (promoting primary `terminal_id` to the next remaining clone or `""`) —
      // NEVER remove the Bot entity itself.
      const matchingBot = hubBots.find(
        (b) =>
          !b.archived_at &&
          (b.terminal_id === record.id ||
            b.structured_session_id === record.id ||
            Boolean(b.sessions?.some((s) => s.terminal_id === record.id))),
      );
      const isStructuredSession = Boolean(
        hubSnapshot?.agent_sessions?.some((s) => s.id === record.id),
      );
      const isLiveTerminal =
        record.agentKind === "terminal" ||
        Boolean(hubSnapshot?.terminals?.some((t) => t.id === record.id));
      if (matchingBot) {
        setHubBots((prev) => pruneSessionFromBots(prev, record.id));
      }
      if (isStructuredSession) {
        setHubSnapshot((prev) =>
          prev
            ? {
                ...prev,
                agent_sessions: (prev.agent_sessions ?? []).filter(
                  (s) => s.id !== record.id,
                ),
                side_chats: (prev.side_chats ?? []).filter(
                  (sc) => sc.terminal_id !== record.id,
                ),
              }
            : prev,
        );
        const targetMachineId =
          record.machineId ||
          matchingBot?.machine_id ||
          options.fallbackMachineId;
        if (targetMachineId) {
          const deviceId = getDeviceId();
          void (async () => {
            try {
              await requestControl(targetMachineId, deviceId);
            } catch {
              // Best-effort control acquisition before delete
            }
            await deleteBotSession(targetMachineId, record.id, deviceId).catch(
              () => {},
            );
          })();
        }
      } else if (isLiveTerminal || matchingBot) {
        setHubSnapshot((prev) =>
          prev
            ? {
                ...prev,
                terminals: prev.terminals.filter((t) => t.id !== record.id),
                side_chats: (prev.side_chats ?? []).filter(
                  (sc) => sc.terminal_id !== record.id,
                ),
              }
            : prev,
        );
        const targetMachineId =
          record.machineId ||
          matchingBot?.machine_id ||
          options.fallbackMachineId;
        if (targetMachineId) {
          const deviceId = getDeviceId();
          void (async () => {
            try {
              await requestControl(targetMachineId, deviceId);
            } catch {
              // Best-effort control acquisition before destroy
            }
            await destroyTerminal(targetMachineId, record.id, deviceId).catch(
              () => {},
            );
          })();
        }
      }
    },
    [hubBots, hubSnapshot?.terminals, setActiveThreadId, taskRefStore],
  );

  const deleteThreads = useCallback(
    (
      records: readonly LocalAgentTaskRecord[],
      options: {
        activeThreadId: string | null;
        fallbackMachineId?: string;
        clearThreadTranscript: (threadId: string) => void;
      },
    ) => {
      if (records.length === 0) return;
      if (records.length === 1) {
        deleteThread(records[0]!, options);
        return;
      }

      sessionMutationSeqRef.current += 1;
      const idsToDelete = new Set<string>();
      const refsToDelete = new Set<string>();
      for (const record of records) {
        idsToDelete.add(record.id);
        if (record.ref) refsToDelete.add(record.ref);
        protectedSessionsRef.current.delete(record.id);
        taskRefStore.remove(record.id);
        removeLocalAgentSession(record.id);
        options.clearThreadTranscript(record.id);
      }

      if (
        options.activeThreadId &&
        (idsToDelete.has(options.activeThreadId) ||
          refsToDelete.has(options.activeThreadId))
      ) {
        const remaining = taskRefStore.list();
        setActiveThreadId(remaining[0]?.id ?? null);
      }

      const structuredIds = new Set(
        (hubSnapshot?.agent_sessions ?? []).map((s) => s.id),
      );
      const liveTerminalIds = new Set(
        (hubSnapshot?.terminals ?? []).map((t) => t.id),
      );

      const matchedBotIds: string[] = [];
      const structuredOps: Array<{ machineId: string; id: string }> = [];
      const terminalOps: Array<{ machineId: string; id: string }> = [];

      for (const record of records) {
        const matchingBot = hubBots.find(
          (b) =>
            !b.archived_at &&
            (b.terminal_id === record.id ||
              b.structured_session_id === record.id ||
              Boolean(b.sessions?.some((s) => s.terminal_id === record.id))),
        );
        if (matchingBot) matchedBotIds.push(record.id);
        const targetMachineId =
          record.machineId ||
          matchingBot?.machine_id ||
          options.fallbackMachineId;
        if (!targetMachineId) continue;

        if (structuredIds.has(record.id)) {
          structuredOps.push({ machineId: targetMachineId, id: record.id });
        } else if (
          record.agentKind === "terminal" ||
          liveTerminalIds.has(record.id) ||
          matchingBot
        ) {
          terminalOps.push({ machineId: targetMachineId, id: record.id });
        }
      }

      if (matchedBotIds.length > 0) {
        setHubBots((prev) => {
          let next = prev;
          for (const id of matchedBotIds) {
            next = pruneSessionFromBots(next, id);
          }
          return next;
        });
      }

      if (structuredOps.length > 0 || terminalOps.length > 0) {
        setHubSnapshot((prev) =>
          prev
            ? {
                ...prev,
                agent_sessions: (prev.agent_sessions ?? []).filter(
                  (s) => !idsToDelete.has(s.id),
                ),
                terminals: prev.terminals.filter((t) => !idsToDelete.has(t.id)),
                side_chats: (prev.side_chats ?? []).filter(
                  (sc) => !idsToDelete.has(sc.terminal_id),
                ),
              }
            : prev,
        );

        const deviceId = getDeviceId();
        const uniqueMachines = Array.from(
          new Set([
            ...structuredOps.map((op) => op.machineId),
            ...terminalOps.map((op) => op.machineId),
          ]),
        );
        void (async () => {
          await Promise.allSettled(
            uniqueMachines.map((machineId) =>
              requestControl(machineId, deviceId).catch(() => {}),
            ),
          );
          await Promise.allSettled([
            ...structuredOps.map((op) =>
              deleteBotSession(op.machineId, op.id, deviceId).catch(() => {}),
            ),
            ...terminalOps.map((op) =>
              destroyTerminal(op.machineId, op.id, deviceId).catch(() => {}),
            ),
          ]);
        })();
      }
    },
    [
      deleteThread,
      hubBots,
      hubSnapshot?.agent_sessions,
      hubSnapshot?.terminals,
      setActiveThreadId,
      taskRefStore,
    ],
  );

  const selectAgent = useCallback(
    (agent: PrecisionAgentMember) => {
      useOdkUiStore.getState().setSelectedAgentId(agent.id);
      // Prefer an already-tracked thread belonging to this agent (bound structured
      // session when in structured mode, otherwise primary terminal or 1:N session)
      // instead of fabricating a temporary local record that gets wiped on next Hub sync.
      const primaryTid = resolveBotActiveThreadId(agent);
      const existingPrimary = primaryTid
        ? taskRefStore.getBySessionId(primaryTid)
        : undefined;
      if (existingPrimary) {
        setActiveThreadId(existingPrimary.id);
        return;
      }
      if (isStructuredBot(agent) && primaryTid) {
        taskRefStore.allocate({
          sessionId: primaryTid,
          title: agent.name,
          cwd: agent.cwd || "~",
          machineId: agent.machineId,
          agentKind: agent.engine || "claude",
          status: agent.status === "working" ? "in-progress" : "not-started",
        });
        setActiveThreadId(primaryTid);
        return;
      }
      for (const sid of agent.sessionIds ?? []) {
        const cleanSid = sid?.trim();
        if (!cleanSid) continue;
        const existingSub = taskRefStore.getBySessionId(cleanSid);
        if (existingSub) {
          setActiveThreadId(existingSub.id);
          return;
        }
      }
      // 0-clone Bot (`terminalId === ""` and 0 sessions): stay selected without fabricating
      // a broken dead terminal record.
      if (!primaryTid) {
        return;
      }
      // Only allocate a record for an absent primary terminal when the Bot is
      // sleeping/waking or its machine is temporarily offline — never for a
      // genuinely destroyed terminal on an online machine.
      const isSleepingOrOfflineMachine =
        (Boolean(agent.sleepState) && agent.sleepState !== "active") ||
        agent.machineOnline === false;
      if (isSleepingOrOfflineMachine || agent.status !== "offline") {
        taskRefStore.allocate({
          sessionId: primaryTid,
          title: agent.name,
          cwd: agent.cwd || "~",
          machineId: agent.machineId,
          agentKind: agent.engine || "terminal",
          status: agent.status === "working" ? "in-progress" : "not-started",
        });
        setActiveThreadId(primaryTid);
      }
    },
    [setActiveThreadId, taskRefStore],
  );

  const openAdoptThread = useCallback(
    (record: LocalAgentTaskRecord, defaultSpaceId?: string | null) => {
      setAdoptDialog({
        record,
        name:
          record.title.replace(/^[^\w\u4e00-\u9fa5]+/, "").slice(0, 32) ||
          record.ref,
        handle: "",
        role: "",
        spaceId: defaultSpaceId ?? null,
        isManager: false,
        saving: false,
        error: null,
      });
    },
    [],
  );

  const submitAdoptThread = useCallback(async () => {
    if (!adoptDialog || adoptDialog.saving) return;
    const trimmedName = adoptDialog.name.trim();
    if (!trimmedName) return;
    const cleanedHandle = (adoptDialog.handle ?? "").trim().replace(/^@+/, "");
    setAdoptDialog((prev) =>
      prev ? { ...prev, saving: true, error: null } : null,
    );
    try {
      const created = await adoptTerminalBot({
        terminal_id: adoptDialog.record.id,
        name: trimmedName,
        role: adoptDialog.role.trim() || undefined,
        handle: cleanedHandle || undefined,
        space_id: adoptDialog.spaceId ?? undefined,
        is_manager: adoptDialog.isManager ? true : undefined,
      });
      setHubBots((prev) => [
        created,
        ...prev
          .filter(
            (b) => b.id !== created.id && b.terminal_id !== created.terminal_id,
          )
          .map((b) =>
            created.is_manager &&
            (b.space_id ?? null) === (created.space_id ?? null)
              ? { ...b, is_manager: false }
              : b,
          ),
      ]);
      setActiveThreadId(created.terminal_id);
      setAdoptDialog(null);
      void sendToBot(
        created.id,
        buildBotOnboardingPrompt(created.name, created.role, isZh),
      ).catch(() => {});
    } catch (err) {
      setAdoptDialog((prev) =>
        prev
          ? {
              ...prev,
              saving: false,
              error:
                err instanceof Error
                  ? err.message
                  : isZh
                    ? "升格失败，请确认当前对话已绑定远端终端"
                    : "Failed to promote conversation",
            }
          : null,
      );
    }
  }, [adoptDialog, isZh, setActiveThreadId]);

  const refreshArchivedAgents = useCallback(async () => {
    try {
      const archived = await listArchivedTerminalBots({ kind: "all" });
      archivedAgentsLoadedRef.current = true;
      setHubArchivedBots(Array.isArray(archived) ? archived : []);
    } catch {
      // Non-fatal: older Hub without /archived route or offline
    }
  }, [setHubArchivedBots]);

  const archiveAgent = useCallback(
    async (
      agent: PrecisionAgentMember,
      options?: { force?: boolean },
    ): Promise<TerminalBot> => {
      // Call backend FIRST so 409 embed-binding conflicts keep the Bot intact in hubBots
      // and surface cleanly to the Archive confirmation dialog.
      const archived = await archiveTerminalBot(agent.id, options);
      setHubBots((prev) => prev.filter((b) => b.id !== agent.id));
      if (archivedAgentsLoadedRef.current) {
        setHubArchivedBots((prev) => [
          archived,
          ...prev.filter((b) => b.id !== archived.id),
        ]);
        void refreshArchivedAgents();
      }
      return archived;
    },
    [refreshArchivedAgents, setHubArchivedBots, setHubBots],
  );

  const restoreAgent = useCallback(
    async (agentId: string): Promise<TerminalBot> => {
      const restored = await restoreTerminalBot(agentId);
      setHubArchivedBots((prev) => prev.filter((b) => b.id !== agentId));
      setHubBots((prev) => [
        restored,
        ...prev.filter((b) => b.id !== restored.id),
      ]);
      void syncFromRealHub({ core: true });
      return restored;
    },
    [setHubArchivedBots, setHubBots, syncFromRealHub],
  );

  const forkSessionToBot = useCallback(
    async (
      input: ForkBotFromSessionInput,
    ): Promise<ForkBotFromSessionResult> => {
      const result = await forkBotFromSession(input);
      removeLocalAgentSession(input.terminal_id);
      setHubBots((prev) => {
        const updated = prev
          .filter((b) => b.id !== result.bot.id)
          .map((b) => {
            if (result.source_bot && b.id === result.source_bot.id) {
              return result.source_bot;
            }
            const hadSession =
              b.terminal_id === input.terminal_id ||
              Boolean(b.sessions?.some((s) => s.terminal_id === input.terminal_id));
            if (!hadSession) return b;
            const remaining = (b.sessions ?? []).filter(
              (s) => s.terminal_id !== input.terminal_id,
            );
            return {
              ...b,
              terminal_id:
                b.terminal_id === input.terminal_id
                  ? (remaining[0]?.terminal_id ?? "")
                  : b.terminal_id,
              sessions: remaining,
            };
          });
        return [result.bot, ...updated];
      });
      useOdkUiStore.getState().setSelectedAgentId(result.bot.id);
      if (result.bot.terminal_id) {
        setActiveThreadId(result.bot.terminal_id);
      }
      void syncFromRealHub({ core: true });
      return result;
    },
    [setActiveThreadId, setHubBots, syncFromRealHub],
  );

  const updateAgent = useCallback(
    async (
      agentId: string,
      patch: {
        name: string;
        role: string;
        group?: string | null;
        keepAwake?: boolean;
        injectNotes?: boolean;
        notifyMuted?: boolean;
        notifyOnPermission?: boolean;
        notifyOnDone?: boolean;
        notifyOnError?: boolean;
        dueAt?: string | null;
        dueLabel?: string | null;
        statusText?: string | null;
        isManager?: boolean;
      },
    ) => {
      setHubBots((prev) => {
        const target = prev.find((b) => b.id === agentId);
        const targetSpaceId = target?.space_id ?? null;
        return prev.map((b) => {
          if (b.id === agentId) {
            return {
              ...b,
              name: patch.name,
              role: patch.role,
              ...(patch.group !== undefined ? { group: patch.group } : {}),
              ...(patch.keepAwake !== undefined
                ? { keep_awake: patch.keepAwake }
                : {}),
              ...(patch.injectNotes !== undefined
                ? { inject_notes: patch.injectNotes }
                : {}),
              ...(patch.notifyMuted !== undefined
                ? { notify_muted: patch.notifyMuted }
                : {}),
              ...(patch.notifyOnPermission !== undefined
                ? { notify_on_permission: patch.notifyOnPermission }
                : {}),
              ...(patch.notifyOnDone !== undefined
                ? { notify_on_done: patch.notifyOnDone }
                : {}),
              ...(patch.notifyOnError !== undefined
                ? { notify_on_error: patch.notifyOnError }
                : {}),
              ...(patch.dueAt !== undefined ? { due_at: patch.dueAt } : {}),
              ...(patch.dueLabel !== undefined
                ? { due_label: patch.dueLabel }
                : {}),
              ...(patch.statusText !== undefined
                ? { status_text: patch.statusText }
                : {}),
              ...(patch.isManager !== undefined
                ? { is_manager: patch.isManager }
                : {}),
            };
          }
          if (
            patch.isManager === true &&
            (b.space_id ?? null) === targetSpaceId
          ) {
            return { ...b, is_manager: false };
          }
          return b;
        });
      });
      try {
        const updated = await patchTerminalBot(agentId, {
          name: patch.name,
          role: patch.role,
          ...(patch.group !== undefined ? { group: patch.group } : {}),
          ...(patch.keepAwake !== undefined
            ? { keep_awake: patch.keepAwake }
            : {}),
          ...(patch.injectNotes !== undefined
            ? { inject_notes: patch.injectNotes }
            : {}),
          ...(patch.notifyMuted !== undefined
            ? { notify_muted: patch.notifyMuted }
            : {}),
          ...(patch.notifyOnPermission !== undefined
            ? { notify_on_permission: patch.notifyOnPermission }
            : {}),
          ...(patch.notifyOnDone !== undefined
            ? { notify_on_done: patch.notifyOnDone }
            : {}),
          ...(patch.notifyOnError !== undefined
            ? { notify_on_error: patch.notifyOnError }
            : {}),
          ...(patch.dueAt !== undefined ? { due_at: patch.dueAt } : {}),
          ...(patch.dueLabel !== undefined ? { due_label: patch.dueLabel } : {}),
          ...(patch.statusText !== undefined
            ? { status_text: patch.statusText }
            : {}),
          ...(patch.isManager !== undefined
            ? { is_manager: patch.isManager }
            : {}),
        });
        setHubBots((prev) =>
          prev.map((b) => {
            if (b.id === updated.id) return updated;
            if (
              updated.is_manager &&
              (b.space_id ?? null) === (updated.space_id ?? null)
            ) {
              return { ...b, is_manager: false };
            }
            return b;
          }),
        );
      } catch (err) {
        void syncFromRealHub();
        throw err;
      }
    },
    [syncFromRealHub],
  );

  const setAgentGroup = useCallback(
    async (agentId: string, group: string | null) => {
      const normalized = group?.trim() ? group.trim() : null;
      setHubBots((prev) =>
        prev.map((b) => (b.id === agentId ? { ...b, group: normalized } : b)),
      );
      try {
        const updated = await patchTerminalBot(agentId, { group: normalized });
        setHubBots((prev) =>
          prev.map((b) => (b.id === updated.id ? updated : b)),
        );
      } catch (err) {
        void syncFromRealHub();
        throw err;
      }
    },
    [syncFromRealHub],
  );

  const launchNewChat = useCallback(
    async (payload: ChatLaunch) => {
      const deviceId = getDeviceId();
      try {
        await requestControl(payload.machineId, deviceId);
      } catch {
        // Best-effort: Hub may already grant control lease to this device
      }

      const launchModelAndEffort = resolveLaunchModelAndEffort(
        payload.engine,
        payload.model,
        payload.effort,
      );

      if (payload.sessionMode === "structured") {
        const structuredModelId = resolveStructuredLaunchModelId(
          payload.engine,
          payload.model,
          payload.effort,
        );
        const title =
          payload.asAgent?.name ||
          sanitizeAgentStartLabel(payload.label) ||
          payload.cwd.split("/").filter(Boolean).pop() ||
          payload.engine;
        const session = await createBotSession(payload.machineId, {
          agent_kind: payload.engine,
          cwd: payload.cwd,
          title,
          auto_run: true,
          model_id: structuredModelId,
          device_id: deviceId,
          handle: payload.asAgent?.handle,
          persistent: payload.asAgent ? true : undefined,
        });
        if (payload.model || payload.effort) {
          writeThreadComposerPrefs(session.id, {
            ...(payload.model ? { model: payload.model } : null),
            ...(payload.effort ? { effort: payload.effort } : null),
          });
        }
        const allocated =
          taskRefStore.getBySessionId(session.id) ??
          taskRefStore.allocate({
            sessionId: session.id,
            title: session.title || title,
            cwd: session.cwd || payload.cwd,
            machineId: session.machine_id || payload.machineId,
            agentKind: session.agent_kind || payload.engine,
            status: "in-progress",
          });
        protectSessionRecord(allocated);
        setHubSnapshot((prev) =>
          prev
            ? {
                ...prev,
                agent_sessions: [
                  {
                    ...session,
                    current_model_id:
                      session.current_model_id ?? structuredModelId ?? null,
                  },
                  ...(prev.agent_sessions ?? []).filter(
                    (s) => s.id !== session.id,
                  ),
                ],
              }
            : prev,
        );
        if (payload.prompt?.trim()) {
          void promptBotSession(payload.machineId, session.id, {
            text: payload.prompt.trim(),
            device_id: deviceId,
          }).catch(() => {});
        }
        setActiveThreadId(session.id);
        return session.id;
      }

      const started = await startAgentRun({
        machine_id: payload.machineId,
        agent: payload.engine,
        cwd: payload.cwd,
        label: payload.asAgent?.name || sanitizeAgentStartLabel(payload.label),
        prompt: payload.prompt,
        device_id: deviceId,
        bot: Boolean(payload.asAgent),
        permission_mode: "auto",
        worktree: payload.worktree,
        model: launchModelAndEffort.model,
        effort: launchModelAndEffort.effort,
      });

      const term = started.terminal;
      const run = started.run;
      if (payload.model || payload.effort) {
        writeThreadComposerPrefs(term.id, {
          ...(payload.model ? { model: payload.model } : null),
          ...(payload.effort ? { effort: payload.effort } : null),
        });
      }
      const title =
        payload.asAgent?.name ||
        payload.label ||
        term.title ||
        payload.cwd.split("/").filter(Boolean).pop() ||
        payload.engine;

      const allocated =
        taskRefStore.getBySessionId(term.id) ??
        taskRefStore.allocate({
          sessionId: term.id,
          title,
          cwd: term.cwd || payload.cwd,
          machineId: term.machine_id || payload.machineId,
          agentKind: payload.engine || "terminal",
          status: "in-progress",
        });
      protectSessionRecord(allocated);

      setHubSnapshot((prev) =>
        prev
          ? {
              ...prev,
              terminals: [
                term,
                ...(prev.terminals ?? []).filter((t) => t.id !== term.id),
              ],
              agent_runs: [
                run,
                ...(prev.agent_runs ?? []).filter((r) => r.id !== run.id),
              ],
            }
          : prev,
      );

      if (payload.asAgent) {
        try {
          const createdBot = await adoptTerminalBot({
            terminal_id: term.id,
            name: payload.asAgent.name,
            handle: payload.asAgent.handle,
            role: payload.asAgent.role,
            is_manager: payload.asAgent.isManager ? true : undefined,
            space_id: payload.asAgent.spaceId,
          });
          if (payload.asAgent.handle) {
            setAgentAvatarPref(createdBot.id, { handle: payload.asAgent.handle });
          }
          setHubBots((prev) => [
            createdBot,
            ...prev
              .filter(
                (b) =>
                  b.id !== createdBot.id &&
                  b.terminal_id !== createdBot.terminal_id,
              )
              .map((b) =>
                createdBot.is_manager &&
                (b.space_id ?? null) === (createdBot.space_id ?? null)
                  ? { ...b, is_manager: false }
                  : b,
              ),
          ]);
          void sendToBot(
            createdBot.id,
            buildBotOnboardingPrompt(createdBot.name, createdBot.role, isZh),
          ).catch(() => {});
        } catch {
          // Terminal is already live; refresh bots in background
          void syncFromRealHub();
        }
      }

      if (!payload.background) setActiveThreadId(term.id);
      return term.id;
    },
    [setActiveThreadId, syncFromRealHub, taskRefStore],
  );

  /** OFF-194: a plain shell terminal (no agent) opened as a new conversation. */
  const launchNewTerminal = useCallback(
    async (input: { machineId: string; cwd: string }) => {
      const deviceId = getDeviceId();
      try {
        await requestControl(input.machineId, deviceId);
      } catch {
        // Best-effort: Hub may already grant control lease to this device
      }
      const term = await createTerminal(input.machineId, input.cwd, deviceId);
      const allocated =
        taskRefStore.getBySessionId(term.id) ??
        taskRefStore.allocate({
          sessionId: term.id,
          title:
            term.title ||
            (term.cwd || input.cwd).split("/").filter(Boolean).pop() ||
            "Terminal",
          cwd: term.cwd || input.cwd,
          machineId: term.machine_id || input.machineId,
          agentKind: "terminal",
          status: "in-progress",
        });
      protectSessionRecord(allocated);
      setHubSnapshot((prev) =>
        prev
          ? {
              ...prev,
              terminals: [
                term,
                ...(prev.terminals ?? []).filter((t) => t.id !== term.id),
              ],
            }
          : prev,
      );
      // A new shell starts at the Hub default size; size it to its pane once painted
      useOdkUiStore.getState().requestFitOnOpen(term.id);
      // It opens as its terminal, on every device (the mark shows at once)
      void markTerminalThread(term.id).catch(() => {});
      setActiveThreadId(term.id);
    },
    [protectSessionRecord, setActiveThreadId, setHubSnapshot, taskRefStore],
  );

  const startAgentSession = useCallback(
    async (
      agent: PrecisionAgentMember,
      options?: {
        title?: string;
        taskRef?: string;
        /** What links the run to its task, when it isn't `taskRef`: `todo:<id>` for a local task, "" for none. */
        externalRef?: string;
        initialPrompt?: string;
        fallbackMachineId?: string;
        fallbackCwd?: string;
        engineOverride?: "claude" | "codex" | "antigravity";
        cwdOverride?: string;
        /** Start it without making it the open conversation. */
        background?: boolean;
        /** Model and effort to start with; the CLI's own default without them. */
        model?: string;
        effort?: string;
      },
    ): Promise<LocalAgentTaskRecord> => {
      const targetMachineId = agent.machineId || options?.fallbackMachineId;
      if (!targetMachineId) {
        throw new Error(isZh ? "未找到可用机器" : "No available machine");
      }
      const deviceId = getDeviceId();
      try {
        await requestControl(targetMachineId, deviceId);
      } catch {
        // Best-effort control lease acquisition
      }
      const engine = options?.engineOverride ?? agentStartEngine(agent.engine);
      const cwd =
        options?.cwdOverride || agent.cwd || options?.fallbackCwd || "~";
      const rawLabel =
        options?.title?.trim() ||
        (options?.taskRef
          ? `${options.taskRef} · ${agent.name}`
          : `${agent.name} · ${isZh ? "新对话" : "New chat"}`);
      const label = sanitizeAgentStartLabel(rawLabel) ?? agent.name;
      const externalRef = sanitizeAgentStartLabel(
        options?.externalRef ?? options?.taskRef,
      );

      let initialPrompt: string | undefined;
      const userPrompt = options?.initialPrompt?.trim() ?? "";
      if (userPrompt) {
        let dossierText: string | null = null;
        if (engine !== "claude") {
          try {
            const dossier = await getDossier(agent.id);
            dossierText = dossier.text?.trim() || null;
          } catch {
            dossierText = null;
          }
        }
        initialPrompt = buildAgentSessionInitialPrompt({
          userPrompt,
          agentName: agent.name,
          agentRole: agent.role,
          engine,
          dossierText,
          isZh,
        });
      }

      const structuredModelId = resolveStructuredLaunchModelId(
        engine,
        options?.model,
        options?.effort,
      );
      const session = await createBotSession(targetMachineId, {
        agent_kind: engine,
        cwd,
        title: label,
        auto_run: true,
        model_id: structuredModelId,
        device_id: deviceId,
        space_id: agent.spaceId ?? undefined,
        bot: true,
        ...(externalRef ? { external_ref: externalRef } : {}),
      });

      const link = {
        terminal_id: session.id,
        task_ref: options?.taskRef ?? null,
        created_at: Date.now(),
        title: label,
      };
      setHubBots((prev) =>
        prev.map((b) =>
          b.id === agent.id
            ? {
                ...b,
                sessions: [
                  link,
                  ...(b.sessions ?? []).filter(
                    (s) => s.terminal_id !== session.id,
                  ),
                ],
              }
            : b,
        ),
      );
      try {
        const updated = await attachBotSession(agent.id, {
          terminal_id: session.id,
          task_ref: options?.taskRef ?? null,
        });
        setHubBots((prev) =>
          prev.map((b) => (b.id === updated.id ? updated : b)),
        );
      } catch {
        // Older Hub without /sessions route falls back to local agentSessionsStore
        recordLocalAgentSession(agent.id, link);
      }

      const record =
        taskRefStore.getBySessionId(session.id) ??
        taskRefStore.allocate({
          sessionId: session.id,
          title: session.title || label,
          cwd: session.cwd || cwd,
          machineId: session.machine_id || targetMachineId,
          agentKind: session.agent_kind || engine,
          status: "in-progress",
        });

      // A run given a reference of its own isn't on a Cloud task
      const taskCloudBinding = parseCloudTaskRefBinding(
        options?.externalRef === undefined ? options?.taskRef : undefined,
        session.id,
      );
      if (taskCloudBinding) {
        taskRefStore.promoteToCloud(record.ref, taskCloudBinding);
      }

      protectSessionRecord(record, { botId: agent.id, link });

      if (options?.model || options?.effort) {
        // The chat shows the choice until the session reports its own model
        writeThreadComposerPrefs(record.id, {
          model: options.model,
          effort: options.effort,
        });
      }

      setHubSnapshot((prev) =>
        prev
          ? {
              ...prev,
              agent_sessions: [
                {
                  ...session,
                  current_model_id:
                    session.current_model_id ?? structuredModelId ?? null,
                },
                ...(prev.agent_sessions ?? []).filter(
                  (s) => s.id !== session.id,
                ),
              ],
            }
          : prev,
      );

      if (initialPrompt?.trim()) {
        try {
          await promptBotSession(targetMachineId, session.id, {
            text: initialPrompt.trim(),
            device_id: deviceId,
          });
        } catch {
          // Best-effort initial prompt dispatch; session is already created & open.
        }
      }

      if (!options?.background) setActiveThreadId(session.id);
      return record;
    },
    [isZh, setActiveThreadId, taskRefStore],
  );

  const handoffThreadToAgent = useCallback(
    async (
      thread: LocalAgentTaskRecord,
      agent: PrecisionAgentMember,
      options?: {
        injectContext?: boolean;
        onSendPrompt?: (thread: LocalAgentTaskRecord, prompt: string) => void;
      },
    ): Promise<void> => {
      const link = {
        terminal_id: thread.id,
        task_ref: thread.cloudBinding?.cloudRef ?? thread.ref ?? null,
        created_at: Date.now(),
      };
      removeLocalAgentSession(thread.id);
      setHubBots((prev) =>
        prev.map((b) => {
          const withoutThread = (b.sessions ?? []).filter(
            (s) => s.terminal_id !== thread.id,
          );
          if (b.id === agent.id) {
            return {
              ...b,
              sessions: [link, ...withoutThread],
            };
          }
          if (withoutThread.length !== (b.sessions ?? []).length) {
            return { ...b, sessions: withoutThread };
          }
          return b;
        }),
      );

      try {
        const updated = await attachBotSession(agent.id, {
          terminal_id: thread.id,
          task_ref: link.task_ref,
        });
        setHubBots((prev) =>
          prev.map((b) => (b.id === updated.id ? updated : b)),
        );
      } catch {
        // Older Hub without /sessions route falls back to local agentSessionsStore
        recordLocalAgentSession(agent.id, link);
      }

      if (options?.injectContext !== false && options?.onSendPrompt) {
        let dossierText: string | null = null;
        try {
          const dossier = await getDossier(agent.id);
          dossierText = dossier.text?.trim() || null;
        } catch {
          dossierText = null;
        }
        const prompt = buildAgentTakeoverPrompt({
          agentName: agent.name,
          agentRole: agent.role,
          dossierText,
          isZh,
        });
        options.onSendPrompt(thread, prompt);
      }
    },
    [isZh],
  );

  const markAgentSeen = useCallback(
    (botId: string) => {
      if (!botId) return;
      setHubBots((prev) => {
        let changed = false;
        const next = prev.map((b) => {
          if (b.id === botId && b.unread) {
            changed = true;
            return { ...b, unread: false };
          }
          return b;
        });
        return changed ? next : prev;
      });
      void markBotSeen(botId).catch(() => {});
    },
    [setHubBots],
  );

  const markAllAgentsSeen = useCallback(
    (botIds: readonly string[]) => {
      const unique = Array.from(new Set(botIds.filter(Boolean)));
      if (unique.length === 0) return;
      const targetSet = new Set(unique);
      setHubBots((prev) => {
        let changed = false;
        const next = prev.map((b) => {
          if (targetSet.has(b.id) && b.unread) {
            changed = true;
            return { ...b, unread: false };
          }
          return b;
        });
        return changed ? next : prev;
      });
      void Promise.allSettled(unique.map((id) => markBotSeen(id)));
    },
    [setHubBots],
  );

  return {
    hubSnapshot,
    hubHydrating,
    firstSync,
    setHubSnapshot,
    hubTodos,
    hubDrafts,
    setHubDrafts,
    hubBots,
    archivedAgents,
    refreshArchivedAgents,
    restoreAgent,
    forkSessionToBot,
    hubSpaces,
    hubBotAsks,
    setHubBotAsks,
    adoptDialog,
    setAdoptDialog,
    syncFromRealHub,
    applyHubWsDelta,
    protectSessionRecord,
    renameThread,
    deleteThread,
    deleteThreads,
    selectAgent,
    openAdoptThread,
    submitAdoptThread,
    archiveAgent,
    updateAgent,
    setAgentGroup,
    launchNewChat,
    launchNewTerminal,
    startAgentSession,
    handoffThreadToAgent,
    markAgentSeen,
    markAllAgentsSeen,
  };
}

export function usePrecisionRelayStatus(params: {
  relayOverride?: RelayFailoverOverride;
  effectiveHubConnected: boolean;
  hubChatConnected: boolean;
  hubLatencyMs: number | null;
  primaryMachineName?: string;
  isZh: boolean;
  activeHubUrl?: string | null;
  isLocalHubUrl: (url: string | null | undefined) => boolean;
}) {
  const {
    relayOverride,
    effectiveHubConnected,
    hubChatConnected,
    hubLatencyMs,
    primaryMachineName,
    isZh,
    activeHubUrl,
    isLocalHubUrl,
  } = params;

  const relayControllerRef = useRef<RelayFailoverController | null>(null);
  if (!relayControllerRef.current) {
    const controller = new RelayFailoverController();
    controller.recordProbeSuccess("lan-p2p", 12);
    controller.recordProbeSuccess("cloud-relay", 46);
    relayControllerRef.current = controller;
  }

  useEffect(() => {
    const controller = relayControllerRef.current;
    if (!controller) return;
    if (hubChatConnected && hubLatencyMs !== null) {
      controller.recordProbeSuccess("lan-p2p", hubLatencyMs);
    }
  }, [hubChatConnected, hubLatencyMs]);

  return useMemo(
    () =>
      deriveRelayStatus({
        relayOverride,
        controller: relayControllerRef.current!,
        effectiveHubConnected,
        hubLatencyMs,
        primaryMachineName,
        isZh,
        activeHubUrl,
        isLocalHubUrl,
      }),
    [
      activeHubUrl,
      effectiveHubConnected,
      hubLatencyMs,
      isLocalHubUrl,
      isZh,
      primaryMachineName,
      relayOverride,
    ],
  );
}

export function usePrecisionComposerDrafts(activeThreadId: string | null) {
  const composerDraftsByThread = useOdkUiStore(
    (s) => s.composerDraftsByThread,
  );
  const setComposerValueForThread = useOdkUiStore((s) => s.setComposerDraft);
  const activeDraftKey = activeThreadId ?? "__new__";

  const appendFileReference = useCallback(
    (path: string) => {
      setComposerValueForThread(activeDraftKey, (prev) => {
        const prefix = prev.trim().length > 0 ? `${prev.trim()} ` : "";
        return `${prefix}@${path} `;
      });
    },
    [activeDraftKey, setComposerValueForThread],
  );

  return {
    composerDraftsByThread,
    activeDraftKey,
    setComposerValueForThread,
    appendFileReference,
  };
}

export function promoteTaskToCloudList(params: {
  task: CloudTaskItem;
  targetListId: string;
  taskRefStore: LocalTaskRefStore;
  cloudOverride?: CloudWorkspaceOverride;
  cloudWorkspace: {
    status: string;
    lists: readonly CloudTaskList[];
    promoteLocalTask: (input: {
      localRef: string;
      title: string;
      targetListId: string;
    }) => Promise<{ cloudRef: string; taskId: string }>;
  };
}): void {
  const { task, targetListId, taskRefStore, cloudOverride, cloudWorkspace } =
    params;
  if (cloudOverride?.onMoveToCloud) {
    void cloudOverride.onMoveToCloud(task, targetListId);
    return;
  }
  const targetList = cloudWorkspace.lists.find((l) => l.id === targetListId);
  if (!targetList) return;
  const targetListKey = targetList.key.toUpperCase();
  if (
    cloudWorkspace.status === "connected" &&
    (task.isLocalOnly ?? isOdkRef(task.ref))
  ) {
    void cloudWorkspace
      .promoteLocalTask({
        localRef: task.ref,
        title: task.title,
        targetListId: targetList.id,
      })
      .then((res) => {
        taskRefStore.promoteToCloud(task.ref, {
          listKey: targetListKey,
          cloudRef: res.cloudRef,
          taskId: res.taskId,
        });
        void promoteLocalTaskRefApi(
          task.ref,
          res.cloudRef,
          targetListKey,
        ).catch(() => {});
      })
      .catch(() => {
        promoteLocalSessionToCloud(taskRefStore, task, targetListKey);
      });
    return;
  }
  promoteLocalSessionToCloud(taskRefStore, task, targetListKey);
}
