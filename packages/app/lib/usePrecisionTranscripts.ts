import { useCallback, useEffect, useRef, useState } from "react";
import type {
  BrowserStateSnapshot,
  LocalAgentTaskRecord,
} from "@offdesk/shared";
import { getBootstrap, getDeviceId, requestControl } from "@/lib/api";
import {
  enqueueTerminalPrompt,
  getTerminalPromptQueue,
  removeQueuedTerminalPrompt,
  steerTerminalPrompt,
  type QueuedPromptInfo,
} from "@/lib/promptQueueApi";
import {
  getTerminalTranscript,
  mergeTranscriptMessages,
  type TerminalTranscriptMessage,
} from "@/lib/terminalTranscriptApi";
import type { ChatAgentActivity } from "@/components/PrecisionChatPane.web";

export interface UsePrecisionTranscriptsOptions {
  activeThread: LocalAgentTaskRecord | null;
  hubSnapshot: BrowserStateSnapshot | null;
  onHubSnapshot: (snap: BrowserStateSnapshot) => void;
  onFallbackSend: (thread: LocalAgentTaskRecord, text: string) => void;
}

/**
 * Owns per-thread terminal transcript polling, live agent thinking/tooling
 * activity detection, prompt queue synchronization, and automatic queue
 * draining when CLI agents (e.g. `agy`) return to idle.
 */
