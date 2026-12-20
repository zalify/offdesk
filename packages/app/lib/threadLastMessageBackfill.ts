import { useEffect, useRef } from "react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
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
 */
const TAIL = 5;
const CONCURRENCY = 3;
/** Most recent first, so the top of the list settles first. */
const MAX_PER_PASS = 80;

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
  enabled: boolean,
): void {
  const triedRef = useRef(new Set<string>());
  const runningRef = useRef(false);
  useEffect(() => {
    if (!enabled || runningRef.current) return;
    const targets = backfillTargets(records, lastTranscriptMessageAt, triedRef.current);
    if (targets.length === 0) return;
    for (const t of targets) triedRef.current.add(t.id);
    runningRef.current = true;
    let next = 0;
    const worker = async () => {
      while (next < targets.length) {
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
  }, [records, enabled]);
}
