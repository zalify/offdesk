import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { listDraftDatabases, type DraftDatabase, type DraftInfo } from "@/lib/api";
import { collectChatArtifacts } from "@/lib/chatArtifacts";
import { listOpenArtifacts, type OpenArtifactInfo } from "@/lib/openArtifactsApi";

export interface ChatArtifactsInput {
  threadId: string | null | undefined;
  agentId: string | null | undefined;
  agents: readonly { id: string; terminalId: string; sessionIds?: string[] }[];
  spaceId: string | null | undefined;
  hubDrafts: readonly DraftInfo[];
  relatedDrafts: readonly DraftInfo[];
  transcriptMessages: readonly { text?: string | null }[];
  fallbackMessages: readonly { text?: string | null }[];
  isZh: boolean;
}

/** What a conversation produced (documents, canvases, slides, tables), newest first. */
export function useChatArtifacts({
  threadId,
  agentId,
  agents,
  spaceId,
  hubDrafts,
  relatedDrafts,
  transcriptMessages,
  fallbackMessages,
  isZh,
}: ChatArtifactsInput) {
  const openArtifactsQuery = useQuery<OpenArtifactInfo[]>({
    queryKey: ["odk", "open-artifacts"],
    queryFn: () => listOpenArtifacts(),
    enabled: Boolean(threadId),
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
  const databasesQuery = useQuery<DraftDatabase[]>({
    queryKey: ["odk", "draft-databases"],
    queryFn: async () => (await listDraftDatabases()) ?? [],
    enabled: Boolean(threadId),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const agentSessionIds = useMemo(() => {
    const owner = agentId ? agents.find((a) => a.id === agentId) : null;
    return owner
      ? [...new Set([owner.terminalId, ...(owner.sessionIds ?? [])].filter(Boolean))]
      : [];
  }, [agentId, agents]);

  const transcriptTexts = useMemo(
    () => [...transcriptMessages, ...fallbackMessages].map((m) => m.text ?? ""),
    [fallbackMessages, transcriptMessages],
  );

  const artifacts = useMemo(
    () =>
      collectChatArtifacts({
        hubDrafts,
        relatedDrafts,
        openArtifacts: openArtifactsQuery.data ?? [],
        databases: databasesQuery.data ?? [],
        activeThreadId: threadId,
        activeAgentId: agentId,
        agentSessionIds,
        currentSpaceId: spaceId,
        transcriptTexts,
        isZh,
      }),
    [
      agentId,
      agentSessionIds,
      databasesQuery.data,
      hubDrafts,
      isZh,
      openArtifactsQuery.data,
      relatedDrafts,
      spaceId,
      threadId,
      transcriptTexts,
    ],
  );

  return { artifacts, openArtifactsQuery, databasesQuery };
}
