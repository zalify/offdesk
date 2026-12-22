import { useCallback, useMemo, useRef, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import {
  answerBotAsk,
  filterOpenBotAsksForThread,
  isBotAskAlreadyClosedError,
  type BotAskInfo,
} from "./botAsksApi";
import { odkQueryClient, odkQueryKeys, setSharedQueryData } from "./queryClient";
import { getTerminalSessionView } from "./terminalTranscriptApi";
import { previewFromSessionView, type ThreadFeedPreview } from "./agentThreadFeed";

const PREVIEW_MESSAGES = 8;
const EMPTY_ASKS: BotAskInfo[] = [];

/**
 * The latest reply of each thread on an Agent's page, from the Hub's session
 * view (its last few messages). Keyed by the thread's `updatedAt`, so a thread
 * that moves refetches and a quiet one stays cached.
 */
export function useAgentThreadPreviews(
  threads: readonly LocalAgentTaskRecord[],
): ReadonlyMap<string, ThreadFeedPreview> {
  const results = useQueries(
    {
      queries: threads.map((t) => ({
        queryKey: odkQueryKeys.threadPreview(t.machineId, t.id, t.updatedAt),
        queryFn: async ({ signal }: { signal: AbortSignal }) =>
          previewFromSessionView(
            await getTerminalSessionView(t.machineId, t.id, {
              limit: PREVIEW_MESSAGES,
              signal,
            }),
          ),
        enabled: Boolean(t.machineId && t.id),
        staleTime: 30_000,
        refetchInterval: 30_000,
      })),
    },
    odkQueryClient,
  );
  // A thread that moves gets a new key; until its fresh preview lands, the card
  // keeps the last one it showed instead of going blank.
  const lastShownRef = useRef(new Map<string, ThreadFeedPreview>());
  // `results` is a new array every render: rebuild the map only when some data changed.
  const signature = results.map((r) => r.dataUpdatedAt).join(",");
  return useMemo(() => {
    const map = new Map<string, ThreadFeedPreview>();
    threads.forEach((t, i) => {
      const data = results[i]?.data ?? lastShownRef.current.get(t.id);
      if (data) map.set(t.id, data);
    });
    lastShownRef.current = map;
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threads, signature]);
}

/** Open `offdesk ask` questions per thread, answerable from the thread's card. */
export function useThreadBotAsks() {
  const { data } = useQuery<BotAskInfo[]>(
    {
      queryKey: odkQueryKeys.hubBotAsks(),
      queryFn: () =>
        odkQueryClient.getQueryData<BotAskInfo[]>(odkQueryKeys.hubBotAsks()) ??
        EMPTY_ASKS,
      enabled: false,
      staleTime: Infinity,
      gcTime: Infinity,
    },
    odkQueryClient,
  );
  const asks = data ?? EMPTY_ASKS;
  const [answeringId, setAnsweringId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const asksFor = useCallback(
    (threadId: string) => filterOpenBotAsksForThread(asks, threadId),
    [asks],
  );

  const answer = useCallback(
    async (ask: BotAskInfo, payload: { option_id?: string; text?: string }) => {
      setAnsweringId(ask.id);
      setError(null);
      const drop = () =>
        setSharedQueryData<BotAskInfo[]>(
          odkQueryKeys.hubBotAsks(),
          (prev) => prev.filter((item) => item.id !== ask.id),
          EMPTY_ASKS,
        );
      try {
        await answerBotAsk(ask.id, payload);
        drop();
      } catch (err) {
        if (isBotAskAlreadyClosedError(err)) {
          drop();
        } else {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        setAnsweringId(null);
      }
    },
    [],
  );

  return { asksFor, answer, answeringId, error };
}
