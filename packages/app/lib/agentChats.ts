import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type { BotSessionTabItem } from "@/components/PrecisionBotSessionTabs.web";
import type { TerminalBot } from "./terminalBotsApi";

/**
 * An agent's conversations for a short list: the main one first, then the most recently
 * active. `exclude` leaves out the ones listed elsewhere (what came from this conversation).
 */
export function orderAgentChats(
  tabs: readonly BotSessionTabItem[],
  threads: readonly LocalAgentTaskRecord[],
  exclude: ReadonlySet<string> = new Set(),
): BotSessionTabItem[] {
  const activeAt = new Map(threads.map((t) => [t.id, t.updatedAt ?? 0]));
  return tabs
    .filter((tab) => !exclude.has(tab.terminalId))
    .sort(
      (a, b) =>
        Number(b.isPrimary) - Number(a.isPrimary) ||
        (activeAt.get(b.terminalId) ?? 0) - (activeAt.get(a.terminalId) ?? 0),
    );
}

/**
 * Whether `threadId` is an agent's own chat whose terminal is gone while its machine is
 * online. An older hub leaves an agent like that (a newer one puts it to sleep): there is
 * no conversation to open until the agent is started again.
 */
export function isClosedMainChat(
  bot: Pick<
    TerminalBot,
    "terminal_id" | "runtime_mode" | "sleep_state" | "reachable" | "machine_online"
  >,
  threadId: string,
): boolean {
  return (
    bot.terminal_id === threadId &&
    bot.runtime_mode !== "structured" &&
    (bot.sleep_state ?? "active") === "active" &&
    bot.reachable === false &&
    bot.machine_online === true
  );
}

/** The first `limit`, always with the open one among them. */
export function shortAgentChats(
  chats: readonly BotSessionTabItem[],
  activeId: string,
  limit: number,
): BotSessionTabItem[] {
  // One more row than the limit is shown instead of a row that says there is one more
  if (chats.length <= limit + 1) return [...chats];
  const head = chats.slice(0, limit);
  const active = chats.find((c) => c.terminalId === activeId);
  return !active || head.includes(active) ? head : [...head.slice(0, limit - 1), active];
}
