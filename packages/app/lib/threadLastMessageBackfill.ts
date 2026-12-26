import { useEffect, useRef } from "react";
import type { BrowserStateSnapshot, LocalAgentTaskRecord } from "@offdesk/shared";
import {
  getTerminalTranscript,
  type TerminalTranscriptMessage,
} from "./terminalTranscriptApi";
import {
  lastTranscriptMessageAt,
  recordLastTranscriptMessageAt,
} from "./usePrecisionHubState";

/**
 * The list sorts conversations by their last real message. The Hub's own stamps can
 * be far older than that (a run whose last update fell in a Hub restart counts only
 * from when it started), so for each conversation this app hasn't read yet, read the
 * time of its last few messages once. Real times only, forward only (OFF-177).
 * Newer Hubs say when each conversation's last message was (`last_message_ms`): those
 * are right from the first paint, and reading them again would only move rows after it.
 */
const TAIL = 5;
const CONCURRENCY = 2;
/** Most recent first, so the top of the list settles first without flooding startup. */
const MAX_PER_PASS = 30;
/** Let initial Hub bootstrap, active chat transcript, and user uploads go first. */
const STARTUP_DELAY_MS = 1_500;

export function latestMessageAt(
  messages: readonly Pick<TerminalTranscriptMessage, "at_ms">[],
): number {
  let latest = 0;
  for (const m of messages) {
    if (typeof m.at_ms === "number" && Number.isFinite(m.at_ms) && m.at_ms > latest) {
      latest = m.at_ms;
    }
  }
  return latest;
}

/**
 * The time a batch of transcript messages moves its conversation to in the list, or
 * 0 to leave it where it is. A real message's own time always counts (the list only
 * moves forward, so the history of a conversation read before never moves it).
 * "Now" stands in for a missing time only for messages that came after the history
 * was loaded: opening a conversation never stamps it as just active. Messages of our
 * own not yet confirmed by the agent were already counted when sent (OFF-177).
 */
export function transcriptActivityAt(
  messages: readonly Pick<TerminalTranscriptMessage, "id" | "at_ms">[],
  newSinceHistory: boolean,
  now = Date.now(),
): number {
  const real = messages.filter((m) => !m.id.startsWith("optimistic-"));
  if (real.length === 0) return 0;
  const latest = latestMessageAt(real);
  if (latest > 0) return latest;
  return newSinceHistory ? now : 0;
}

/** Conversations whose last message time the Hub itself gives. */
export function hubTimedThreadIds(
  terminals: BrowserStateSnapshot["terminals"] | undefined,
): Set<string> {
  return new Set((terminals ?? []).filter((t) => (t.last_message_ms ?? 0) > 0).map((t) => t.id));
}

/** Conversations still to read: on a machine, not read before, not tried this session. */
export function backfillTargets(
  records: readonly Pick<LocalAgentTaskRecord, "id" | "machineId" | "updatedAt">[],
  known: (id: string) => number | undefined,
  tried: ReadonlySet<string>,
  max = MAX_PER_PASS,
): { id: string; machineId: string }[] {
  return records
    .filter((r) => r.machineId && !tried.has(r.id) && !known(r.id))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, max)
    .map((r) => ({ id: r.id, machineId: r.machineId as string }));
}

export function useThreadLastMessageBackfill(
  records: readonly LocalAgentTaskRecord[],
  terminals: BrowserStateSnapshot["terminals"] | undefined,
  enabled: boolean,
): void {
  const triedRef = useRef(new Set<string>());
  const runningRef = useRef(false);
  // Read when needed: a snapshot comes often, and each would start the wait over
  const terminalsRef = useRef(terminals);
  terminalsRef.current = terminals;
  useEffect(() => {
    if (!enabled || runningRef.current) return;
    const hubTimed = hubTimedThreadIds(terminalsRef.current);
    const targets = backfillTargets(
      records.filter((r) => !hubTimed.has(r.id)),
      lastTranscriptMessageAt,
      triedRef.current,
    );
    if (targets.length === 0) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled || runningRef.current) return;
      for (const t of targets) triedRef.current.add(t.id);
      runningRef.current = true;
      let next = 0;
      const worker = async () => {
        while (!cancelled && next < targets.length) {
          const t = targets[next++];
          try {
            const res = await getTerminalTranscript(t.machineId, t.id, { limit: TAIL });
            recordLastTranscriptMessageAt(t.id, latestMessageAt(res.messages));
          } catch {
            // Offline machine, ended session, older Hub: keep the Hub's own stamp.
          }
        }
      };
      void Promise.all(Array.from({ length: CONCURRENCY }, worker)).finally(() => {
        runningRef.current = false;
      });
    }, STARTUP_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [records, enabled]);
}