export function usePrecisionTranscripts({
  activeThread,
  hubSnapshot,
  onHubSnapshot,
  onFallbackSend,
}: UsePrecisionTranscriptsOptions) {
  const [transcriptsByThread, setTranscriptsByThread] = useState<
    Record<string, TerminalTranscriptMessage[]>
  >({});
  const [transcriptLoadingId, setTranscriptLoadingId] = useState<string | null>(
    null,
  );
  const [answeredQuestions, setAnsweredQuestions] = useState<
    Record<string, string>
  >({});
  const [queuedByThread, setQueuedByThread] = useState<
    Record<string, QueuedPromptInfo[]>
  >({});
  const [pendingTurnSinceByThread, setPendingTurnSinceByThread] = useState<
    Record<string, number>
  >({});

  const transcriptTailRef = useRef<Record<string, string>>({});
  const autoDrainedIdsRef = useRef<Set<string>>(new Set());

  const pollActiveTranscript = useCallback(
    async (
      thread: LocalAgentTaskRecord,
      opts?: { initial?: boolean; signal?: AbortSignal },
    ) => {
      if (!thread.machineId || !thread.id) return;
      const after = opts?.initial
        ? undefined
        : transcriptTailRef.current[thread.id];
      if (opts?.initial) {
        setTranscriptLoadingId(thread.id);
      }
      try {
        const res = await getTerminalTranscript(thread.machineId, thread.id, {
          after,
          limit: 200,
          signal: opts?.signal,
        });
        if (res.messages.length > 0) {
          setTranscriptsByThread((prev) => {
            const merged = mergeTranscriptMessages(
              prev[thread.id] ?? [],
              res.messages,
              400,
            );
            const last = merged[merged.length - 1];
            if (last && !last.id.startsWith("optimistic-")) {
              transcriptTailRef.current[thread.id] = last.id;
            }
            if (last && last.role === "agent") {
              setPendingTurnSinceByThread((p) => {
                if (!(thread.id in p)) return p;
                const next = { ...p };
                delete next[thread.id];
                return next;
              });
            }
            return { ...prev, [thread.id]: merged };
          });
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
              if (since === undefined || Date.now() - since < 3500) return p;
              const next = { ...p };
              delete next[thread.id];
              return next;
            });
          }
        }

        if (queueSnap) {
          const pendingItems = (queueSnap.items ?? []).filter(
            (item) => item.status === "queued",
          );
          setQueuedByThread((prev) => ({
            ...prev,
            [thread.id]: pendingItems,
          }));
        }
      } catch {
        // Terminal may not have a JSONL agent transcript yet (plain shell)
      } finally {
        if (opts?.initial) {
          setTranscriptLoadingId((cur) => (cur === thread.id ? null : cur));
        }
      }
    },
    [onHubSnapshot],
  );

  useEffect(() => {
    if (!activeThread) return;
    const controller = new AbortController();
    const hasExisting =
      (transcriptsByThread[activeThread.id]?.length ?? 0) > 0;
    void pollActiveTranscript(activeThread, {
      initial: !hasExisting,
      signal: controller.signal,
    });
    const timer = window.setInterval(() => {
      void pollActiveTranscript(activeThread, {
        initial: false,
        signal: controller.signal,
      });
    }, 2500);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [activeThread?.id, activeThread?.machineId, pollActiveTranscript]);

  const resolveThreadAgentActivity = useCallback(
    (thread: LocalAgentTaskRecord | null): ChatAgentActivity => {
      if (!thread) return { busy: false, phase: "idle", startedAtMs: null };
      const liveRun = hubSnapshot?.agent_runs?.find(
        (r) => r.terminal_id === thread.id || r.id === thread.id,
      );
      const msgs = transcriptsByThread[thread.id] ?? [];
      const lastMsg = msgs[msgs.length - 1];
      const pendingSince = pendingTurnSinceByThread[thread.id] ?? null;

      if (pendingSince !== null) {
        const lastAgentAfterSend =
          lastMsg?.role === "agent" &&
          typeof lastMsg.at_ms === "number" &&
          lastMsg.at_ms >= pendingSince - 1000;
        if (!lastAgentAfterSend && Date.now() - pendingSince < 180_000) {
          return {
            busy: true,
            phase: lastMsg?.role === "tool" ? "tooling" : "thinking",
            startedAtMs: pendingSince,
          };
        }
      }

      if (lastMsg?.role === "agent") {
        return { busy: false, phase: "idle", startedAtMs: null };
      }

      if (lastMsg && lastMsg.role === "tool" && !lastMsg.questions?.length) {
        const ageMs = lastMsg.at_ms ? Date.now() - lastMsg.at_ms : 0;
        if (ageMs < 60_000) {
          return {
            busy: true,
            phase: "tooling",
            startedAtMs: lastMsg.at_ms ?? null,
          };
        }
      }

      if (lastMsg && lastMsg.role === "user") {
        const ageMs = lastMsg.at_ms ? Date.now() - lastMsg.at_ms : 0;
        if (ageMs < 60_000) {
          return {
            busy: true,
            phase: "thinking",
            startedAtMs: lastMsg.at_ms ?? null,
          };
        }
      }

      if (
        msgs.length === 0 &&
        liveRun &&
        (liveRun.status === "working" || liveRun.status === "starting")
      ) {
        return {
          busy: true,
          phase: "thinking",
          startedAtMs: null,
        };
      }

      return { busy: false, phase: "idle", startedAtMs: null };
    },
    [hubSnapshot?.agent_runs, pendingTurnSinceByThread, transcriptsByThread],
  );

  const sendPromptToLiveTerminal = useCallback(
    async (
      targetThread: LocalAgentTaskRecord,
      text: string,
      opts?: { forceSteer?: boolean },
    ) => {
      const now = Date.now();
      const activity = resolveThreadAgentActivity(targetThread);

      if (activity.busy && !opts?.forceSteer) {
        const tempId = `local-queue-${now}`;
        setQueuedByThread((prev) => ({
          ...prev,
          [targetThread.id]: [
            ...(prev[targetThread.id] ?? []),
            {
              id: tempId,
              terminal_id: targetThread.id,
              machine_id: targetThread.machineId,
              body: text,
              position: (prev[targetThread.id]?.length ?? 0) + 1,
              status: "queued",
              created_at: now,
              updated_at: now,
            },
          ],
        }));
        try {
          const snap = await enqueueTerminalPrompt(targetThread.id, text);
          setQueuedByThread((prev) => ({
            ...prev,
            [targetThread.id]: (snap.items ?? []).filter(
              (item) => item.status === "queued",
            ),
          }));
        } catch {
          // Keep optimistic queued entry visible until next poll
        }
        return;
      }

      const optimisticMsg: TerminalTranscriptMessage = {
        id: `optimistic-${now}`,
        role: "user",
        text,
        at_ms: now,
      };
      setTranscriptsByThread((prev) => ({
        ...prev,
        [targetThread.id]: [...(prev[targetThread.id] ?? []), optimisticMsg],
      }));
      setPendingTurnSinceByThread((prev) => ({
        ...prev,
        [targetThread.id]: now,
      }));
      try {
        if (targetThread.machineId) {
          try {
            await requestControl(targetThread.machineId, getDeviceId());
          } catch {
            // Best-effort
          }
        }
        await steerTerminalPrompt(targetThread.id, text, getDeviceId());
      } catch {
        try {
          const snap = await enqueueTerminalPrompt(targetThread.id, text);
          setQueuedByThread((prev) => ({
            ...prev,
            [targetThread.id]: (snap.items ?? []).filter(
              (item) => item.status === "queued",
            ),
          }));
        } catch {
          onFallbackSend(targetThread, text);
          return;
        }
      }
      window.setTimeout(() => {
        void pollActiveTranscript(targetThread, { initial: false });
      }, 650);
      window.setTimeout(() => {
        void pollActiveTranscript(targetThread, { initial: false });
      }, 1800);
    },
    [onFallbackSend, pollActiveTranscript, resolveThreadAgentActivity],
  );

  // Auto-drain queued prompts for CLI agents without Hub agent_run completion hooks (e.g. agy)
  const activeAgentActivity = resolveThreadAgentActivity(activeThread);
  const activeQueued = activeThread
    ? (queuedByThread[activeThread.id] ?? [])
    : [];

  useEffect(() => {
    if (!activeThread || activeAgentActivity.busy || activeQueued.length === 0) {
      return;
    }
    const head = activeQueued[0];
    if (!head || autoDrainedIdsRef.current.has(head.id)) return;
    autoDrainedIdsRef.current.add(head.id);

    setQueuedByThread((prev) => ({
      ...prev,
      [activeThread.id]: (prev[activeThread.id] ?? []).filter(
        (it) => it.id !== head.id,
      ),
    }));
    if (!head.id.startsWith("local-queue-")) {
      void removeQueuedTerminalPrompt(activeThread.id, head.id).catch(() => {});
    }
    void sendPromptToLiveTerminal(activeThread, head.body, {
      forceSteer: true,
    });
  }, [
    activeAgentActivity.busy,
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
      if (!itemId.startsWith("local-queue-")) {
        void removeQueuedTerminalPrompt(thread.id, itemId).catch(() => {});
      }
      void sendPromptToLiveTerminal(thread, body, { forceSteer: true });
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

  const answerQuestion = useCallback(
    (
      thread: LocalAgentTaskRecord,
      msgId: string,
      qIdx: number,
      optionLabel: string,
    ) => {
      setAnsweredQuestions((prev) => ({
        ...prev,
        [`${msgId}:${qIdx}`]: optionLabel,
      }));
      void sendPromptToLiveTerminal(thread, optionLabel, { forceSteer: true });
    },
    [sendPromptToLiveTerminal],
  );

  const clearThreadTranscript = useCallback((threadId: string) => {
    setTranscriptsByThread((prev) => {
      if (!(threadId in prev)) return prev;
      const next = { ...prev };
      delete next[threadId];
      return next;
    });
    delete transcriptTailRef.current[threadId];
  }, []);

  return {
    transcriptsByThread,
    transcriptLoadingId,
    answeredQuestions,
    queuedByThread,
    resolveThreadAgentActivity,
    sendPromptToLiveTerminal,
    steerQueuedItem,
    removeQueuedItem,
    answerQuestion,
    clearThreadTranscript,
  };
}
