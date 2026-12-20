// A conversation's MCP error card, once fixed and acknowledged ("知道了"), stays
// gone on every device: the Hub's per-user settings keep, per conversation, the
// key of the card that was dismissed (`mcpDiagnosticKey`).

import { useQuery } from "@tanstack/react-query";
import { getSettings, updateSettings } from "./api";
import { odkQueryClient, odkQueryKeys, setSharedQueryData } from "./queryClient";

export const MCP_CARD_DISMISSED_SETTING_PREFIX = "chat.mcpCardDismissed.";

/** Conversation id → the dismissed card's key. */
export type McpCardDismissals = Readonly<Record<string, string>>;

const EMPTY: McpCardDismissals = {};

export function parseMcpCardDismissals(
  settings: Record<string, string> | null | undefined,
): McpCardDismissals {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(settings ?? {})) {
    if (!key.startsWith(MCP_CARD_DISMISSED_SETTING_PREFIX) || !value) continue;
    const threadId = key.slice(MCP_CARD_DISMISSED_SETTING_PREFIX.length);
    if (threadId) out[threadId] = value;
  }
  return out;
}

export function useMcpCardDismissals(enabled: boolean): McpCardDismissals {
  const { data } = useQuery<McpCardDismissals>({
    queryKey: odkQueryKeys.mcpCardDismissals(),
    enabled,
    staleTime: 60_000,
    queryFn: async () => parseMcpCardDismissals((await getSettings()).settings),
  });
  return data ?? EMPTY;
}

/** Hide this conversation's card now, and remember it in the Hub. */
export async function dismissMcpCard(threadId: string, cardKey: string): Promise<void> {
  const previous =
    odkQueryClient.getQueryData<McpCardDismissals>(odkQueryKeys.mcpCardDismissals()) ?? EMPTY;
  setSharedQueryData<McpCardDismissals>(
    odkQueryKeys.mcpCardDismissals(),
    (prev) => ({ ...prev, [threadId]: cardKey }),
    EMPTY,
  );
  try {
    await updateSettings({ [`${MCP_CARD_DISMISSED_SETTING_PREFIX}${threadId}`]: cardKey });
  } catch (err) {
    setSharedQueryData(odkQueryKeys.mcpCardDismissals(), previous, EMPTY);
    throw err;
  }
}
