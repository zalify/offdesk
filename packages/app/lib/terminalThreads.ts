// OFF-194: a conversation made with "New Terminal" opens as its terminal; every
// other conversation opens as chat. Which ones were made that way is kept in the
// Hub's per-user settings (one key per terminal), so it holds on every device.

import { useQuery } from "@tanstack/react-query";
import { getSettings, updateSettings } from "./api";
import { odkQueryClient, odkQueryKeys, setSharedQueryData } from "./queryClient";

export const TERMINAL_THREAD_SETTING_PREFIX = "chat.terminalThread.";

/** Ids of the conversations made with New Terminal. */
export type TerminalThreadIds = ReadonlySet<string>;

const EMPTY: TerminalThreadIds = new Set();

export function parseTerminalThreadIds(
  settings: Record<string, string> | null | undefined,
): TerminalThreadIds {
  const out = new Set<string>();
  for (const [key, value] of Object.entries(settings ?? {})) {
    if (!key.startsWith(TERMINAL_THREAD_SETTING_PREFIX) || value !== "1") continue;
    const threadId = key.slice(TERMINAL_THREAD_SETTING_PREFIX.length);
    if (threadId) out.add(threadId);
  }
  return out;
}

export function useTerminalThreadIds(enabled: boolean): TerminalThreadIds {
  const { data } = useQuery<TerminalThreadIds>({
    queryKey: odkQueryKeys.terminalThreads(),
    enabled,
    staleTime: 60_000,
    queryFn: async () => parseTerminalThreadIds((await getSettings()).settings),
  });
  return data ?? EMPTY;
}

/** Mark a conversation as made with New Terminal, now and in the Hub. */
export async function markTerminalThread(threadId: string): Promise<void> {
  const previous =
    odkQueryClient.getQueryData<TerminalThreadIds>(odkQueryKeys.terminalThreads()) ?? EMPTY;
  setSharedQueryData<TerminalThreadIds>(
    odkQueryKeys.terminalThreads(),
    (prev) => new Set([...prev, threadId]),
    EMPTY,
  );
  try {
    await updateSettings({ [`${TERMINAL_THREAD_SETTING_PREFIX}${threadId}`]: "1" });
  } catch (err) {
    setSharedQueryData(odkQueryKeys.terminalThreads(), previous, EMPTY);
    throw err;
  }
}
